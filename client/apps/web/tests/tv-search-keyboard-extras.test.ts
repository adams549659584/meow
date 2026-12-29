// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import TvSearchKeyboard from '../src/components/common/TvSearchKeyboard.vue'

function btn(wrapper: ReturnType<typeof mount>, label: string) {
  return wrapper.findAll('button').find((b) => b.text().trim() === label)
}

async function tap(wrapper: ReturnType<typeof mount>, label: string) {
  const b = btn(wrapper, label)
  expect(b, `找不到按钮 ${label}`).toBeTruthy()
  await b!.trigger('click')
  await nextTick()
}

describe('TV 搜索键盘：对齐 Fongmi 的补充能力', () => {
  it('光标可以左右移动，选字插入到光标位置而不是永远追加到末尾', async () => {
    const wrapper = mount(TvSearchKeyboard, { props: { modelValue: 'ab' } })
    await tap(wrapper, '←')
    await tap(wrapper, 'q')
    await tap(wrapper, 'i')
    await tap(wrapper, 'n')
    await tap(wrapper, 'g')
    await tap(wrapper, '庆')
    const events = wrapper.emitted('update:modelValue') || []
    expect(events[events.length - 1]).toEqual(['a庆b'])
  })

  it('手机输入按钮发出 remote 事件；语音按钮只在系统有接收端时显示', async () => {
    const noSpeech = mount(TvSearchKeyboard, { props: { modelValue: '' } })
    expect(btn(noSpeech, '语音')).toBeUndefined()
    await tap(noSpeech, '手机输入')
    expect(noSpeech.emitted('remote')).toBeTruthy()

    const withSpeech = mount(TvSearchKeyboard, {
      props: { modelValue: '', speechAvailable: true, speechBusy: false },
    })
    expect(btn(withSpeech, '语音')).toBeTruthy()
    await tap(withSpeech, '语音')
    expect(withSpeech.emitted('speech')).toBeTruthy()
  })

  it('注音模式可输入注音符号并出候选字，选字后写入搜索框', async () => {
    const wrapper = mount(TvSearchKeyboard, { props: { modelValue: '' } })
    await tap(wrapper, '注音')
    expect(btn(wrapper, 'ㄅ')).toBeTruthy()
    await tap(wrapper, 'ㄑ')
    await tap(wrapper, 'ㄧ')
    await tap(wrapper, 'ㄥ')
    const c = btn(wrapper, '清')
    expect(c, 'ㄑㄧㄥ 应出「清」候选').toBeTruthy()
    await c!.trigger('click')
    await nextTick()
    const events = wrapper.emitted('update:modelValue') || []
    expect(events[events.length - 1]).toEqual(['清'])
  })
})