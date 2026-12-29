import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(__dirname, '..', 'src')
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf8')

describe('海报聚焦/悬停预览（B 站、红果）', () => {
  it('首页仅对 B 站/红果开启海报预览，复用统一预览取流', () => {
    const home = read('views/HomeView.vue')
    expect(home).toContain('const posterPreviewEnabled = computed(')
    expect(home).toContain('isHongguoKey(site.value) || isBiliSite.value')
    expect(home).toContain(':preview-enabled="posterPreviewEnabled"')

    const card = read('components/common/PosterCard.vue')
    expect(card).toContain('previewEnabled?: boolean')
    expect(card).toContain('schedulePosterPreview(props.site, props.item)')
    const fp = read('utils/feedPreview.ts')
    expect(fp).toContain('fetchDetail(site, vid)')
    expect(fp).toContain('fetchPlay(site, line.name, ep.url)')
    expect(fp).toContain('previewPlayableSrc(pr, rawUrl, site)')
    // 与沉浸刷剧一致：需要解析器的线路回退海报，不做转码/换线
    expect(fp).toContain('needsPreviewParse')
    expect(fp).toContain("throw new Error('需要进入播放页解析')")
    // 复用现有横竖判断，不按站点假定竖屏/横屏
    expect(fp).toContain('orientationFromSize(width, height)')
    expect(fp).toContain('hongguoOrientationFromPlayUrl')
  })

  it('海报内预览固定原始比例、静音、无交互节点，不拉伸/裁切/填充', () => {
    const card = read('components/common/PosterCard.vue')
    expect(card).toContain('data-poster-preview')
    expect(card).toContain('class="pointer-events-none absolute inset-0 overflow-hidden bg-black"')
    expect(card).toContain(':auto-play="true"')
    expect(card).toContain(':muted-fallback="true"')
    expect(card).toContain(':force-muted="true"')
    expect(card).toContain(':feed-mode="true"')
    expect(card).toContain('@error="onPreviewError"')
    expect(card).not.toContain('blur-xl')

    const vp = read('components/player/VideoPlayer.vue')
    expect(vp).toContain('forceMuted?: boolean')
    expect(vp).toContain('forceMuted: false')
    expect(vp).toContain('const muted = ref(props.forceMuted ? true : (getPrefs().muted ?? false))')
    expect(vp).toContain("if (props.forceMuted) {\n    v.volume = 1\n    v.muted = true\n    return\n  }")
    // feedMode 继续 object-contain（原比例居中），不受播放页画面缩放偏好影响
    expect(vp).toContain("if (props.feedMode) return 'object-contain'")
  })

  it('悬停与方向键聚焦共用同一预览状态，带延迟、取消和缓存', () => {
    const card = read('components/common/PosterCard.vue')
    expect(card).toContain('@pointerenter="onPointerEnter"')
    expect(card).toContain('@pointerleave="onPointerLeave"')
    expect(card).toContain('@focusin="onFocusIn"')
    expect(card).toContain('@focusout="onFocusOut"')
    expect(card).toContain("e.pointerType !== 'mouse'")
    expect(card).toContain("window.addEventListener('meow:tv-focus', onTvFocus)")
    expect(card).toContain("actionEl.value?.classList.contains('meow-tv-focus')")
    expect(card).toContain('cancelPosterPreviewKey')
    expect(card).toContain('markPosterPreviewError')

    const store = read('stores/posterPreview.ts')
    expect(store).toContain('export const POSTER_PREVIEW_DELAY_MS = 450')
    expect(store).toContain('const CACHE_LIMIT = 24')
    expect(store).toContain("loadFeedPreview(site, item, { withDanmaku: false })")
    expect(store).toContain('clearTimeout(timer)')
    expect(store).toContain('if (posterPreviewState.key === key) return')
    expect(store).toContain("posterPreviewState.status = 'loading'")
  })

  it('海报预览不加载弹幕，点击仍走原有卡片打开逻辑', () => {
    const card = read('components/common/PosterCard.vue')
    expect(card).not.toContain(':danmaku-url')
    expect(card).toContain('@click="open"')
    expect(card).toContain('@click.stop="open"')
    expect(card).toContain('v-show="!previewReady"')
  })
})