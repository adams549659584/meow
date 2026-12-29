/**
 * 注音（Bopomofo）输入辅助：把注音串转回拼音，复用 tvPinyin 的离线候选字库。
 *
 * Fongmi 的页面键盘有「注音」切换（面向台湾用户），但它自己不产候选字；
 * 这里把注音符号反查成拼音音节，这样切到注音后同样能走离线候选。
 * 映射表由 tvPinyinDict 的全部拼音音节反向生成，不手抄几百条容易漏的表。
 */
import { PINYIN_CHARS } from './tvPinyinDict'

const INITIALS: Record<string, string> = {
  zh: 'ㄓ',
  ch: 'ㄔ',
  sh: 'ㄕ',
  b: 'ㄅ',
  p: 'ㄆ',
  m: 'ㄇ',
  f: 'ㄈ',
  d: 'ㄉ',
  t: 'ㄊ',
  n: 'ㄋ',
  l: 'ㄌ',
  g: 'ㄍ',
  k: 'ㄎ',
  h: 'ㄏ',
  j: 'ㄐ',
  q: 'ㄑ',
  x: 'ㄒ',
  r: 'ㄖ',
  z: 'ㄗ',
  c: 'ㄘ',
  s: 'ㄙ',
}

const FINALS: Record<string, string> = {
  a: 'ㄚ',
  o: 'ㄛ',
  e: 'ㄜ',
  ê: 'ㄝ',
  ai: 'ㄞ',
  ei: 'ㄟ',
  ao: 'ㄠ',
  ou: 'ㄡ',
  an: 'ㄢ',
  en: 'ㄣ',
  ang: 'ㄤ',
  eng: 'ㄥ',
  er: 'ㄦ',
  i: 'ㄧ',
  ia: 'ㄧㄚ',
  ie: 'ㄧㄝ',
  iao: 'ㄧㄠ',
  iu: 'ㄧㄡ',
  ian: 'ㄧㄢ',
  in: 'ㄧㄣ',
  iang: 'ㄧㄤ',
  ing: 'ㄧㄥ',
  iong: 'ㄩㄥ',
  u: 'ㄨ',
  ua: 'ㄨㄚ',
  uo: 'ㄨㄛ',
  uai: 'ㄨㄞ',
  ui: 'ㄨㄟ',
  uan: 'ㄨㄢ',
  un: 'ㄨㄣ',
  uang: 'ㄨㄤ',
  ueng: 'ㄨㄥ',
  ong: 'ㄨㄥ',
  ü: 'ㄩ',
  üe: 'ㄩㄝ',
  üan: 'ㄩㄢ',
  ün: 'ㄩㄣ',
}

/** 零声母/整体认读等不能按「声母+韵母」机械拆的写法 */
const WHOLE: Record<string, string> = {
  yi: 'ㄧ',
  yin: 'ㄧㄣ',
  ying: 'ㄧㄥ',
  ya: 'ㄧㄚ',
  ye: 'ㄧㄝ',
  yao: 'ㄧㄠ',
  you: 'ㄧㄡ',
  yan: 'ㄧㄢ',
  yang: 'ㄧㄤ',
  yong: 'ㄩㄥ',
  yu: 'ㄩ',
  yue: 'ㄩㄝ',
  yuan: 'ㄩㄢ',
  yun: 'ㄩㄣ',
  yo: 'ㄧㄛ',
  wu: 'ㄨ',
  wa: 'ㄨㄚ',
  wo: 'ㄨㄛ',
  wai: 'ㄨㄞ',
  wei: 'ㄨㄟ',
  wan: 'ㄨㄢ',
  wen: 'ㄨㄣ',
  wang: 'ㄨㄤ',
  weng: 'ㄨㄥ',
  a: 'ㄚ',
  o: 'ㄛ',
  e: 'ㄜ',
  ai: 'ㄞ',
  ei: 'ㄟ',
  ao: 'ㄠ',
  ou: 'ㄡ',
  an: 'ㄢ',
  en: 'ㄣ',
  ang: 'ㄤ',
  eng: 'ㄥ',
  er: 'ㄦ',
  m: 'ㄇ',
  n: 'ㄋ',
  ng: 'ㄥ',
  hng: 'ㄏㄥ',
}

const APICAL = new Set(['zhi', 'chi', 'shi', 'ri', 'zi', 'ci', 'si'])
const ZERO_INITIAL = 'bpmfdtnlgkhjqxrzcs'

/** 拼音音节 → 注音符号（只覆盖词典里的 410 个合法音节） */
function pinyinToZhuyin(py: string): string {
  if (WHOLE[py]) return WHOLE[py]
  let s = py
  let ini = ''
  if (s.startsWith('zh') || s.startsWith('ch') || s.startsWith('sh')) {
    ini = s.slice(0, 2)
    s = s.slice(2)
  } else if (ZERO_INITIAL.includes(s[0])) {
    ini = s[0]
    s = s.slice(1)
  }
  if (!ini) return ''
  if (APICAL.has(py)) return INITIALS[ini] || ''
  if ('jqx'.includes(ini) && s.startsWith('u')) s = 'ü' + s.slice(1)
  if ((ini === 'n' || ini === 'l') && s === 'v') s = 'ü'
  if ((ini === 'n' || ini === 'l') && s === 'ue') s = 'üe'
  if (s === 'v') s = 'ü'
  if (s === 've') s = 'üe'
  if (s === 'van') s = 'üan'
  if (s === 'vn') s = 'ün'
  if (s.startsWith('v')) s = 'ü' + s.slice(1)
  const fin = FINALS[s]
  if (!fin) return ''
  return (INITIALS[ini] || '') + fin
}

const ZHUYIN_TO_PINYIN = new Map<string, string>()
for (const py of Object.keys(PINYIN_CHARS)) {
  const z = pinyinToZhuyin(py)
  if (z) ZHUYIN_TO_PINYIN.set(z, py)
}

/** 注音符号布局（37 个声母/介音/韵母，与 Fongmi/台湾注音键盘一致） */
export const ZHUYIN_ROWS = ['ㄅㄆㄇㄈㄉㄊㄋㄌㄍㄎㄏㄐ', 'ㄑㄒㄓㄔㄕㄖㄗㄘㄙㄧㄨㄩ', 'ㄚㄛㄜㄝㄞㄟㄠㄡㄢㄣㄤㄥㄦ']

/** 完整注音串 → 拼音音节；未拼完/非法组合返回空串 */
export function zhuyinToPinyin(input: string): string {
  const s = (input || '').trim()
  if (!s) return ''
  return ZHUYIN_TO_PINYIN.get(s) || ''
}
