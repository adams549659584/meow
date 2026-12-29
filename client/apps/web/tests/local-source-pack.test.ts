import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// tests/ 在 client/apps/web/tests，仓库根要上四层
const REPO = join(__dirname, '..', '..', '..', '..')
const API_JAVA = readFileSync(
  join(REPO, 'server', 'host', 'src', 'shared', 'ApiServer.java'),
  'utf8',
)
const SETTINGS = readFileSync(join(__dirname, '..', 'src', 'views', 'SettingsView.vue'), 'utf8')
const API_TS = readFileSync(join(__dirname, '..', 'src', 'api', 'index.ts'), 'utf8')
const DRPY_HOST = readFileSync(join(REPO, 'server', 'drpy', 'host.js'), 'utf8')
const QUICKJS = readFileSync(
  join(
    REPO,
    'client',
    'apps',
    'tv',
    'app',
    'src',
    'main',
    'java',
    'com',
    'meow',
    'tv',
    'js',
    'QuickJsSpider.java',
  ),
  'utf8',
)
const PY_SERVICE = readFileSync(
  join(
    REPO,
    'client',
    'apps',
    'tv',
    'app',
    'src',
    'main',
    'java',
    'com',
    'meow',
    'tv',
    'runtime',
    'PythonService.java',
  ),
  'utf8',
)
const TV_BRIDGE = readFileSync(
  join(
    REPO,
    'client',
    'apps',
    'tv',
    'app',
    'src',
    'main',
    'java',
    'com',
    'meow',
    'tv',
    'TvBridge.java',
  ),
  'utf8',
)

describe('本地源包导入', () => {
  it('后端有本地包上传/解包端点并做了路径安全限制', () => {
    expect(API_JAVA).toContain('writeSingleScriptEntryConfig')
    expect(API_JAVA).toContain('sha256Hex(fileName, bytes)')
    expect(API_JAVA).toContain('单个 JS/PY 脚本')
    expect(SETTINGS).toContain('.js,.mjs,.py')
    expect(API_JAVA).toContain('"/api/config/local-pack".equals(path)')
    expect(API_JAVA).toContain('private static void handleLocalPackUpload')
    expect(API_JAVA).toContain('LOCAL_PACK_MAX_UPLOAD')
    expect(API_JAVA).toContain('压缩包包含越界路径')
    expect(API_JAVA).toContain('isLocalPackUrl')
    expect(API_JAVA).toContain('rewriteLocalPackRefs')
    expect(API_JAVA).toContain('clan://')
  })

  it('本地包导入仍复用现有预览/确认/备份流程，并支持多仓', () => {
    expect(API_JAVA).toContain('parseConfigDoc')
    expect(API_JAVA).toContain('scanLocalPackEntries')
    expect(API_JAVA).toContain('managed local pack file')
    expect(API_JAVA).toContain('本地源包不支持自动检查更新')
  })

  it('前端有本地包入口与入口选择，导入接口允许 file://', () => {
    expect(SETTINGS).toContain('type="file"')
    expect(SETTINGS).toContain('onLocalPackFile')
    expect(SETTINGS).toContain('pickLocalPack')
    expect(SETTINGS).toContain('chooseLocalPackEntry')
    expect(SETTINGS).toContain('friendlyConfigUrl')
    expect(SETTINGS).toContain('file:\\/\\/')
    expect(SETTINGS).toContain('data-local-pack-btn')
    expect(SETTINGS).toContain('data-local-pack-entries')
    expect(SETTINGS).toContain('data-cfg-confirm')
    expect(SETTINGS).toContain("focusTvSelector('[data-cfg-preview] [data-cfg-confirm]')")
    expect(SETTINGS).toContain('__meowTvFilePicked')
    expect(TV_BRIDGE).toContain('public void pickFile()')
    expect(TV_BRIDGE).toContain('REQ_PICK_FILE')
    expect(API_TS).toContain('export async function uploadLocalPack')
  })

  it('各端运行时能读取本地脚本', () => {
    expect(DRPY_HOST).toContain("api.startsWith('file://')")
    expect(DRPY_HOST).toContain('relative import only allowed inside a local source pack')
    expect(QUICKJS).toContain('url.startsWith("file://")')
    expect(PY_SERVICE).toContain('gateway/py-scripts')
  })
})