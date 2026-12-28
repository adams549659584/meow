import { beforeEach, describe, expect, it, vi } from 'vitest'

const fetchDetailMock = vi.hoisted(() => vi.fn())
vi.mock('@/api', () => ({ fetchDetail: fetchDetailMock }))

import {
  __resetPosterBackfillForTest,
  forcePosterFill,
  posterFillOf,
  posterOfDetail,
  requestPosterFill,
} from '../src/utils/posterBackfill'

describe('共享缺封面回补队列', () => {
  beforeEach(() => {
    fetchDetailMock.mockReset()
    __resetPosterBackfillForTest()
  })

  it('同 key 并发只请求一次，结果进缓存，读图字段支持兜底与过滤 null', async () => {
    fetchDetailMock.mockResolvedValue({ list: [{ vod_pic: 'null', vod_pic_thumb: 'https://img.test/t.jpg' }] })
    const p1 = requestPosterFill('s1', 'v1')
    const p2 = requestPosterFill('s1', 'v1')
    expect(p1).toBe(p2)
    await p1
    expect(fetchDetailMock).toHaveBeenCalledTimes(1)
    expect(fetchDetailMock).toHaveBeenCalledWith('s1', 'v1', 12_000)
    expect(posterFillOf('s1', 'v1')).toBe('https://img.test/t.jpg')
    // 已有缓存不再打 detail
    await requestPosterFill('s1', 'v1')
    expect(fetchDetailMock).toHaveBeenCalledTimes(1)
    expect(posterOfDetail({ vod_pic: 'undefined', cover: 'https://img.test/c.jpg' })).toBe('https://img.test/c.jpg')
  })

  it('手动 force 会清掉旧填充并重新回源；假站点与空 id 不发请求', async () => {
    fetchDetailMock.mockResolvedValue({ list: [{ vod_pic: 'https://img.test/a.jpg' }] })
    await requestPosterFill('s1', 'v1')
    expect(posterFillOf('s1', 'v1')).toBe('https://img.test/a.jpg')
    fetchDetailMock.mockResolvedValue({ list: [{ vod_pic: 'https://img.test/b.jpg' }] })
    await forcePosterFill('s1', 'v1')
    expect(fetchDetailMock).toHaveBeenCalledTimes(2)
    expect(posterFillOf('s1', 'v1')).toBe('https://img.test/b.jpg')

    expect(await requestPosterFill('__test__', 'v1')).toBe('')
    expect(await requestPosterFill('s1', '')).toBe('')
    expect(fetchDetailMock).toHaveBeenCalledTimes(2)
  })

  it('自动回源失败后短时间内不重复打同一 key', async () => {
    fetchDetailMock.mockResolvedValue({ list: [{}] })
    expect(await requestPosterFill('s1', 'missing')).toBe('')
    expect(await requestPosterFill('s1', 'missing')).toBe('')
    expect(fetchDetailMock).toHaveBeenCalledTimes(1)
    // 手动刷新仍可再试
    fetchDetailMock.mockResolvedValue({ list: [{ vod_pic: 'https://img.test/ok.jpg' }] })
    await forcePosterFill('s1', 'missing')
    expect(fetchDetailMock).toHaveBeenCalledTimes(2)
    expect(posterFillOf('s1', 'missing')).toBe('https://img.test/ok.jpg')
  })
})