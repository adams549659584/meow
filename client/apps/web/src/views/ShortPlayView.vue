<script setup lang="ts">
/**
 * 竖屏短剧沉浸式刷剧入口。
 *
 * <p>推荐流阶段：上下滑切换作品卡片，当前作品尽量自动播放第一集并叠加滚动弹幕；
 * 预览解析失败/需要专用解析器时回退海报，不阻塞滑动。点击画面进入现有 PlayView
 * （带 `short=1` 和当前预览进度），完整播放/转码/换线仍由 PlayView 负责。
 *
 * <p>只在手机/平板/窄桌面窗口开放；TV 大屏仍走详情页 + 遥控器。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import VideoPlayer from '@/components/player/VideoPlayer.vue'
import {
  apiBase,
  fetchCategory,
  fetchDetail,
  fetchHome,
  fetchPlay,
  parsePlayLines,
  proxyDanmaku,
  proxyDanmakuByUrl,
  proxyImage,
  proxyStream,
} from '@/api'
import type { HomeClass, PlayResult, VodItem } from '@/api/types'
import { resolveDirectDanmakuTarget } from '@/utils/hongguoDanmaku'
import { isIosNativeLayer } from '@/api/nativeBridge'
import { formOf } from '@/compat/deviceProfile'
import { isDesktopShell, isIosShell } from '@/compat/shell'
import { getLinePref } from '@/stores/linePref'
import { sortLinesByHealth } from '@/stores/lineHealth'
import { getPrefs } from '@/stores/prefs'
import { pickVodName } from '@/utils/introText'

const route = useRoute()
const router = useRouter()
const site = String(route.params.site || '')
const desktopShell = isDesktopShell()

const classes = ref<HomeClass[]>([])
const activeTid = ref('')
const items = ref<VodItem[]>([])
const loading = ref(true)
const loadingMore = ref(false)
const error = ref('')
const page = ref(1)
const pagecount = ref(1)
const openingId = ref('')
const toast = ref('')
let toastTimer: number | undefined

type PreviewInfo = {
  src: string
  format: string
  danmakuUrl: string
}
type PreviewEntry =
  | { status: 'loading' }
  | { status: 'ready'; info: PreviewInfo }
  | { status: 'error' }

interface FeedPlayerHandle {
  getTime?: () => number
  unmute?: () => void
  pauseSilent?: () => void
  toggleMute?: () => void
  isMuted?: () => boolean
}

const previews = reactive<Record<string, PreviewEntry>>({})
const activeIndex = ref(0)
const activeProgress = ref(0)
const activeMuted = ref(getPrefs().muted ?? false)
const feedEl = ref<HTMLElement | null>(null)
const chipStripEl = ref<HTMLElement | null>(null)
const previewPlayer = ref<FeedPlayerHandle | null>(null)
let scrollSettleTimer: number | undefined
let prefetchTimer: number | undefined
const chipDrag = {
  active: false,
  pointerId: -1,
  startX: 0,
  startLeft: 0,
  moved: false,
  suppressClickUntil: 0,
}
const feedDrag = {
  active: false,
  pointerId: -1,
  startX: 0,
  startY: 0,
  moved: false,
}
let suppressFeedClickUntil = 0
let wheelAccum = 0
let wheelLockUntil = 0

function itemKey(item: VodItem): string {
  return `${site}:${String(item.vod_id || item.vod_name || '')}`
}

const activeKey = computed(() => {
  const item = items.value[activeIndex.value]
  return item ? itemKey(item) : ''
})
const activePreview = computed<PreviewInfo | null>(() => {
  const entry = activeKey.value ? previews[activeKey.value] : undefined
  return entry?.status === 'ready' ? entry.info : null
})
const activePreviewLoading = computed(() => {
  const entry = activeKey.value ? previews[activeKey.value] : undefined
  return entry?.status === 'loading'
})
const activePreviewFailed = computed(() => {
  const entry = activeKey.value ? previews[activeKey.value] : undefined
  return entry?.status === 'error'
})

function showToast(text: string) {
  toast.value = text
  if (toastTimer) window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => (toast.value = ''), 2200)
}

function pickClass(cs: HomeClass[]): HomeClass | undefined {
  const real = cs.filter((c) => c.type_id !== '__bili_account__' && c.type_id !== '__bili_messages__' && c.type_id !== '')
  return (
    real.find((c) => /短剧|推荐|热播|热门|榜单|最新/.test(c.type_name)) ||
    real[0] ||
    cs[0]
  )
}

function playUrlOf(pr: PlayResult): string {
  const raw = pr?.url
  if (typeof raw === 'string') return raw
  if (Array.isArray(raw)) return raw.find((x) => typeof x === 'string' && /^https?:/i.test(x)) || ''
  return ''
}

function needsPreviewParse(pr: PlayResult, raw: string): boolean {
  if (pr.parse === 1) return true
  if (!raw) return true
  if (raw.startsWith('/api/')) return false
  return !/^https?:/i.test(raw)
}

/**
 * 预览播放地址：与 PlayView.playableSrc 的在线播放分支保持一致。
 * 只做地址归一/代理，不做转码与换线；失败由上层回退海报。
 */
function previewPlayableSrc(pr: PlayResult, raw: string): string {
  if (!raw) return ''
  const base = apiBase().replace(/\/+$/, '') || window.location.origin
  if (raw.startsWith('/proxy?')) return base + raw
  if (/^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/proxy\?/i.test(raw)) {
    return base + raw.slice(raw.indexOf('/proxy?'))
  }
  if (raw.startsWith('/api/')) return `${base}${raw}`
  const apiRoot = apiBase().replace(/\/+$/, '')
  if (apiRoot && raw.startsWith(apiRoot + '/api/')) return raw
  if (!/^https?:/i.test(raw)) return ''
  // iOS 媒体不走 JVM 代理（见 PlayView.playableSrc 注释），无 header 时直连。
  if (isIosShell() && !String(pr.header || '').trim()) return raw
  return proxyStream(raw, pr.header, { site })
}

function buildPreviewDanmakuUrl(
  pr: PlayResult,
  name: string,
  episode: string,
  year: string,
): string {
  const direct = resolveDirectDanmakuTarget(pr, window.location.href)
  if (direct) {
    return proxyDanmakuByUrl(direct.url, {
      via: 'spider',
      header: direct.header,
      fallback: name ? { name, episode, year: year || undefined } : undefined,
    })
  }
  if (!name) return ''
  return proxyDanmaku(name, episode, { year: year || undefined })
}

async function loadPreview(item: VodItem, key: string) {
  previews[key] = { status: 'loading' }
  try {
    // iOS 端内原生渲染模式下 VideoPlayer 只当控制层，不加载 Web 视频；
    // 预览层没有原生画面句柄，直接回退海报，点击仍可进完整播放页。
    if (isIosNativeLayer()) throw new Error('原生渲染层不走预览')
    const vid = String(item.vod_id || '')
    if (!site || !vid) throw new Error('缺少条目')
    const r = await fetchDetail(site, vid)
    const v = r.list?.[0]
    if (!v) throw new Error('详情为空')
    const lines = sortLinesByHealth(
      site,
      parsePlayLines(v.vod_play_from || '', v.vod_play_url || ''),
    )
    if (!lines.length) throw new Error('没有可播线路')
    const want = getLinePref(site, vid)
    const line = lines.find((l) => l.name === want) || lines[0]
    const ep = line?.episodes?.[0]
    if (!line || !ep) throw new Error('没有可播剧集')
    const pr = await fetchPlay(site, line.name, ep.url)
    const rawUrl = playUrlOf(pr)
    // 尽力播放：需要解析器的线路不在预览层做解析，回退海报交给完整播放页。
    if (!pr || needsPreviewParse(pr, rawUrl)) throw new Error('需要进入播放页解析')
    const src = previewPlayableSrc(pr, rawUrl)
    if (!src) throw new Error('没有可用预览地址')
    const name = pickVodName(v.vod_name || item.vod_name || '')
    const year = String(v.vod_year || item.vod_year || '')
    previews[key] = {
      status: 'ready',
      info: {
        src,
        format: String(pr.format || ''),
        danmakuUrl: buildPreviewDanmakuUrl(pr, name, ep.name || '1', year),
      },
    }
  } catch {
    previews[key] = { status: 'error' }
  }
}

function ensurePreview(item: VodItem | undefined) {
  if (!item) return
  const key = itemKey(item)
  const cur = previews[key]
  if (cur?.status === 'loading' || cur?.status === 'ready' || cur?.status === 'error') return
  void loadPreview(item, key)
}

function schedulePrefetch(idx: number) {
  if (prefetchTimer) window.clearTimeout(prefetchTimer)
  prefetchTimer = window.setTimeout(() => {
    if (activeIndex.value !== idx) return
    const next = items.value[idx + 1]
    if (next && !previews[itemKey(next)]) ensurePreview(next)
  }, 450)
}

function setActive(idx: number) {
  if (idx < 0 || idx >= items.value.length) return
  if (idx === activeIndex.value && activeKey.value) return
  activeIndex.value = idx
  activeProgress.value = 0
  activeMuted.value = getPrefs().muted ?? false
  const item = items.value[idx]
  ensurePreview(item)
  schedulePrefetch(idx)
}

function setPreviewPlayer(el: unknown) {
  previewPlayer.value = (el as FeedPlayerHandle | null) || null
}

function onFeedProgress(key: string, p: { pos: number }) {
  // 切作品时旧播放器卸载可能补发一次 final progress，不能用它污染新作品的进度。
  if (key !== activeKey.value) return
  if (Number.isFinite(p.pos)) activeProgress.value = Math.max(0, p.pos)
}

function onAutoplayMuted(key: string) {
  if (key === activeKey.value) activeMuted.value = true
}

function onFeedMuteChange(key: string, muted: boolean) {
  if (key === activeKey.value) activeMuted.value = muted
}

function onFeedLoaded(key: string) {
  if (key !== activeKey.value) return
  const actual = previewPlayer.value?.isMuted?.()
  if (typeof actual === 'boolean') activeMuted.value = actual
}

function toggleFeedMuted() {
  const p = previewPlayer.value
  if (!p?.toggleMute) {
    activeMuted.value = !activeMuted.value
    return
  }
  p.toggleMute()
  const actual = p.isMuted?.()
  activeMuted.value = typeof actual === 'boolean' ? actual : !activeMuted.value
}

function onPreviewError(key: string) {
  if (!key) return
  previews[key] = { status: 'error' }
  if (key === activeKey.value) activeMuted.value = false
}

async function loadPage(tid: string, pg: number, append: boolean) {
  if (!site || !tid) return
  if (append) loadingMore.value = true
  else loading.value = true
  error.value = ''
  try {
    const r = await fetchCategory(site, tid, pg)
    const got = r.list || []
    if (append) {
      const seen = new Set(items.value.map((x) => String(x.vod_id)))
      items.value = [...items.value, ...got.filter((x) => !seen.has(String(x.vod_id)))]
    } else {
      items.value = got
      activeIndex.value = 0
      activeProgress.value = 0
      activeMuted.value = getPrefs().muted ?? false
      void nextTick(() => feedEl.value?.scrollTo({ top: 0 }))
      ensurePreview(items.value[0])
      schedulePrefetch(0)
    }
    page.value = Number(r.page) || pg
    pagecount.value = Number(r.pagecount) || pg
  } catch (e) {
    if (!append) error.value = e instanceof Error ? e.message : String(e)
  } finally {
    loading.value = false
    loadingMore.value = false
  }
}

async function boot() {
  if (formOf() === 'tv-large') {
    error.value = '电视大屏请从详情页选择剧集播放'
    loading.value = false
    return
  }
  if (!site) {
    error.value = '缺少站点参数'
    loading.value = false
    return
  }
  try {
    const h = await fetchHome(site)
    classes.value = (h.class || []).filter((c) => c.type_id !== '__bili_account__' && c.type_id !== '__bili_messages__')
    const first = pickClass(classes.value)
    if (!first) {
      error.value = '当前源没有可展示的分类'
      loading.value = false
      return
    }
    activeTid.value = first.type_id
    await loadPage(activeTid.value, 1, false)
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
    loading.value = false
  }
}

async function switchClass(tid: string) {
  if (tid === activeTid.value && items.value.length) return
  activeTid.value = tid
  page.value = 1
  pagecount.value = 1
  items.value = []
  activeIndex.value = 0
  activeProgress.value = 0
  activeMuted.value = getPrefs().muted ?? false
  await loadPage(tid, 1, false)
}

function onChipPointerDown(e: PointerEvent) {
  // 触屏用系统原生横滑；鼠标拖动单独补一套，否则 PC 上胶囊溢出后够不到末尾。
  if (e.pointerType !== 'mouse' || e.button !== 0) return
  const el = chipStripEl.value
  if (!el || el.scrollWidth <= el.clientWidth) return
  chipDrag.active = true
  chipDrag.pointerId = e.pointerId
  chipDrag.startX = e.clientX
  chipDrag.startLeft = el.scrollLeft
  chipDrag.moved = false
  try {
    el.setPointerCapture?.(e.pointerId)
  } catch {
    /* 老内核忽略 */
  }
}

function onChipPointerMove(e: PointerEvent) {
  if (!chipDrag.active || e.pointerId !== chipDrag.pointerId) return
  const dx = e.clientX - chipDrag.startX
  if (!chipDrag.moved && Math.abs(dx) > 5) chipDrag.moved = true
  if (!chipDrag.moved) return
  e.preventDefault()
  const el = chipStripEl.value
  if (el) el.scrollLeft = chipDrag.startLeft - dx
}

function endChipDrag(e: PointerEvent) {
  if (!chipDrag.active || e.pointerId !== chipDrag.pointerId) return
  try {
    chipStripEl.value?.releasePointerCapture?.(chipDrag.pointerId)
  } catch {
    /* 忽略 */
  }
  if (chipDrag.moved) chipDrag.suppressClickUntil = Date.now() + 250
  chipDrag.active = false
}

function onChipClick(tid: string, e: MouseEvent) {
  if (Date.now() < chipDrag.suppressClickUntil) {
    e.preventDefault()
    e.stopPropagation()
    return
  }
  void switchClass(tid)
}

function onChipWheel(e: WheelEvent) {
  const el = chipStripEl.value
  if (!el || el.scrollWidth <= el.clientWidth) return
  const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
  if (!delta) return
  e.preventDefault()
  el.scrollLeft += delta
}

function stepFeed(dir: -1 | 1) {
  const idx = Math.max(0, Math.min(items.value.length - 1, activeIndex.value + dir))
  if (idx === activeIndex.value) return
  const el = feedEl.value
  if (el) el.scrollTo({ top: idx * el.clientHeight, behavior: 'smooth' })
  setActive(idx)
}

function isFeedControl(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    !!target.closest('button[data-feed-sound],button[data-feed-play]')
  )
}

function onFeedPointerDown(e: PointerEvent) {
  // 触屏走原生滚动；这里只给 PC 鼠标补「按住上下拖 = 切作品」，
  // 避免全局点击层把鼠标拖拽误当点击进入播放页。
  if (e.pointerType !== 'mouse' || e.button !== 0) return
  if (isFeedControl(e.target)) return
  feedDrag.active = true
  feedDrag.pointerId = e.pointerId
  feedDrag.startX = e.clientX
  feedDrag.startY = e.clientY
  feedDrag.moved = false
}

function onFeedPointerMove(e: PointerEvent) {
  if (!feedDrag.active || e.pointerId !== feedDrag.pointerId) return
  const dx = e.clientX - feedDrag.startX
  const dy = e.clientY - feedDrag.startY
  if (!feedDrag.moved && Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx) * 1.2) {
    feedDrag.moved = true
    suppressFeedClickUntil = Date.now() + 350
    try {
      feedEl.value?.setPointerCapture?.(e.pointerId)
    } catch {
      /* 忽略 */
    }
  }
  if (feedDrag.moved) {
    e.preventDefault()
    suppressFeedClickUntil = Date.now() + 350
  }
}

function endFeedPointer(e: PointerEvent, allowStep: boolean) {
  if (!feedDrag.active || e.pointerId !== feedDrag.pointerId) return
  try {
    feedEl.value?.releasePointerCapture?.(feedDrag.pointerId)
  } catch {
    /* 忽略 */
  }
  const moved = feedDrag.moved
  feedDrag.active = false
  feedDrag.moved = false
  if (!moved) return
  suppressFeedClickUntil = Date.now() + 350
  if (!allowStep) return
  const dy = e.clientY - feedDrag.startY
  if (dy <= -48) stepFeed(1)
  else if (dy >= 48) stepFeed(-1)
}

function onFeedPointerUp(e: PointerEvent) {
  endFeedPointer(e, true)
}

function onFeedPointerCancel(e: PointerEvent) {
  endFeedPointer(e, false)
}

function onFeedWheel(e: WheelEvent) {
  if (loading.value || !items.value.length) return
  if (Math.abs(e.deltaY) < Math.abs(e.deltaX)) return
  e.preventDefault()
  const now = Date.now()
  if (now < wheelLockUntil) return
  wheelAccum += e.deltaY
  if (Math.abs(wheelAccum) < 80) return
  const dir: -1 | 1 = wheelAccum > 0 ? 1 : -1
  wheelAccum = 0
  wheelLockUntil = now + 650
  stepFeed(dir)
}

function onFeedTapClick(e: MouseEvent, item: VodItem) {
  if (Date.now() < suppressFeedClickUntil) {
    e.preventDefault()
    e.stopPropagation()
    return
  }
  openActive(item)
}

function onFeedScroll(e: Event) {
  const el = e.currentTarget as HTMLElement
  if (!loading.value && items.value.length && el.clientHeight > 0) {
    const top = el.scrollTop
    const h = el.clientHeight
    if (scrollSettleTimer) window.clearTimeout(scrollSettleTimer)
    scrollSettleTimer = window.setTimeout(() => {
      const idx = Math.min(items.value.length - 1, Math.max(0, Math.round(top / h)))
      if (idx !== activeIndex.value) setActive(idx)
    }, 120)
  }
  if (loadingMore.value || loading.value) return
  if (page.value >= pagecount.value) return
  if (el.scrollTop + el.clientHeight >= el.scrollHeight - el.clientHeight * 0.8) {
    void loadPage(activeTid.value, page.value + 1, true)
  }
}

function openActive(item: VodItem) {
  if (openingId.value) return
  const live = previewPlayer.value?.getTime?.()
  const start = typeof live === 'number' && Number.isFinite(live) && live > 1
    ? live
    : activeProgress.value
  void openWork(item, start)
}

async function openWork(item: VodItem, startSec = 0) {
  if (openingId.value) return
  const vid = String(item.vod_id || '')
  if (!vid) return
  openingId.value = vid
  try {
    const r = await fetchDetail(site, vid)
    const v = r.list?.[0]
    if (!v) throw new Error('详情为空')
    const lines = sortLinesByHealth(site, parsePlayLines(v.vod_play_from || '', v.vod_play_url || ''))
    if (!lines.length) throw new Error('这个条目没有可播线路')
    const want = getLinePref(site, vid)
    const line = lines.find((l) => l.name === want) || lines[0]
    const ep = line?.episodes?.[0]
    if (!line || !ep) throw new Error('没有可播剧集')
    const start = Math.floor(Number(startSec) || 0)
    await router.push({
      name: 'play',
      params: { site },
      query: {
        short: '1',
        flag: line.name,
        id: ep.url,
        name: pickVodName(v.vod_name || item.vod_name || ''),
        ep: ep.name,
        vod: vid,
        start: start > 1 ? String(start) : undefined,
        year: v.vod_year || item.vod_year || undefined,
        pic: v.vod_pic || item.vod_pic || undefined,
        list: JSON.stringify(line.episodes),
      },
    })
  } catch (e) {
    showToast(e instanceof Error ? e.message : String(e))
  } finally {
    openingId.value = ''
  }
}

/**
 * 退出沉浸刷剧：直接替换回首页，不走 router.back()。
 * 多层历史（首页 → 沉浸 → 播放页 → 详情等）下逐级 back 会让用户点多次退出。
 */
function exitShortPlay() {
  previewPlayer.value?.pauseSilent?.()
  void router.replace({ name: 'home' })
}

const subtitle = computed(() => {
  const c = classes.value.find((x) => x.type_id === activeTid.value)
  return c?.type_name || '短剧'
})

onMounted(() => {
  void boot()
})

onBeforeUnmount(() => {
  if (toastTimer) window.clearTimeout(toastTimer)
  if (scrollSettleTimer) window.clearTimeout(scrollSettleTimer)
  if (prefetchTimer) window.clearTimeout(prefetchTimer)
  previewPlayer.value?.pauseSilent?.()
})
</script>

<template>
  <div class="fixed inset-0 z-50 flex flex-col bg-black text-white">
    <div
      class="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center justify-between gap-2 bg-gradient-to-b from-black/80 to-transparent pb-8 pt-[calc(env(safe-area-inset-top)+0.75rem)]"
      :class="desktopShell ? 'pl-28 pr-4' : 'px-4'"
    >
      <button
        class="pointer-events-auto flex h-9 shrink-0 items-center gap-1 rounded-full bg-black/50 px-3 text-sm text-white backdrop-blur"
        aria-label="退出沉浸刷剧"
        @click="exitShortPlay"
      >
        <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="m15 18-6-6 6-6" />
        </svg>
        退出
      </button>
      <div
        ref="chipStripEl"
        class="pointer-events-auto flex min-w-0 max-w-[60%] cursor-grab select-none gap-1.5 overflow-x-auto no-scrollbar active:cursor-grabbing"
        @wheel="onChipWheel"
        @pointerdown="onChipPointerDown"
        @pointermove="onChipPointerMove"
        @pointerup="endChipDrag"
        @pointercancel="endChipDrag"
      >
        <button
          v-for="c in classes.slice(0, 8)"
          :key="c.type_id"
          class="shrink-0 rounded-full px-2.5 py-1 text-[11px] transition"
          :class="c.type_id === activeTid ? 'bg-white text-black' : 'bg-black/45 text-white/85'"
          @click="onChipClick(c.type_id, $event)"
        >{{ c.type_name }}</button>
      </div>
    </div>

    <div
      v-if="loading"
      class="grid flex-1 place-items-center text-sm text-white/70"
    >正在加载{{ subtitle }}…</div>
    <div v-else-if="error" class="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
      <p class="text-sm text-white/80">{{ error }}</p>
      <button class="rounded-full bg-white px-4 py-1.5 text-sm text-black" @click="boot">重试</button>
    </div>
    <div
      v-else-if="!items.length"
      class="grid flex-1 place-items-center px-6 text-center text-sm text-white/70"
    >这个分类下暂时没有内容</div>
    <div
      v-else
      ref="feedEl"
      class="feed-scroll h-full snap-y snap-mandatory overflow-y-auto overscroll-contain"
      @scroll.passive="onFeedScroll"
      @wheel="onFeedWheel"
      @pointerdown="onFeedPointerDown"
      @pointermove="onFeedPointerMove"
      @pointerup="onFeedPointerUp"
      @pointercancel="onFeedPointerCancel"
    >
      <section
        v-for="(item, i) in items"
        :key="item.vod_id"
        class="relative flex h-[100dvh] w-full snap-start items-center justify-center overflow-hidden"
      >
        <img
          v-if="item.vod_pic"
          :src="proxyImage(item.vod_pic)"
          alt=""
          draggable="false"
          class="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-40 blur-xl"
          decoding="async"
          referrerpolicy="no-referrer"
        />
        <div class="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/25 via-black/10 to-black/85" />

        <div
          v-if="i === activeIndex && activePreview"
          class="absolute inset-0 z-0 overflow-hidden"
        >
          <VideoPlayer
            :ref="setPreviewPlayer"
            :key="activeKey + activePreview.src"
            :src="activePreview.src"
            :play-format="activePreview.format || undefined"
            :poster="item.vod_pic ? proxyImage(item.vod_pic) : undefined"
            :danmaku-url="activePreview.danmakuUrl"
            :title="pickVodName(item.vod_name || '')"
            :auto-play="true"
            :muted-fallback="true"
            :feed-mode="true"
            @autoplay-muted="onAutoplayMuted(itemKey(item))"
            @mute-change="onFeedMuteChange(itemKey(item), $event)"
            @loaded="onFeedLoaded(itemKey(item))"
            @progress="onFeedProgress(itemKey(item), $event)"
            @error="onPreviewError(itemKey(item))"
          />
        </div>

        <button
          v-if="i === activeIndex && activePreview"
          class="absolute inset-0 z-10 cursor-pointer outline-none"
          aria-label="进入播放页"
          @click="onFeedTapClick($event, item)"
        ></button>

        <div
          v-if="i === activeIndex && activePreview"
          class="pointer-events-none absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-4 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] pt-16"
        >
          <h2 class="line-clamp-2 text-[length:var(--fs-lg)] font-semibold">{{ item.vod_name }}</h2>
          <p v-if="item.vod_remarks" class="mt-1 text-xs text-white/70">{{ item.vod_remarks }}</p>
          <p class="mt-2 text-[11px] text-white/55">点击画面进入播放页，从当前进度继续观看</p>
        </div>

        <button
          v-if="i === activeIndex && activePreview"
          class="absolute bottom-[calc(env(safe-area-inset-bottom)+6.5rem)] right-4 z-30 grid h-10 w-10 place-items-center rounded-full border border-white/15 shadow-lg backdrop-blur transition hover:bg-black/70"
          :class="activeMuted ? 'bg-accent text-on-accent' : 'bg-black/55 text-white'"
          :aria-label="activeMuted ? '开启声音' : '静音'"
          :title="activeMuted ? '开启声音' : '静音'"
          data-feed-sound
          @click.stop="toggleFeedMuted"
        >
          <svg v-if="activeMuted" class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M11 5 6 9H3v6h3l5 4V5Z" />
            <path d="m16 9 6 6" />
            <path d="m22 9-6 6" />
          </svg>
          <svg v-else class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M11 5 6 9H3v6h3l5 4V5Z" />
            <path d="M15.5 8.5a5 5 0 0 1 0 7" />
            <path d="M18.5 5.5a9 9 0 0 1 0 13" />
          </svg>
        </button>

        <div
          v-if="!(i === activeIndex && activePreview)"
          class="relative z-20 flex w-full max-w-md flex-col items-center gap-4 px-6 pb-16 pt-20 text-center"
        >
          <div class="aspect-[2/3] w-40 overflow-hidden rounded-xl shadow-2xl">
            <img
              v-if="item.vod_pic"
              :src="proxyImage(item.vod_pic)"
              :alt="item.vod_name"
              draggable="false"
              class="h-full w-full object-cover"
              decoding="async"
              referrerpolicy="no-referrer"
            />
          </div>
          <h2 class="line-clamp-2 text-lg font-semibold">{{ item.vod_name }}</h2>
          <p v-if="item.vod_remarks" class="text-xs text-white/70">{{ item.vod_remarks }}</p>
          <p
            v-if="i === activeIndex && activePreviewLoading"
            class="flex items-center gap-2 text-xs text-white/65"
          >
            <span class="inline-block h-3 w-3 animate-spin rounded-full border border-white/30 border-t-white"></span>
            正在加载预览…
          </p>
          <p
            v-else-if="i === activeIndex && activePreviewFailed"
            class="text-[11px] text-white/50"
          >预览暂不可用，可点击立即播放入口观看</p>
          <button
            data-feed-play
            class="relative z-30 mt-2 rounded-full bg-accent px-7 py-2.5 text-sm font-semibold text-on-accent disabled:opacity-50"
            :disabled="openingId === String(item.vod_id)"
            @click.stop="openWork(item)"
          >{{ openingId === String(item.vod_id) ? '正在打开…' : '立即播放' }}</button>
          <p class="text-[11px] text-white/45">上下滑动切换作品，进入播放后上滑下一集 / 下滑上一集</p>
        </div>
      </section>
      <div v-if="loadingMore" class="pointer-events-none fixed bottom-6 left-1/2 z-20 -translate-x-1/2 rounded-full bg-black/60 px-3 py-1 text-[11px] text-white/80">正在加载更多…</div>
    </div>

    <div
      v-if="toast"
      class="pointer-events-none fixed bottom-12 left-1/2 z-30 max-w-[80vw] -translate-x-1/2 rounded-lg bg-black/80 px-3 py-2 text-center text-xs text-white shadow-xl"
    >{{ toast }}</div>
  </div>
</template>

<style scoped>
.feed-scroll {
  scrollbar-width: none;
}
.feed-scroll::-webkit-scrollbar {
  display: none;
}
</style>