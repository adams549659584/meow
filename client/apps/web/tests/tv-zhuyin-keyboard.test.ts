import { describe, expect, it } from 'vitest'
import { getPinyinCandidates } from '../src/utils/tvPinyin'
import { zhuyinToPinyin } from '../src/utils/tvZhuyin'

describe('TV 注音键盘：注音反查拼音', () => {
  it('常用音节应反查到正确拼音并复用离线候选字', () => {
    expect(zhuyinToPinyin('ㄑㄧㄥ')).toBe('qing')
    expect(zhuyinToPinyin('ㄓㄨㄥ')).toBe('zhong')
    expect(zhuyinToPinyin('ㄒㄩㄥ')).toBe('xiong')
    expect(zhuyinToPinyin('ㄋㄩ')).toBe('nv')
    expect(zhuyinToPinyin('ㄩㄢ')).toBe('yuan')
    const py = zhuyinToPinyin('ㄑㄧㄥ')
    expect(getPinyinCandidates(py)).toContain('清')
  })

  it('未拼完/非法注音串返回空串，不抛错', () => {
    expect(zhuyinToPinyin('')).toBe('')
    expect(zhuyinToPinyin('ㄑ')).toBe('')
    expect(zhuyinToPinyin('ㄅㄅ')).toBe('')
  })
})