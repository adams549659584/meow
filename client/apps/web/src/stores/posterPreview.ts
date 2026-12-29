/**
 * 全站唯一的「海报聚焦/悬停预览」状态。
 *
 * <p>同一时间只允许一张海报激活预览：方向键快速移动或鼠标扫过网格时，
 * 通过延迟 + 取消 + 结果缓存避免并发挂多个 VideoPlayer / 连续打 detail+play。
 */
import { reactive } from 'vue'
import type { VodItem } from '@/api/types'
import { loadFeedPreview, type FeedPreviewInfo } from '@/utils/feedPreview'

export const POSTER_PREVIEW_DELAY_MS = 450

export type PosterPreviewStatus = 'idle' | 'loading' | 'ready' | 'error'

type CacheEntry =
  | { status: 'ready'; info: FeedPreviewInfo }
  | { status: 'error' }

const CACHE_LIMIT = 24
const cache = new Map<string, CacheEntry>()

export const posterPreviewState = reactive<{
  key: string
  status: PosterPreviewStatus
  info: FeedPreviewInfo | null
}>({
  key: '',
  status: 'idle',
  info: null,
})

let pending: { key: string; site: string; item: VodItem } | null = null
let timer: ReturnType<typeof setTimeout> | undefined
let seq = 0

export function posterPreviewKey(site: string, item: VodItem): string {
  return `${site}:${String(item.vod_id || item.vod_name || '')}`
}

function remember(key: string, entry: CacheEntry): void {
  cache.delete(key)
  cache.set(key, entry)
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}

function applyEntry(key: string, entry: CacheEntry): void {
  posterPreviewState.key = key
  posterPreviewState.status = entry.status
  posterPreviewState.info = entry.status === 'ready' ? entry.info : null
}

function clearPending(key: string): void {
  // 其他卡片的 cancel 不能把当前卡片刚排上的延迟预览计时器清掉；
  // 一屏几十张卡都监听 meow:tv-focus，误清会导致预览永远起不来。
  if (pending?.key !== key) return
  if (timer) clearTimeout(timer)
  timer = undefined
  pending = null
}

async function activatePosterPreview(site: string, item: VodItem): Promise<void> {
  const key = posterPreviewKey(site, item)
  if (posterPreviewState.key === key) return
  seq += 1
  const my = seq
  posterPreviewState.key = key
  const hit = cache.get(key)
  if (hit) {
    applyEntry(key, hit)
    return
  }
  posterPreviewState.status = 'loading'
  posterPreviewState.info = null
  try {
    const info = await loadFeedPreview(site, item, { withDanmaku: false })
    if (my !== seq || posterPreviewState.key !== key) return
    remember(key, { status: 'ready', info })
    applyEntry(key, { status: 'ready', info })
  } catch {
    if (my !== seq || posterPreviewState.key !== key) return
    remember(key, { status: 'error' })
    applyEntry(key, { status: 'error' })
  }
}

export function schedulePosterPreview(
  site: string,
  item: VodItem,
  delay = POSTER_PREVIEW_DELAY_MS,
): void {
  if (!site || !item) return
  const key = posterPreviewKey(site, item)
  if (posterPreviewState.key === key) return
  if (pending?.key === key && timer) return
  if (timer) clearTimeout(timer)
  pending = { key, site, item }
  timer = setTimeout(() => {
    timer = undefined
    const job = pending
    pending = null
    if (!job) return
    void activatePosterPreview(job.site, job.item)
  }, Math.max(0, delay))
}

export function cancelPosterPreviewKey(key: string): void {
  if (!key) return
  clearPending(key)
  if (posterPreviewState.key !== key) return
  seq += 1
  posterPreviewState.key = ''
  posterPreviewState.status = 'idle'
  posterPreviewState.info = null
}

export function cancelPosterPreview(site: string, item: VodItem): void {
  cancelPosterPreviewKey(posterPreviewKey(site, item))
}

export function markPosterPreviewError(site: string, item: VodItem): void {
  const key = posterPreviewKey(site, item)
  if (posterPreviewState.key !== key) return
  seq += 1
  remember(key, { status: 'error' })
  applyEntry(key, { status: 'error' })
}