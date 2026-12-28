/**
 * 记录写入策略（无痕播放 / 私密空间共用）。
 *
 * <p>为什么单独拆一层：历史、进度、搜索、收藏更新、观看统计、后端 state、
 * WebDAV 分散在多个 store / main.ts 监听器里，逐个 if 很容易漏。无痕只改
 * 这一处开关，所有持久化入口统一问 `canRecord()`。
 *
 * <p>无痕状态放 sessionStorage 而不是 localStorage：页面刷新保留当前会话，
 * 关闭标签/重启应用自动退出，避免用户忘记关闭导致长期不记录。
 */

import { ref } from 'vue'

const KEY = 'meow.incognito.active'

function readSession(): boolean {
  try {
    return sessionStorage.getItem(KEY) === '1'
  } catch {
    /* 浏览器隐私模式/配额异常：退回内存态，最多本页有效 */
    return false
  }
}

/** 响应式状态：播放页/设置页按钮需要跟着切换文案 */
export const incognito = ref(readSession())

export function isIncognito(): boolean {
  return incognito.value
}

/** 是否允许写观看痕迹（历史、进度、搜索、统计、更新基线、跨端同步） */
export function canRecord(): boolean {
  return !incognito.value
}

export function setIncognito(on: boolean): void {
  incognito.value = !!on
  try {
    if (on) sessionStorage.setItem(KEY, '1')
    else sessionStorage.removeItem(KEY)
  } catch {
    /* 存不进去时仍按内存态生效 */
  }
}