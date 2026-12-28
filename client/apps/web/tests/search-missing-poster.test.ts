import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 搜索页部分源站卡片无海报：
 * 1. 后端搜索条目只取 vod_pic，brief 里只有 vod_pic_thumb / vod_pic_slide / pic / cover
 *    或空串 "null"/"undefined" 时会变成无图；同时 sources[] 没带自己的 vod_pic。
 * 2. 前端按片名摊平卡片时只读 group.vod_pic，不优先取 source.vod_pic。
 * 3. 搜索 brief 确实没有封面时没有回源 detail 补图（历史页已有 fillMissingPosters）。
 */
const ROOT = join(__dirname, '..', '..', '..', '..')
const SERVER = readFileSync(join(ROOT, 'server/host/src/shared/ApiServer.java'), 'utf8')
const CMS = readFileSync(join(ROOT, 'server/host/src/shared/sources/CmsSource.java'), 'utf8')
const SEARCH = readFileSync(join(ROOT, 'client/apps/web/src/views/SearchView.vue'), 'utf8')
const API = readFileSync(join(ROOT, 'client/apps/web/src/api/index.ts'), 'utf8')

describe('搜索封面字段兜底', () => {
  it('后端聚合搜索兼容 vod_pic_thumb / vod_pic_slide / pic / cover 并过滤空占位', () => {
    const i = SERVER.indexOf('private static String searchItemPic(JSONObject item)')
    expect(i).toBeGreaterThan(-1)
    const seg = SERVER.slice(i, i + 700)
    for (const k of ['vod_pic', 'vod_pic_thumb', 'vod_pic_slide', 'pic', 'cover']) {
      expect(seg).toContain(`"${k}"`)
    }
    expect(seg).toContain('"null".equalsIgnoreCase(p)')
    expect(seg).toContain('"undefined".equalsIgnoreCase(p)')
    expect(SERVER).toContain('String pic = searchItemPic(item)')
    expect(SERVER).toContain('.put("vod_pic", pic)')
    expect(SERVER).toContain('.put("vod_pic", pic)\n                            .put("remarks"')
  })

  it('CMS 源搜索/详情也用 firstPic 兜底', () => {
    expect(CMS).toContain('private static String firstPic(JSONObject v)')
    expect(CMS.match(/String pic = firstPic\(v\)/g)?.length).toBeGreaterThanOrEqual(2)
  })

  it('前端摊平卡片优先使用源级 vod_pic，而不是只看 group.vod_pic', () => {
    expect(SEARCH).toContain("String(s.vod_pic || g.vod_pic || '').trim()")
    expect(SEARCH).toContain('vod_pic: pic || posterFill(site, id)')
  })
})

describe('搜索缺封面异步回源 detail 补图', () => {
  it('限制并发、间隔与单轮上限，跳过冒烟假站点，一轮只试一次', () => {
    expect(SEARCH).toContain('const POSTER_FILL_CONCURRENCY = 2')
    expect(SEARCH).toContain('const POSTER_FILL_GAP = 220')
    expect(SEARCH).toContain('const POSTER_FILL_LIMIT = 48')
    expect(SEARCH).toContain("if (!site || !id || site.startsWith('__')) return")
    expect(SEARCH).toContain('if (posterTried.has(key)) return')
    expect(SEARCH).toContain('posterTried.add(key)')
  })

  it('只对当前渲染窗口里缺图的聚合卡片和当前页单站结果补图', () => {
    expect(SEARCH).toContain('for (const h of shownHits.value)')
    expect(SEARCH).toContain('if (!h.vod_pic) add(h.site, h.vod_id)')
    expect(SEARCH).toContain('for (const it of list.value)')
    expect(SEARCH).toContain('if (!String(it.vod_pic || \'\').trim()) add(store.current, String(it.vod_id))')
  })

  it('fetchDetail 给后台补图单独限时，不把两个 worker 长期占满', () => {
    expect(SEARCH).toContain('fetchDetail(site, id, 12_000)')
    expect(API).toMatch(/export async function fetchDetail\(site: string, id: string, timeoutMs\?: number\)/)
    expect(API).toContain('...(timeoutMs ? { timeout: timeoutMs } : {})')
  })

  it('补到的海报进会话快照，返回搜索页不闪回无图；新搜索/卸载作废旧回调', () => {
    expect(SEARCH).toContain('posterFills: { ...posterFills.value }')
    expect(SEARCH).toContain('posterFills.value = { ...(hit.posterFills || {}) }')
    expect(SEARCH).toContain('resetPosterBackfill(true)')
    expect(SEARCH).toContain('posterRound++')
    expect(SEARCH).toContain('posterQueue.length = 0')
  })

  it('单站列表用 listWithPics 把回补图交给 PosterCard', () => {
    expect(SEARCH).toContain('const listWithPics = computed')
    expect(SEARCH).toContain('v-for="(item, i) in listWithPics"')
  })

  it('单站搜索结果有自己的滚动容器（根节点固定高度 overflow-hidden，TV/桌面不再被裁掉）', () => {
    expect(SEARCH).toContain('v-else-if="list.length" class="min-h-0 md:flex-1 md:overflow-y-auto md:p-2.5"')
    const scrollIdx = SEARCH.indexOf('v-else-if="list.length" class="min-h-0 md:flex-1 md:overflow-y-auto md:p-2.5"')
    const moreIdx = SEARCH.indexOf('ref="moreEl"')
    expect(scrollIdx).toBeGreaterThan(-1)
    expect(moreIdx).toBeGreaterThan(scrollIdx)
  })
})