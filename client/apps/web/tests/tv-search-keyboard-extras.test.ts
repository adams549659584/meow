// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import TvSearchKeyboard from '../src/components/common/TvSearchKeyboard.vue'
import SearchSuggestPanel from '../src/components/common/SearchSuggestPanel.vue'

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
    await tap(wrapper, 'Q')
    await tap(wrapper, 'I')
    await tap(wrapper, 'N')
    await tap(wrapper, 'G')
    await tap(wrapper, '庆')
    const events = wrapper.emitted('update:modelValue') || []
    expect(events[events.length - 1]).toEqual(['a庆b'])
  })

  it('手机输入按钮发出 remote 事件；语音按钮只在系统有接收端时显示', async () => {
    const noSpeech = mount(TvSearchKeyboard, { props: { modelValue: '' } })
    expect(btn(noSpeech, '语音')).toBeUndefined()
    await tap(noSpeech, '手机')
    expect(noSpeech.emitted('remote')).toBeTruthy()

    const withSpeech = mount(TvSearchKeyboard, {
      props: { modelValue: '', speechAvailable: true, speechBusy: false },
    })
    expect(btn(withSpeech, '语音')).toBeTruthy()
    await tap(withSpeech, '语音')
    expect(withSpeech.emitted('speech')).toBeTruthy()
  })

  it('联想浮层：悬浮面板渲染词条、加载态与点击即搜', async () => {
    const loading = mount(SearchSuggestPanel, { props: { items: [], loading: true } })
    expect(loading.text()).toContain('正在联想')
    expect(loading.find('[data-tv-suggest]').exists()).toBe(true)
    const wrapper = mount(SearchSuggestPanel, {
      props: { items: ['你好，星期六 2026', '你的谎言也动听'] },
    })
    const item = wrapper.findAll('button').find((b) => b.text().includes('你的谎言也动听'))
    expect(item).toBeTruthy()
    await item!.trigger('click')
    expect(wrapper.emitted('pick')?.[0]).toEqual(['你的谎言也动听'])
  })

  it('中英键高亮当前语言，左右光标发出 cursor-change，工具栏不再重复放英文/站点/系统输入', async () => {
    const wrapper = mount(TvSearchKeyboard, { props: { modelValue: '你' } })
    const toolbarTexts = wrapper.findAll('.tvkb-tool').map((b) => b.text().trim())
    expect(toolbarTexts).not.toContain('英文')
    expect(toolbarTexts).not.toContain('拼音')
    expect(toolbarTexts).not.toContain('站点')
    expect(toolbarTexts).not.toContain('系统输入')

    const zhBtn = wrapper
      .findAll('button')
      .find((b) => (b.attributes('aria-label') || '').includes('当前拼音'))
    expect(zhBtn).toBeTruthy()
    expect(zhBtn!.find('.tvkb-lang-opt.is-on')?.text()).toBe('中')
    await zhBtn!.trigger('click')
    await nextTick()
    const enBtn = wrapper
      .findAll('button')
      .find((b) => (b.attributes('aria-label') || '').includes('当前英文'))
    expect(enBtn).toBeTruthy()
    expect(enBtn!.find('.tvkb-lang-opt.is-on')?.text()).toBe('英')

    const left = wrapper.findAll('button').find((b) => b.attributes('aria-label') === '光标左移')
    expect(left).toBeTruthy()
    await left!.trigger('click')
    await nextTick()
    expect(wrapper.emitted('cursor-change')?.some((e) => e[0] === 0)).toBe(true)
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