import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(__dirname, '..', 'src')
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf8')

describe('沉浸刷剧预览自动播放与进度传递', () => {
  it('ShortPlayView 在沉浸流里复用 VideoPlayer 预览播放与滚动弹幕', () => {
    const sp = read('views/ShortPlayView.vue')
    const fp = read('utils/feedPreview.ts')
    expect(sp).toContain("import VideoPlayer from '@/components/player/VideoPlayer.vue'")
    expect(sp).toContain('loadFeedPreview(site, item, { withDanmaku: true })')
    expect(sp).toContain(':danmaku-url="activePreview.danmakuUrl"')
    expect(sp).toContain(':auto-play="true"')
    expect(sp).toContain(':muted-fallback="true"')
    expect(sp).toContain(':feed-mode="true"')
    expect(sp).toContain('@autoplay-muted="onAutoplayMuted(itemKey(item))"')
    expect(sp).toContain('@progress="onFeedProgress(itemKey(item), $event)"')
    expect(sp).toContain('@error="onPreviewError(itemKey(item))"')
    // 预览是尽力播放：需要专用解析器的线路回退海报，不复制 PlayView 的转码/换线
    expect(fp).toContain('fetchPlay(site, line.name, ep.url)')
    expect(fp).toContain('needsPreviewParse')
    expect(fp).toContain("throw new Error('需要进入播放页解析')")
    expect(fp).not.toContain('startTranscode')
    expect(fp).not.toContain('tryTranscode')
    // 原生渲染层没有 Web 视频句柄，直接回退海报
    expect(fp).toContain("if (isIosNativeLayer()) throw new Error('原生渲染层不走预览')")
  })

  it('预览点击携带当前进度进入播放页，且只消费一次', () => {
    const sp = read('views/ShortPlayView.vue')
    expect(sp).toContain('previewPlayer.value?.getTime?.()')
    expect(sp).toContain("start: start > 1 ? String(start) : undefined")
    const pv = read('views/PlayView.vue')
    expect(pv).toContain('const feedStartAt = ref(')
    expect(pv).toContain("label = '从沉浸预览继续'")
    expect(pv).toContain('feedStartAt.value = 0')
    // 预览进度必须晚于历史续播/跨端返回续播，确保优先级最高
    const retIdx = pv.lastIndexOf('target = ret.pos')
    const feedIdx = pv.indexOf('if (feedStartAt.value > 0)')
    expect(retIdx).toBeGreaterThan(-1)
    expect(feedIdx).toBeGreaterThan(retIdx)
    // csp_Bili 等跨源 DASH 也会重置 loadedmetadata 的 seek：预览进度必须走补 seek 守卫
    expect(pv).toContain('const guardSeek = isBiliPlay.value || usedFeedStart')
    expect(pv).toContain('if (!biliResumeGuard) return')
  })

  it('沉浸流胶囊支持鼠标拖拽/滚轮，声音开关常驻', () => {
    const sp = read('views/ShortPlayView.vue')
    expect(sp).toContain('@pointerdown="onChipPointerDown"')
    expect(sp).toContain('@pointermove="onChipPointerMove"')
    expect(sp).toContain('@wheel="onChipWheel"')
    expect(sp).toContain('@click="onChipClick(c.type_id, $event)"')
    expect(sp).toContain('data-feed-sound')
    expect(sp).toContain('toggleFeedMuted')
    expect(sp).toContain(':aria-label="activeMuted ? \'开启声音\' : \'静音\'"')
    const vp = read('components/player/VideoPlayer.vue')
    expect(vp).toContain("(e: 'mute-change', muted: boolean): void")
    expect(vp).toContain('toggleMute,')
    expect(vp).toContain('isMuted: () => muted.value')
  })

  it('沉浸式退出直接回首页，不沿多层历史逐级返回', () => {
    const sp = read('views/ShortPlayView.vue')
    expect(sp).toContain('function exitShortPlay()')
    expect(sp).toContain("router.replace({ name: 'home' })")
    expect(sp).not.toContain('@click="router.back()"')
    const app = read('App.vue')
    expect(app).toContain('// 沉浸刷剧：退出直接回首页，不能沿多层历史逐级 back')
    expect(app).toContain("if (route.name === 'shortPlay')")
    expect(app).toContain("router.replace({ name: 'home' })")
  })

  it('沉浸流支持鼠标拖拽/滚轮切作品，拖拽不会误触进入播放页', () => {
    const sp = read('views/ShortPlayView.vue')
    expect(sp).toContain('@pointerdown="onFeedPointerDown"')
    expect(sp).toContain('@pointermove="onFeedPointerMove"')
    expect(sp).toContain('@pointerup="onFeedPointerUp"')
    expect(sp).toContain('@wheel="onFeedWheel"')
    expect(sp).toContain('@click="onFeedTapClick($event, item)"')
    expect(sp).toContain('suppressFeedClickUntil')
    expect(sp).toContain('if (dy <= -48) stepFeed(1)')
    expect(sp).toContain("el.scrollTo({ top: idx * el.clientHeight, behavior: 'smooth' })")
    expect(sp).toContain('wheelLockUntil')
  })

  it('VideoPlayer feedMode 只保留画面+弹幕，屏蔽自动横屏/全屏/键盘与点击手势', () => {
    const vp = read('components/player/VideoPlayer.vue')
    expect(vp).toContain('feedMode?: boolean')
    expect(vp).toContain(':loop="feedMode"')
    expect(vp).toContain(".meow-feed-mode > :not(.meow-feed-stage)")
    expect(vp).toContain('if (props.feedMode) return \'object-contain\'')
    expect(vp).toContain('if (props.feedMode) return')
    expect(vp).toContain('if (!props.feedMode) void restoreFsIntent')
    expect(vp).toMatch(/async function tryLandscape\(\) \{\s*if \(isPortraitPlayback\.value\) return\s*if \(props\.feedMode\) return/)
    expect(vp).toMatch(/function onKey\(e: KeyboardEvent\) \{\s*if \(props\.feedMode\) return/)
  })
})