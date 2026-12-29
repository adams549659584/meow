<script setup lang="ts">
/**
 * 竖屏短剧沉浸式刷剧入口。
 *
 * <p>推荐流阶段：上下滑切换作品卡片；点卡片进入现有 PlayView（带 `short=1`），
 * 播放阶段才按当前线路的集列表上下滑切上一集/下一集。这里不另写播放器，
 * 播放、解析、换线、弹幕、转码全部复用 PlayView。
 *
 * <p>只在手机/平板/窄桌面窗口开放；TV 大屏仍走详情页 + 遥控器。
 */
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { fetchCategory, fetchDetail, fetchHome, parsePlayLines, proxyImage } from '@/api'
import type { HomeClass, VodItem } from '@/api/types'
import { formOf } from '@/compat/deviceProfile'
import { isDesktopShell } from '@/compat/shell'
import { getLinePref } from '@/stores/linePref'
import { sortLinesByHealth } from '@/stores/lineHealth'
import { pickVodName } from '@/utils/introText'

const route = useRoute()
const router = useRouter()
const site = String(route.params.site || '')
const desktopShell = isDesktopShell()

const classes = ref<HomeClass[]>([])
const activeTid = ref('')
const items = ref<VodItem[]>([])
const loading = ref(true)
const loadingMore = ref(false)
const error = ref('')
const page = ref(1)
const pagecount = ref(1)
const openingId = ref('')
const toast = ref('')
let toastTimer: number | undefined

function showToast(text: string) {
  toast.value = text
  if (toastTimer) window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => (toast.value = ''), 2200)
}

function pickClass(cs: HomeClass[]): HomeClass | undefined {
  const real = cs.filter((c) => c.type_id !== '__bili_account__' && c.type_id !== '__bili_messages__' && c.type_id !== '')
  return (
    real.find((c) => /短剧|推荐|热播|热门|榜单|最新/.test(c.type_name)) ||
    real[0] ||
    cs[0]
  )
}

async function loadPage(tid: string, pg: number, append: boolean) {
  if (!site || !tid) return
  if (append) loadingMore.value = true
  else loading.value = true
  error.value = ''
  try {
    const r = await fetchCategory(site, tid, pg)
    const got = r.list || []
    if (append) {
      const seen = new Set(items.value.map((x) => String(x.vod_id)))
      items.value = [...items.value, ...got.filter((x) => !seen.has(String(x.vod_id)))]
    } else {
      items.value = got
    }
    page.value = Number(r.page) || pg
    pagecount.value = Number(r.pagecount) || pg
  } catch (e) {
    if (!append) error.value = e instanceof Error ? e.message : String(e)
  } finally {
    loading.value = false
    loadingMore.value = false
  }
}

async function boot() {
  if (formOf() === 'tv-large') {
    error.value = '电视大屏请从详情页选择剧集播放'
    loading.value = false
    return
  }
  if (!site) {
    error.value = '缺少站点参数'
    loading.value = false
    return
  }
  try {
    const h = await fetchHome(site)
    classes.value = (h.class || []).filter((c) => c.type_id !== '__bili_account__' && c.type_id !== '__bili_messages__')
    const first = pickClass(classes.value)
    if (!first) {
      error.value = '当前源没有可展示的分类'
      loading.value = false
      return
    }
    activeTid.value = first.type_id
    await loadPage(activeTid.value, 1, false)
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
    loading.value = false
  }
}

async function switchClass(tid: string) {
  if (tid === activeTid.value && items.value.length) return
  activeTid.value = tid
  page.value = 1
  pagecount.value = 1
  items.value = []
  await loadPage(tid, 1, false)
}

function onFeedScroll(e: Event) {
  const el = e.currentTarget as HTMLElement
  if (loadingMore.value || loading.value) return
  if (page.value >= pagecount.value) return
  if (el.scrollTop + el.clientHeight >= el.scrollHeight - el.clientHeight * 0.8) {
    void loadPage(activeTid.value, page.value + 1, true)
  }
}

async function openWork(item: VodItem) {
  if (openingId.value) return
  const vid = String(item.vod_id || '')
  if (!vid) return
  openingId.value = vid
  try {
    const r = await fetchDetail(site, vid)
    const v = r.list?.[0]
    if (!v) throw new Error('详情为空')
    const lines = sortLinesByHealth(site, parsePlayLines(v.vod_play_from || '', v.vod_play_url || ''))
    if (!lines.length) throw new Error('这个条目没有可播线路')
    const want = getLinePref(site, vid)
    const line = lines.find((l) => l.name === want) || lines[0]
    const ep = line?.episodes?.[0]
    if (!line || !ep) throw new Error('没有可播剧集')
    await router.push({
      name: 'play',
      params: { site },
      query: {
        short: '1',
        flag: line.name,
        id: ep.url,
        name: pickVodName(v.vod_name || item.vod_name || ''),
        ep: ep.name,
        vod: vid,
        year: v.vod_year || item.vod_year || undefined,
        pic: v.vod_pic || item.vod_pic || undefined,
        list: JSON.stringify(line.episodes),
      },
    })
  } catch (e) {
    showToast(e instanceof Error ? e.message : String(e))
  } finally {
    openingId.value = ''
  }
}

const subtitle = computed(() => {
  const c = classes.value.find((x) => x.type_id === activeTid.value)
  return c?.type_name || '短剧'
})

onMounted(() => {
  void boot()
})
</script>

<template>
  <div class="fixed inset-0 z-50 flex flex-col bg-black text-white">
    <div
      class="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-2 bg-gradient-to-b from-black/80 to-transparent pb-8 pt-[calc(env(safe-area-inset-top)+0.75rem)]"
      :class="desktopShell ? 'pl-28 pr-4' : 'px-4'"
    >
      <button
        class="pointer-events-auto flex h-9 shrink-0 items-center gap-1 rounded-full bg-black/50 px-3 text-sm text-white backdrop-blur"
        aria-label="退出沉浸刷剧"
        @click="router.back()"
      >
        <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="m15 18-6-6 6-6" />
        </svg>
        退出
      </button>
      <div class="pointer-events-auto flex min-w-0 max-w-[60%] gap-1.5 overflow-x-auto no-scrollbar">
        <button
          v-for="c in classes.slice(0, 8)"
          :key="c.type_id"
          class="shrink-0 rounded-full px-2.5 py-1 text-[11px] transition"
          :class="c.type_id === activeTid ? 'bg-white text-black' : 'bg-black/45 text-white/85'"
          @click="switchClass(c.type_id)"
        >{{ c.type_name }}</button>
      </div>
    </div>

    <div
      v-if="loading"
      class="grid flex-1 place-items-center text-sm text-white/70"
    >正在加载{{ subtitle }}…</div>
    <div v-else-if="error" class="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
      <p class="text-sm text-white/80">{{ error }}</p>
      <button class="rounded-full bg-white px-4 py-1.5 text-sm text-black" @click="boot">重试</button>
    </div>
    <div
      v-else-if="!items.length"
      class="grid flex-1 place-items-center px-6 text-center text-sm text-white/70"
    >这个分类下暂时没有内容</div>
    <div
      v-else
      class="feed-scroll h-full snap-y snap-mandatory overflow-y-auto overscroll-contain"
      @scroll.passive="onFeedScroll"
    >
      <section
        v-for="item in items"
        :key="item.vod_id"
        class="relative flex h-[100dvh] w-full snap-start items-center justify-center overflow-hidden"
      >
        <img
          v-if="item.vod_pic"
          :src="proxyImage(item.vod_pic)"
          alt=""
          class="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-40 blur-xl"
          decoding="async"
          referrerpolicy="no-referrer"
        />
        <div class="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/25 via-black/10 to-black/85" />
        <div class="relative z-10 flex w-full max-w-md flex-col items-center gap-4 px-6 pb-16 pt-20 text-center">
          <div class="aspect-[2/3] w-40 overflow-hidden rounded-xl shadow-2xl">
            <img
              v-if="item.vod_pic"
              :src="proxyImage(item.vod_pic)"
              :alt="item.vod_name"
              class="h-full w-full object-cover"
              decoding="async"
              referrerpolicy="no-referrer"
            />
          </div>
          <h2 class="line-clamp-2 text-lg font-semibold">{{ item.vod_name }}</h2>
          <p v-if="item.vod_remarks" class="text-xs text-white/70">{{ item.vod_remarks }}</p>
          <button
            class="mt-2 rounded-full bg-accent px-7 py-2.5 text-sm font-semibold text-on-accent disabled:opacity-50"
            :disabled="openingId === String(item.vod_id)"
            @click="openWork(item)"
          >{{ openingId === String(item.vod_id) ? '正在打开…' : '立即播放' }}</button>
          <p class="text-[11px] text-white/45">上下滑动切换作品，进入播放后上滑下一集 / 下滑上一集</p>
        </div>
      </section>
      <div v-if="loadingMore" class="pointer-events-none fixed bottom-6 left-1/2 z-20 -translate-x-1/2 rounded-full bg-black/60 px-3 py-1 text-[11px] text-white/80">正在加载更多…</div>
    </div>

    <div
      v-if="toast"
      class="pointer-events-none fixed bottom-12 left-1/2 z-30 max-w-[80vw] -translate-x-1/2 rounded-lg bg-black/80 px-3 py-2 text-center text-xs text-white shadow-xl"
    >{{ toast }}</div>
  </div>
</template>

<style scoped>
.feed-scroll {
  scrollbar-width: none;
}
.feed-scroll::-webkit-scrollbar {
  display: none;
}
</style>