<script setup lang="ts">
/**
 * B 站消息中心弹层（首页「消息」伪胶囊打开）。
 *
 * 覆盖：回复我的 / @我的 / 收到的赞 / 私信会话与只读聊天记录。
 * 数据全部来自 `messages` action（后端 `/x/msgfeed/*` + `api.vc` 会话接口），
 * 仅登录后可用；沿用 BiliAccountDialog 的 TV 焦点、返回键接管与弹层样式。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { proxyImage } from '@/api'
import {
  fetchBiliChatMessages,
  fetchBiliMessageList,
  fetchBiliMessageUnread,
  type BiliChatMessage,
  type BiliChatSessionItem,
  type BiliMessageItem,
  type BiliMessageUnread,
} from '@/api/bili'

const props = defineProps<{
  open: boolean
  site: string
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'login'): void
}>()

type TabKey = 'reply' | 'at' | 'like' | 'chat'

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'reply', label: '回复我的' },
  { key: 'at', label: '@我的' },
  { key: 'like', label: '收到的赞' },
  { key: 'chat', label: '私信' },
]

const tab = ref<TabKey>('reply')
const unread = ref<BiliMessageUnread | null>(null)
const loading = ref(false)
const loadingMore = ref(false)
const error = ref('')
const notice = ref('')
const needLogin = ref(false)
const msgItems = ref<BiliMessageItem[]>([])
const sessionItems = ref<BiliChatSessionItem[]>([])
const cursorId = ref('')
const cursorTime = ref(0)
const hasMore = ref(false)

const chatSession = ref<BiliChatSessionItem | null>(null)
const chatMessages = ref<BiliChatMessage[]>([])
const chatLoading = ref(false)
const chatError = ref('')
let listSeq = 0
let chatSeq = 0

const unreadMap = computed<Record<TabKey, number>>(() => ({
  reply: Number(unread.value?.reply) || 0,
  at: Number(unread.value?.at) || 0,
  like: Number(unread.value?.like) || 0,
  chat: Number(unread.value?.chat) || 0,
}))

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function fmtTime(sec: number): string {
  const n = Number(sec) || 0
  if (!n) return ''
  const d = new Date(n * 1000)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (x: number) => String(x).padStart(2, '0')
  const now = new Date()
  if (d.getFullYear() > now.getFullYear() + 1) return ''
  const sameYear = d.getFullYear() === now.getFullYear()
  const date = `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  return sameYear ? `${date} ${hm}` : `${d.getFullYear()}-${date}`
}

function avatarOf(url: string): string {
  return url ? proxyImage(url) : ''
}

function focusSelector(selector: string, delay = 0): void {
  const apply = () => {
    const el = document.querySelector<HTMLElement>(selector)
    if (!el) return
    const w = window as unknown as { __meowTvFocus?: (t: Element, pin?: boolean) => boolean }
    if (typeof w.__meowTvFocus === 'function') w.__meowTvFocus(el, true)
    else el.focus()
  }
  if (delay > 0) {
    window.setTimeout(apply, delay)
    return
  }
  void nextTick(apply)
}

function focusDialogFirst(): void {
  focusSelector('[data-bili-message-dialog] [data-tv-first]', 80)
}

async function loadUnread(): Promise<void> {
  if (!props.site) return
  try {
    const r = await fetchBiliMessageUnread(props.site)
    if (r.loggedIn === false || r.ok === false) {
      needLogin.value = true
      if (r.msg) error.value = r.msg
      return
    }
    unread.value = r
  } catch (e) {
    const msg = errText(e)
    if (/登录|SESSDATA|-101/.test(msg)) needLogin.value = true
    // 未读数失败不挡列表展示
  }
}

async function loadList(kind: TabKey, reset = true): Promise<void> {
  if (!props.site) return
  const seq = ++listSeq
  if (reset) {
    msgItems.value = []
    sessionItems.value = []
    cursorId.value = ''
    cursorTime.value = 0
    hasMore.value = false
    error.value = ''
    notice.value = ''
    loading.value = true
  } else {
    if (loading.value || loadingMore.value || !hasMore.value) return
    loadingMore.value = true
  }
  try {
    const r = await fetchBiliMessageList(
      props.site,
      kind,
      reset ? undefined : { id: cursorId.value, time: cursorTime.value },
    )
    if (seq !== listSeq) return
    if (r.loggedIn === false || r.ok === false) {
      if (r.loggedIn === false) needLogin.value = true
      error.value = r.msg || (r.loggedIn === false ? '请先登录 B 站账号后再查看消息中心' : '消息加载失败')
      return
    }
    needLogin.value = false
    if (kind === 'chat') {
      const got = (r.items || []) as unknown as BiliChatSessionItem[]
      sessionItems.value = reset ? got : [...sessionItems.value, ...got]
    } else {
      const got = (r.items || []) as unknown as BiliMessageItem[]
      msgItems.value = reset ? got : [...msgItems.value, ...got]
    }
    cursorId.value = r.cursor?.id || ''
    cursorTime.value = Number(r.cursor?.time) || 0
    hasMore.value = !!r.hasMore && !r.cursor?.end
    error.value = ''
  } catch (e) {
    if (seq !== listSeq) return
    const msg = errText(e)
    if (/登录|SESSDATA|-101/.test(msg)) needLogin.value = true
    error.value = msg
  } finally {
    if (seq === listSeq) {
      loading.value = false
      loadingMore.value = false
    }
  }
}

function switchTab(kind: TabKey): void {
  if (chatSession.value) {
    chatSession.value = null
    chatMessages.value = []
    chatError.value = ''
  }
  tab.value = kind
  void loadList(kind, true)
  focusSelector(`[data-bili-message-tab="${kind}"]`, 60)
}

function retry(): void {
  if (needLogin.value) return
  void loadUnread()
  void loadList(tab.value, true)
}

function goLogin(): void {
  emit('login')
}

async function openSession(s: BiliChatSessionItem): Promise<void> {
  if (!s?.talkerId) return
  chatSession.value = s
  chatMessages.value = []
  chatError.value = ''
  const seq = ++chatSeq
  chatLoading.value = true
  focusSelector('[data-bili-message-chat-back]', 80)
  try {
    const r = await fetchBiliChatMessages(props.site, s.talkerId, s.sessionType)
    if (seq !== chatSeq) return
    if (r.loggedIn === false) {
      needLogin.value = true
      chatError.value = r.msg || '请先登录 B 站账号'
      return
    }
    chatMessages.value = r.items || []
  } catch (e) {
    if (seq !== chatSeq) return
    chatError.value = errText(e)
  } finally {
    if (seq === chatSeq) chatLoading.value = false
  }
}

function closeSession(): void {
  chatSeq++
  const id = chatSession.value?.talkerId || ''
  chatSession.value = null
  chatMessages.value = []
  chatError.value = ''
  chatLoading.value = false
  if (id) focusSelector(`[data-bili-message-session="${id}"]`, 80)
  else focusDialogFirst()
}

function close(): void {
  emit('close')
}

/* TV 返回键：弹框打开期间接管；私信聊天页先返回会话列表。 */
let prevBackHandler: (() => boolean) | null = null
function takeOverBackKey(): void {
  const w = window as unknown as { __meowTvConsumeBack?: (() => boolean) | null }
  prevBackHandler = w.__meowTvConsumeBack || null
  w.__meowTvConsumeBack = () => {
    if (chatSession.value) {
      closeSession()
      return true
    }
    close()
    return true
  }
}
function releaseBackKey(): void {
  const w = window as unknown as { __meowTvConsumeBack?: (() => boolean) | null }
  w.__meowTvConsumeBack = prevBackHandler
  prevBackHandler = null
}
function onEsc(e: KeyboardEvent): void {
  if (!props.open || e.key !== 'Escape') return
  if (chatSession.value) {
    e.preventDefault()
    closeSession()
  } else {
    close()
  }
}

async function loadAll(): Promise<void> {
  error.value = ''
  notice.value = ''
  needLogin.value = false
  unread.value = null
  chatSession.value = null
  chatMessages.value = []
  chatError.value = ''
  await loadUnread()
  if (needLogin.value) {
    loading.value = false
    focusDialogFirst()
    return
  }
  await loadList(tab.value, true)
  focusDialogFirst()
}

watch(
  () => props.open,
  (v) => {
    if (!v) {
      releaseBackKey()
      listSeq++
      chatSeq++
      return
    }
    takeOverBackKey()
    void loadAll()
  },
  { immediate: true },
)

onMounted(() => window.addEventListener('keydown', onEsc))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onEsc)
  releaseBackKey()
  listSeq++
  chatSeq++
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      data-tv-scope
      data-tv-keep-open
      class="fixed inset-0 z-[120] flex items-center justify-center bg-black/70 p-3 sm:p-6"
      @click.self="close"
    >
      <div
        data-bili-message-dialog
        class="glass-dialog flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-line-hover"
      >
        <div class="flex shrink-0 items-center gap-3 border-b border-line px-4 py-3">
          <span class="grid h-6 w-6 shrink-0 place-items-center rounded bg-[#fb7299] text-xs font-black leading-none text-white">B</span>
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2 text-sm font-medium text-ink">
              <span>{{ chatSession ? '私信' : '消息中心' }}</span>
              <span v-if="chatSession" class="truncate text-xs font-normal text-ink-3">
                · {{ chatSession.name }}
              </span>
            </div>
            <div v-if="!chatSession" class="mt-0.5 text-[11px] text-ink-3">
              B 站回复、@、点赞与私信会话（仅登录后可见）
            </div>
          </div>
          <button
            v-if="chatSession"
            type="button"
            data-bili-message-chat-back
            data-tv-first
            class="shrink-0 rounded-md border border-line bg-field px-3 py-1.5 text-xs text-ink-2 transition hover:bg-card-hover hover:text-ink"
            @click="closeSession"
          >
            返回私信列表
          </button>
          <button
            type="button"
            :data-tv-first="chatSession || needLogin ? undefined : ''"
            class="shrink-0 rounded-md border border-line bg-field px-3 py-1.5 text-xs text-ink-2 transition hover:bg-card-hover hover:text-ink"
            @click="close"
          >
            关闭
          </button>
        </div>

        <!-- 页签：仅消息列表页显示 -->
        <div
          v-if="!chatSession"
          class="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-line px-3 py-2"
        >
          <button
            v-for="t in TABS"
            :key="t.key"
            type="button"
            :data-bili-message-tab="t.key"
            class="relative shrink-0 rounded-md px-3 py-1.5 text-xs transition"
            :class="
              tab === t.key
                ? 'bg-[#fb7299]/15 font-medium text-[#fb7299]'
                : 'text-ink-3 hover:bg-card-hover hover:text-ink'
            "
            :disabled="loading && tab === t.key"
            @click="switchTab(t.key)"
          >
            {{ t.label }}
            <span
              v-if="unreadMap[t.key] > 0"
              class="ml-1 inline-flex min-w-[1.1rem] items-center justify-center rounded-full bg-[#fb7299] px-1 py-0.5 text-[10px] font-medium leading-none text-white"
            >
              {{ unreadMap[t.key] > 99 ? '99+' : unreadMap[t.key] }}
            </span>
          </button>
          <button
            type="button"
            class="ml-auto shrink-0 rounded-md px-2.5 py-1.5 text-xs text-ink-3 transition hover:bg-card-hover hover:text-ink"
            :disabled="loading"
            @click="retry"
          >
            刷新
          </button>
        </div>

        <div
          class="min-h-0 flex-1 overflow-y-auto overscroll-contain"
          data-tv-scroll
          :tabindex="tab === 'chat' && !chatSession && sessionItems.length ? undefined : 0"
        >
          <!-- 未登录 -->
          <div v-if="needLogin" class="flex flex-col items-center gap-3 px-4 py-10 text-center">
            <p class="text-sm text-ink-2">{{ error || '请先登录 B 站账号后再查看消息中心' }}</p>
            <div class="flex items-center gap-2">
              <button
                type="button"
                data-tv-first
                class="rounded-md bg-[#fb7299] px-4 py-1.5 text-xs font-medium text-white transition hover:bg-[#fb7299]/85"
                @click="goLogin"
              >
                去登录
              </button>
              <button
                type="button"
                class="rounded-md border border-line bg-field px-3 py-1.5 text-xs text-ink-2 transition hover:bg-card-hover"
                @click="close"
              >
                关闭
              </button>
            </div>
          </div>

          <!-- 私信会话详情 -->
          <div v-else-if="chatSession" class="flex h-full min-h-[18rem] flex-col">
            <div v-if="chatLoading" class="py-10 text-center text-xs text-ink-3">正在加载聊天记录…</div>
            <div v-else-if="chatError" class="px-4 py-8 text-center text-xs text-rose-400">
              {{ chatError }}
              <button
                type="button"
                class="ml-2 rounded-md border border-line px-2 py-1 text-xs text-ink-2"
                @click="openSession(chatSession)"
              >
                重试
              </button>
            </div>
            <div v-else-if="!chatMessages.length" class="py-10 text-center text-xs text-ink-3">
              暂无聊天记录
            </div>
            <div v-else class="flex flex-col gap-2.5 p-4">
              <div
                v-for="m in chatMessages"
                :key="m.id || (m.time + '|' + m.content)"
                class="flex"
                :class="m.mine ? 'justify-end' : 'justify-start'"
              >
                <div class="max-w-[80%]">
                  <div
                    class="whitespace-pre-wrap break-words rounded-xl px-3 py-2 text-xs leading-relaxed"
                    :class="
                      m.mine
                        ? 'rounded-br-sm bg-[#fb7299] text-white'
                        : 'rounded-bl-sm border border-line bg-field text-ink'
                    "
                  >
                    {{ m.content }}
                  </div>
                  <div class="mt-0.5 text-[10px] text-ink-3" :class="m.mine ? 'text-right' : ''">
                    {{ fmtTime(m.time) }}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- 消息列表 -->
          <template v-else>
            <div v-if="loading" class="space-y-3 p-4">
              <div v-for="i in 4" :key="i" class="flex gap-3">
                <div class="h-9 w-9 shrink-0 animate-pulse rounded-full bg-field" />
                <div class="min-w-0 flex-1 space-y-1.5">
                  <div class="h-3 w-1/4 animate-pulse rounded bg-field" />
                  <div class="h-3 w-4/5 animate-pulse rounded bg-field" />
                </div>
              </div>
            </div>
            <div v-else-if="error" class="flex flex-col items-center gap-2 px-4 py-10 text-center">
              <p class="text-xs leading-snug text-rose-400">{{ error }}</p>
              <button
                type="button"
                class="rounded-md border border-line bg-field px-3 py-1.5 text-xs text-ink-2 hover:bg-card-hover"
                @click="retry"
              >
                重试
              </button>
            </div>
            <div
              v-else-if="tab === 'chat' ? !sessionItems.length : !msgItems.length"
              class="px-4 py-10 text-center text-xs text-ink-3"
            >
              {{ tab === 'chat' ? '暂无私信会话' : '暂无消息' }}
            </div>
            <template v-else>
              <!-- 私信会话列表 -->
              <div v-if="tab === 'chat'" class="divide-y divide-line/60">
                <button
                  v-for="s in sessionItems"
                  :key="s.talkerId + '|' + s.sessionType"
                  type="button"
                  :data-bili-message-session="s.talkerId"
                  class="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-card-hover"
                  @click="openSession(s)"
                >
                  <img
                    v-if="s.avatar"
                    :src="avatarOf(s.avatar)"
                    alt=""
                    class="h-10 w-10 shrink-0 rounded-full bg-field object-cover"
                    referrerpolicy="no-referrer"
                    loading="lazy"
                  />
                  <div
                    v-else
                    class="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent/15 text-sm font-medium text-accent"
                  >
                    {{ (s.name || 'B').slice(0, 1) }}
                  </div>
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-2">
                      <span class="min-w-0 flex-1 truncate text-sm font-medium text-ink">{{ s.name }}</span>
                      <span class="shrink-0 text-[10px] text-ink-3">{{ fmtTime(s.time) }}</span>
                    </div>
                    <div class="mt-0.5 flex items-center gap-2">
                      <span class="min-w-0 flex-1 truncate text-xs text-ink-3">{{ s.content || '暂无消息' }}</span>
                      <span v-if="s.unread > 0" class="shrink-0 rounded-full bg-[#fb7299] px-1.5 py-0.5 text-[10px] leading-none text-white">
                        {{ s.unread > 99 ? '99+' : s.unread }}
                      </span>
                    </div>
                  </div>
                </button>
              </div>

              <!-- 回复/@/点赞列表 -->
              <div v-else class="divide-y divide-line/60">
                <div v-for="item in msgItems" :key="item.id" class="flex gap-3 px-4 py-3">
                  <img
                    v-if="item.user?.avatar"
                    :src="avatarOf(item.user.avatar)"
                    alt=""
                    class="h-9 w-9 shrink-0 rounded-full bg-field object-cover"
                    referrerpolicy="no-referrer"
                    loading="lazy"
                  />
                  <div
                    v-else
                    class="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#fb7299]/15 text-xs font-medium text-[#fb7299]"
                  >
                    {{ (item.user?.uname || 'B').slice(0, 1) }}
                  </div>
                  <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span class="truncate text-xs font-medium text-ink">{{ item.user?.uname || 'B 站用户' }}</span>
                      <span v-if="item.title" class="rounded bg-accent/15 px-1.5 py-0.5 text-[10px] leading-none text-accent">
                        {{ item.title }}
                      </span>
                      <span v-if="item.kind === 'like' && (item.counts || 0) > 1" class="text-[10px] text-ink-3">
                        等 {{ item.counts }} 人
                      </span>
                      <span class="ml-auto shrink-0 text-[10px] text-ink-3">{{ fmtTime(item.time) }}</span>
                    </div>
                    <p class="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-ink-2">
                      {{ item.content }}
                    </p>
                    <div v-if="item.context && item.context !== item.content" class="mt-1 rounded-md bg-field/60 px-2 py-1.5 text-[11px] leading-snug text-ink-3">
                      原内容：{{ item.context }}
                    </div>
                    <div v-if="item.targetContent" class="mt-1 rounded-md bg-field/60 px-2 py-1.5 text-[11px] leading-snug text-ink-3">
                      被回复：{{ item.targetContent }}
                    </div>
                  </div>
                </div>
              </div>

              <div v-if="hasMore" class="px-4 py-3 text-center">
                <button
                  type="button"
                  class="rounded-md border border-line bg-field px-3 py-1.5 text-xs text-ink-2 transition hover:bg-card-hover disabled:opacity-50"
                  :disabled="loadingMore"
                  @click="loadList(tab, false)"
                >
                  {{ loadingMore ? '加载中…' : '加载更多' }}
                </button>
              </div>
            </template>
          </template>
        </div>
      </div>
    </div>
  </Teleport>
</template>