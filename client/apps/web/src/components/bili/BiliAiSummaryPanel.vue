<script setup lang="ts">
/**
 * B 站官方 AI 视频总结（站点专属能力，不进通用 AI 面板）。
 *
 * 父级负责外层容器（播放页右下抽屉 / 详情页居中弹框）与 TV 返回键；
 * 本组件只负责拉取 `/api/{site}/ai_summary`（后端 WBI + Cookie 调
 * `/x/web-interface/view/conclusion/get`）和展示摘要 / 分段提纲。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  fetchBiliAiSummary,
  type BiliAiSummaryOutline,
  type BiliAiSummaryResult,
} from '@/api/bili'

const props = defineProps<{
  site: string
  id?: string
  bvid?: string
  cid?: string | number
  aid?: string
  ep?: string
  upMid?: string
  title?: string
  seekable?: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'seek', sec: number): void
}>()

const loading = ref(false)
const error = ref('')
const result = ref<BiliAiSummaryResult | null>(null)
let reqSeq = 0

const loginRequired = computed(() => /登录|SESSDATA|未登录|-101/.test(error.value))

function fmtClock(sec: number): string {
  const s = Math.max(0, Math.round(Number(sec) || 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
  return `${m}:${String(r).padStart(2, '0')}`
}

function seek(sec: number): void {
  if (!props.seekable) return
  const n = Number(sec) || 0
  if (n >= 0) emit('seek', n)
}

async function load(): Promise<void> {
  const seq = ++reqSeq
  loading.value = true
  error.value = ''
  result.value = null
  try {
    const payload = {
      id: props.id || undefined,
      bvid: props.bvid || undefined,
      cid: props.cid || undefined,
      aid: props.aid || undefined,
      ep: props.ep || undefined,
      up_mid: props.upMid || undefined,
    }
    const r = await fetchBiliAiSummary(props.site, payload)
    if (seq !== reqSeq) return
    result.value = r
  } catch (e) {
    if (seq !== reqSeq) return
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    if (seq === reqSeq) loading.value = false
  }
}

function outlineSeconds(o: BiliAiSummaryOutline, pointSec?: number): number {
  if (pointSec != null && Number.isFinite(pointSec)) return pointSec
  return Number(o.timestamp) || 0
}

watch(
  () => [props.site, props.id, props.bvid, props.cid, props.aid, props.ep],
  () => {
    void load()
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  reqSeq++
})
</script>

<template>
  <div class="flex h-full min-h-0 flex-col text-ink">
    <div class="flex shrink-0 items-center gap-2 border-b border-white/10 px-4 py-3">
      <span class="grid h-6 w-6 shrink-0 place-items-center rounded bg-[#fb7299] text-xs font-black leading-none text-white">B</span>
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-1.5 text-sm font-medium">
          <span>AI 总结</span>
          <span class="rounded-full bg-[#fb7299]/20 px-1.5 py-0.5 text-[10px] font-normal text-[#fb7299]">B站官方</span>
        </div>
        <div v-if="title" class="mt-0.5 truncate text-[11px] text-ink-3">{{ title }}</div>
      </div>
      <button
        type="button"
        data-tv-first
        class="shrink-0 rounded-md px-2.5 py-1 text-xs text-ink-3 transition hover:bg-white/10 hover:text-ink"
        @click="emit('close')"
      >
        关闭
      </button>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3" data-tv-scroll :tabindex="seekable ? undefined : 0">
      <div v-if="loading" class="py-10 text-center">
        <div class="mx-auto h-7 w-7 animate-spin rounded-full border-2 border-white/15 border-t-[#fb7299]" />
        <p class="mt-3 text-xs text-ink-3">正在获取 B 站官方 AI 总结…</p>
      </div>

      <div v-else-if="error" class="rounded-lg border border-white/10 bg-white/5 p-3">
        <p class="whitespace-pre-line text-xs leading-relaxed" :class="loginRequired ? 'text-amber-300' : 'text-rose-400'">
          {{ error }}
        </p>
        <p v-if="loginRequired" class="mt-2 text-[11px] leading-relaxed text-ink-3">
          官方 AI 总结需要登录 Cookie。请回到 B 站首页「配置」重新扫码登录后再试。
        </p>
        <button
          type="button"
          class="mt-3 rounded-md border border-white/15 bg-white/10 px-3 py-1.5 text-xs text-ink-2 transition hover:bg-white/15 hover:text-ink"
          @click="load"
        >
          重试
        </button>
      </div>

      <div v-else-if="result && !result.hasSummary" class="rounded-lg border border-white/10 bg-white/5 p-4 text-center">
        <p class="text-sm text-ink-2">暂时没有 AI 总结</p>
        <p class="mt-1.5 text-xs leading-relaxed text-ink-3">
          {{ result.msg || 'B 站尚未为这个视频生成 AI 总结（可能未识别到语音，或暂不支持该类内容）' }}
        </p>
        <button
          type="button"
          class="mt-3 rounded-md border border-white/15 bg-white/10 px-3 py-1.5 text-xs text-ink-2 transition hover:bg-white/15 hover:text-ink"
          @click="load"
        >
          重新获取
        </button>
      </div>

      <template v-else-if="result">
        <p v-if="result.summary" class="whitespace-pre-line text-[13px] leading-relaxed text-ink-2">
          {{ result.summary }}
        </p>

        <div v-if="result.outline.length" class="mt-4">
          <div class="mb-2 flex items-center gap-2">
            <span class="text-xs font-medium text-ink-2">分段提纲</span>
            <span class="text-[10px] text-ink-3">{{ result.outline.length }} 段</span>
            <span v-if="seekable" class="ml-auto text-[10px] text-ink-3">点击时间点跳转</span>
          </div>
          <div class="space-y-2">
            <div
              v-for="(o, oi) in result.outline"
              :key="oi"
              class="rounded-lg border border-white/10 bg-white/5 p-2.5"
            >
              <component
                :is="seekable ? 'button' : 'div'"
                :type="seekable ? 'button' : undefined"
                class="flex w-full items-start gap-2 text-left"
                :class="seekable ? 'rounded-md transition hover:bg-white/10' : ''"
                @click="seekable && seek(outlineSeconds(o))"
              >
                <span class="mt-0.5 shrink-0 rounded bg-[#fb7299]/15 px-1.5 py-0.5 font-mono text-[10px] leading-none text-[#fb7299]">
                  {{ fmtClock(outlineSeconds(o)) }}
                </span>
                <span class="min-w-0 flex-1 text-xs font-medium leading-relaxed text-ink">{{ o.title }}</span>
              </component>
              <div v-if="o.points.length" class="mt-1.5 space-y-1 border-l border-white/10 pl-2.5">
                <component
                  :is="seekable ? 'button' : 'div'"
                  v-for="(p, pi) in o.points"
                  :key="pi"
                  :type="seekable ? 'button' : undefined"
                  class="flex w-full items-start gap-2 text-left"
                  :class="seekable ? 'rounded-md px-1 py-0.5 transition hover:bg-white/10' : ''"
                  @click="seekable && seek(outlineSeconds(o, p.timestamp))"
                >
                  <span class="mt-0.5 shrink-0 font-mono text-[10px] leading-relaxed text-ink-3">
                    {{ fmtClock(outlineSeconds(o, p.timestamp)) }}
                  </span>
                  <span class="min-w-0 flex-1 text-[11px] leading-relaxed text-ink-2">{{ p.content }}</span>
                </component>
              </div>
            </div>
          </div>
        </div>

        <p class="mt-4 border-t border-white/10 pt-2 text-[10px] leading-relaxed text-ink-3">
          内容由哔哩哔哩官方 AI 生成，仅供参考。
          <template v-if="result.subtitleCount"> 已识别 {{ result.subtitleCount }} 条语音字幕。</template>
        </p>
      </template>
    </div>
  </div>
</template>