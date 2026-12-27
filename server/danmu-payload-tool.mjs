#!/usr/bin/env node
/**
 * danmu_api 载荷的统一构建/补丁工具（TV 内置 zip、PC/macOS 插件、iOS 打包共用）。
 *
 * 两条子命令：
 *   node server/danmu-payload-tool.mjs build <上游源码目录> <输出目录>
 *   node server/danmu-payload-tool.mjs patch <载荷目录> [--verify] [--expect-version <v>]
 *
 * 为什么集中在这里：之前 Windows ps1 / macOS sh / TV repack / iOS prepare 各维护一份
 * 裁剪与补丁逻辑，结果在线 zip 漏了 DANMU_API_PROXY_PORT 与绑定地址补丁（issue #31）。
 * 版本号也统一从 deploy/payloads/danmu.json 的 upstreamTag 派生，并与
 * server/plugin-manifests/danmu-api.manifest.json 对账，避免 rolling main + 写死 1.0.0。
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CONTRACT_PATH = path.join(ROOT, 'deploy/payloads/danmu.json')
const MANIFEST_PATH = path.join(ROOT, 'server/plugin-manifests/danmu-api.manifest.json')

const SKIP_ROOT_DIRS = new Set(['node-functions', 'netlify', 'forward', 'scripts', 'test', 'tests'])
const SKIP_ROOT_FILES = new Set([
  'vercel.json',
  'netlify.toml',
  'wrangler.toml',
  'edgeone.json',
  'build-forward-widget.js',
  'Dockerfile',
  'README.md',
  'README.hf.md',
  'LICENSE',
  'package-lock.json',
])
const DROP_NODE_MODULES = [
  '@electric-sql',
  'drizzle-orm',
  '@esbuild',
]

function fail(message) {
  console.error(`[danmu-payload] ${message}`)
  process.exit(1)
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
}

export function readVersion() {
  const contract = readJson(CONTRACT_PATH)
  const tag = String(contract.upstreamTag || '').trim()
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) {
    fail(`deploy/payloads/danmu.json 的 upstreamTag 必须是正式 tag（形如 v1.22.5），当前：${tag || '(空)'}`)
  }
  const version = tag.slice(1)
  const manifest = readJson(MANIFEST_PATH)
  if (String(manifest.version || '').trim() !== version) {
    fail(
      `版本号不一致：upstreamTag=${tag}，但 danmu-api.manifest.json version=${manifest.version || '(空)'}。` +
      ' 请同步把 manifest version 改成 ' + version,
    )
  }
  return { tag, version, manifest }
}

function assertSourceTag(src, tag) {
  if (!fs.existsSync(path.join(src, '.git'))) return
  let got = ''
  try {
    got = execFileSync('git', ['-C', src, 'describe', '--tags', '--exact-match'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch (_) {
    fail(`上游源码不是正式 tag ${tag}（git describe 失败）。请先 fetch/checkout 到 ${tag}`)
  }
  if (got !== tag) {
    fail(`上游源码不是 ${tag}（当前 ${got || '未知'}）。请切换到正式 tag 再构建，不要用 rolling main`)
  }
}

function shouldSkipRelative(rel) {
  if (!rel) return false
  const segs = rel.split('/')
  if (segs[0] === 'node_modules') {
    if (segs.length === 1) return false
    const pkg = segs[1]
    if (pkg === '.bin' || pkg === '.cache') return true
    if (DROP_NODE_MODULES.includes(pkg)) return true
    return false
  }
  if (segs[0] === 'danmu_api' && segs.length >= 2) {
    if (segs[1] === 'tests' || segs[1] === 'test') return true
  }
  return false
}

function copyTreeFiltered(src, dst, rel = '') {
  const absSrc = rel ? path.join(src, rel) : src
  const st = fs.lstatSync(absSrc)
  if (st.isSymbolicLink()) {
    // node_modules/.bin 等符号链接运行期用不到；普通符号链接按目标文件复制
    let real
    try {
      real = fs.statSync(absSrc)
    } catch (_) {
      return
    }
    if (real.isDirectory()) return
  }
  if (st.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true })
    for (const ent of fs.readdirSync(absSrc, { withFileTypes: true })) {
      const childRel = rel ? `${rel}/${ent.name}` : ent.name
      if (rel === '' && (ent.name.startsWith('.') || SKIP_ROOT_DIRS.has(ent.name))) continue
      if (rel === '' && ent.isFile() && SKIP_ROOT_FILES.has(ent.name)) continue
      if (shouldSkipRelative(childRel)) continue
      // node_modules 内的点文件（.package-lock.json 等）不占运行期体积，裁掉
      if (childRel.startsWith('node_modules/') && ent.name.startsWith('.')) continue
      copyTreeFiltered(src, dst, childRel)
    }
    return
  }
  fs.mkdirSync(path.dirname(path.join(dst, rel ? path.basename(rel) : path.basename(absSrc))), { recursive: true })
  const outFile = path.join(dst, rel)
  fs.mkdirSync(path.dirname(outFile), { recursive: true })
  fs.copyFileSync(absSrc, outFile)
}

function readUtf8Lf(file) {
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

function writeUtf8(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text, 'utf8')
}

function patchListenUtil(dir) {
  const file = path.join(dir, 'danmu_api/utils/server-listen-util.js')
  if (!fs.existsSync(file)) fail(`缺少 ${file}`)
  let text = readUtf8Lf(file)
  if (text.includes('// meow: 显式 host')) return { file, changed: false }
  const anchor = 'export async function listenOnAllInterfaces(server, port, options = {}) {'
  if (!text.includes(anchor)) {
    fail('上游 server-listen-util.js 结构变了：找不到 listenOnAllInterfaces 入口，请更新 danmu-payload-tool.mjs 的补丁')
  }
  const inject = [
    anchor,
    '  // meow: 显式 host（TV/iOS 传 127.0.0.1）时只绑这一族地址，不做双栈回退',
    '  if (options.host) {',
    '    const bound = await listenOnce(server, { host: options.host, port });',
    '    return createBinding(bound, options.host, port, false);',
    '  }',
  ].join('\n')
  text = text.replace(anchor, inject)
  writeUtf8(file, text)
  return { file, changed: true }
}

function patchServerJs(dir) {
  const file = path.join(dir, 'danmu_api/server.js')
  if (!fs.existsSync(file)) fail(`缺少 ${file}`)
  let text = readUtf8Lf(file)
  const before = text
  let changed = false

  // 1) 主服务支持 DANMU_API_BIND（未设置时保持上游行为：:: / 0.0.0.0 双栈回退）
  if (!/serviceName:\s*'main server'[\s\S]{0,120}?host:\s*process\.env\.DANMU_API_BIND/.test(text)) {
    const mainRe = /(const\s+mainBinding\s*=\s*await\s+listenOnAllInterfaces\(mainServer,\s*mainPort,\s*\{\s*serviceName:\s*'main server')(\s*,)?(\s*\}\s*\);)/m
    if (!mainRe.test(text)) {
      fail('上游 server.js 结构变了：找不到主服务 listenOnAllInterfaces 段，请更新 danmu-payload-tool.mjs 的补丁')
    }
    text = text.replace(
      mainRe,
      (_, head, comma, tail) => `${head},\n    host: process.env.DANMU_API_BIND || undefined${tail}`,
    )
    changed = true
  }

  // 2) 代理端口可配（0 = 关闭；TV/iOS 不需要 5321，且会撞其它 danmu_api）
  if (!text.includes('DANMU_API_PROXY_PORT')) {
    const newProxyRe = /  \/\/ 启动5321端口的代理服务[^\n]*\n  proxyServer = createProxyServer\(\);\n  const proxyBinding = await new Promise\(\(resolve, reject\) => \{\n    proxyServer\.once\('error', reject\);\n    proxyServer\.listen\(5321, '127\.0\.0\.1', \(\) => \{\n      proxyServer\.off\('error', reject\);\n      resolve\(proxyServer\.address\(\)\);\n    \}\);\n  \}\);\n  console\.log\(`Proxy server running on http:\/\/\$\{formatHostForUrl\(proxyBinding\.address\)\}:\$\{proxyBinding\.port\}`\);/
    const oldProxyRe = /  proxyServer = createProxyServer\(\);\n  const proxyBinding = await listenOnAllInterfaces\(proxyServer, 5321, \{\n    serviceName: 'proxy server'\n  \}\);\n  console\.log\(`Proxy server running on http:\/\/\$\{formatHostForUrl\(proxyBinding\.address\)\}:\$\{proxyBinding\.port\}`\);/
    const replacement = [
      '  // meow: 代理端口可配；0 = 关闭（TV/iOS 不需要，且 5321 写死会撞其它 danmu_api）',
      "  const configuredProxyPort = Number.parseInt(process.env.DANMU_API_PROXY_PORT ?? '', 10);",
      '  const proxyPort = Number.isNaN(configuredProxyPort) ? 5321 : configuredProxyPort;',
      '  if (proxyPort > 0) {',
      '    proxyServer = createProxyServer();',
      '    const proxyBinding = await new Promise((resolve, reject) => {',
      "      proxyServer.once('error', reject);",
      "      proxyServer.listen(proxyPort, process.env.DANMU_API_BIND || '127.0.0.1', () => {",
      "        proxyServer.off('error', reject);",
      '        resolve(proxyServer.address());',
      '      });',
      '    });',
      '    console.log(`Proxy server running on http://${formatHostForUrl(proxyBinding.address)}:${proxyBinding.port}`);',
      '  } else {',
      "    console.log('[Proxy] disabled by DANMU_API_PROXY_PORT=0');",
      '  }',
    ].join('\n')
    if (newProxyRe.test(text)) {
      text = text.replace(newProxyRe, replacement)
      changed = true
    } else if (oldProxyRe.test(text)) {
      text = text.replace(oldProxyRe, replacement)
      changed = true
    } else {
      fail('上游 server.js 结构变了：找不到代理服务监听段，请更新 danmu-payload-tool.mjs 的补丁')
    }
  }

  if (changed || text !== before) writeUtf8(file, text)
  return { file, changed }
}

function verifyPatched(dir, expectVersion = '') {
  const util = path.join(dir, 'danmu_api/utils/server-listen-util.js')
  const srv = path.join(dir, 'danmu_api/server.js')
  if (!fs.existsSync(util) || !fs.existsSync(srv)) fail('载荷结构不完整：缺 danmu_api/server.js 或 server-listen-util.js')
  const utilText = readUtf8Lf(util)
  const srvText = readUtf8Lf(srv)
  if (!utilText.includes('// meow: 显式 host') || !utilText.includes('if (options.host)')) {
    fail('server-listen-util.js 缺 DANMU_API_BIND/options.host 补丁')
  }
  if (!srvText.includes('DANMU_API_PROXY_PORT')) {
    fail('server.js 缺 DANMU_API_PROXY_PORT 补丁')
  }
  if (!/serviceName:\s*'main server'[\s\S]{0,120}?host:\s*process\.env\.DANMU_API_BIND/.test(srvText)) {
    fail('server.js 主服务缺 DANMU_API_BIND 补丁')
  }
  if (expectVersion) {
    const mf = path.join(dir, 'manifest.json')
    if (!fs.existsSync(mf)) fail(`缺少 manifest.json（应声明内置/在线载荷版本 ${expectVersion}）`)
    const got = String(readJson(mf).version || '').trim()
    if (got !== expectVersion) fail(`manifest.json version=${got || '(空)'}，期望 ${expectVersion}`)
  }
}

function cmdBuild(src, outDir) {
  const { tag, version, manifest } = readVersion()
  assertSourceTag(src, tag)
  for (const required of ['danmu_api/server.js', 'danmu_api/utils/server-listen-util.js', 'package.json']) {
    if (!fs.existsSync(path.join(src, required))) fail(`上游源码结构不对，缺 ${required}：${src}`)
  }
  if (!fs.existsSync(path.join(src, 'node_modules'))) fail(`缺少 node_modules，请先在 ${src} 执行 npm install --omit=dev`)
  fs.rmSync(outDir, { recursive: true, force: true })
  fs.mkdirSync(outDir, { recursive: true })
  copyTreeFiltered(src, outDir)
  patchListenUtil(outDir)
  patchServerJs(outDir)
  manifest.version = version
  writeUtf8(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
  verifyPatched(outDir, version)
  const files = []
  const walk = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, ent.name)
      if (ent.isDirectory()) walk(p)
      else files.push(p)
    }
  }
  walk(outDir)
  const bytes = files.reduce((sum, f) => sum + fs.statSync(f).size, 0)
  console.log(`[danmu-payload] 构建完成 ${version}（上游 ${tag}）：${(bytes / 1024 / 1024).toFixed(1)}MB / ${files.length} 个文件`)
  console.log(`[danmu-payload] 输出：${outDir}`)
}

function cmdPatch(dir, opts) {
  if (!fs.existsSync(dir)) fail(`载荷目录不存在：${dir}`)
  if (!opts.verify) {
    patchListenUtil(dir)
    patchServerJs(dir)
  }
  verifyPatched(dir, opts.expectVersion || '')
  console.log(`[danmu-payload] 补丁${opts.verify ? '自检' : ''} OK：${dir}`)
}

function main() {
  const [cmd, ...rest] = process.argv.slice(2)
  if (cmd === 'version') {
    const { tag, version } = readVersion()
    console.log(JSON.stringify({ tag, version }))
    return
  }
  if (cmd === 'build') {
    const [src, outDir] = rest
    if (!src || !outDir) fail('用法：danmu-payload-tool.mjs build <源码目录> <输出目录>')
    cmdBuild(path.resolve(src), path.resolve(outDir))
    return
  }
  if (cmd === 'patch') {
    const dir = rest[0]
    if (!dir) fail('用法：danmu-payload-tool.mjs patch <载荷目录> [--verify] [--expect-version v]')
    const opts = { verify: false, expectVersion: '' }
    for (let i = 1; i < rest.length; i++) {
      if (rest[i] === '--verify') opts.verify = true
      else if (rest[i] === '--expect-version') opts.expectVersion = rest[++i] || ''
    }
    cmdPatch(path.resolve(dir), opts)
    return
  }
  fail('未知子命令；可用：build / patch / version')
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}