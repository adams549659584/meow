import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'

const fetchDetailMock = vi.hoisted(() => vi.fn())

vi.mock('@/api', () => ({
  proxyImage: (u: string) => `/api/proxy/image?url=${encodeURIComponent(u)}`,
  fetchDetail: fetchDetailMock,
}))

import PosterImage from '../src/components/common/PosterImage.vue'
import { __resetPosterBackfillForTest } from '../src/utils/posterBackfill'
import {
  closeTvMenu,
  openTvMenuFor,
  registerTvMenuHandler,
  tvMenuActions,
  tvMenuTitle,
} from '../src/stores/tvMenu'

describe('PosterImage 重试链路', () => {
  beforeEach(() => {
    fetchDetailMock.mockReset()
    __resetPosterBackfillForTest()
    closeTvMenu()
  })
  afterEach(() => {
    closeTvMenu()
    delete document.documentElement.dataset.shell
  })

  it('首屏加载失败自动带 _r 重试一次，仍失败显示点击重试且手动重试仍带 _r', async () => {
    const w = mount(PosterImage, { props: { src: 'https://img.test/a.jpg' } })
    const first = w.find('img')
    expect(first.exists()).toBe(true)
    expect(first.attributes('src')).toBe('/api/proxy/image?url=https%3A%2F%2Fimg.test%2Fa.jpg')

    // 第一次失败：自动带 _r 重试，不立刻把海报判死
    await first.trigger('error')
    await nextTick()
    const second = w.find('img')
    expect(second.exists()).toBe(true)
    expect(second.attributes('src')).toContain('_r=')
    expect(w.text()).not.toContain('点击重试')

    // 自动重试也失败：收起 img，展示可点击的重试占位
    await second.trigger('error')
    await nextTick()
    expect(w.find('img').exists()).toBe(false)
    expect(w.text()).toContain('点击重试')

    // 手动点击重试：再次带新的 _r 发起请求
    const oldSrc = second.attributes('src')
    await w.find('[role="button"]').trigger('click')
    await nextTick()
    const third = w.find('img')
    expect(third.exists()).toBe(true)
    expect(third.attributes('src')).toContain('_r=')
    expect(third.attributes('src')).not.toBe(oldSrc)
  })

  it('src 变化时重置失败状态和自动重试机会', async () => {
    const w = mount(PosterImage, { props: { src: 'https://img.test/a.jpg' } })
    await w.find('img').trigger('error')
    await w.find('img').trigger('error')
    await nextTick()
    expect(w.find('img').exists()).toBe(false)

    await w.setProps({ src: 'https://img.test/b.jpg' })
    await nextTick()
    const img = w.find('img')
    expect(img.exists()).toBe(true)
    expect(img.attributes('src')).toContain('b.jpg')
    expect(img.attributes('src')).not.toContain('_r=')
    expect(w.text()).not.toContain('点击重试')
  })

  it('TV 端失败后提供重试胶囊但不占遥控焦点，点击不会冒泡触发外层打开详情', async () => {
    document.documentElement.dataset.shell = 'tv'
    const outerClick = vi.fn()
    const w = mount({
      components: { PosterImage },
      template:
        '<div @click="outerClick"><PosterImage src="https://img.test/a.jpg" /></div>',
      setup: () => ({ outerClick }),
    })
    await w.find('img').trigger('error')
    await w.find('img').trigger('error')
    await nextTick()

    const retry = w.find('[data-poster-retry]')
    expect(retry.exists()).toBe(true)
    expect(retry.attributes('tabindex')).toBeUndefined()
    expect(retry.attributes('data-tv-skip')).toBeDefined()
    expect(retry.text()).toContain('重试海报')

    await retry.trigger('click')
    await nextTick()
    expect(outerClick).not.toHaveBeenCalled()
    expect(w.find('img').attributes('src')).toContain('_r=')
  })

  it('空 src 且允许刷新时提供可点击“点击刷新”，不冒泡触发外层打开详情', async () => {
    const outerClick = vi.fn()
    const onRefresh = vi.fn()
    const w = mount({
      components: { PosterImage },
      template:
        '<div @click="outerClick"><PosterImage src="" can-refresh @refresh="onRefresh" /></div>',
      setup: () => ({ outerClick, onRefresh }),
    })
    expect(w.text()).toContain('点击刷新')
    const btn = w.find('[role="button"]')
    expect(btn.exists()).toBe(true)
    await btn.trigger('click')
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(outerClick).not.toHaveBeenCalled()
  })

  it('TV 空 src 且允许刷新时提供刷新胶囊但不占遥控焦点，点击不冒泡', async () => {
    document.documentElement.dataset.shell = 'tv'
    const outerClick = vi.fn()
    const onRefresh = vi.fn()
    const w = mount({
      components: { PosterImage },
      template:
        '<div @click="outerClick"><PosterImage src="" can-refresh @refresh="onRefresh" /></div>',
      setup: () => ({ outerClick, onRefresh }),
    })
    const btn = w.find('[data-poster-refresh]')
    expect(btn.exists()).toBe(true)
    expect(btn.attributes('tabindex')).toBeUndefined()
    expect(btn.attributes('data-tv-skip')).toBeDefined()
    expect(btn.text()).toContain('刷新海报')
    await btn.trigger('click')
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(outerClick).not.toHaveBeenCalled()
  })

  it('空 src 且未允许刷新时保持安静占位，不渲染可点击按钮', async () => {
    const w = mount(PosterImage, { props: { src: '' } })
    expect(w.find('[role="button"]').exists()).toBe(false)
    expect(w.text()).not.toContain('点击刷新')
  })

  it('传了 site/vodId 时，空封面自动回源 detail 并显示补到的图', async () => {
    fetchDetailMock.mockResolvedValue({ list: [{ vod_pic: 'https://img.test/fill.jpg' }] })
    const w = mount(PosterImage, { props: { src: '', site: 's1', vodId: 'v1' } })
    await vi.waitFor(() => {
      const img = w.find('img')
      expect(img.exists()).toBe(true)
      expect(img.attributes('src')).toContain('fill.jpg')
    })
    expect(fetchDetailMock).toHaveBeenCalledTimes(1)
    expect(fetchDetailMock).toHaveBeenCalledWith('s1', 'v1', 12_000)
    w.unmount()
  })

  it('加载 35 秒仍无结果时进入失败态并显示可重试', async () => {
    vi.useFakeTimers()
    try {
      const w = mount(PosterImage, { props: { src: 'https://img.test/slow.jpg' } })
      vi.advanceTimersByTime(34_999)
      await nextTick()
      expect(w.find('img').exists()).toBe(true)
      vi.advanceTimersByTime(2)
      await nextTick()
      expect(w.find('img').exists()).toBe(false)
      expect(w.text()).toContain('点击重试')
      w.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('TV 空 src 刷新期间显示“刷新中…”并防止重复触发 refresh，done 后恢复文字', async () => {
    document.documentElement.dataset.shell = 'tv'
    const onRefresh = vi.fn()
    const w = mount(PosterImage, {
      props: { src: '', canRefresh: true, onRefresh },
      attachTo: document.body,
    })
    const pill = w.find('[data-poster-refresh]')
    expect(pill.exists()).toBe(true)
    await pill.trigger('click')
    expect(onRefresh).toHaveBeenCalledTimes(1)
    const done = onRefresh.mock.calls[0][0] as () => void
    expect(typeof done).toBe('function')
    expect(w.text()).toContain('刷新中…')
    await pill.trigger('click')
    expect(onRefresh).toHaveBeenCalledTimes(1)
    done()
    await nextTick()
    expect(w.text()).toContain('刷新海报')
    w.unmount()
  })

  it('离屏空海报不自动打 detail，进入视口后才开始回补', async () => {
    const callbacks: Array<(entries: Array<{ isIntersecting: boolean }>) => void> = []
    class FakeIO {
      cb: (entries: Array<{ isIntersecting: boolean }>) => void
      constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
        this.cb = cb
        callbacks.push(cb)
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal('IntersectionObserver', FakeIO)
    try {
      fetchDetailMock.mockResolvedValue({ list: [{ vod_pic: 'https://img.test/onscreen.jpg' }] })
      const w = mount(PosterImage, { props: { src: '', site: 's1', vodId: 'offscreen' } })
      await nextTick()
      expect(fetchDetailMock).not.toHaveBeenCalled()
      callbacks[0]([{ isIntersecting: true }])
      await vi.waitFor(() => {
        expect(w.find('img').attributes('src')).toContain('onscreen.jpg')
      })
      expect(fetchDetailMock).toHaveBeenCalledTimes(1)
      w.unmount()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('TV 竖屏/小海报失败态只保留重试胶囊，不再显示会被胶囊压住的占位文案', async () => {
    document.documentElement.dataset.shell = 'tv'
    const w = mount(PosterImage, { props: { src: 'https://img.test/fail-tv.jpg' } })
    await w.find('img').trigger('error')
    await w.find('img').trigger('error')
    await nextTick()
    expect(w.find('[data-poster-retry]').text()).toBe('重试海报')
    expect(w.text()).not.toContain('海报加载失败')
    expect(w.text()).not.toContain('点击重试')
    w.unmount()
  })

  it('TV 菜单键对失败海报提供重试动作，执行后触发胶囊重试且不打开详情', async () => {
    document.documentElement.dataset.shell = 'tv'
    const outerClick = vi.fn()
    const w = mount({
      components: { PosterImage },
      template:
        '<div data-poster-card @click="outerClick"><div><PosterImage src="https://img.test/a.jpg" /></div><button type="button" data-poster-card-action aria-label="打开 测试片">打开</button></div>',
      setup: () => ({ outerClick }),
    })
    await w.find('img').trigger('error')
    await w.find('img').trigger('error')
    await nextTick()
    openTvMenuFor(w.find('[data-poster-card-action]').element)
    expect(tvMenuTitle()).toBe('测试片')
    expect(tvMenuActions().map((a) => a.label)).toContain('重试海报')
    tvMenuActions()[0].run()
    await nextTick()
    expect(outerClick).not.toHaveBeenCalled()
    expect(w.find('img').attributes('src')).toContain('_r=')
    closeTvMenu()
    w.unmount()
  })

  it('页面已有卡片菜单时追加海报刷新动作，而不是覆盖原有动作', async () => {
    document.documentElement.dataset.shell = 'tv'
    const off = registerTvMenuHandler(() => ({
      title: '已有菜单',
      actions: [{ label: '打开详情', run: vi.fn() }],
    }))
    const onRefresh = vi.fn()
    const w = mount({
      components: { PosterImage },
      template:
        '<div data-poster-card><div><PosterImage src="" can-refresh @refresh="onRefresh" /></div><button type="button" data-poster-card-action aria-label="打开 空海报片">打开</button></div>',
      setup: () => ({ onRefresh }),
    })
    openTvMenuFor(w.find('[data-poster-card-action]').element)
    expect(tvMenuTitle()).toBe('已有菜单')
    expect(tvMenuActions().map((a) => a.label)).toEqual(['打开详情', '刷新海报'])
    tvMenuActions()[1].run()
    expect(onRefresh).toHaveBeenCalledTimes(1)
    off()
    closeTvMenu()
    w.unmount()
  })
})