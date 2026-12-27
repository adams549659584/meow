/**
 * 弹幕载荷（danmu_api）独立成资产的门禁。
 *
 * <p>背景：载荷原来是打在 TV 壳 APK 的 assets 里的（10.9MB），danmu 一更新就得发整个壳；
 * 现在它与运行时模块分开：清单里 `danmu-payload`（platform=android）、设置页单独一块、
 * NodeService 优先用下载目录、assets 只做兼容兜底。
 *
 * <p>这里用源码断言锁住几个"改回去就会静默失效"的点：
 *  - 清单条目 id / 平台，丢了 TV 就永远装不上载荷；
 *  - 设置页的灰态（模块没装不许点）；
 *  - NodeService 的解析顺序（下载目录优先、assets 兜底）。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// 与 cursor-idle.test.ts 同款：从 tests/ 往上四级才是仓库根
const ROOT = join(__dirname, '..', '..', '..', '..')
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8')

describe('弹幕载荷独立资产', () => {
  it('清单里有 danmu-payload 条目（android 平台）', () => {
    const src = read('deploy/scripts/sync-packages.ps1')
    expect(src).toContain("danmu-payload")
    expect(src).toMatch(/New-Entry \$dmAsset \$pver @\('android'\)/)
  })

  it('载荷与 PC 插件同一个 zip（不重复 10MB）', () => {
    const src = read('deploy/scripts/sync-packages.ps1')
    // 载荷条目必须由 danmu-api 的资产派生，而不是另找文件
    expect(src).toMatch(/Find-Asset 'danmu-api-\*\.zip'/)
  })

  it('设置页有独立一块，且模块未安装时不可点并说明依赖的是 Node', () => {
    const src = read('client/apps/web/src/views/SettingsView.vue')
    expect(src).toContain('data-danmu-payload')
    expect(src).toMatch(/:disabled="!modState\.installed \|\| payBusy"/)
    expect(src).toContain('需先安装 Node 运行时')
    // 函数入口也要挡：更新中心/脚本绕过禁用按钮时不能白下 10MB 再失败
    expect(src).toContain('请先安装 Node 运行时')
  })

  it('更新中心有只读行并跳到运行时分区', () => {
    const src = read('client/apps/web/src/components/common/UpdateCenter.vue')
    expect(src).toContain('data-update-row="payload"')
    expect(src).toContain("scrollTo('[data-danmu-payload]')")
    // 没装 node 时先说依赖，不显示「未安装」误导用户以为能单独装
    expect(src).toContain('需先装 Node 运行时')
  })

  it('NodeService 先用下载目录、再回 assets', () => {
    const src = read(
      'client/apps/tv/app/src/main/java/com/meow/tv/runtime/NodeService.java',
    )
    const downloaded = src.indexOf('RuntimePayloadHost.currentDir')
    const assets = src.indexOf('unpackBundledDanmu()')
    expect(downloaded).toBeGreaterThan(-1)
    expect(assets).toBeGreaterThan(downloaded)
  })

  it('store 有载荷检查（未安装时直接返回，不发网络请求）', () => {
    const src = read('client/apps/web/src/stores/updateCenter.ts')
    expect(src).toContain('export async function checkPayload')
    expect(src).toMatch(/if \(!payloadInstalled\.value\)/)
  })

  it('payloadDownload 的返回值不是 JSON（"已开始下载"）也要能继续', () => {
    const src = read('client/apps/web/src/views/SettingsView.vue')
    // AppUpdater.start 成功/失败都返回人话；页面必须容错，否则整个下载流程中断
    // （2026-11-13 .77 实测：日志 ready 了但 payloadApply 从没被调用）
    expect(src).toContain('已开始下载')
    expect(src).toMatch(/try \{\s*const o = JSON\.parse\(rawStart\)/)
  })
})

describe('issue #31：danmu 载荷版本、内置版本、更新安装与 ICU', () => {
  it('版本跟随上游正式 tag，并与 manifest 对账', () => {
    const contract = JSON.parse(read('deploy/payloads/danmu.json')) as {
      upstreamTag?: string
    }
    const manifest = JSON.parse(
      read('server/plugin-manifests/danmu-api.manifest.json'),
    ) as { version?: string }
    expect(contract.upstreamTag).toMatch(/^v\d+\.\d+\.\d+$/)
    expect(manifest.version).toBe(String(contract.upstreamTag).replace(/^v/, ''))
    const tool = read('server/danmu-payload-tool.mjs')
    expect(tool).toContain('upstreamTag')
    expect(tool).toContain('assertSourceTag')
    expect(tool).toContain('DANMU_API_PROXY_PORT')
    expect(tool).toContain('DANMU_API_BIND')
  })

  it('CI 按 tag 克隆，不再 rolling main', () => {
    const plugins = read('.github/workflows/_plugins.yml')
    const mac = read('.github/workflows/_pc_macos.yml')
    expect(plugins).toContain('--branch $tag')
    expect(plugins).not.toContain('git clone --depth 1 https://github.com/huangxd-/danmu_api.git')
    expect(mac).toContain('--branch "$TAG"')
    expect(mac).not.toContain('git clone --depth 1 https://github.com/huangxd-/danmu_api.git')
  })

  it('内置载荷声明版本，TV 桥把它当已安装并暴露随包/下载来源', () => {
    const host = read(
      'client/apps/tv/app/src/main/java/com/meow/tv/runtime/RuntimePayloadHost.java',
    )
    const bridge = read('client/apps/tv/app/src/main/java/com/meow/tv/TvBridge.java')
    expect(host).toContain('bundledDanmuVersion')
    expect(host).toContain('resetToBundled')
    expect(bridge).toContain('bundledDanmuVersion')
    expect(bridge).toContain('payloadReset')
    expect(bridge).toContain('o.put("source", dir != null ? "payload" : (bundled.isEmpty() ? "" : "apk"))')
    const store = read('client/apps/web/src/stores/updateCenter.ts')
    expect(store).toContain('payloadBundled')
    expect(store).toContain('payloadSource')
    // 升级 APK 后必须按 assets 里的版本刷新旧解压目录，不能只靠 .done 幂等跳过
    const nodeService = read(
      'client/apps/tv/app/src/main/java/com/meow/tv/runtime/NodeService.java',
    )
    expect(nodeService).toContain('payload = unpackBundledDanmu();')
    expect(nodeService).toContain('bundledDanmuVersion')
    expect(nodeService).toContain('.bundled-version')
  })

  it('设置页显示随包/下载版本，支持回滚与恢复内置', () => {
    const settings = read('client/apps/web/src/views/SettingsView.vue')
    expect(settings).toContain('（随包内置）')
    expect(settings).toContain("payloadRollback('danmu-payload')")
    expect(settings).toContain("payloadReset('danmu-payload')")
    expect(settings).toContain('恢复内置 v{{ payloadBundled }}')
  })

  it('TV 与 iOS 的 node 入口都带无 ICU TextDecoder 兜底', () => {
    const tvEntry = read('client/apps/tv/app/src/main/assets/meow-entry.cjs')
    const iosBridge = read('client/apps/ios/Meow/NodeBridge.swift')
    expect(tvEntry).toContain('__meowTextDecoderShim')
    expect(tvEntry).toContain('ERR_NO_ICU')
    expect(iosBridge).toContain('__meowTextDecoderShim')
    expect(iosBridge).toContain('ERR_NO_ICU')
  })

  it('iOS 准备脚本从本次产物或 packages.json 解析当前版本，不再写死 1.0.0', () => {
    const script = read('client/apps/ios/scripts/prepare-danmu-payload.sh')
    expect(script).toContain('danmu-payload-tool.mjs')
    expect(script).toContain('packages.json')
    expect(script).toContain('danmu-artifact')
    expect(script).not.toContain('VERSION="${DANMU_PAYLOAD_VERSION:-1.0.0}"')
  })
})
