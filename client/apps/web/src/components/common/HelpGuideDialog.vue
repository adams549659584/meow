<script setup lang="ts">
/**
 * 「帮助与指南」弹框（2026-12-10，2026-12-29 加分类胶囊）。
 *
 * 设置页搜索框左侧「? 指南」打开；首页空态、转码错误等场景也复用同一个弹框。
 * 正文不在这里维护：主题表见 `help/guideTopics.ts`，文档正文在站点
 * `site/docs/guide/`，这里只给「一句话 + 深链」。
 *
 * 弹框顶部按分类筛选：默认「开始使用」按当前端给安装指南 + 导源包；「插件」只留本机插件；
 * 「日常使用」「更新与维护」按主题表过滤；「全部」按分类顺序整理完整主题表。
 * 从 `?help=1&topic=...` 进入时优先切到该主题所在分类并聚焦该行，分类中不可见则回退「全部」。
 *
 * TV 三条硬约定（照抄 AboutDialog / UpdateDialog，缺一条就会"遥控器失灵"）：
 *  1. `Teleport to body` + `data-tv-scope`：设置页的 `main` 有层叠上下文，
 *     不 Teleport 会被顶栏盖住；scope 让方向键收窄在弹框内。
 *  2. 首项带 `data-tv-first`，打开后**渲染落地后再** `__meowTvFocus`（Vue
 *     重渲染会写 className，早调用会被抹掉）。
 *  3. 列表项本身就是可聚焦 button：tv-nav 的 `scrollIntoViewWithin` 会跟着
 *     焦点把长列表滚进视口，所以**不要**再给容器加 `data-tv-scroll`（那会
 *     多出一个无意义的停靠点，还把正常的按钮遍历打断）。
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { currentShell, type Shell } from '@/compat/shell'
import {
  GUIDE_BASE,
  GUIDE_GROUPS,
  GUIDE_SHELL_LABEL,
  GUIDE_TOPICS,
  allGuideTopics,
  guideTopicById,
  guideTopicsForGroup,
  type GuideTopic,
} from '@/help/guideTopics'

type DialogTabId = GuideTopic['group'] | 'all'

interface DialogTab {
  id: DialogTabId
  label: string
}

const TABS: DialogTab[] = [
  ...GUIDE_GROUPS.map((g) => ({ id: g.id, label: g.label })),
  { id: 'all', label: `全部 ${GUIDE_TOPICS.length}` },
]

const props = defineProps<{
  open: boolean
  /** 从 `?help=1&topic=playback` 这类深链进来时，优先聚焦该主题 */
  initialTopic?: string
}>()

const emit = defineEmits<{
  (e: 'close'): void
  /** 打开文档站的具体页面（由设置页按端分流：桌面走系统浏览器 / TV 复制链接） */
  (e: 'open-doc', url: string): void
}>()

const closeBtn = ref<HTMLElement>()
const scroller = ref<HTMLElement>()
const shell = ref<Shell>(currentShell())
const activeTab = ref<DialogTabId>('start')

const platformLabel = computed(() => GUIDE_SHELL_LABEL[shell.value] || 'Web')
const allTopics = allGuideTopics()
const visibleTopics = computed<GuideTopic[]>(() => {
  if (activeTab.value === 'all') return allTopics
  return guideTopicsForGroup(activeTab.value, shell.value)
})

/** 把焦点交给 tv-nav（TV 壳）或原生 focus —— 与 AboutDialog 同一套判据。 */
function focusEl(el: HTMLElement | undefined | null, pin = true): void {
  if (!el) return
  const w = window as unknown as {
    __meowTvNav?: unknown
    __meowTvFocus?: (t: Element, pin?: boolean) => boolean
  }
  if (typeof w.__meowTvNav === 'function' && typeof w.__meowTvFocus === 'function') {
    w.__meowTvFocus(el, pin)
    return
  }
  el.focus()
}

function onOpen(): void {
  shell.value = currentShell()
  const want = props.initialTopic ? guideTopicById(props.initialTopic) : null
  // 普通打开默认看当前端「开始使用」；深链优先切到所在分类。
  // 若目标不在该分类（别的端安装文档 / 快速开始等），回退到「全部」保证深链仍能定位目标行。
  const inGroup = want ? guideTopicsForGroup(want.group, shell.value).some((t) => t.id === want.id) : false
  activeTab.value = !want ? 'start' : inGroup ? want.group : 'all'
  void nextTick(() => {
    const list = scroller.value?.querySelectorAll<HTMLElement>('[data-guide-topic]')
    if (want && list?.length) {
      const hit = Array.from(list).find((el) => el.dataset.guideTopic === want.id)
      if (hit) {
        focusEl(hit)
        return
      }
    }
    // 没有指定主题 / 指定 id 不存在：落到当前筛选的第一项；再退到「关闭」保底
    focusEl(list?.[0] ?? closeBtn.value)
  })
}

function pickTab(id: DialogTabId): void {
  if (activeTab.value === id) return
  activeTab.value = id
  void nextTick(() => {
    if (scroller.value) scroller.value.scrollTop = 0
  })
}

watch(
  () => props.open,
  (v) => {
    if (v) onOpen()
  },
)

onMounted(() => {
  if (props.open) onOpen()
})

function openDoc(path: string): void {
  emit('open-doc', `${GUIDE_BASE}${path}`)
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      data-tv-scope
      class="fixed inset-0 z-[120] flex items-center justify-center bg-black/70 p-4 sm:p-6"
      @click.self="emit('close')"
      @keydown.esc="emit('close')"
    >
      <div
        class="glass-dialog flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-line-hover"
        role="dialog"
        aria-modal="true"
        aria-labelledby="help-title"
      >
        <div class="flex shrink-0 items-center gap-2.5 border-b border-line px-4 py-3">
          <span
            class="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent/15 text-lg font-semibold text-accent"
            aria-hidden="true"
          >
            ?
          </span>
          <div class="min-w-0 flex-1">
            <h2 id="help-title" class="text-sm font-medium text-ink">帮助与指南</h2>
            <p class="mt-0.5 text-[11px] text-ink-3">
              当前设备：{{ platformLabel }} · 点一项打开文档
            </p>
          </div>
          <button
            type="button"
            class="shrink-0 rounded-md bg-card px-2.5 py-1.5 text-[11px] text-ink-2 transition hover:bg-card-hover hover:text-ink"
            title="打开完整文档站"
            @click="emit('open-doc', GUIDE_BASE)"
          >
            完整文档
          </button>
          <button
            ref="closeBtn"
            type="button"
            class="shrink-0 rounded-md bg-accent px-2.5 py-1.5 text-[11px] font-medium text-on-accent transition hover:bg-accent-dim"
            @click="emit('close')"
          >
            关闭
          </button>
        </div>

        <!--
          分类胶囊固定在列表上方，不随列表滚动；窄屏/大字号下横向滚动。
          最小点击热区沿用弹框内 11px 按钮风格，TV 遥控器靠焦点框定位。
        -->
        <div
          class="no-scrollbar flex shrink-0 gap-1.5 overflow-x-auto border-b border-line px-2.5 py-2"
          role="tablist"
          aria-label="指南分类"
        >
          <button
            v-for="t in TABS"
            :key="t.id"
            type="button"
            role="tab"
            :aria-selected="activeTab === t.id"
            class="shrink-0 rounded-full border px-2.5 py-1 text-[11px] transition"
            :class="
              activeTab === t.id
                ? 'border-accent bg-accent font-medium text-on-accent'
                : 'border-line bg-field/40 text-ink-2 hover:bg-card-hover hover:text-ink'
            "
            @click="pickTab(t.id)"
          >
            {{ t.label }}
          </button>
        </div>

        <!--
          列表项就是滚动锚点：焦点移动时 tv-nav 会把它滚进视口。
          不要再给这个容器加 data-tv-scroll（见文件头注释第 3 条）。
        -->
        <div ref="scroller" class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2.5" role="tabpanel">
          <button
            v-for="(t, i) in visibleTopics"
            :key="t.id"
            type="button"
            :data-guide-topic="t.id"
            :data-tv-first="i === 0 ? true : undefined"
            class="flex w-full items-center gap-3 rounded-lg border border-line/60 bg-field/40 px-3 py-2.5 text-left transition hover:border-accent/40 hover:bg-card-hover"
            @click="openDoc(t.path)"
          >
            <span class="min-w-0 flex-1">
              <span class="block text-[13px] font-medium text-ink">{{ t.title }}</span>
              <span class="mt-0.5 block text-[11px] leading-relaxed text-ink-3">{{ t.desc }}</span>
            </span>
            <svg
              class="h-4 w-4 shrink-0 text-ink-3"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              aria-hidden="true"
            >
              <path d="m9 18 6-6-6-6" />
            </svg>
          </button>

          <details class="mt-2 rounded-lg border border-line/60 bg-field/30 px-3 py-2">
            <summary class="cursor-pointer list-none text-[12px] font-medium text-ink-2">
              名词解释
            </summary>
            <dl class="mt-2 space-y-1.5 text-[11px] leading-relaxed text-ink-3">
              <div><dt class="inline text-ink-2">后端：</dt><dd class="inline">真正干活的服务；搜索、播放地址、缓存都由它提供。</dd></div>
              <div><dt class="inline text-ink-2">插件：</dt><dd class="inline">按需下载的扩展，比如影视后端、JS/Python 运行时。</dd></div>
              <div><dt class="inline text-ink-2">运行时：</dt><dd class="inline">让 .js / .py 源能跑起来的环境，不等于后端地址。</dd></div>
              <div><dt class="inline text-ink-2">写操作令牌：</dt><dd class="inline">后端开启写保护时才会用到；由部署后端的人设置，不是你账号的密码。</dd></div>
              <div><dt class="inline text-ink-2">WebDAV：</dt><dd class="inline">用来同步观看记录和设置备份的网盘协议。</dd></div>
            </dl>
          </details>
        </div>

        <p class="shrink-0 border-t border-line px-4 py-2 text-[10px] leading-relaxed text-ink-3">
          TV 上「打开」会把文档链接复制到剪贴板；完整内容在文档站
          <span class="text-ink-2">{{ GUIDE_BASE }}</span>
        </p>
      </div>
    </div>
  </Teleport>
</template>