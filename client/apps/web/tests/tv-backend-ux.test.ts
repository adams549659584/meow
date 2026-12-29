import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { backendErrorText } from '@/utils/backendError'

const ROOT = join(__dirname, '..', '..', '..', '..')
const read = (...p: string[]) => readFileSync(join(ROOT, ...p), 'utf8')

describe('TV 后端初态与离线卡优化', () => {
  it('32 位默认隔离时与 64 位同等允许本机网关启动', () => {
    const bridge = read('client', 'apps', 'tv', 'app', 'src', 'main', 'java', 'com', 'meow', 'tv', 'TvBridge.java')
    expect(bridge).toContain('private static boolean localGatewayAllowed()')
    expect(bridge).toContain('android.os.Process.is64Bit() || GatewayServer.isolateMode()')
    expect(bridge).not.toContain('本机执行在当前设备不可用')
    expect(bridge).toContain('当前 32 位设备未开启进程隔离，无法启用本机执行')
  })

  it('TV 远端回环非 9978 主按钮改用本机执行，不写额外解释文案', () => {
    const card = read('client', 'apps', 'web', 'src', 'components', 'common', 'BackendOfflineCard.vue')
    expect(card).toContain('tvRemoteLoopback')
    expect(card).toContain("action: 'enable', label: '改用本机执行'")
    expect(card).toContain('isTvLocalGatewayUrl')
    expect(card).not.toContain('127.0.0.1 指电视自己')
  })

  it('none 卡片文案与按钮名一致，并给出下一步', () => {
    const withNative = backendErrorText({
      provider: 'none',
      shell: 'tv',
      base: '',
      nativeMessage: '端口 9978 被占用或网关进程启动失败',
    })
    expect(withNative).toContain('本机网关未启动（端口 9978 被占用或网关进程启动失败）')
    expect(withNative).toContain('点「启动本机执行」重试')
    expect(withNative).toContain('连接')

    const plain = backendErrorText({ provider: 'none', shell: 'tv', base: '' })
    expect(plain).toContain('点「启动本机执行」开始')
    expect(plain).not.toContain('点「启用本机执行」')
  })

  it('PC 插件离线卡保留连接设置入口', () => {
    const card = read('client', 'apps', 'web', 'src', 'components', 'common', 'BackendOfflineCard.vue')
    expect(card).toContain("if (store.provider === 'desktop-plugin') return { action: 'settings-conn', label: '连接设置' }")
  })

  it('TV 连接页提示引导到本机执行/局域网发现，不教用户手填网关地址', () => {
    const settings = read('client', 'apps', 'web', 'src', 'views', 'SettingsView.vue')
    expect(settings).toContain('直接到下方「本机执行」点「启用本机执行」')
    expect(settings).not.toContain('可把下方「本机执行」的本机网关地址填到上面并保存重连')
  })
})