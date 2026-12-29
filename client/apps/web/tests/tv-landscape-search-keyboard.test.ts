import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SEARCH = readFileSync(join(__dirname, '..', 'src', 'views', 'SearchView.vue'), 'utf8')
const KEYBOARD = readFileSync(
  join(__dirname, '..', 'src', 'components', 'common', 'TvSearchKeyboard.vue'),
  'utf8',
)
const REPO = join(__dirname, '..', '..', '..', '..')
const TV_JAVA = join(REPO, 'client', 'apps', 'tv', 'app', 'src', 'main', 'java', 'com', 'meow', 'tv')
const REMOTE_SERVER = readFileSync(join(TV_JAVA, 'RemoteInputServer.java'), 'utf8')
const TV_BRIDGE = readFileSync(join(TV_JAVA, 'TvBridge.java'), 'utf8')
const MANIFEST = readFileSync(
  join(REPO, 'client', 'apps', 'tv', 'app', 'src', 'main', 'AndroidManifest.xml'),
  'utf8',
)

describe('TV 横屏搜索页面键盘', () => {
  it('只在 TV 横屏渲染，方向判据与播放页返回键同源且不受旋转/指针影响', () => {
    expect(SEARCH).toContain('showPlayerBackButton(isTvShell(), false, isBigScreenLandscape())')
    expect(SEARCH).toContain('<TvSearchKeyboard')
    expect(SEARCH).toContain('v-if="tvLandscape && tvKeyboardOpen"')
    expect(SEARCH).toContain("window.addEventListener('resize', syncTvLandscape")
    expect(SEARCH).toContain("window.addEventListener('orientationchange', syncTvLandscape")
    expect(SEARCH).toContain("window.removeEventListener('resize', syncTvLandscape")
    expect(SEARCH).toContain("window.removeEventListener('orientationchange', syncTvLandscape")
  })

  it('TV 横屏用页面键盘输入，仍可切回系统输入法；竖屏 TV 保留原生输入分支', () => {
    expect(SEARCH).toContain('function openSystemIme()')
    expect(SEARCH).toContain('beginInlineInput(el)')
    expect(SEARCH).toContain('if (tvLandscape.value)')
    expect(SEARCH).toContain('@system="openSystemIme"')
    expect(KEYBOARD).toContain("act: 'system'")
    expect(KEYBOARD).toContain('系统输入')
    expect(KEYBOARD).toContain('focusFirst')
  })

  it('键盘键位覆盖字母、数字、候选字与搜索/收起，返回先收键盘', () => {
    expect(KEYBOARD).toContain("charKeys('qwertyuiop')")
    expect(KEYBOARD).toContain("charKeys('1234567890')")
    expect(KEYBOARD).toContain('getPinyinCandidates')
    expect(KEYBOARD).toContain('@click="pick(c)"')
    expect(SEARCH).toContain('if (tvLandscape.value && tvKeyboardOpen.value)')
    expect(SEARCH).toContain('closeTvKeyboard()')
  })

  it('对齐 Fongmi：光标左右移动、手机扫码输入、条件语音、注音切换', () => {
    expect(KEYBOARD).toContain('function moveCursor')
    expect(KEYBOARD).toContain('cursor.value')
    expect(KEYBOARD).toContain("emit('remote')")
    expect(KEYBOARD).toContain("emit('speech')")
    expect(KEYBOARD).toContain('v-if="speechAvailable"')
    expect(KEYBOARD).toContain('toggleZhuyin')
    expect(KEYBOARD).toContain('ZHUYIN_ROWS')
    expect(SEARCH).toContain('openRemoteInput')
    expect(SEARCH).toContain('__meowTvRemoteInput')
    expect(SEARCH).toContain('tvRemoteInputStart')
    expect(SEARCH).toContain('qrSvg(remoteUrl')
    expect(SEARCH).toContain('speechAvailable')
    expect(SEARCH).toContain('__meowTvSpeechResult')
    expect(SEARCH).toContain('if (remoteOpen.value)')
  })

  it('原生桥：手机扫码临时服务带令牌、语音无接收端时隐藏', () => {
    expect(REMOTE_SERVER).toContain('9353 + i')
    expect(REMOTE_SERVER).toContain('tokenOk(path, header, form)')
    expect(REMOTE_SERVER).toContain('/input')
    expect(TV_BRIDGE).toContain('remoteInputStart()')
    expect(TV_BRIDGE).toContain('remoteInputStop()')
    expect(TV_BRIDGE).toContain('__meowTvRemoteInput')
    expect(TV_BRIDGE).toContain('speechAvailable()')
    expect(TV_BRIDGE).toContain('SpeechRecognizer.isRecognitionAvailable(activity)')
    expect(TV_BRIDGE).toContain('RecognizerIntent.ACTION_RECOGNIZE_SPEECH')
    expect(TV_BRIDGE).toContain('__meowTvSpeechResult')
    expect(MANIFEST).toContain('android.permission.RECORD_AUDIO')
    expect(MANIFEST).toContain('android.speech.RecognitionService')
  })
})