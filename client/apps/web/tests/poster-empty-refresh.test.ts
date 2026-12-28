import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { listFavorites, refreshFavoritePoster, toggleFavorite } from '../src/stores/favorites'

const WEB = resolve(__dirname, '..', 'src')
function read(...parts: string[]): string {
  return readFileSync(join(WEB, ...parts), 'utf8')
}

/**
 * 空海报（源站搜索/详情没给 vod_pic）的刷新入口：
 * 所有端共用 PosterImage；搜索/历史/收藏把空图占位的“点击刷新 / 刷新海报”
 * 接回各自的 detail 回源逻辑，避免点下去没反应或冒泡打开详情。
 */
describe('空海报刷新入口', () => {
  it('PosterImage 支持 can-refresh 并触发带 done 的 refresh 事件', () => {
    const src = read('components', 'common', 'PosterImage.vue')
    expect(src).toContain('canRefresh?: boolean')
    expect(src).toContain("(e: 'refresh', done?: () => void): void")
    expect(src).toContain('function requestRefresh')
    expect(src).toContain('data-poster-refresh')
    expect(src).toContain('点击刷新')
    expect(src).toContain('刷新中…')
    expect(src).toContain('刷新海报')
  })

  it('PosterCard 把 can-refresh 与 refresh(done) 透传给 PosterImage，并默认启用 detail 回补', () => {
    const src = read('components', 'common', 'PosterCard.vue')
    expect(src).toContain('canRefresh?: boolean')
    expect(src).toContain('autoBackfill?: boolean')
    expect(src).toContain('autoBackfill: true')
    expect(src).toContain("(e: 'refresh', done?: () => void): void")
    expect(src).toContain(':can-refresh="canRefresh"')
    expect(src).toContain(':site="posterSite"')
    expect(src).toContain(':vod-id="posterVodId"')
    expect(src).toContain('@refresh="$emit(\'refresh\', $event)"')
  })

  it('搜索页（聚合/单站）空封面刷新会重新回源 detail', () => {
    const src = read('views', 'SearchView.vue')
    expect(src).toContain('fetchDetailPoster')
    expect(src).toContain('function refreshPoster')
    expect(src).toContain(':can-refresh="!h.vod_pic"')
    expect(src).toContain('@refresh="refreshHitPoster(h, $event)"')
    expect(src).toContain(':can-refresh="!item.vod_pic"')
    expect(src).toContain(':auto-backfill="false"')
    expect(src).toContain('@refresh="refreshListPoster(item, $event)"')
  })

  it('历史页空封面刷新会重新回源 detail 并写回历史', () => {
    const src = read('views', 'HistoryView.vue')
    expect(src).toContain('function fillOnePoster')
    expect(src).toContain('function refreshHistoryPoster')
    expect(src).toContain(':can-refresh="!!it.site && !it.site.startsWith(\'__\')"')
    expect(src).toContain('@refresh="refreshHistoryPoster(it, $event)"')
  })

  it('收藏页空封面刷新会回源 detail 并写回本地收藏，进入页面还会自动回补', () => {
    const src = read('views', 'FavoritesView.vue')
    expect(src).toContain('refreshFavoritePoster')
    expect(src).toContain('fillMissingFavoritePosters')
    expect(src).toContain('FAV_AUTO_BACKFILL_LIMIT = 24')
    expect(src).toContain('void fillMissingFavoritePosters()')
    expect(src).toContain(':can-refresh="!!it.site && !it.site.startsWith(\'__\')"')
    expect(src).toContain('@refresh="refreshFavoriteCover(it, $event)"')
    localStorage.clear()
    toggleFavorite({ site: 's1', vod_id: 'v1', vod_name: '片', vod_pic: '' }, { notify: false })
    refreshFavoritePoster('s1', 'v1', 'https://img.test/p.jpg')
    expect(listFavorites()[0].vod_pic).toBe('https://img.test/p.jpg')
    // 已有封面不被空值覆盖
    refreshFavoritePoster('s1', 'v1', '')
    expect(listFavorites()[0].vod_pic).toBe('https://img.test/p.jpg')
    localStorage.clear()
  })
})