<script setup lang="ts">
/**
 * TV 横屏搜索页的内置拼音键盘（只在 TV 横屏渲染）。
 *
 * 参考 Fongmi / 影视仓的页面键盘，但不抢系统输入法：
 *  - 遥控器方向键在 26 键网格 / 候选字 / 功能键之间移动，OK 选择；
 *  - 输入拼音后离线切音节并给出候选字（最多 16 个），选字后自动填进搜索框；
 *  - 英文/数字可直接输入，未选候选的拼音按字面拼进关键词；
 *  - 底部「系统输入」仍可切回原生输入法（语音输入、生僻字时用），
 *    竖屏 TV 和其他端完全不走这个组件。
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
  (e: 'confirm', v: string): void
  (e: 'close'): void
  (e: 'system'): void
  (e: 'remote'): void
  (e: 'speech'): void
}>()

const text = ref(props.modelValue || '')
const comp = ref('')
const numMode = ref(false)
const zhuyinMode = ref(false)
const zhuyinBuf = ref('')
const lastKeyId = ref('q')
/** 光标落在已提交文本里的位置（0..text.length）；拼音缓冲始终插入在光标处 */
const cursor = ref(text.value.length)
const keyEls = new Map<string, HTMLButtonElement>()

type KeyDef = {
  id: string
  label: string
  act: 'char' | 'sep' | 'back' | 'space' | 'clear' | 'toggle' | 'confirm' | 'close' | 'system'
  char?: string
}

function charKeys(s: string): KeyDef[] {
  return s.split('').map((c) => ({ id: c, label: c, act: 'char', char: c }))
}

const letterRows: KeyDef[][] = [
  charKeys('qwertyuiop'),
  [
    ...charKeys('asdfghjkl'),
    { id: 'back', label: '⌫', act: 'back' },
  ],
  [
    ...charKeys('zxcvbnm'),
    { id: 'sep', label: "分词 '", act: 'sep' },
    { id: 'toggle', label: '123', act: 'toggle' },
  ],
]

const symbolRows: KeyDef[][] = [
  charKeys('1234567890'),
  [
    ...charKeys('-_:;,.?!/'),
    { id: 'back', label: '⌫', act: 'back' },
  ],
  [
    ...charKeys('@#%&*()[]'),
    { id: 'toggle', label: 'ABC', act: 'toggle' },
  ],
]

const zhuyinRows = computed<KeyDef[][]>(() => {
  const rs = ZHUYIN_ROWS.map((s) => charKeys(s))
  rs[rs.length - 1].push({ id: 'back', label: '⌫', act: 'back' })
  return rs
})
const rows = computed(() => (zhuyinMode.value ? zhuyinRows.value : numMode.value ? symbolRows : letterRows))
const zhuyinPinyin = computed(() => (zhuyinMode.value ? zhuyinToPinyin(zhuyinBuf.value) : ''))
const candidates = computed(() =>
  zhuyinMode.value ? getPinyinCandidates(zhuyinPinyin.value) : getPinyinCandidates(comp.value),
)
const compDisplay = computed(() => formatPinyinBuffer(comp.value))
const composing = computed(() => !!comp.value || (zhuyinMode.value && !!zhuyinBuf.value))
const beforeText = computed(() => text.value.slice(0, cursor.value))
const afterText = computed(() => text.value.slice(cursor.value))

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

function focusFirst() {
  tvFocus(keyEls.get('q') || keyEls.get(ZHUYIN_ROWS[0][0]) || keyEls.get('ㄅ'))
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
  nextTick(() => tvFocus(keyEls.get(lastKeyId.value) || keyEls.get('q') || keyEls.get(ZHUYIN_ROWS[0][0])))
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
  zhuyinMode.value = !zhuyinMode.value
  comp.value = ''
  zhuyinBuf.value = ''
  numMode.value = false
  nextTick(focusFirst)
}

function pressKey(k: KeyDef) {
  if (k.act === 'char' && k.char) {
    lastKeyId.value = k.id
    if (zhuyinMode.value) zhuyinBuf.value += k.char
    else comp.value += k.char
    return
  }
  if (k.act === 'sep') {
    lastKeyId.value = k.id
    if (!zhuyinMode.value && comp.value && !comp.value.endsWith("'")) comp.value += "'"
    return
  }
  if (k.act === 'back') {
    backspace()
    return
  }
  if (k.act === 'space') {
    lastKeyId.value = 'space'
    if (candidates.value.length) {
      pick(candidates.value[0])
      return
    }
    if (zhuyinMode.value) {
      // 注音串没拼成合法音节时不提交半截符号，空格只当普通间隔
      if (!zhuyinBuf.value) insertAtCursor(' ')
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
  if (k.act === 'system') emit('system')
}

function finish() {
  // 未选候选的拼音按字面拼进关键词（英文名/数字检索仍可用；中文需先选候选字）
  const raw = zhuyinMode.value
    ? zhuyinToPinyin(zhuyinBuf.value) || ''
    : comp.value.replace(/'/g, '')
  comp.value = ''
  zhuyinBuf.value = ''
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
      cursor.value = next.length
    }
  },
)

defineExpose({ focusFirst })
</script>

<template>
  <div
    class="tv-search-keyboard mx-auto mt-3 w-full max-w-4xl rounded-2xl border border-line bg-card/95 p-3 text-ink shadow-sm"
    role="group"
    aria-label="搜索键盘"
  >
    <!-- 输入状态：拼音缓冲 / 光标位置 / 功能按钮 -->
    <div class="flex min-h-[32px] items-center gap-2">
      <div class="min-w-0 flex-1 truncate text-[14px] leading-none">
        <template v-if="zhuyinMode && zhuyinBuf">
          <span class="text-ink-3">注音：</span>
          <span class="tvkb-comp text-[16px] text-accent">{{ zhuyinBuf }}</span>
        </template>
        <template v-else-if="comp">
          <span class="text-ink-3">拼音：</span>
          <span class="tvkb-comp text-[16px] text-accent">{{ compDisplay }}</span>
        </template>
        <template v-else-if="text">
          <span class="text-ink-3">输入：</span>
          <span class="text-ink-2">{{ beforeText }}<span class="tvkb-caret">|</span>{{ afterText }}</span>
        </template>
        <span v-else class="text-[12px] text-ink-3">
          {{ zhuyinMode ? '按注音符号输入，候选字出现后选字' : '遥控器方向键选字母，OK 输入；选字后自动填入搜索框' }}
        </span>
      </div>
      <div class="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          class="tvkb-tool"
          aria-label="光标左移"
          title="光标左移"
          @click="moveCursor(-1)"
        >
          ←
        </button>
        <button
          type="button"
          class="tvkb-tool"
          aria-label="光标右移"
          title="光标右移"
          @click="moveCursor(1)"
        >
          →
        </button>
        <button
          type="button"
          class="tvkb-tool tvkb-tool-wide"
          aria-label="手机扫码输入"
          title="手机扫码输入"
          @click="emit('remote')"
        >
          手机输入
        </button>
        <button
          v-if="speechAvailable"
          type="button"
          class="tvkb-tool tvkb-tool-wide"
          aria-label="语音输入"
          title="语音输入"
          :disabled="speechBusy"
          @click="emit('speech')"
        >
          {{ speechBusy ? '听写中…' : '语音' }}
        </button>
        <button
          type="button"
          class="tvkb-tool tvkb-tool-wide"
          aria-label="切换注音输入"
          :title="zhuyinMode ? '切回拼音字母' : '切换注音输入'"
          @click="toggleZhuyin"
        >
          {{ zhuyinMode ? 'ABC' : '注音' }}
        </button>
      </div>
    </div>

    <!-- 候选字 -->
    <div v-if="candidates.length" class="tvkb-cands mt-2 flex min-h-[38px] flex-wrap items-center">
      <button
        v-for="(c, i) in candidates"
        :key="c + i"
        type="button"
        class="tvkb-cand h-[36px] w-[44px] shrink-0 rounded-lg border border-line bg-panel text-[18px] font-medium text-ink hover:border-accent/60"
        @click="pick(c)"
      >
        {{ c }}
      </button>
    </div>
    <div v-else class="mt-2 flex min-h-[38px] items-center text-[12px] text-ink-3">
      {{
        composing
          ? zhuyinMode
            ? '继续按注音符号，拼完出现候选字后选字'
            : '继续输入拼音字母，出现候选字后按 ↑ 选择'
          : zhuyinMode
            ? '按注音符号输入（ㄅㄆㄇ…），支持离线候选字'
            : '直接按字母键输入英文或拼音'
      }}
    </div>

    <!-- 键盘 -->
    <div class="tvkb-rows mt-1">
      <div v-for="(row, ri) in rows" :key="ri" class="tvkb-row flex">
        <button
          v-for="k in row"
          :key="k.id"
          :ref="(el) => setKeyRef(k.id, el)"
          type="button"
          class="tvkb-key h-[40px] min-w-0 flex-1 rounded-lg border border-line bg-panel px-1 text-[17px] font-medium text-ink hover:border-accent/60"
          :class="{ 'tvkb-key-wide': k.act === 'back' }"
          :data-tv-first="k.id === 'q' ? true : undefined"
          @click="pressKey(k)"
        >
          {{ k.label }}
        </button>
      </div>
      <div class="tvkb-row flex">
        <button
          :ref="(el) => setKeyRef('space', el)"
          type="button"
          class="tvkb-key tvkb-space min-w-0 rounded-lg border border-line bg-panel px-2 text-[14px] font-medium text-ink hover:border-accent/60"
          @click="pressKey({ id: 'space', label: '空格', act: 'space' })"
        >
          空格
        </button>
        <button
          :ref="(el) => setKeyRef('system', el)"
          type="button"
          class="tvkb-key tvkb-fn min-w-0 rounded-lg border border-line bg-panel px-2 text-[14px] font-medium text-ink-2 hover:border-accent/60"
          @click="pressKey({ id: 'system', label: '系统输入', act: 'system' })"
        >
          系统输入
        </button>
        <button
          :ref="(el) => setKeyRef('clear', el)"
          type="button"
          class="tvkb-key tvkb-fn min-w-0 rounded-lg border border-line bg-panel px-2 text-[14px] font-medium text-ink-2 hover:border-accent/60"
          @click="pressKey({ id: 'clear', label: '清空', act: 'clear' })"
        >
          清空
        </button>
        <button
          :ref="(el) => setKeyRef('close', el)"
          type="button"
          class="tvkb-key tvkb-fn min-w-0 rounded-lg border border-line bg-panel px-2 text-[14px] font-medium text-ink-2 hover:border-accent/60"
          @click="pressKey({ id: 'close', label: '收起', act: 'close' })"
        >
          收起
        </button>
        <button
          :ref="(el) => setKeyRef('confirm', el)"
          type="button"
          class="tvkb-key tvkb-go min-w-0 rounded-lg bg-accent px-2 text-[15px] font-semibold text-on-accent hover:bg-accent-dim"
          @click="pressKey({ id: 'confirm', label: '搜索', act: 'confirm' })"
        >
          搜索
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tvkb-comp {
  text-decoration: underline;
  text-decoration-style: dashed;
  text-underline-offset: 4px;
}
.tvkb-caret {
  color: var(--color-accent, #03dac5);
  font-weight: 700;
}
.tvkb-tool {
  height: 30px;
  padding: 0 8px;
  border-radius: 8px;
  border: 1px solid var(--color-line, rgba(255, 255, 255, 0.1));
  background: var(--color-panel, #2e3346);
  color: var(--color-ink-2, #b8bdcc);
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
}
.tvkb-tool:hover {
  border-color: var(--color-accent, #03dac5);
}
.tvkb-tool:disabled {
  opacity: 0.55;
}
.tvkb-tool-wide {
  padding: 0 10px;
}
.tvkb-row + .tvkb-row {
  margin-top: 6px;
}
.tvkb-key + .tvkb-key {
  margin-left: 6px;
}
.tvkb-key-wide {
  flex: 1.35 1 0%;
}
.tvkb-space {
  flex: 2.4 1 0%;
}
.tvkb-fn {
  flex: 1.25 1 0%;
}
.tvkb-go {
  flex: 1.5 1 0%;
}
.tvkb-cand + .tvkb-cand {
  margin-left: 5px;
  margin-bottom: 4px;
}
.tv-search-keyboard :deep(.meow-tv-focus) {
  border-color: var(--color-accent, #03dac5);
}
</style>
