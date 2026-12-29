import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import VideoPlayer from '../src/components/player/VideoPlayer.vue'
import { incognito, setIncognito } from '../src/stores/recordPolicy'
import { __resetPrefsCache } from '../src/stores/prefs'

function mountPlayer(props: Record<string, unknown> = {}) {
  return mount(VideoPlayer, { props: { src: '', ...props }, attachTo: document.body })
}

beforeEach(() => {
  __resetPrefsCache()
  setIncognito(false)
  localStorage.clear()
  sessionStorage.clear()
  delete document.documentElement.dataset.tv
})

afterEach(() => {
  setIncognito(false)
  document.body.innerHTML = ''
})

describe('播放页无痕播放图标', () => {
  it('右上角投屏左侧有无痕按钮，点击可切换且显示开启态', async () => {
    const w = mountPlayer({ canCast: true })
    await nextTick()
    const top = w.find('[data-tv-topbar]').element
    const buttons = Array.from(top.querySelectorAll('button'))
    const incIdx = buttons.findIndex((b) => b.hasAttribute('data-tv-incognito'))
    const castIdx = buttons.findIndex((b) => b.hasAttribute('data-tv-cast'))
    expect(incIdx).toBeGreaterThanOrEqual(0)
    expect(castIdx).toBeGreaterThan(incIdx)

    const btn = w.find('[data-tv-incognito]')
    expect(btn.attributes('aria-pressed')).toBe('false')
    await btn.trigger('click')
    expect(incognito.value).toBe(true)
    expect(sessionStorage.getItem('meow.incognito.active')).toBe('1')
    expect(w.find('[data-tv-incognito]').attributes('aria-pressed')).toBe('true')
    expect(w.find('[data-tv-incognito]').attributes('aria-label')).toContain('已开启')

    await w.find('[data-tv-incognito]').trigger('click')
    expect(incognito.value).toBe(false)
    expect(w.find('[data-tv-incognito]').attributes('aria-pressed')).toBe('false')
    w.unmount()
  })

  it('小窗/电视不渲染该快捷按钮，避免挤占和抢焦点', async () => {
    const mini = mountPlayer({ canCast: true, miniMode: true })
    await nextTick()
    expect(mini.find('[data-tv-incognito]').exists()).toBe(false)
    mini.unmount()

    document.documentElement.dataset.tv = '1'
    const tv = mountPlayer({ canCast: true })
    await nextTick()
    expect(tv.find('[data-tv-incognito]').exists()).toBe(false)
    tv.unmount()
    delete document.documentElement.dataset.tv
  })
})