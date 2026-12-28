import { reactive } from 'vue'
import { fetchDetail } from '@/api'

/**
 * 跨页面共享的「缺封面 detail 回补」小队列（2026-12-28）。
 *
 * <p>首页/分类/空间/详情相关等卡片常拿到只有 vod_id、没有 vod_pic 的 brief；
 * 搜索页/历史页各自实现过一套 detail 回补，但 PosterCard/PosterImage 没法复用。
 * 这里提供按 (site, vod_id) 去重、全局限并发/间隔/队列上限的回源：
 *  - 命中缓存直接返回，不发请求；
 *  - 同一 key 并发只发一次（inflight 复用）；
 *  - 自动回源加：单次/最近 5 分钟不重复打同一 key；手动刷新 force 可绕开；
 *  - 全局并发 2、启动间隔 220ms、排队上限 64，避免首页一屏 24+ 张卡同时打 detail；
 *  - 失败不写缓存、不标记成功，下次重新进入/手动刷新仍可再试。
 *
 * <p>结果放 reactive map（`posterFills`），组件 computed 读取即可自动更新；
 * 不写回源站缓存，只影响当前会话。
 */
const CONCURRENCY = 2
const GAP_MS = 220
const QUEUE_MAX = 64
const RETRY_AFTER_MS = 5 * 60_000
const DETAIL_TIMEOUT_MS = 12_000

export interface PosterFillOptions {
  /** 手动刷新：忽略最近尝试限制，并把任务插到队首 */
  force?: boolean
}

interface FillJob {
  key: string
  site: string
  id: string
  resolve: (pic: string) => void
  force: boolean
}

export const posterFills = reactive<Record<string, string>>({})

const inflight = new Map<string, Promise<string>>()
const lastAttempt = new Map<string, number>()
const queue: FillJob[] = []
let active = 0
let lastStartedAt = 0
let pumpTimer: ReturnType<typeof setTimeout> | undefined

export function posterKey(site: string, id: string): string {
  return `${site}\u0000${id}`
}

export function isValidPosterTarget(site: unknown, id: unknown): boolean {
  const s = typeof site === 'string' ? site.trim() : ''
  const i = typeof id === 'string' || typeof id === 'number' ? String(id).trim() : ''
  return !!s && !!i && !s.startsWith('__')
}

export function posterFillOf(site: unknown, id: unknown): string {
  if (!isValidPosterTarget(site, id)) return ''
  return posterFills[posterKey(String(site).trim(), String(id).trim())] || ''
}

/**
 * 从 detail 条目里按与后端 searchItemPic 相同的优先级找有效封面；
 * 过滤源站常见的字面量 "null"/"undefined" 字符串。
 */
export function posterOfDetail(v: unknown): string {
  if (!v || typeof v !== 'object') return ''
  const row = v as Record<string, unknown>
  for (const k of ['vod_pic', 'vod_pic_thumb', 'vod_pic_slide', 'pic', 'cover']) {
    const raw = row[k]
    if (typeof raw !== 'string') continue
    const s = raw.trim()
    if (!s) continue
    const lower = s.toLowerCase()
    if (lower === 'null' || lower === 'undefined' || lower === 'about:blank') continue
    return s
  }
  return ''
}

/** 自动/手动请求一次缺封面回源；返回补到的 URL（失败返回空串，不抛错）。 */
export function requestPosterFill(
  site: unknown,
  id: unknown,
  opts: PosterFillOptions = {},
): Promise<string> {
  if (!isValidPosterTarget(site, id)) return Promise.resolve('')
  const s = String(site).trim()
  const i = String(id).trim()
  const key = posterKey(s, i)
  const force = !!opts.force
  if (!force) {
    const cached = posterFills[key]
    if (cached) return Promise.resolve(cached)
  }
  const running = inflight.get(key)
  if (running) return running
  if (!force) {
    const at = lastAttempt.get(key) || 0
    if (at && Date.now() - at < RETRY_AFTER_MS) return Promise.resolve('')
    if (queue.length >= QUEUE_MAX) return Promise.resolve('')
  }
  lastAttempt.set(key, Date.now())
  let resolveFn!: (pic: string) => void
  const promise = new Promise<string>((resolve) => {
    resolveFn = resolve
  })
  inflight.set(key, promise)
  const job: FillJob = { key, site: s, id: i, resolve: resolveFn, force }
  if (force) queue.unshift(job)
  else queue.push(job)
  pump()
  return promise
}

export function forcePosterFill(site: unknown, id: unknown): Promise<string> {
  if (!isValidPosterTarget(site, id)) return Promise.resolve('')
  // 手动刷新应当真的重新拉一次：清掉旧填充，避免 PosterImage 的 computed 仍命中旧值
  delete posterFills[posterKey(String(site).trim(), String(id).trim())]
  return requestPosterFill(site, id, { force: true })
}

function pump(): void {
  if (pumpTimer) return
  if (active >= CONCURRENCY || !queue.length) return
  const wait = Math.max(0, GAP_MS - (Date.now() - lastStartedAt))
  if (wait > 0) {
    pumpTimer = setTimeout(() => {
      pumpTimer = undefined
      pump()
    }, wait)
    return
  }
  const job = queue.shift()!
  active++
  lastStartedAt = Date.now()
  void runJob(job)
}

async function runJob(job: FillJob): Promise<void> {
  let pic = ''
  try {
    const r = await fetchDetail(job.site, job.id, DETAIL_TIMEOUT_MS)
    pic = posterOfDetail(r?.list?.[0])
    if (pic) posterFills[job.key] = pic
  } catch {
    /* 详情超时/限流：不缓存失败，留给用户手动刷新或下次进入 */
  } finally {
    active--
    inflight.delete(job.key)
    job.resolve(pic)
    if (queue.length && pumpTimer) {
      // 让等待中的间隔计时器继续；pump 在计时器触发时会重新取队首
    }
    pump()
  }
}

/** 仅测试用：清空模块级状态，避免测试间互相污染。 */
export function __resetPosterBackfillForTest(): void {
  if (pumpTimer) clearTimeout(pumpTimer)
  pumpTimer = undefined
  active = 0
  lastStartedAt = 0
  queue.length = 0
  inflight.clear()
  lastAttempt.clear()
  for (const k of Object.keys(posterFills)) delete posterFills[k]
}