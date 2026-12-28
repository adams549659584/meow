/**
 * 多季聚合 / 下一季接续的纯函数。
 *
 * <p>只消费源明确返回的 `SeriesInfo`，不做标题猜季：猜错会直接跳到另一部剧。
 * 没有元数据时返回 null，由调用方保持原行为（停在本季片尾）。
 */

import type { SeriesInfo, SeriesSeason } from '@/api/types'

function seasonNoOf(s: SeriesSeason, idx: number): number {
  const n = Number(s.season_no)
  return Number.isFinite(n) && n > 0 ? n : idx + 1
}

/** 按季序号排序后的季列表（副本，不改源对象） */
export function sortedSeasons(series?: SeriesInfo | null): SeriesSeason[] {
  const list = Array.isArray(series?.seasons) ? series!.seasons! : []
  if (!list.length) return []
  return list
    .filter((s) => s && typeof s.vod_id === 'string' && s.vod_id)
    .map((s, i) => ({ season: s, no: seasonNoOf(s, i) }))
    .sort((a, b) => a.no - b.no)
    .map((x) => ({ ...x.season, season_no: x.no }))
}

/** 当前季的序号：优先 series.season_no，其次匹配 series_id === vod_id */
export function currentSeasonNo(series?: SeriesInfo | null, currentVodId?: string): number {
  const explicit = Number(series?.season_no)
  if (Number.isFinite(explicit) && explicit > 0) return explicit
  const id = String(series?.series_id || '')
  if (id && currentVodId && id === currentVodId) {
    const hit = sortedSeasons(series).find((s) => s.vod_id === id)
    if (hit?.season_no) return hit.season_no
  }
  return 0
}

/** 下一季；没有可靠序号或已是最后一季返回 null */
export function nextSeasonOf(series?: SeriesInfo | null, currentVodId?: string): SeriesSeason | null {
  const cur = currentSeasonNo(series, currentVodId)
  if (cur <= 0) return null
  return sortedSeasons(series).find((s) => Number(s.season_no) > cur) || null
}

/** 是否有可展示的多季关系 */
export function hasMultipleSeasons(series?: SeriesInfo | null): boolean {
  return sortedSeasons(series).length > 1
}