import { describe, expect, it } from 'vitest'
import {
  formatPinyinBuffer,
  getPinyinCandidates,
  pickPinyinCandidate,
  splitFirstPinyin,
} from '../src/utils/tvPinyin'

/**
 * TV 搜索内置键盘的拼音切分/候选逻辑契约。
 *
 * 用户反馈（2026-12-17）：TV 搜索时弹系统输入法难用，希望 App 自带输入界面。
 * 这里只测纯逻辑，DOM/遥控焦点由 tv-nav 自己的测试覆盖。
 */
describe('TV 拼音键盘：音节切分', () => {
  it('整串是合法音节时直接取整串', () => {
    expect(splitFirstPinyin('qing')).toEqual({ first: 'qing', rest: '' })
  })

  it('多音节按最少音节切分，并取较长的第一音节', () => {
    // 方案 = fang'an（fang+an），不是 fan+gan
    expect(splitFirstPinyin('fangan')).toEqual({ first: 'fang', rest: 'an' })
    // 庆余年 = qing+yu+nian（余是 yu，不是 yun）
    expect(splitFirstPinyin('qingyunian')).toEqual({ first: 'qing', rest: 'yunian' })
    expect(splitFirstPinyin('yunian')).toEqual({ first: 'yu', rest: 'nian' })
  })

  it('未打完的音节留在 rest 里，继续输入后可切出', () => {
    expect(splitFirstPinyin('qingy')).toEqual({ first: 'qing', rest: 'y' })
    expect(splitFirstPinyin('q')).toEqual({ first: '', rest: 'q' })
  })

  it("用 ' 手动分词可强制歧义切分", () => {
    expect(splitFirstPinyin("xi'an")).toEqual({ first: 'xi', rest: 'an' })
    expect(splitFirstPinyin("fang'an")).toEqual({ first: 'fang', rest: 'an' })
  })
})

describe('TV 拼音键盘：候选与选字', () => {
  it('候选字不超过 16 个，且 qing 能选到常用字', () => {
    const c = getPinyinCandidates('qing')
    expect(c.length).toBeGreaterThan(0)
    expect(c.length).toBeLessThanOrEqual(16)
    expect(c).toContain('清')
  })

  it('选字消费掉第一个音节，剩余拼音继续可用', () => {
    const r = pickPinyinCandidate('qingyunian', '庆')
    expect(r).toEqual({ char: '庆', rest: 'yunian' })
    expect(getPinyinCandidates(r.rest)).toContain('余')
    // 再选「余」后剩下 nian → 能选到「年」
    const r2 = pickPinyinCandidate(r.rest, '余')
    expect(r2.rest).toBe('nian')
    expect(getPinyinCandidates(r2.rest)).toContain('年')
  })

  it('空输入/纯未完成音没有候选，不抛错', () => {
    expect(getPinyinCandidates('')).toEqual([])
    expect(getPinyinCandidates('q')).toEqual([])
    expect(pickPinyinCandidate('', 'x')).toEqual({ char: 'x', rest: '' })
  })

  it('展示缓冲按音节加空格；去掉引号不显示', () => {
    expect(formatPinyinBuffer('qingyunian')).toBe('qing yu nian')
    expect(formatPinyinBuffer("xi'an")).toBe('xi an')
  })

  it('多拼整词：qingyunian / qingyvnian 都能出「庆余年」并直接上屏', () => {
    expect(formatPinyinBuffer('qingyvnian')).toBe('qing yu nian')
    expect(splitFirstPinyin('qingyvnian')).toEqual({ first: 'qing', rest: 'yunian' })
    expect(getPinyinCandidates('qingyunian')[0]).toBe('庆余年')
    expect(getPinyinCandidates('qingyvnian')).toContain('庆余年')
    expect(getPinyinCandidates('qingyunian').length).toBeLessThanOrEqual(16)
    expect(pickPinyinCandidate('qingyunian', '庆余年')).toEqual({ char: '庆余年', rest: '' })
    expect(pickPinyinCandidate('qingyvnian', '庆余年')).toEqual({ char: '庆余年', rest: '' })
  })

  it('常用多音节词也能直接出整词候选（电影/中国/狂飙/你的名字）', () => {
    expect(getPinyinCandidates('dianying')).toContain('电影')
    expect(getPinyinCandidates('zhongguo')).toContain('中国')
    expect(getPinyinCandidates('kuangbiao')).toContain('狂飙')
    expect(getPinyinCandidates('nidemingzi')).toContain('你的名字')
    expect(getPinyinCandidates('liulangdiqiu')).toContain('流浪地球')
  })

  it('rime-ice 裁剪词库覆盖长片名与常见简称（知否/喜羊羊/熊出没）', () => {
    expect(getPinyinCandidates('zhifou')).toContain('知否')
    expect(getPinyinCandidates('zhifouzhifouyingshilvfeihongshou')).toContain('知否知否应是绿肥红瘦')
    expect(getPinyinCandidates('xiyangyangyuhuitailang')).toContain('喜羊羊与灰太狼')
    expect(getPinyinCandidates('xiongchumozhiduobaoxiongbing')).toContain('熊出没之夺宝熊兵')
    expect(pickPinyinCandidate('zhifou', '知否')).toEqual({ char: '知否', rest: '' })
  })
})