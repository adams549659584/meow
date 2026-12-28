import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import VideoPlayer from '../src/components/player/VideoPlayer.vue'
import { __resetPrefsCache } from '../src/stores/prefs'

function mountPlayer(props: Record<string, unknown> = {}) {
  return mount(VideoPlayer, { props: { src: '', ...props }, attachTo: document.body })
}

function fakeMedia(wrapper: ReturnType<typeof mountPlayer>) {
  const v = wrapper.find('video').element as HTMLVideoElement
  Object.defineProperty(v, 'duration', { value: 2400, configurable: true })
  Object.defineProperty(v, 'paused', { value: true, configurable: true, writable: true })
  Object.defineProperty(v, 'buffered', { value: { length: 0, end: () => 0 }, configurable: true })
  v.load = () => {}
  return v
}

let origRect: typeof HTMLElement.prototype.getBoundingClientRect

beforeEach(() => {
  __resetPrefsCache()
  localStorage.clear()
  document.documentElement.dataset.tv = '1'
  origRect = HTMLElement.prototype.getBoundingClientRect
  HTMLElement.prototype.getBoundingClientRect = function () {
    return {
      width: 120, height: 36, top: 0, left: 0, right: 120, bottom: 36, x: 0, y: 0,
      toJSON() {},
    } as DOMRect
  }
})

afterEach(() => {
  HTMLElement.prototype.getBoundingClientRect = origRect
  delete document.documentElement.dataset.tv
  document.body.innerHTML = ''
})

describe('TV 播放页上键：打开控制栏并聚焦顶栏优先入口', () => {
  it('没有弹幕操作时聚焦右上角投屏，且不改变静音/音量', async () => {
    vi.useFakeTimers()
    const w = mountPlayer({ src: '', canCast: true })
    const v = fakeMedia(w)
    await nextTick()
    // 等控制栏自动收起，模拟看片状态下第一次按上键
    vi.advanceTimersByTime(6000)
    await nextTick()
    const beforeMuted = v.muted
    const beforeVolume = v.volume
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
    await nextTick()
    vi.advanceTimersByTime(100)
    await nextTick()
    const cast = document.querySelector('[data-tv-cast]') as HTMLElement | null
    expect(cast).toBeTruthy()
    expect(cast?.classList.contains('meow-tv-focus')).toBe(true)
    expect(v.muted).toBe(beforeMuted)
    expect(v.volume).toBe(beforeVolume)
    w.unmount()
    vi.useRealTimers()
  })

  it('弹幕失败/空态按钮出现时优先聚焦左上角弹幕重试按钮', async () => {
    vi.useFakeTimers()
    const w = mountPlayer({ src: '', canCast: true })
    fakeMedia(w)
    ;(w.vm as unknown as { dmEmpty: boolean }).dmEmpty = true
    await nextTick()
    vi.advanceTimersByTime(6000)
    await nextTick()
    const actions = Array.from(document.querySelectorAll<HTMLElement>('[data-tv-dm-action]'))
    expect(actions.length).toBeGreaterThan(0)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
    await nextTick()
    vi.advanceTimersByTime(100)
    await nextTick()
    expect(actions[0].classList.contains('meow-tv-focus')).toBe(true)
    const cast = document.querySelector('[data-tv-cast]') as HTMLElement | null
    expect(cast?.classList.contains('meow-tv-focus') ?? false).toBe(false)
    w.unmount()
    vi.useRealTimers()
  })
})