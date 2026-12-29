<script setup lang="ts">
/**
 * TV 横屏搜索页的内置键盘（对齐投影仪搜狗输入法的底部键盘样式）。
 *
 * 只在 TV 横屏、用户显式点击「内置键盘」按钮时由 SearchView 以底部弹框呈现：
 *  - 左侧独立数字区（1-9、，、0、。），右侧 A-Z 字母区 + 分词/中英/删除/光标/空格/搜索；
 *  - 9 键 / 26 键可切换：26 键按搜狗行列布局，9 键为传统九宫格（按 OK 展开字母组）；
 *  - 拼音走离线候选字，英文直接写入输入框；注音模式仍保留；
 *  - 所有样式使用老内核（Chromium 66）可解析的写法：显式 margin/grid-gap，不依赖 flex gap / color-mix / infinity 圆角。
 */
import { computed, nextTick, ref, watch } from 'vue'
import {
  formatPinyinBuffer,
  getPinyinCandidates,
  pickPinyinCandidate,
} from '@/utils/tvPinyin'
import { ZHUYIN_ROWS, zhuyinToPinyin } from '@/utils/tvZhuyin'

const props = defineProps<{
  modelValue: string
  /** 系统有语音识别接收端时才显示语音键（与 Fongmi CustomMic 同判据） */
  speechAvailable?: boolean
  speechBusy?: boolean
}>()
const emit = defineEmits<{
  (e: 'update:modelValue', v: string): void
  (e: 'cursor-change', v: number): void
  (e: 'confirm', v: string): void
  (e: 'close'): void
  (e: 'remote'): void
  (e: 'speech'): void
}>()

const text = ref(props.modelValue || '')
const comp = ref('')
const numMode = ref(false)
const zhuyinMode = ref(false)
/** 9 键 / 26 键布局（两者都支持拼音和英文） */
const layoutMode = ref<'26' | '9'>('26')
/** 语言模式：拼音（走候选字） / 英文（直接写入已提交文本） */
const inputLang = ref<'pinyin' | 'english'>('pinyin')
/** 9 键当前展开的字母组（如 abc），选完字母后收起 */
const t9Group = ref('')
const zhuyinBuf = ref('')
const lastKeyId = ref('a')
/** 光标落在已提交文本里的位置（0..text.length）；拼音缓冲始终插入在光标处 */
const cursor = ref(text.value.length)
watch(cursor, (v) => emit('cursor-change', v))
const keyEls = new Map<string, HTMLButtonElement>()
const pickerEls = new Map<string, HTMLButtonElement>()

type KeyDef = {
  id: string
  label: string
  act:
    | 'char'
    | 'digit'
    | 't9group'
    | 'sep'
    | 'back'
    | 'space'
    | 'clear'
    | 'toggle'
    | 'confirm'
    | 'close'
    | 'lang'
    | 'left'
    | 'right'
  char?: string
  /** 9 键按键上的字母分组（显示在数字下方） */
  sub?: string
  group?: string
  /** 9 键底部行跨列（空格占两格） */
  span?: number
}

function latinKey(c: string): KeyDef {
  return { id: c, label: c.toUpperCase(), act: 'char', char: c }
}

function rawCharKeys(s: string): KeyDef[] {
  return s.split('').map((c) => ({ id: c, label: c, act: 'char', char: c }))
}

function digitKey(id: string, digit: string): KeyDef {
  return { id, label: digit, act: 'digit', char: digit }
}

function punctKey(id: string, label: string): KeyDef {
  return { id, label, act: 'digit', char: label }
}

/** 功能键（分词/中英/符号/空格/收起/删除/光标）视觉上比字符键更收敛，走 field 底 */
function isFnKey(k: KeyDef): boolean {
  return (
    k.act === 'sep' ||
    k.act === 'lang' ||
    k.act === 'toggle' ||
    k.act === 'space' ||
    k.act === 'close' ||
    k.act === 'back' ||
    k.act === 'left' ||
    k.act === 'right'
  )
}

/** 搜狗 26 键样式：左侧 3×4 数字区 + 右侧 9 列字母/功能键（每列 4 行，第 9 列搜索占两行） */
const numPadKeys: KeyDef[] = [
  digitKey('n1', '1'),
  digitKey('n2', '2'),
  digitKey('n3', '3'),
  digitKey('n4', '4'),
  digitKey('n5', '5'),
  digitKey('n6', '6'),
  digitKey('n7', '7'),
  digitKey('n8', '8'),
  digitKey('n9', '9'),
  punctKey('ncomma', '，'),
  digitKey('n0', '0'),
  punctKey('nperiod', '。'),
]

const sogouColumns: KeyDef[][] = [
  [latinKey('a'), latinKey('h'), latinKey('o'), latinKey('v')],
  [latinKey('b'), latinKey('i'), latinKey('p'), latinKey('w')],
  [latinKey('c'), latinKey('j'), latinKey('q'), latinKey('x')],
  [latinKey('d'), latinKey('k'), latinKey('r'), latinKey('y')],
  [latinKey('e'), latinKey('l'), latinKey('s'), latinKey('z')],
  [latinKey('f'), latinKey('m'), latinKey('t'), { id: 'left', label: '←', act: 'left' }],
  [latinKey('g'), latinKey('n'), latinKey('u'), { id: 'right', label: '→', act: 'right' }],
  [
    { id: 'sep', label: '分词', act: 'sep' },
    { id: 'lang', label: '中/英', act: 'lang' },
    { id: 'sym', label: '123.!', act: 'toggle' },
    { id: 'space', label: '空格', act: 'space' },
  ],
  [
    { id: 'close', label: '收起', act: 'close' },
    { id: 'back', label: '⌫', act: 'back' },
    { id: 'confirm', label: '搜索', act: 'confirm' },
  ],
]

function t9Key(id: string, digit: string, letters: string): KeyDef {
  return { id, label: digit, sub: letters, act: 't9group', group: letters }
}

/** 传统九宫格：2-9 各自带字母组，按 OK 展开字母选择，拼音/英文共用 */
const t9Rows: KeyDef[][] = [
  [digitKey('t1', '1'), t9Key('t2', '2', 'abc'), t9Key('t3', '3', 'def')],
  [t9Key('t4', '4', 'ghi'), t9Key('t5', '5', 'jkl'), t9Key('t6', '6', 'mno')],
  [t9Key('t7', '7', 'pqrs'), t9Key('t8', '8', 'tuv'), t9Key('t9', '9', 'wxyz')],
  [
    { id: 't_sym', label: '符号', act: 'toggle' },
    { id: 'lang', label: '中/英', act: 'lang' },
    digitKey('t0', '0'),
    { id: 't_back', label: '⌫', act: 'back' },
  ],
  [
    { id: 't_space', label: '空格', act: 'space', span: 2 },
    { id: 't_confirm', label: '搜索', act: 'confirm' },
  ],
]

const symbolRows = computed<KeyDef[][]>(() => {
  const back = layoutMode.value === '9' ? '返回' : 'ABC'
  return [
    rawCharKeys('1234567890'),
    [
      ...rawCharKeys('-_:;,.?!/'),
      { id: 'back', label: '⌫', act: 'back' },
    ],
    [...rawCharKeys('@#%&*()[]'), { id: 'toggle', label: back, act: 'toggle' }],
  ]
})

const zhuyinRows = computed<KeyDef[][]>(() => {
  const rs = ZHUYIN_ROWS.map((s) => rawCharKeys(s))
  rs[rs.length - 1].push({ id: 'back', label: '⌫', act: 'back' })
  return rs
})

const rows = computed(() =>
  zhuyinMode.value
    ? zhuyinRows.value
    : numMode.value
      ? symbolRows.value
      : layoutMode.value === '9'
        ? t9Rows
        : [],
)
const zhuyinPinyin = computed(() => (zhuyinMode.value ? zhuyinToPinyin(zhuyinBuf.value) : ''))
const candidates = computed(() =>
  zhuyinMode.value
    ? getPinyinCandidates(zhuyinPinyin.value)
    : inputLang.value === 'english'
      ? []
      : getPinyinCandidates(comp.value),
)
const compDisplay = computed(() => formatPinyinBuffer(comp.value))
const composing = computed(() => !!comp.value || (zhuyinMode.value && !!zhuyinBuf.value))
const beforeText = computed(() => text.value.slice(0, cursor.value))
const afterText = computed(() => text.value.slice(cursor.value))
const langLabel = computed(() =>
  zhuyinMode.value ? '注音' : inputLang.value === 'english' ? '英文' : '拼音',
)
const showTopClose = computed(
  () => layoutMode.value === '9' || zhuyinMode.value || numMode.value,
)

function tvFocus(el: HTMLElement | undefined) {
  if (!el) return
  const w = window as unknown as {
    __meowTvFocus?: (target: Element, pin?: boolean) => boolean
  }
  if (document.documentElement.dataset.tv === '1' && typeof w.__meowTvFocus === 'function') {
    w.__meowTvFocus(el, true)
  } else {
    try {
      el.focus()
    } catch {
      /* 忽略 */
    }
  }
}

function setKeyRef(id: string, el: unknown) {
  if (el instanceof HTMLButtonElement) keyEls.set(id, el)
  else keyEls.delete(id)
}

function setPickerRef(ch: string, el: unknown) {
  if (el instanceof HTMLButtonElement) pickerEls.set(ch, el)
  else pickerEls.delete(ch)
}

function firstKeyId(): string {
  if (zhuyinMode.value) return ZHUYIN_ROWS[0][0]
  if (numMode.value) return symbolRows.value[0][0].id
  if (layoutMode.value === '9') return 't2'
  return 'a'
}

function focusFirst() {
  const id = firstKeyId()
  lastKeyId.value = id
  tvFocus(keyEls.get(id))
}

function syncText() {
  emit('update:modelValue', text.value)
}

/** 在光标处插入已提交文本并同步输入框（结果始终留在光标后） */
function insertAtCursor(s: string) {
  if (!s) return
  const p = cursor.value
  text.value = text.value.slice(0, p) + s + text.value.slice(p)
  cursor.value = p + s.length
  syncText()
}

function pick(ch: string) {
  if (zhuyinMode.value) {
    if (!zhuyinPinyin.value) return
    zhuyinBuf.value = ''
    insertAtCursor(ch)
  } else {
    if (!comp.value) return
    const r = pickPinyinCandidate(comp.value, ch)
    comp.value = r.rest
    insertAtCursor(r.char)
  }
  nextTick(() => tvFocus(keyEls.get(lastKeyId.value) || keyEls.get(firstKeyId())))
}

/** 把尚未选字的拼音/注音缓冲按字面落盘（切换布局/语言时避免吞掉已输入内容） */
function flushComposition() {
  let raw = ''
  if (zhuyinMode.value && zhuyinBuf.value) raw = zhuyinToPinyin(zhuyinBuf.value) || ''
  else if (!zhuyinMode.value && comp.value) raw = comp.value.replace(/'/g, '')
  comp.value = ''
  zhuyinBuf.value = ''
  t9Group.value = ''
  if (raw) insertAtCursor(raw)
}

function appendChar(ch: string) {
  if (zhuyinMode.value) zhuyinBuf.value += ch
  else if (inputLang.value === 'english') insertAtCursor(ch)
  else comp.value += ch
}

function backspace() {
  if (zhuyinMode.value && zhuyinBuf.value) {
    zhuyinBuf.value = zhuyinBuf.value.slice(0, -1)
    return
  }
  if (comp.value) {
    comp.value = comp.value.slice(0, -1)
    return
  }
  if (cursor.value > 0) {
    const p = cursor.value
    text.value = text.value.slice(0, p - 1) + text.value.slice(p)
    cursor.value = p - 1
    syncText()
  }
}

function clearAll() {
  const had = !!text.value || !!comp.value || !!zhuyinBuf.value
  text.value = ''
  comp.value = ''
  zhuyinBuf.value = ''
  t9Group.value = ''
  cursor.value = 0
  if (had) syncText()
}

/** 光标左/右移动；拼音/注音缓冲未选完时先不移动，避免插入位置和未选拼音错位 */
function moveCursor(dir: -1 | 1) {
  if (composing.value) return
  const next = Math.max(0, Math.min(text.value.length, cursor.value + dir))
  cursor.value = next
}

function toggleZhuyin() {
  flushComposition()
  zhuyinMode.value = !zhuyinMode.value
  comp.value = ''
  zhuyinBuf.value = ''
  numMode.value = false
  t9Group.value = ''
  if (zhuyinMode.value) {
    layoutMode.value = '26'
    inputLang.value = 'pinyin'
  }
  nextTick(focusFirst)
}

/** 9 键 / 26 键切换：两种布局都支持拼音与英文 */
function toggleLayout() {
  flushComposition()
  layoutMode.value = layoutMode.value === '26' ? '9' : '26'
  zhuyinMode.value = false
  zhuyinBuf.value = ''
  numMode.value = false
  t9Group.value = ''
  nextTick(focusFirst)
}

/** 拼音 / 英文切换：英文直接写入文本，不弹候选字 */
function toggleLanguage() {
  flushComposition()
  const next = !zhuyinMode.value && inputLang.value === 'english' ? 'pinyin' : 'english'
  zhuyinMode.value = false
  zhuyinBuf.value = ''
  inputLang.value = next
  numMode.value = false
  t9Group.value = ''
}

/** 9 键：按 OK 展开该键的字母组，焦点移到第一个字母；选完字母回到原按键 */
function openT9Group(k: KeyDef) {
  lastKeyId.value = k.id
  t9Group.value = k.group || ''
  nextTick(() => {
    const first = t9Group.value.charAt(0)
    tvFocus(pickerEls.get(first) || keyEls.get(k.id))
  })
}

function pickT9Letter(ch: string) {
  appendChar(ch)
  t9Group.value = ''
  nextTick(() => tvFocus(keyEls.get(lastKeyId.value) || keyEls.get(firstKeyId())))
}

/** 数字/标点直接写进已提交文本（拼音/注音缓冲若还在，先按字面落盘再拼） */
function pressDigit(ch: string) {
  t9Group.value = ''
  const p = cursor.value
  let raw = ''
  if (zhuyinMode.value && zhuyinBuf.value) {
    raw = zhuyinToPinyin(zhuyinBuf.value) || ''
    zhuyinBuf.value = ''
  } else if (comp.value) {
    raw = comp.value.replace(/'/g, '')
    comp.value = ''
  }
  text.value = text.value.slice(0, p) + raw + ch + text.value.slice(p)
  cursor.value = p + raw.length + 1
  syncText()
}

function pressKey(k: KeyDef) {
  if (k.act === 't9group') {
    openT9Group(k)
    return
  }
  t9Group.value = ''
  if (k.act === 'lang') {
    toggleLanguage()
    return
  }
  if (k.act === 'left') {
    moveCursor(-1)
    return
  }
  if (k.act === 'right') {
    moveCursor(1)
    return
  }
  if (k.act === 'digit' && k.char) {
    pressDigit(k.char)
    return
  }
  if (k.act === 'char' && k.char) {
    lastKeyId.value = k.id
    appendChar(k.char)
    return
  }
  if (k.act === 'sep') {
    lastKeyId.value = k.id
    if (!zhuyinMode.value && inputLang.value !== 'english' && comp.value && !comp.value.endsWith("'")) {
      comp.value += "'"
    }
    return
  }
  if (k.act === 'back') {
    backspace()
    return
  }
  if (k.act === 'space') {
    lastKeyId.value = k.id
    if (candidates.value.length) {
      pick(candidates.value[0])
      return
    }
    if (zhuyinMode.value) {
      // 注音串没拼成合法音节时不提交半截符号，空格只当普通间隔
      if (!zhuyinBuf.value) insertAtCursor(' ')
      return
    }
    if (inputLang.value === 'english') {
      insertAtCursor(' ')
      return
    }
    // 没候选（英文/符号）时空格把缓冲按字面提交再补空格，避免缓冲一直悬着
    const raw = comp.value.replace(/'/g, '')
    comp.value = ''
    insertAtCursor(raw + ' ')
    return
  }
  if (k.act === 'clear') {
    clearAll()
    return
  }
  if (k.act === 'toggle') {
    numMode.value = !numMode.value
    t9Group.value = ''
    nextTick(focusFirst)
    return
  }
  if (k.act === 'confirm') {
    finish()
    return
  }
  if (k.act === 'close') {
    emit('close')
    return
  }
}

function finish() {
  // 未选候选的拼音按字面拼进关键词（英文名/数字检索仍可用；中文需先选候选字）
  const raw = zhuyinMode.value
    ? zhuyinToPinyin(zhuyinBuf.value) || ''
    : inputLang.value === 'english'
      ? ''
      : comp.value.replace(/'/g, '')
  comp.value = ''
  zhuyinBuf.value = ''
  t9Group.value = ''
  const p = cursor.value
  const merged = text.value.slice(0, p) + raw + text.value.slice(p)
  const out = merged.trim()
  text.value = out
  cursor.value = Math.min(p + raw.length, out.length)
  emit('update:modelValue', out)
  emit('confirm', out)
}

watch(
  () => props.modelValue,
  (v) => {
    const next = v || ''
    // 自己 syncText 触发的回流 next === text；不等说明是外部替换（手机输入/语音/清空）
    if (next !== text.value) {
      text.value = next
      comp.value = ''
      zhuyinBuf.value = ''
      t9Group.value = ''
      cursor.value = next.length
    }
  },
)

defineExpose({ focusFirst })
</script>

<template>
  <div class="tv-search-keyboard" role="group" aria-label="搜索键盘">
    <div class="tvkb-inner">
      <!-- 输入状态 / 拼音缓冲 / 光标位置 + 功能按钮 -->
      <div class="tvkb-top">
        <div class="tvkb-status">
          <template v-if="zhuyinMode && zhuyinBuf">
            <span class="tvkb-dim">注音：</span>
            <span class="tvkb-comp">{{ zhuyinBuf }}</span>
          </template>
          <template v-else-if="comp">
            <span class="tvkb-dim">拼音：</span>
            <span class="tvkb-comp">{{ compDisplay }}</span>
          </template>
          <template v-else-if="text">
            <span class="tvkb-dim">输入：</span>
            <span class="tvkb-text">{{ beforeText }}<span class="tvkb-caret">|</span>{{ afterText }}</span>
          </template>
          <span v-else class="tvkb-dim">
            {{ layoutMode === '9' ? '9键' : '26键' }} · {{ langLabel }} · 遥控器方向键选键，OK 输入
          </span>
        </div>
        <div class="tvkb-tools">
          <button
            type="button"
            class="tvkb-tool"
            aria-label="光标左移"
            @click="moveCursor(-1)"
          >
            ←
          </button>
          <button
            type="button"
            class="tvkb-tool"
            aria-label="光标右移"
            @click="moveCursor(1)"
          >
            →
          </button>
          <button
            type="button"
            class="tvkb-tool"
            aria-label="切换九键和二十六键"
            :title="layoutMode === '9' ? '切换到 26 键' : '切换到 9 键'"
            @click="toggleLayout"
          >
            {{ layoutMode === '9' ? '26键' : '9键' }}
          </button>
          <button
            type="button"
            class="tvkb-tool"
            aria-label="手机扫码输入"
            @click="emit('remote')"
          >
            手机
          </button>
          <button
            v-if="speechAvailable"
            type="button"
            class="tvkb-tool"
            aria-label="语音输入"
            :disabled="speechBusy"
            @click="emit('speech')"
          >
            {{ speechBusy ? '听写…' : '语音' }}
          </button>
          <button
            type="button"
            class="tvkb-tool"
            aria-label="切换注音输入"
            @click="toggleZhuyin"
          >
            {{ zhuyinMode ? 'ABC' : '注音' }}
          </button>
          <button
            type="button"
            class="tvkb-tool"
            aria-label="清空输入"
            @click="clearAll"
          >
            清空
          </button>
          <button
            v-if="showTopClose"
            type="button"
            class="tvkb-tool"
            aria-label="收起键盘"
            @click="emit('close')"
          >
            收起
          </button>
        </div>
      </div>

      <!-- 候选字 -->
      <div v-if="candidates.length" class="tvkb-cands">
        <button
          v-for="(c, i) in candidates"
          :key="c + i"
          type="button"
          class="tvkb-cand"
          @click="pick(c)"
        >
          {{ c }}
        </button>
      </div>

      <!-- 9 键字母选择：按 OK 展开当前数字键上的字母组，方向键选字母 -->
      <div
        v-if="layoutMode === '9' && !numMode && !zhuyinMode && t9Group"
        class="tvkb-t9pick"
      >
        <span class="tvkb-pick-label">选择字母</span>
        <button
          v-for="c in t9Group.split('')"
          :key="c"
          :ref="(el) => setPickerRef(c, el)"
          type="button"
          class="tvkb-t9-letter"
          @click="pickT9Letter(c)"
        >
          {{ c.toUpperCase() }}
        </button>
      </div>

      <!-- 26 键：对齐搜狗投影仪键盘：左侧数字区 + 右侧 A-Z/功能键 -->
      <div v-if="!zhuyinMode && !numMode && layoutMode === '26'" class="tvkb-sogou">
        <div class="tvkb-numpad">
          <button
            v-for="k in numPadKeys"
            :key="k.id"
            :ref="(el) => setKeyRef(k.id, el)"
            type="button"
            class="tvkb-key"
            :data-tv-first="k.id === firstKeyId() ? true : undefined"
            @click="pressKey(k)"
          >
            {{ k.label }}
          </button>
        </div>
        <div class="tvkb-sogou-grid">
          <div
            v-for="(col, ci) in sogouColumns"
            :key="ci"
            class="tvkb-sogou-col"
            :data-tv-col="'kb-sogou-' + ci"
          >
            <button
              v-for="k in col"
              :key="k.id"
              :ref="(el) => setKeyRef(k.id, el)"
              type="button"
              class="tvkb-key tvkb-sogou-key"
              :class="{
                'tvkb-fn-key': isFnKey(k),
                'tvkb-search-key': k.id === 'confirm',
              }"
              :data-tv-first="k.id === firstKeyId() ? true : undefined"
              :aria-label="
                k.act === 'lang'
                  ? inputLang === 'english'
                    ? '当前英文，切换到拼音'
                    : '当前拼音，切换到英文'
                  : undefined
              "
              @click="pressKey(k)"
            >
              <span v-if="k.act === 'lang'" class="tvkb-lang-switch">
                <span class="tvkb-lang-opt" :class="{ 'is-on': inputLang !== 'english' }">中</span>
                <span class="tvkb-lang-sep">/</span>
                <span class="tvkb-lang-opt" :class="{ 'is-on': inputLang === 'english' }">英</span>
              </span>
              <template v-else>{{ k.label }}</template>
            </button>
          </div>
        </div>
      </div>

      <!-- 9 键 / 符号 / 注音：同一底部弹框内的行布局 -->
      <div v-else class="tvkb-alt" :class="{ 'tvkb-t9': layoutMode === '9' && !zhuyinMode && !numMode }">
        <div v-for="(row, ri) in rows" :key="ri" class="tvkb-flex-row">
          <button
            v-for="k in row"
            :key="k.id"
            :ref="(el) => setKeyRef(k.id, el)"
            type="button"
            class="tvkb-key"
            :class="{
              'tvkb-key-wide': k.act === 'back',
              'tvkb-t9-key': !!k.sub,
              'tvkb-fn-key': !k.sub && isFnKey(k),
              'tvkb-go': k.act === 'confirm',
            }"
            :style="k.span ? { flexGrow: k.span } : undefined"
            :data-tv-first="k.id === firstKeyId() ? true : undefined"
            :aria-label="
              k.act === 'lang'
                ? inputLang === 'english'
                  ? '当前英文，切换到拼音'
                  : '当前拼音，切换到英文'
                : undefined
            "
            @click="pressKey(k)"
          >
            <template v-if="k.sub">
              <span class="tvkb-t9-digit">{{ k.label }}</span>
              <span class="tvkb-t9-sub">{{ k.sub }}</span>
            </template>
            <span v-else-if="k.act === 'lang'" class="tvkb-lang-switch">
              <span class="tvkb-lang-opt" :class="{ 'is-on': inputLang !== 'english' }">中</span>
              <span class="tvkb-lang-sep">/</span>
              <span class="tvkb-lang-opt" :class="{ 'is-on': inputLang === 'english' }">英</span>
            </span>
            <template v-else>{{ k.label }}</template>
          </button>
        </div>
        <div v-if="zhuyinMode || numMode" class="tvkb-flex-row tvkb-alt-actions">
          <button
            type="button"
            class="tvkb-key tvkb-fn-key"
            style="flex-grow: 2"
            @click="pressKey({ id: 'space', label: '空格', act: 'space' })"
          >
            空格
          </button>
          <button
            type="button"
            class="tvkb-key tvkb-fn-key"
            @click="pressKey({ id: 'close', label: '收起', act: 'close' })"
          >
            收起
          </button>
          <button
            type="button"
            class="tvkb-key tvkb-go"
            @click="pressKey({ id: 'confirm', label: '搜索', act: 'confirm' })"
          >
            搜索
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tv-search-keyboard {
  width: 100%;
  box-sizing: border-box;
  padding: 10px 16px 12px;
  /* 跟应用设计 token 走：底层面板用 surface、卡片/描边用 card/line，换肤自动跟随 */
  background: var(--color-surface, #1a1d2b);
  border-top: 1px solid var(--color-line-hover, rgba(255, 255, 255, 0.12));
  border-top-left-radius: var(--radius-modal, 22px);
  border-top-right-radius: var(--radius-modal, 22px);
  color: var(--color-ink, #fff);
  box-shadow: 0 -12px 32px rgb(var(--shadow-rgb) / 0.28);
}
.tvkb-inner {
  width: 100%;
  max-width: 1040px;
  margin: 0 auto;
}
.tvkb-top {
  display: flex;
  align-items: center;
  min-height: 30px;
  margin-bottom: 8px;
}
.tvkb-status {
  flex: 1 1 0;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 12px;
  line-height: 1.2;
}
.tvkb-dim {
  color: var(--color-ink-3, #7a8095);
}
.tvkb-comp {
  font-size: 16px;
  color: var(--color-accent, #03dac5);
  text-decoration: underline;
  text-decoration-style: dashed;
  text-underline-offset: 4px;
}
.tvkb-text {
  color: var(--color-ink-2, #b8bdcc);
}
.tvkb-caret {
  color: var(--color-accent, #03dac5);
  font-weight: 700;
}
.tvkb-tools {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
}
.tvkb-tool {
  height: 28px;
  margin-left: 6px;
  padding: 0 10px;
  border: 1px solid var(--color-line, rgba(255, 255, 255, 0.06));
  border-radius: 9999px;
  background: var(--color-card, rgba(255, 255, 255, 0.055));
  color: var(--color-ink-2, #b8bdcc);
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  font-family: inherit;
}
.tvkb-tool:hover,
.tvkb-tool:active {
  background: var(--color-card-hover, rgba(255, 255, 255, 0.085));
  border-color: var(--color-line-hover, rgba(255, 255, 255, 0.12));
  color: var(--color-ink, #fff);
}
.tvkb-tool:disabled {
  opacity: 0.5;
}
.tvkb-cands {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  max-height: 80px;
  margin: 0 0 8px;
  overflow-y: auto;
}
.tvkb-cand {
  height: 34px;
  min-width: 40px;
  margin: 0 6px 6px 0;
  padding: 0 10px;
  border: 1px solid var(--color-line, rgba(255, 255, 255, 0.06));
  border-radius: var(--radius-md, 10px);
  background: var(--color-card, rgba(255, 255, 255, 0.055));
  color: var(--color-ink, #fff);
  font-size: 17px;
  font-weight: 500;
  font-family: inherit;
}
.tvkb-cand:hover,
.tvkb-cand:active {
  background: var(--color-card-hover, rgba(255, 255, 255, 0.085));
  border-color: var(--color-line-hover, rgba(255, 255, 255, 0.12));
}
.tvkb-t9pick {
  display: flex;
  align-items: center;
  min-height: 44px;
  margin: 0 0 8px;
  padding: 0 10px;
  border: 1px solid var(--color-line, rgba(255, 255, 255, 0.06));
  border-radius: var(--radius-lg, 14px);
  background: var(--color-card-sunken, rgba(255, 255, 255, 0.03));
}
.tvkb-pick-label {
  flex: 0 0 auto;
  margin-right: 10px;
  font-size: 12px;
  color: var(--color-ink-3, #7a8095);
}
.tvkb-t9-letter {
  width: 46px;
  height: 34px;
  margin-right: 6px;
  border: 1px solid var(--color-line, rgba(255, 255, 255, 0.06));
  border-radius: var(--radius-md, 10px);
  background: var(--color-card, rgba(255, 255, 255, 0.055));
  color: var(--color-ink, #fff);
  font-size: 18px;
  font-weight: 500;
  font-family: inherit;
}
.tvkb-t9-letter:hover,
.tvkb-t9-letter:active {
  background: var(--color-card-hover, rgba(255, 255, 255, 0.085));
}
/* 输入面板里的中/英切换：当前语言用 accent 实心块高亮，避免和右侧工具栏重复且一眼看出状态 */
.tvkb-lang-switch {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  vertical-align: middle;
}
.tvkb-lang-opt {
  padding: 2px 4px;
  border-radius: 5px;
  color: var(--color-ink-3, #7a8095);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.1;
}
.tvkb-lang-opt.is-on {
  background: var(--color-accent, #03dac5);
  color: var(--color-on-accent, #0a0b11);
  font-weight: 700;
}
.tvkb-lang-sep {
  margin: 0 1px;
  color: var(--color-ink-3, #7a8095);
  font-size: 10px;
  line-height: 1;
}
.tvkb-sogou {
  display: flex;
  align-items: flex-start;
}
.tvkb-numpad {
  flex: 0 0 180px;
  width: 180px;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  grid-gap: 6px;
  gap: 6px;
}
.tvkb-sogou-grid {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  margin-left: 40px;
}
.tvkb-sogou-col {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.tvkb-sogou-col + .tvkb-sogou-col {
  margin-left: 6px;
}
.tvkb-sogou-col > * + * {
  margin-top: 6px;
}
.tvkb-key {
  height: 44px;
  box-sizing: border-box;
  padding: 0;
  border: 1px solid var(--color-line, rgba(255, 255, 255, 0.06));
  border-radius: var(--radius-md, 10px);
  background: var(--color-card, rgba(255, 255, 255, 0.055));
  color: var(--color-ink, #fff);
  font-size: 18px;
  font-weight: 500;
  line-height: 1;
  font-family: inherit;
}
.tvkb-key:hover,
.tvkb-key:active {
  background: var(--color-card-hover, rgba(255, 255, 255, 0.085));
  border-color: var(--color-line-hover, rgba(255, 255, 255, 0.12));
}
.tvkb-fn-key {
  background: var(--color-field, rgba(0, 0, 0, 0.3));
  color: var(--color-ink-2, #b8bdcc);
  font-size: 14px;
}
.tvkb-fn-key:hover,
.tvkb-fn-key:active {
  background: var(--color-card-hover, rgba(255, 255, 255, 0.085));
  color: var(--color-ink, #fff);
}
.tvkb-sogou-key {
  width: 100%;
  flex: 0 0 auto;
}
.tvkb-sogou-col:last-child > .tvkb-search-key,
.tvkb-search-key {
  height: 94px;
  font-size: 16px;
  font-weight: 700;
  background: var(--color-accent, #03dac5);
  border-color: transparent;
  color: var(--color-on-accent, #0a0b11);
}
.tvkb-search-key:hover,
.tvkb-search-key:active {
  background: var(--color-accent-dim, #02b3a2);
  border-color: transparent;
  color: var(--color-on-accent, #0a0b11);
}
.tvkb-flex-row {
  display: flex;
}
.tvkb-flex-row + .tvkb-flex-row {
  margin-top: 6px;
}
.tvkb-flex-row .tvkb-key {
  flex: 1 1 0;
  min-width: 0;
}
.tvkb-flex-row .tvkb-key + .tvkb-key {
  margin-left: 6px;
}
.tvkb-flex-row .tvkb-key-wide {
  flex: 1.35 1 0;
}
.tvkb-alt {
  max-width: 820px;
  margin: 0 auto;
}
.tvkb-t9 {
  max-width: 560px;
}
.tvkb-t9-key {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  line-height: 1.05;
}
.tvkb-t9-digit {
  font-size: 15px;
  font-weight: 600;
}
.tvkb-t9-sub {
  margin-top: 2px;
  font-size: 10px;
  color: var(--color-ink-3, #7a8095);
  letter-spacing: 0.04em;
}
.tvkb-alt-actions .tvkb-key {
  height: 42px;
  font-size: 14px;
}
.tvkb-alt-actions .tvkb-go,
.tvkb-key.tvkb-go {
  background: var(--color-accent, #03dac5);
  border-color: transparent;
  color: var(--color-on-accent, #0a0b11);
  font-weight: 700;
  font-size: 15px;
}
.tvkb-alt-actions .tvkb-go:hover,
.tvkb-alt-actions .tvkb-go:active,
.tvkb-key.tvkb-go:hover,
.tvkb-key.tvkb-go:active {
  background: var(--color-accent-dim, #02b3a2);
  border-color: transparent;
  color: var(--color-on-accent, #0a0b11);
}
</style>