/**
 * feed 预览（沉浸式刷剧 / 海报聚焦预览）共用的取流解析。
 *
 * <p>只做「拿详情 → 选线路/首集 → 取播放地址 → 地址归一」，不做解析、转码、
 * 换线；需要专用解析器的线路直接抛错，由上层回退海报。
 */
import {
  apiBase,
  fetchDetail,
  fetchPlay,
  parsePlayLines,
  proxyDanmaku,
  proxyDanmakuByUrl,
  proxyStream,
} from '@/api'
import type { PlayResult, VodItem } from '@/api/types'
import { resolveDirectDanmakuTarget } from '@/utils/hongguoDanmaku'
import { isIosNativeLayer } from '@/api/nativeBridge'
import { isIosShell } from '@/compat/shell'
import { getLinePref } from '@/stores/linePref'
import { sortLinesByHealth } from '@/stores/lineHealth'
import { pickVodName } from '@/utils/introText'
import {
  hongguoOrientationFromPlayUrl,
  orientationFromSize,
  type VideoOrientation,
} from '@/utils/videoOrientation'

export type FeedPreviewInfo = {
  src: string
  format: string
  danmakuUrl: string
  width: number
  height: number
  orientation: VideoOrientation | null
}

export function feedPreviewKey(site: string, item: VodItem): string {
  return `${site}:${String(item.vod_id || item.vod_name || '')}`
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
function previewPlayableSrc(pr: PlayResult, raw: string, site: string): string {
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

export async function loadFeedPreview(
  site: string,
  item: VodItem,
  opts: { withDanmaku?: boolean } = {},
): Promise<FeedPreviewInfo> {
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
  const src = previewPlayableSrc(pr, rawUrl, site)
  if (!src) throw new Error('没有可用预览地址')
  const name = pickVodName(v.vod_name || item.vod_name || '')
  const year = String(v.vod_year || item.vod_year || '')
  const width = Number(pr.width) || 0
  const height = Number(pr.height) || 0
  const base = typeof window !== 'undefined' ? window.location.href : 'http://localhost/'
  const orientation =
    orientationFromSize(width, height)
    || hongguoOrientationFromPlayUrl(pr.url, base)
    || hongguoOrientationFromPlayUrl(ep.url, base)
  return {
    src,
    format: String(pr.format || ''),
    danmakuUrl: opts.withDanmaku === false
      ? ''
      : buildPreviewDanmakuUrl(pr, name, ep.name || '1', year),
    width,
    height,
    orientation,
  }
}