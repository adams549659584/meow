/**
 * 按集数定时停止的会话状态。
 *
 * <p>为什么放模块级而不是 VideoPlayer 组件内：切集时 App.vue 以 fullPath 为
 * key 重建播放页，组件状态会被销毁；按集数停止必须跨集保留。应用重启/刷新
 * 后模块重新初始化，自然清空（会话态，不跨端同步）。
 *
 * <p>只在“自然播完/跳过片尾”触发扣减；手动切集不扣。
 */

import { ref } from 'vue'
import type { PowerAction } from '@/utils/powerActions'

export interface EpisodeStopState {
  total: number
  remaining: number
  action: PowerAction
}

export const episodeStop = ref<EpisodeStopState | null>(null)

export function setEpisodeStop(action: PowerAction, count: number): void {
  const n = Math.max(1, Math.floor(Number(count) || 0))
  episodeStop.value = { total: n, remaining: n, action }
}

export function clearEpisodeStop(): void {
  episodeStop.value = null
}

/**
 * 一集自然结束。返回需要执行的动作（剩余为 0），否则 null。
 * 未设置集数定时也返回 null。
 */
export function onEpisodeCompleted(): PowerAction | null {
  const st = episodeStop.value
  if (!st) return null
  st.remaining = Math.max(0, st.remaining - 1)
  if (st.remaining <= 0) {
    const action = st.action
    episodeStop.value = null
    return action
  }
  return null
}

/** 当前剩余集数（给 UI 提示用） */
export function episodeStopRemaining(): number {
  return episodeStop.value?.remaining || 0
}