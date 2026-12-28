<script setup lang="ts">
/**
 * 私密空间：PIN 门禁 + 本机私密收藏/历史。
 *
 * <p>PIN 未设置时可直接在这里设置；设好后每次新会话进入都要解锁。
 * 普通收藏/历史列表与跨端同步都过滤掉私密条目的，只有这里解锁后可见。
 */
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import PosterImage from '@/components/common/PosterImage.vue'
import { listFavorites } from '@/stores/favorites'
import { listHistory } from '@/stores/history'
import {
  changePrivacyPin,
  clearPrivacyPin,
  isPrivate,
  lockPrivacy,
  privacyOpen,
  privacyPinSet,
  setPrivacyPin,
  togglePrivate,
  verifyPrivacyPin,
} from '@/stores/privacy'

const router = useRouter()

const pinInput = ref('')
const pinConfirm = ref('')
const oldPin = ref('')
const newPin = ref('')
const err = ref('')
const msg = ref('')
const busy = ref(false)
const tab = ref<'fav' | 'history'>('fav')
const tick = ref(0)

const favItems = computed(() => {
  void tick.value
  return listFavorites().filter((x) => isPrivate(x.site, x.vod_id))
})
const historyItems = computed(() => {
  void tick.value
  return listHistory().filter((x) => isPrivate(x.site, x.vod_id))
})

function refresh() {
  tick.value++
}

async function setupPin() {
  err.value = ''
  msg.value = ''
  if (pinInput.value !== pinConfirm.value) {
    err.value = '两次输入的 PIN 不一致'
    return
  }
  busy.value = true
  try {
    await setPrivacyPin(pinInput.value)
    pinInput.value = ''
    pinConfirm.value = ''
    msg.value = 'PIN 已设置，本会话保持解锁'
  } catch (e) {
    err.value = e instanceof Error ? e.message : String(e)
  } finally {
    busy.value = false
  }
}

async function unlock() {
  err.value = ''
  if (!/^\d{4,6}$/.test(pinInput.value)) {
    err.value = '请输入 4–6 位数字 PIN'
    return
  }
  busy.value = true
  try {
    const ok = await verifyPrivacyPin(pinInput.value)
    if (!ok) {
      err.value = 'PIN 不正确'
      return
    }
    pinInput.value = ''
  } finally {
    busy.value = false
  }
}

async function doChangePin() {
  err.value = ''
  msg.value = ''
  if (newPin.value !== pinConfirm.value) {
    err.value = '两次输入的新 PIN 不一致'
    return
  }
  busy.value = true
  try {
    await changePrivacyPin(oldPin.value, newPin.value)
    oldPin.value = ''
    newPin.value = ''
    pinConfirm.value = ''
    msg.value = 'PIN 已修改'
  } catch (e) {
    err.value = e instanceof Error ? e.message : String(e)
  } finally {
    busy.value = false
  }
}

function doClearPin() {
  clearPrivacyPin()
  oldPin.value = ''
  newPin.value = ''
  pinConfirm.value = ''
  err.value = ''
  msg.value = '已清除 PIN（私密标记仍仅本机保存，但不再隐藏）'
  refresh()
}

function onLock() {
  lockPrivacy()
  pinInput.value = ''
  err.value = ''
  msg.value = ''
}

function removePrivate(site: string, vodId: string) {
  togglePrivate(site, vodId, false)
  refresh()
}
</script>

<template>
  <div class="mx-auto max-w-3xl px-6 py-6 max-sm:px-3 max-sm:py-4">
    <div class="mb-4 flex items-center gap-2">
      <button
        type="button"
        class="rounded-md px-2 py-1 text-sm text-ink-2 transition hover:bg-card hover:text-ink"
        @click="router.back()"
      >← 返回</button>
      <h1 class="text-lg font-semibold text-ink">私密空间</h1>
      <span class="text-xs text-ink-3">仅本机 · 不参与跨端同步</span>
      <button
        v-if="privacyPinSet && privacyOpen"
        type="button"
        class="ml-auto rounded-md bg-card px-3 py-1 text-xs text-ink-2 transition hover:bg-card-hover hover:text-ink"
        @click="onLock"
      >立即上锁</button>
    </div>

    <!-- 未设置 PIN：首次设置 -->
    <section v-if="!privacyPinSet" class="surface-1 rounded-panel p-4">
      <h2 class="text-sm font-medium text-ink">设置 4–6 位数字 PIN</h2>
      <p class="mt-1 text-xs leading-relaxed text-ink-3">
        设置后，本机把标记为「私密」的收藏与历史收进这里；普通列表不显示、也不随 WebDAV/后端同步。
        不做内容加密，忘记 PIN 只能清除后重新设置。
      </p>
      <div class="mt-3 flex flex-wrap items-center gap-2">
        <input
          v-model="pinInput"
          type="password"
          inputmode="numeric"
          maxlength="6"
          autocomplete="new-password"
          placeholder="4–6 位数字 PIN"
          class="w-40 rounded-md border border-line bg-card px-2.5 py-1.5 text-sm text-ink outline-none focus:border-accent/60"
        />
        <input
          v-model="pinConfirm"
          type="password"
          inputmode="numeric"
          maxlength="6"
          autocomplete="new-password"
          placeholder="再输一次"
          class="w-40 rounded-md border border-line bg-card px-2.5 py-1.5 text-sm text-ink outline-none focus:border-accent/60"
          @keydown.enter="setupPin"
        />
        <button
          type="button"
          class="rounded-md bg-accent px-4 py-1.5 text-sm font-medium text-on-accent disabled:opacity-50"
          :disabled="busy"
          @click="setupPin"
        >设置 PIN</button>
      </div>
      <p v-if="err" class="mt-2 text-xs text-hot">{{ err }}</p>
      <p v-if="msg" class="mt-2 text-xs text-accent">{{ msg }}</p>
    </section>

    <!-- 已设 PIN 且未解锁：门禁 -->
    <section v-else-if="!privacyOpen" class="surface-1 rounded-panel p-6 text-center">
      <div class="mx-auto grid h-12 w-12 place-items-center rounded-full bg-accent/15 text-accent">
        <svg class="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <rect x="5" y="11" width="14" height="9" rx="2" />
          <path d="M8 11V8a4 4 0 0 1 8 0v3" />
        </svg>
      </div>
      <h2 class="mt-3 text-lg font-semibold text-ink">输入 PIN 进入私密空间</h2>
      <p class="mt-1 text-xs text-ink-3">解锁仅在本次会话有效，重启应用/关闭标签后自动上锁</p>
      <div class="mt-4 flex flex-wrap items-center justify-center gap-2">
        <input
          v-model="pinInput"
          type="password"
          inputmode="numeric"
          maxlength="6"
          autocomplete="off"
          placeholder="4–6 位数字 PIN"
          class="w-40 rounded-md border border-line bg-card px-2.5 py-1.5 text-center text-sm tracking-widest text-ink outline-none focus:border-accent/60"
          @keydown.enter="unlock"
        />
        <button
          type="button"
          class="rounded-md bg-accent px-4 py-1.5 text-sm font-medium text-on-accent disabled:opacity-50"
          :disabled="busy"
          @click="unlock"
        >解锁</button>
      </div>
      <p v-if="err" class="mt-2 text-xs text-hot">{{ err }}</p>
    </section>

    <!-- 已解锁 -->
    <section v-else>
      <div class="mb-3 flex gap-2">
        <button
          type="button"
          class="rounded-full px-3 py-1 text-xs transition"
          :class="tab === 'fav' ? 'bg-accent text-on-accent' : 'bg-card text-ink-2 hover:bg-card-hover'"
          @click="tab = 'fav'"
        >私密收藏 {{ favItems.length }}</button>
        <button
          type="button"
          class="rounded-full px-3 py-1 text-xs transition"
          :class="tab === 'history' ? 'bg-accent text-on-accent' : 'bg-card text-ink-2 hover:bg-card-hover'"
          @click="tab = 'history'"
        >私密历史 {{ historyItems.length }}</button>
      </div>

      <div v-if="tab === 'fav' && !favItems.length" class="surface-1 rounded-panel p-6 text-center text-sm text-ink-3">
        还没有私密收藏：在影片详情页点「设为私密」即可加入，普通收藏列表里不会显示。
      </div>
      <div v-else-if="tab === 'history' && !historyItems.length" class="surface-1 rounded-panel p-6 text-center text-sm text-ink-3">
        还没有私密历史：在历史上点条目上的「设为私密」即可加入。
      </div>

      <div v-else class="space-y-2">
        <template v-if="tab === 'fav'">
          <div
            v-for="x in favItems"
            :key="x.site + '|' + x.vod_id"
            class="surface-1 flex items-center gap-3 rounded-panel p-2.5"
          >
            <div class="aspect-[2/3] w-12 shrink-0 overflow-hidden rounded bg-elevated">
              <PosterImage :src="x.vod_pic" :alt="x.vod_name" />
            </div>
            <button
              type="button"
              class="min-w-0 flex-1 text-left"
              @click="router.push({ name: 'detail', params: { site: x.site, id: x.vod_id } })"
            >
              <div class="truncate text-sm font-medium text-ink">{{ x.vod_name || '未命名' }}</div>
              <div class="mt-0.5 truncate text-xs text-ink-3">{{ x.vod_remarks || '私密收藏' }}</div>
            </button>
            <button
              type="button"
              class="shrink-0 rounded-md bg-card px-2.5 py-1 text-xs text-ink-2 transition hover:bg-card-hover"
              @click="removePrivate(x.site, x.vod_id)"
            >取消私密</button>
          </div>
        </template>
        <template v-else>
          <div
            v-for="x in historyItems"
            :key="x.site + '|' + x.vod_id"
            class="surface-1 flex items-center gap-3 rounded-panel p-2.5"
          >
            <div class="aspect-[2/3] w-12 shrink-0 overflow-hidden rounded bg-elevated">
              <PosterImage :src="x.vod_pic" :alt="x.vod_name" />
            </div>
            <button
              type="button"
              class="min-w-0 flex-1 text-left"
              @click="router.push({ name: 'detail', params: { site: x.site, id: x.vod_id } })"
            >
              <div class="truncate text-sm font-medium text-ink">{{ x.vod_name || '未命名' }}</div>
              <div class="mt-0.5 truncate text-xs text-ink-3">{{ x.vod_remarks || '私密历史' }}</div>
            </button>
            <button
              type="button"
              class="shrink-0 rounded-md bg-card px-2.5 py-1 text-xs text-ink-2 transition hover:bg-card-hover"
              @click="removePrivate(x.site, x.vod_id)"
            >取消私密</button>
          </div>
        </template>
      </div>

      <!-- PIN 修改/清除 -->
      <details class="surface-1 mt-4 rounded-panel p-3 text-sm">
        <summary class="cursor-pointer text-xs text-ink-2">修改或清除 PIN</summary>
        <div class="mt-2 flex flex-wrap items-center gap-2">
          <input
            v-model="oldPin"
            type="password"
            inputmode="numeric"
            maxlength="6"
            placeholder="原 PIN"
            class="w-28 rounded-md border border-line bg-card px-2 py-1 text-xs text-ink outline-none"
          />
          <input
            v-model="newPin"
            type="password"
            inputmode="numeric"
            maxlength="6"
            placeholder="新 PIN"
            class="w-28 rounded-md border border-line bg-card px-2 py-1 text-xs text-ink outline-none"
          />
          <input
            v-model="pinConfirm"
            type="password"
            inputmode="numeric"
            maxlength="6"
            placeholder="再输新 PIN"
            class="w-28 rounded-md border border-line bg-card px-2 py-1 text-xs text-ink outline-none"
          />
          <button
            type="button"
            class="rounded-md bg-card px-3 py-1 text-xs text-ink-2 hover:bg-card-hover"
            @click="doChangePin"
          >修改 PIN</button>
          <button
            type="button"
            class="rounded-md bg-card px-3 py-1 text-xs text-hot hover:bg-card-hover"
            @click="doClearPin"
          >清除 PIN</button>
        </div>
        <p v-if="err" class="mt-2 text-xs text-hot">{{ err }}</p>
        <p v-if="msg" class="mt-2 text-xs text-accent">{{ msg }}</p>
      </details>
    </section>
  </div>
</template>