<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { proxyImage } from '@/api'
import { isTvShell } from '@/compat/shell'
import { forcePosterFill, isValidPosterTarget, posterFillOf, requestPosterFill } from '@/utils/posterBackfill'

/**
 * 统一的封面图。
 *
 * 源站的封面地址经常 404 / 防盗链 / 超时，直接 <img> 会在页面上留一个
 * 浏览器自带的"裂图"图标。这里统一处理：
 *   加载中 / 加载失败 → 显示占位（胶片图标），成功后才换成真图。
 *
 * 2026-12-28 补：
 *  - 图片加载超时兜底（后端图片代理总超时 30s，这里 35s）→ 失败态可重试；
 *  - 传了 site + vodId 时，空封面自动按 detail 回源补图，并在空态提供刷新；
 *    回源并发/间隔/去重在 utils/posterBackfill.ts 统一收口；
 *  - 空封面刷新期间显示「刷新中…」并防重复点击；
 *  - TV 重试/刷新成功后显式把焦点还回外层卡片主按钮（`[data-poster-card-action]`），
 *    不再依赖 tv-nav 的最近焦点兜底。
 */
const props = withDefaults(
  defineProps<{
    src?: string
    alt?: string
    /** 是否走后端图片代理（源站防盗链时必须走） */
    proxied?: boolean
    /** 追加到 <img> 上的类（hover 缩放等），不能写在组件 class 上——那会落到根 div */
    imgClass?: string
    /** 首屏图：eager 加载 + 高优先级 */
    priority?: boolean
    /** 普通提前加载：eager 但不抢高优先级 */
    eager?: boolean
    /**
     * src 为空时是否显示刷新入口（点击/遥控器触发 refresh，由父组件重新回源数据）。
     * 默认 false；传了有效 site + vodId 时即使不传也自动具备刷新能力。
     */
    canRefresh?: boolean
    /** 源 key 与影片 id：传了之后空封面自动走共享的 detail 回补队列 */
    site?: string
    vodId?: string | number
    autoFill?: boolean
    /** TV 胶囊用短文案/小内边距（搜索列表 56px 缩略图等窄容器用） */
    pillCompact?: boolean
  }>(),
  { src: '', alt: '', proxied: true, imgClass: '', priority: false, eager: false, canRefresh: false, autoFill: true, pillCompact: false },
)

const emit = defineEmits<{
  (e: 'state', failed: boolean): void
  (e: 'refresh', done?: () => void): void
}>()
const tvShell = isTvShell()
const rootEl = ref<HTMLElement | null>(null)
const failed = ref(false)
const loaded = ref(false)
const retrying = ref(false)
const refreshing = ref(false)
let autoRetried = false
let retrySeq = 0
/** 与后端 ApiServer.IMAGE_TOTAL_DEADLINE_MS（30s）对齐，留 5s 给响应回传/前端调度 */
const LOAD_TIMEOUT_MS = 35_000
/** detail 回源单独限时 12s（posterBackfill 内部），这里留 3s 缓冲 */
const REFRESH_TIMEOUT_MS = 15_000
let loadTimer: ReturnType<typeof setTimeout> | undefined
let refreshTimer: ReturnType<typeof setTimeout> | undefined
let observer: IntersectionObserver | undefined
/** 懒加载图没进视口前不计时、也不自动回源，避免长列表未滚动到的卡片被误判超时/打 detail */
let inViewport = typeof IntersectionObserver === 'undefined'
/** 本次重试/刷新是否由遥控器胶囊触发；成功加载后把焦点还给卡片主按钮 */
let restoreCardFocus = false

function resolve(s: string): string {
  if (!s) return ''
  return props.proxied ? proxyImage(s) : s
}

function bustCache(base: string): string {
  return base ? `${base}${base.includes('?') ? '&' : '?'}_r=${Date.now()}_${++retrySeq}` : ''
}

const targetSite = computed(() => {
  const s = props.site
  return typeof s === 'string' ? s.trim() : ''
})
const targetId = computed(() => {
  const id = props.vodId
  return typeof id === 'string' || typeof id === 'number' ? String(id).trim() : ''
})
const hasBackfillTarget = computed(
  () => props.autoFill && isValidPosterTarget(targetSite.value, targetId.value),
)
const autoPic = computed(() =>
  hasBackfillTarget.value ? posterFillOf(targetSite.value, targetId.value) : '',
)
/** 组件实际要加载的地址：优先 props.src；空时用共享 detail 回填结果 */
const sourceUrl = computed(() => String(props.src || '').trim() || autoPic.value)
const effectiveCanRefresh = computed(() => props.canRefresh || hasBackfillTarget.value)

const url = ref(resolve(sourceUrl.value))

function clearLoadTimer() {
  if (loadTimer) {
    clearTimeout(loadTimer)
    loadTimer = undefined
  }
}

function armLoadTimer() {
  clearLoadTimer()
  if (!url.value || loaded.value || failed.value || !inViewport) return
  loadTimer = setTimeout(() => {
    loadTimer = undefined
    if (!url.value || loaded.value || failed.value) return
    // 超时：不再自动重试一次（已经等满 35s），直接进入可手动重试的失败态
    autoRetried = true
    loaded.value = false
    retrying.value = false
    if (refreshing.value) finishRefresh()
    restoreCardFocus = false
    failed.value = true
    emit('state', true)
    url.value = ''
  }, LOAD_TIMEOUT_MS)
}

function maybeScheduleAutoFill() {
  if (!hasBackfillTarget.value) return
  void requestPosterFill(targetSite.value, targetId.value)
}

function restoreFocusToCard() {
  if (!tvShell) return
  const card = rootEl.value?.closest<HTMLElement>('[data-poster-card]')
  const action = card?.querySelector<HTMLElement>('[data-poster-card-action]')
  if (!action) return
  const w = window as unknown as { __meowTvFocus?: (t: Element, pin?: boolean) => boolean }
  if (typeof w.__meowTvFocus === 'function') {
    w.__meowTvFocus(action, true)
    return
  }
  document.querySelectorAll('.meow-tv-focus').forEach((el) => el.classList.remove('meow-tv-focus'))
  action.classList.add('meow-tv-focus')
  try {
    action.focus({ preventScroll: true })
  } catch {
    /* 老内核忽略 */
  }
}

function takeCardFocusRestore() {
  if (!restoreCardFocus) return false
  restoreCardFocus = false
  return true
}

function clearRefreshTimer() {
  if (refreshTimer) {
    clearTimeout(refreshTimer)
    refreshTimer = undefined
  }
}

function finishRefresh() {
  clearRefreshTimer()
  refreshing.value = false
  if (!restoreCardFocus) return
  // 父组件回源写完状态到 PosterImage 收到新 src 可能隔一次渲染：nextTick 后再判断。
  // 新图已到就保留 restoreCardFocus，等 onLoad 成功再把焦点还给卡片主按钮；
  // 仍为空（detail 没图/失败）才放弃，焦点留在仍存在的胶囊上。
  void nextTick(() => {
    if (!sourceUrl.value) restoreCardFocus = false
  })
}

// 列表复用组件时 src/回填结果会变，状态必须跟着重置，否则新图会被上一次的 failed 挡住
watch(
  sourceUrl,
  (s) => {
    failed.value = false
    loaded.value = false
    retrying.value = false
    autoRetried = false
    url.value = resolve(s)
    emit('state', false)
    if (s) {
      if (inViewport) armLoadTimer()
    } else {
      clearLoadTimer()
      if (inViewport) maybeScheduleAutoFill()
    }
  },
  { immediate: true },
)

function onLoad() {
  loaded.value = true
  failed.value = false
  retrying.value = false
  clearLoadTimer()
  if (refreshing.value) finishRefresh()
  const shouldRestore = takeCardFocusRestore()
  emit('state', false)
  if (shouldRestore) void nextTick(restoreFocusToCard)
}

function onError() {
  loaded.value = false
  clearLoadTimer()
  // 第一次失败先自动带 _r 重试一次（网络抖动/缓存错误），仍失败才展示“点击重试”。
  // 后端代理对无效/空/占位图返回 502/415 且 no-store，重试会真正回源。
  if (!autoRetried && sourceUrl.value) {
    autoRetried = true
    url.value = bustCache(resolve(sourceUrl.value))
    armLoadTimer()
    return
  }
  if (refreshing.value) finishRefresh()
  failed.value = true
  retrying.value = false
  restoreCardFocus = false
  emit('state', true)
  // 清掉 src：img 元素在 v-if 收掉之前可能还会重绘一帧，
  // 留着旧地址会闪一下浏览器的裂图图标。
  url.value = ''
}

/**
 * 失败后点击重试（B2，缩范围：只处理海报，不碰播放器）。
 *
 * 带 _r 破坏缓存：源站 404 会被浏览器缓存，原样重设同一 URL
 * 会立刻再失败一次，看起来像"点了没反应"；后端也会因 _r 跳过失败短缓存。
 */
function retry(e: Event) {
  e.stopPropagation()
  e.preventDefault()
  if (retrying.value) return
  retrying.value = true
  autoRetried = true
  failed.value = false
  loaded.value = false
  if (tvShell) restoreCardFocus = true
  emit('state', false)
  url.value = bustCache(resolve(sourceUrl.value))
  armLoadTimer()
}

/** 空 src 占位上的刷新：优先走组件自带的 detail 回源；否则交给父组件并给 done 回调。 */
function requestRefresh(e: Event) {
  e.stopPropagation()
  e.preventDefault()
  if (refreshing.value) return
  refreshing.value = true
  if (tvShell) restoreCardFocus = true
  clearRefreshTimer()
  refreshTimer = setTimeout(() => {
    refreshTimer = undefined
    refreshing.value = false
    restoreCardFocus = false
  }, REFRESH_TIMEOUT_MS)
  if (hasBackfillTarget.value) {
    void forcePosterFill(targetSite.value, targetId.value).then(
      () => finishRefresh(),
      () => finishRefresh(),
    )
    return
  }
  // 父组件（搜索/历史/收藏）回源：完成后调用 done，让「刷新中…」及时结束
  let called = false
  const done = () => {
    if (called) return
    called = true
    finishRefresh()
  }
  emit('refresh', done)
}

function onPillClick(e: Event) {
  if (refreshing.value) {
    e.stopPropagation()
    e.preventDefault()
    return
  }
  if (failed.value || retrying.value) retry(e)
  else requestRefresh(e)
}

onMounted(() => {
  if (typeof IntersectionObserver !== 'undefined' && rootEl.value) {
    observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((x) => x.isIntersecting)
        if (visible === inViewport) return
        inViewport = visible
        if (inViewport) {
          if (!sourceUrl.value) maybeScheduleAutoFill()
          else if (url.value && !loaded.value && !failed.value) armLoadTimer()
        } else {
          clearLoadTimer()
        }
      },
      { rootMargin: '240px' },
    )
    observer.observe(rootEl.value)
  } else {
    inViewport = true
    if (!sourceUrl.value) maybeScheduleAutoFill()
    else armLoadTimer()
  }
})

onBeforeUnmount(() => {
  clearLoadTimer()
  clearRefreshTimer()
  observer?.disconnect()
  observer = undefined
})
</script>

<template>
  <div ref="rootEl" class="relative h-full w-full overflow-hidden bg-elevated">
    <img
      v-if="url && !failed"
      :src="url"
      :alt="alt"
      :loading="priority || eager ? 'eager' : 'lazy'"
      :fetchpriority="priority ? 'high' : 'auto'"
      decoding="async"
      referrerpolicy="no-referrer"
      class="h-full w-full object-cover transition-opacity duration-300"
      :class="[imgClass, loaded ? 'opacity-100' : 'opacity-0']"
      @load="onLoad"
      @error="onError"
    />

    <!-- 占位：无图 / 加载中 / 加载失败都用它，避免浏览器裂图 -->
    <div
      v-if="!url || failed || !loaded"
      class="absolute inset-0 flex flex-col items-center justify-center"
      :class="
        failed || (!url && effectiveCanRefresh)
          ? 'pointer-events-auto cursor-pointer'
          : 'pointer-events-none'
      "
      :role="failed || (!url && effectiveCanRefresh) ? 'button' : undefined"
      :aria-label="failed ? '重新加载海报' : (!url && effectiveCanRefresh ? '刷新海报' : undefined)"
      @click="
        failed
          ? retry($event)
          : (!url && effectiveCanRefresh && !refreshing ? requestRefresh($event) : undefined)
      "
    >
      <div :class="url && !failed ? 'opacity-40' : 'opacity-60'">
        <svg
          class="h-8 w-8 text-ink-3/40"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <!-- 胶片图标 -->
          <rect x="2.5" y="4.5" width="19" height="15" rx="2" />
          <path d="M7 4.5v15M17 4.5v15M2.5 9.5h4.5M2.5 14.5h4.5M17 9.5h4.5M17 14.5h4.5" />
        </svg>
      </div>
      <!-- TV 已由下方“重试海报”胶囊承担文案；小屏/竖屏海报高度短，再画“海报加载失败”会被胶囊压住 -->
      <span v-if="failed && !tvShell" class="mt-1 text-[length:var(--fs-tiny)] text-ink-3">
        点击重试
      </span>
      <span v-else-if="!url && effectiveCanRefresh && !tvShell" class="mt-1 text-[length:var(--fs-tiny)] text-ink-3">
        {{ refreshing ? '刷新中…' : '点击刷新' }}
      </span>
    </div>

    <!--
      TV 遥控器没有鼠标；失败/空海报占位层是 div，tv-nav 的 FOCUSABLE 收不到它。
      给一个真正的可聚焦入口，方向键移下来按 OK 即可重试/刷新，且 stop 防止冒泡
      到外层海报卡片的“打开详情”。手机/PC 仍直接点海报上的“点击重试 / 点击刷新”。
      ★ pointer-events-auto：卡片外层内容容器可能是 pointer-events-none（由覆盖按钮接点击），
        胶囊必须自己重新打开 pointer-events，否则遥控/点击都收不到。
    -->
    <span
      v-if="tvShell && (failed || retrying || refreshing || (!url && effectiveCanRefresh))"
      role="button"
      tabindex="0"
      :data-poster-retry="failed || retrying ? '' : undefined"
      :data-poster-refresh="!failed && !retrying && (!url || refreshing) ? '' : undefined"
      :aria-label="failed || retrying ? '重试海报' : '刷新海报'"
      class="pointer-events-auto absolute left-1/2 z-10 -translate-x-1/2 cursor-pointer whitespace-nowrap rounded-full bg-accent font-medium text-on-accent shadow-lg"
      :class="pillCompact ? 'bottom-2 px-2 py-1 text-[11px]' : 'bottom-9 px-3 py-1.5 text-xs'"
      @click.stop="onPillClick($event)"
      @mousedown.stop
      @pointerdown.stop
    >
      {{ retrying ? (pillCompact ? '重试中' : '重试中…') : refreshing ? (pillCompact ? '刷新中' : '刷新中…') : failed ? (pillCompact ? '重试' : '重试海报') : (pillCompact ? '刷新' : '刷新海报') }}
    </span>
  </div>
</template>