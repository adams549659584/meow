<script setup lang="ts">
/**
 * 播放页右侧 B 站评论区面板（播放中可看评论 + 顶部弹幕继续渲染）。
 *
 * 复用 DetailView 已验证的评论接口：comments / replies / comment_add / comment_like。
 * 只负责内容与 TV 输入适配；外层抽屉定位、点击空白关闭、返回键链由 PlayView 负责。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { proxyImage } from '@/api'
import {
  fetchBiliComments,
  fetchBiliReplies,
  likeBiliComment,
  postBiliComment,
  type BiliReply,
} from '@/api/bili'
import { isTvEnv } from '@/compat/shell'

const props = defineProps<{
  site: string
  id: string
  title?: string
}>()

const emit = defineEmits<{
  (e: 'close'): void
}>()

const comments = ref<BiliReply[]>([])
const total = ref(0)
const page = ref(0)
const sort = ref(1)
const loading = ref(false)
const loadingMore = ref(false)
const error = ref('')
const disabled = ref(false)
let seq = 0

const commentDraft = ref('')
const commentPosting = ref(false)
const commentPostErr = ref('')
const commentPostMsg = ref('')

const actionErr = ref('')
const actionMsg = ref('')
const likeBusy = ref<Record<string, boolean>>({})
const expandedLong = ref<Record<string, boolean>>({})

interface ReplyState {
  expanded: boolean
  list: BiliReply[]
  page: number
  total: number
  loading: boolean
  loadingMore: boolean
  error: string
}
const repliesExtra = ref<Record<string, ReplyState>>({})

interface ReplyTarget {
  root: string
  parent: string
  uname: string
}
const replyTarget = ref<ReplyTarget | null>(null)
const replyDraft = ref('')
const replyPosting = ref(false)
const replyPostErr = ref('')
const replyPostMsg = ref('')

const hasMore = computed(() => comments.value.length < total.value && page.value < 50)
const replyTargetName = computed(() => replyTarget.value?.uname || '')

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function replyState(rpid: string): ReplyState | undefined {
  return repliesExtra.value[rpid]
}

function patchReplyState(rpid: string, patch: Partial<ReplyState>): void {
  const prev = repliesExtra.value[rpid] || {
    expanded: false, list: [], page: 0, total: 0, loading: false, loadingMore: false, error: '',
  }
  repliesExtra.value = { ...repliesExtra.value, [rpid]: { ...prev, ...patch } }
}

function isRepliesExpanded(c: BiliReply): boolean {
  return !!repliesExtra.value[c.rpid]?.expanded
}

function hasMoreReplies(c: BiliReply): boolean {
  const st = repliesExtra.value[c.rpid]
  if (!st) return false
  return st.list.length < Math.max(st.total, (c.replies?.length || 0)) && !st.loading && st.page < 50
}

function visibleReplies(c: BiliReply): BiliReply[] {
  const st = repliesExtra.value[c.rpid]
  if (st?.expanded) return st.list
  return Array.isArray(c.replies) ? c.replies.slice(0, 2) : []
}

function replyCountOf(c: BiliReply): number {
  const st = repliesExtra.value[c.rpid]
  return Math.max(Number(c.rcount) || 0, Number(st?.total) || 0, st?.list?.length || 0, c.replies?.length || 0)
}

async function loadReplies(c: BiliReply, nextPage: number, append = false): Promise<void> {
  if (!props.id) return
  patchReplyState(c.rpid, append ? { loadingMore: true, error: '' } : { loading: true, error: '' })
  try {
    const r = await fetchBiliReplies(props.site, props.id, c.rpid, nextPage)
    const prev = repliesExtra.value[c.rpid]
    const got = r.replies || []
    const base = prev?.list && append ? prev.list : []
    const seen = new Set(base.map((x) => x.rpid))
    const list = [...base, ...got.filter((x) => !seen.has(x.rpid))]
    patchReplyState(c.rpid, {
      list,
      page: Number(r.page || nextPage),
      total: Math.max(Number(r.total || 0), Number(c.rcount || 0), list.length),
      loading: false,
      loadingMore: false,
      error: '',
    })
  } catch (e) {
    patchReplyState(c.rpid, { loading: false, loadingMore: false, error: errText(e) })
  }
}

async function toggleReplies(c: BiliReply): Promise<void> {
  const st = repliesExtra.value[c.rpid]
  if (st?.expanded) {
    patchReplyState(c.rpid, { expanded: false })
    return
  }
  const had = !!st?.list?.length
  patchReplyState(c.rpid, { expanded: true, total: Math.max(st?.total || 0, c.rcount || 0) })
  if (!had) await loadReplies(c, 1, false)
}

async function loadComments(reset = false): Promise<void> {
  if (!props.id) return
  const curSeq = ++seq
  if (reset) {
    page.value = 0
    comments.value = []
    total.value = 0
    error.value = ''
    disabled.value = false
    loading.value = true
    repliesExtra.value = {}
    replyTarget.value = null
    actionErr.value = ''
    actionMsg.value = ''
  } else {
    if (loading.value || loadingMore.value || !hasMore.value) return
    loadingMore.value = true
  }
  const nextPage = reset ? 1 : page.value + 1
  try {
    const r = await fetchBiliComments(props.site, props.id, nextPage, sort.value)
    if (curSeq !== seq) return
    if (r.disabled) disabled.value = true
    if (r.sort !== undefined) sort.value = Number(r.sort) === 0 ? 0 : 1
    page.value = Number(r.page || nextPage)
    const got = r.replies || []
    if (reset) {
      comments.value = got
    } else {
      const seen = new Set(comments.value.map((x) => x.rpid))
      comments.value = [...comments.value, ...got.filter((x) => !seen.has(x.rpid))]
    }
    let n = Number(r.total || 0)
    if (!reset && !got.length) n = comments.value.length
    total.value = Math.max(n, comments.value.length)
    error.value = ''
  } catch (e) {
    if (curSeq === seq) error.value = errText(e)
  } finally {
    if (curSeq === seq) {
      loading.value = false
      loadingMore.value = false
    }
  }
}

function changeSort(v: number): void {
  if (loading.value || sort.value === v) return
  sort.value = v
  void loadComments(true)
}

function isLongComment(c: BiliReply): boolean {
  const msg = String(c.message || '')
  return msg.length > 180 || msg.split('\n').length > 4 || !!c.pictures?.length
}

function isCollapsedComment(c: BiliReply): boolean {
  return isLongComment(c) && !expandedLong.value[c.rpid]
}

function toggleLongComment(c: BiliReply): void {
  expandedLong.value = { ...expandedLong.value, [c.rpid]: !expandedLong.value[c.rpid] }
}

function focusTvSelector(selector: string, delay = 0): void {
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

function onInputClick(e: MouseEvent): void {
  const el = e.currentTarget as HTMLTextAreaElement | null
  if (!el || !isTvEnv() || e.detail !== 0) return
  const bridge = (window as unknown as { meowTv?: { inputText?: (t: string, v: string, m: boolean) => unknown } }).meowTv
  if (!bridge || typeof bridge.inputText !== 'function') return
  const val = bridge.inputText(el.getAttribute('placeholder') || '写一条评论', el.value || '', false)
  if (typeof val === 'string' && val !== el.value) {
    el.value = val
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }
}

function openReply(c: BiliReply, target?: BiliReply): void {
  const root = String(c.rpid || '')
  if (!root) return
  const parent = String(target?.rpid || root)
  replyTarget.value = { root, parent, uname: String(target?.uname || c.uname || '匿名用户') }
  replyDraft.value = ''
  replyPostErr.value = ''
  replyPostMsg.value = ''
  actionErr.value = ''
  actionMsg.value = ''
  focusTvSelector('[data-bili-play-reply-input]', 60)
}

function cancelReply(): void {
  const root = replyTarget.value?.root || ''
  replyTarget.value = null
  replyDraft.value = ''
  replyPostErr.value = ''
  replyPostMsg.value = ''
  if (root) focusTvSelector(`[data-bili-play-reply-target="${root}"]`, 60)
}

function isReplyTarget(root: string, parent: string): boolean {
  return !!replyTarget.value && replyTarget.value.root === root && replyTarget.value.parent === parent
}

async function submitReply(c: BiliReply): Promise<void> {
  const t = replyTarget.value
  const msg = replyDraft.value.trim()
  if (!props.id || !t || !msg || replyPosting.value) return
  replyPosting.value = true
  replyPostErr.value = ''
  replyPostMsg.value = ''
  try {
    await postBiliComment(props.site, props.id, msg, { root: t.root, parent: t.parent })
    replyDraft.value = ''
    replyPostMsg.value = '回复已发布'
    c.rcount = (Number(c.rcount) || 0) + 1
    patchReplyState(c.rpid, {
      expanded: true,
      total: Math.max(Number(repliesExtra.value[c.rpid]?.total) || 0, c.rcount),
    })
    await loadReplies(c, 1, false)
  } catch (e) {
    replyPostErr.value = errText(e)
  } finally {
    replyPosting.value = false
  }
}

async function toggleLike(c: BiliReply, target?: BiliReply): Promise<void> {
  const node = target || c
  const rpid = String(node.rpid || '')
  if (!props.id || !rpid || likeBusy.value[rpid]) return
  const prev = !!node.liked
  likeBusy.value = { ...likeBusy.value, [rpid]: true }
  actionErr.value = ''
  actionMsg.value = ''
  try {
    const r = await likeBiliComment(props.site, props.id, rpid, prev ? 0 : 1)
    const liked = !!r.liked
    node.liked = liked
    if (liked !== prev) node.like = Math.max(0, (Number(node.like) || 0) + (liked ? 1 : -1))
  } catch (e) {
    actionErr.value = errText(e)
  } finally {
    delete likeBusy.value[rpid]
    likeBusy.value = { ...likeBusy.value }
  }
}

async function submitComment(): Promise<void> {
  const msg = commentDraft.value.trim()
  if (!props.id || !msg || commentPosting.value) return
  commentPosting.value = true
  commentPostErr.value = ''
  commentPostMsg.value = ''
  try {
    await postBiliComment(props.site, props.id, msg)
    commentDraft.value = ''
    commentPostMsg.value = '评论已发布'
    await loadComments(true)
  } catch (e) {
    commentPostErr.value = errText(e)
  } finally {
    commentPosting.value = false
  }
}

function parentNameInReplies(c: BiliReply, r: BiliReply): string {
  const root = String(c.rpid || '')
  if (!r.parent || String(r.parent) === root || r.parent === '0') return ''
  const st = repliesExtra.value[root]
  const list = st?.list?.length ? st.list : (c.replies || [])
  return list.find((x) => String(x.rpid) === String(r.parent))?.uname || ''
}

function proxyPic(src: string): string {
  return proxyImage(src)
}

watch(
  () => [props.site, props.id],
  () => {
    expandedLong.value = {}
    void loadComments(true)
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  seq++
})
</script>

<template>
  <div class="flex h-full min-h-0 flex-col text-ink">
    <div class="flex shrink-0 items-center gap-2 border-b border-white/10 px-3 py-2.5">
      <span class="text-sm font-medium">评论</span>
      <span v-if="total > 0" class="text-[11px] text-ink-3">{{ total }}</span>
      <span v-if="title" class="min-w-0 flex-1 truncate text-[11px] text-ink-3">{{ title }}</span>
      <span v-else class="flex-1" />
      <button
        type="button"
        data-tv-first
        class="shrink-0 rounded-md px-2 py-1 text-xs text-ink-3 transition hover:bg-white/10 hover:text-ink"
        @click="emit('close')"
      >
        关闭
      </button>
    </div>

    <div class="flex shrink-0 items-center gap-1.5 border-b border-white/10 px-3 py-2">
      <button
        type="button"
        class="rounded-md px-2 py-1 text-[11px] transition"
        :class="sort === 1 ? 'bg-[#fb7299]/20 font-medium text-[#fb7299]' : 'text-ink-3 hover:bg-white/10 hover:text-ink'"
        :disabled="loading"
        @click="changeSort(1)"
      >
        最热
      </button>
      <button
        type="button"
        class="rounded-md px-2 py-1 text-[11px] transition"
        :class="sort === 0 ? 'bg-[#fb7299]/20 font-medium text-[#fb7299]' : 'text-ink-3 hover:bg-white/10 hover:text-ink'"
        :disabled="loading"
        @click="changeSort(0)"
      >
        最新
      </button>
      <span class="ml-auto text-[10px] text-ink-3">播放中弹幕不受影响</span>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2.5" data-tv-scroll>
      <div v-if="actionErr || actionMsg" class="mb-2 rounded-md px-2.5 py-2 text-[11px] leading-snug"
        :class="actionErr ? 'bg-rose-500/10 text-rose-400' : 'bg-[#fb7299]/10 text-[#fb7299]'">
        {{ actionErr || actionMsg }}
      </div>

      <!-- 发评论 -->
      <div v-if="!disabled" class="rounded-lg border border-white/10 bg-white/5 p-2">
        <textarea
          v-model="commentDraft"
          data-tv-native-input
          rows="2"
          spellcheck="false"
          maxlength="1000"
          placeholder="发一条友善的评论…"
          class="w-full resize-y rounded-md border border-white/10 bg-black/30 px-2.5 py-1.5 text-xs text-ink outline-none placeholder:text-ink-3 focus:border-[#fb7299]/60"
          @click="onInputClick"
          @keydown.ctrl.enter.prevent="submitComment"
        />
        <div class="mt-1.5 flex items-center gap-2">
          <button
            type="button"
            class="rounded-md bg-[#fb7299] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[#fb7299]/85 disabled:opacity-50"
            :disabled="!commentDraft.trim() || commentPosting"
            @click="submitComment"
          >
            {{ commentPosting ? '发布中…' : '发布评论' }}
          </button>
          <span v-if="commentPostErr" class="min-w-0 flex-1 text-[11px] text-rose-400">{{ commentPostErr }}</span>
          <span v-else-if="commentPostMsg" class="min-w-0 flex-1 text-[11px] text-[#fb7299]">{{ commentPostMsg }}</span>
        </div>
      </div>

      <div v-if="disabled" class="mt-3 rounded-lg bg-white/5 px-3 py-5 text-center text-xs text-ink-3">
        该视频已关闭评论区
      </div>
      <div v-else-if="loading" class="mt-3 space-y-3">
        <div v-for="i in 3" :key="i" class="flex gap-2.5">
          <div class="h-8 w-8 shrink-0 animate-pulse rounded-full bg-white/10" />
          <div class="min-w-0 flex-1 space-y-1.5">
            <div class="h-3 w-1/4 animate-pulse rounded bg-white/10" />
            <div class="h-3 w-4/5 animate-pulse rounded bg-white/10" />
          </div>
        </div>
      </div>
      <div
        v-else-if="error && !comments.length"
        class="mt-3 flex items-center gap-2 rounded-lg bg-white/5 px-3 py-3 text-xs text-ink-2"
      >
        <span class="min-w-0 flex-1 leading-snug">评论加载失败：{{ error }}</span>
        <button
          type="button"
          class="shrink-0 rounded-md border border-white/15 bg-white/10 px-2.5 py-1 text-xs"
          @click="loadComments(true)"
        >
          重试
        </button>
      </div>
      <div v-else-if="!comments.length" class="mt-3 rounded-lg bg-white/5 px-3 py-5 text-center text-xs text-ink-3">
        暂无评论
      </div>
      <template v-else>
        <div v-for="c in comments" :key="c.rpid" class="border-t border-white/10 py-3 first:border-t-0">
          <div class="flex gap-2">
            <img
              v-if="c.avatar"
              :src="proxyPic(c.avatar)"
              alt=""
              class="h-7 w-7 shrink-0 rounded-full bg-white/10 object-cover"
              referrerpolicy="no-referrer"
              loading="lazy"
            />
            <div v-else class="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#fb7299]/20 text-[11px] font-medium text-[#fb7299]">
              {{ (c.uname || '匿').slice(0, 1) }}
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span class="font-medium text-ink">{{ c.uname || '匿名用户' }}</span>
                <span v-if="c.isTop" class="rounded bg-[#fb7299]/15 px-1 py-0.5 text-[10px] leading-none text-[#fb7299]">置顶</span>
                <span v-if="c.isUp" class="rounded bg-rose-500/20 px-1 py-0.5 text-[10px] leading-none text-rose-300">UP</span>
                <span class="text-ink-3">{{ c.timeText }}</span>
              </div>
              <div
                class="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-ink-2"
                :class="isCollapsedComment(c) ? 'max-h-[4.8rem] overflow-hidden' : ''"
              >
                {{ c.message }}
              </div>
              <div v-if="c.pictures?.length" class="mt-1.5 flex flex-wrap gap-1.5">
                <img
                  v-for="(src, pi) in c.pictures"
                  :key="pi"
                  :src="proxyPic(src)"
                  alt="评论图片"
                  class="h-16 w-16 rounded-md border border-white/10 bg-white/5 object-cover"
                  referrerpolicy="no-referrer"
                  loading="lazy"
                />
              </div>
              <div class="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-ink-3">
                <button
                  type="button"
                  class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition hover:bg-white/10 disabled:opacity-50"
                  :class="c.liked ? 'text-[#fb7299]' : ''"
                  :disabled="!!likeBusy[c.rpid]"
                  :aria-pressed="!!c.liked"
                  @click="toggleLike(c)"
                >
                  {{ c.liked ? '已赞' : '赞' }} {{ c.like }}
                </button>
                <button
                  type="button"
                  :data-bili-play-reply-target="c.rpid"
                  class="rounded px-1.5 py-0.5 transition hover:bg-white/10 hover:text-[#fb7299]"
                  @click="openReply(c)"
                >
                  回复
                </button>
                <button
                  v-if="isLongComment(c)"
                  type="button"
                  class="rounded px-1.5 py-0.5 transition hover:bg-white/10"
                  @click="toggleLongComment(c)"
                >
                  {{ expandedLong[c.rpid] ? '收起' : '展开' }}
                </button>
              </div>

              <div v-if="visibleReplies(c).length || replyCountOf(c) > 0" class="mt-1.5 rounded-md bg-white/5 px-2 py-1.5">
                <div v-for="r in visibleReplies(c)" :key="r.rpid" class="py-1 first:pt-0 last:pb-0">
                  <div class="text-[11px] leading-relaxed text-ink-2">
                    <span class="font-medium text-ink">{{ r.uname || '匿名用户' }}</span>
                    <span v-if="parentNameInReplies(c, r)" class="text-ink-3"> 回复 {{ parentNameInReplies(c, r) }}</span>
                    <span class="text-ink-3">：</span>
                    <span class="whitespace-pre-wrap break-words">{{ r.message }}</span>
                  </div>
                  <div class="mt-0.5 flex items-center gap-2 text-[10px] text-ink-3">
                    <span>{{ r.timeText }}</span>
                    <button
                      type="button"
                      class="rounded px-1 py-0.5 transition hover:bg-white/10"
                      :class="r.liked ? 'text-[#fb7299]' : ''"
                      :disabled="!!likeBusy[r.rpid]"
                      @click="toggleLike(c, r)"
                    >
                      {{ r.liked ? '已赞' : '赞' }} {{ r.like }}
                    </button>
                    <button
                      type="button"
                      class="rounded px-1 py-0.5 transition hover:bg-white/10"
                      @click="openReply(c, r)"
                    >
                      回复
                    </button>
                  </div>
                </div>
                <div v-if="replyState(c.rpid)?.loading" class="py-1 text-[11px] text-ink-3">正在加载回复…</div>
                <div v-else-if="replyState(c.rpid)?.error" class="py-1 text-[11px] text-rose-400">
                  回复加载失败：{{ replyState(c.rpid)?.error }}
                </div>
                <button
                  v-if="hasMoreReplies(c)"
                  type="button"
                  class="mt-1 rounded px-1 py-0.5 text-[11px] text-[#fb7299] transition hover:bg-white/10"
                  :disabled="!!replyState(c.rpid)?.loadingMore"
                  @click="loadReplies(c, (replyState(c.rpid)?.page || 1) + 1, true)"
                >
                  {{ replyState(c.rpid)?.loadingMore ? '加载中…' : '展开更多回复' }}
                </button>
                <button
                  v-if="replyCountOf(c) > 2"
                  type="button"
                  class="mt-1 rounded px-1 py-0.5 text-[11px] text-ink-3 transition hover:bg-white/10 hover:text-ink"
                  @click="toggleReplies(c)"
                >
                  {{ isRepliesExpanded(c) ? '收起回复' : `查看全部 ${replyCountOf(c)} 条回复` }}
                </button>
              </div>

              <div
                v-if="isReplyTarget(c.rpid, replyTarget?.parent || '')"
                data-tv-scope
                class="mt-2 rounded-md border border-[#fb7299]/25 bg-black/30 p-2"
              >
                <div class="mb-1 text-[11px] text-ink-3">回复 {{ replyTargetName }}</div>
                <textarea
                  v-model="replyDraft"
                  data-tv-native-input
                  data-bili-play-reply-input
                  rows="2"
                  maxlength="1000"
                  spellcheck="false"
                  :placeholder="`回复 ${replyTargetName}…`"
                  class="w-full resize-y rounded-md border border-white/10 bg-black/30 px-2 py-1.5 text-xs text-ink outline-none placeholder:text-ink-3 focus:border-[#fb7299]/60"
                  @click="onInputClick"
                  @keydown.ctrl.enter.prevent="submitReply(c)"
                />
                <div class="mt-1.5 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    class="rounded-md bg-[#fb7299] px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-50"
                    :disabled="!replyDraft.trim() || replyPosting"
                    @click="submitReply(c)"
                  >
                    {{ replyPosting ? '发布中…' : '发布回复' }}
                  </button>
                  <button
                    type="button"
                    class="rounded-md border border-white/15 px-2.5 py-1 text-[11px] text-ink-2"
                    @click="cancelReply"
                  >
                    取消
                  </button>
                  <span v-if="replyPostErr" class="basis-full text-[11px] text-rose-400">{{ replyPostErr }}</span>
                  <span v-else-if="replyPostMsg" class="basis-full text-[11px] text-[#fb7299]">{{ replyPostMsg }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div v-if="hasMore" class="py-2 text-center">
          <button
            type="button"
            class="rounded-md border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-ink-2 transition hover:bg-white/10 disabled:opacity-50"
            :disabled="loadingMore"
            @click="loadComments(false)"
          >
            {{ loadingMore ? '加载中…' : '加载更多评论' }}
          </button>
        </div>
      </template>
    </div>
  </div>
</template>