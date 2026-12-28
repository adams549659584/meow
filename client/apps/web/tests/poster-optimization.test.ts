import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const REPO = resolve(__dirname, '..', '..', '..', '..')
const WEB = resolve(__dirname, '..', 'src')
function readRepo(...parts: string[]): string {
  return readFileSync(join(REPO, ...parts), 'utf8').replace(/\r\n/g, '\n')
}
function readWeb(...parts: string[]): string {
  return readFileSync(join(WEB, ...parts), 'utf8').replace(/\r\n/g, '\n')
}

describe('海报优化（2026-12-28）', () => {
  it('TV 卡片焦点：主按钮与海报胶囊改为同层兄弟，卡片容器不再嵌套交互按钮', () => {
    for (const [file, src] of [
      ['PosterCard.vue', readWeb('components', 'common', 'PosterCard.vue')],
      ['SearchView.vue', readWeb('views', 'SearchView.vue')],
      ['HistoryView.vue', readWeb('views', 'HistoryView.vue')],
      ['FavoritesView.vue', readWeb('views', 'FavoritesView.vue')],
      ['SpaceView.vue', readWeb('views', 'SpaceView.vue')],
      ['DetailView.vue', readWeb('views', 'DetailView.vue')],
    ] as Array<[string, string]>) {
      expect(src.replace(/data-poster-card-action/g, ''), file).toContain('data-poster-card')
      expect(src, file).toContain('data-poster-card-action')
      expect(src, file).toContain('pointer-events-none relative z-10')
    }
    // 历史/收藏外层 li 不再自己是 role=button + tabindex，避免同一个卡片两个可聚焦入口
    const history = readWeb('views', 'HistoryView.vue')
    expect(history).not.toContain('tabindex="0"\n        role="button"')
    const fav = readWeb('views', 'FavoritesView.vue')
    expect(fav).not.toContain('tabindex="0"\n        role="button"')
  })

  it('海报超时/回补/刷新状态有锁：超时 35s、刷新防重、共享队列限并发与上限', () => {
    const poster = readWeb('components', 'common', 'PosterImage.vue')
    expect(poster).toContain('LOAD_TIMEOUT_MS = 35_000')
    expect(poster).toContain('REFRESH_TIMEOUT_MS = 15_000')
    expect(poster).toContain('if (refreshing.value) return')
    expect(poster).toContain('finishRefresh()')
    expect(poster).toContain('forcePosterFill')
    // TV 重试/刷新胶囊不能成为卡片内的第二个焦点停靠点（会被 ↓ 抢先命中）
    expect(poster).toContain('data-tv-skip')
    expect(poster).not.toContain('tabindex="0"')
    const tvMenu = readWeb('stores', 'tvMenu.ts')
    expect(tvMenu).toContain('posterPillActionFor')
    expect(tvMenu).toContain('data-poster-retry')
    const queue = readWeb('utils', 'posterBackfill.ts')
    expect(queue).toContain('const CONCURRENCY = 2')
    expect(queue).toContain('const GAP_MS = 220')
    expect(queue).toContain('const QUEUE_MAX = 64')
    expect(queue).toContain('const RETRY_AFTER_MS = 5 * 60_000')
    expect(queue).toContain('inflight.get(key)')
  })

  it('缺封面回补覆盖空间/详情相关卡片与收藏进页自动回补', () => {
    const space = readWeb('views', 'SpaceView.vue')
    expect(space).toContain(':site="site" :vod-id="v.vod_id"')
    const detail = readWeb('views', 'DetailView.vue')
    expect(detail).toContain(':site="site" :vod-id="r.vod_id"')
    const fav = readWeb('views', 'FavoritesView.vue')
    expect(fav).toContain('FAV_AUTO_BACKFILL_LIMIT = 24')
    expect(fav).toContain('void fillMissingFavoritePosters()')
  })

  it('后端图片请求总预算 30s 与失败原因分类统计接入诊断指标', () => {
    const api = readRepo('server', 'host', 'src', 'shared', 'ApiServer.java')
    expect(api).toContain('IMAGE_TOTAL_DEADLINE_MS = 30_000L')
    expect(api).toContain('recordImageFailure(core.PosterFailStats.TIMEOUT)')
    expect(api).toContain('recordImageFailure(core.PosterFailStats.FORMAT_UNSUPPORTED)')
    expect(api).toContain('recordImageFailure(core.PosterFailStats.REDIRECT_BLOCKED)')
    expect(api).toContain('recordImageFailure(core.PosterFailStats.RATE_LIMITED_LOCAL)')
    const stats = readRepo('server', 'host', 'src', 'shared', 'core', 'PosterFailStats.java')
    for (const key of ['not_found', 'forbidden', 'timeout', 'format_unsupported', 'rate_limited_local']) {
      expect(stats).toContain(`"${key}"`)
    }
    const trace = readRepo('server', 'host', 'src', 'shared', 'routes', 'TraceRoutes.java')
    expect(trace).toContain('out.put("posterImages", core.PosterFailStats.snapshot())')
    expect(trace).toContain('poster-failures.json')
    const diag = readWeb('views', 'DiagnosticsView.vue')
    expect(diag).toContain('posterImages')
    expect(diag).toContain('海报图片失败原因')
    expect(diag).toContain('format_unsupported')
  })
})