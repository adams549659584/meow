/**
 * 私密空间门禁（PIN）与本机私密标记。
 *
 * <p>口径（用户确认）：不做多档案/多用户/内容加密；只做 4–6 位 PIN 的本地哈希门禁，
 * 解锁状态只存在于本会话（sessionStorage），关闭标签/重启应用自动重新上锁。
 * 标记为私密的收藏/历史在普通收藏/历史列表里隐藏，不进入跨端同步/备份；
 * 仅本机 `/private` 解锁后可见。
 */

import { computed, ref } from 'vue'

const PIN_KEY = 'meow.privacy.pin'
const FLAG_KEY = 'meow.privacy.flags'
const SESSION_KEY = 'meow.privacy.unlocked'

function readPin(): string {
  try {
    return localStorage.getItem(PIN_KEY) || ''
  } catch {
    return ''
  }
}
function readSession(): boolean {
  try {
    return sessionStorage.getItem(SESSION_KEY) === '1'
  } catch {
    return false
  }
}
function readFlags(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(FLAG_KEY)
    const obj = raw ? JSON.parse(raw) : {}
    return obj && typeof obj === 'object' ? (obj as Record<string, boolean>) : {}
  } catch {
    return {}
  }
}

export const privacyPinHash = ref(readPin())
export const privacyUnlocked = ref(readSession())
export const privacyFlags = ref<Record<string, boolean>>(readFlags())
export const privacyPinSet = computed(() => !!privacyPinHash.value)
/** 当前会话是否可进入私密空间（未设 PIN 时视为无门禁，但私密空间会提示去设置） */
export const privacyOpen = computed(() => !privacyPinHash.value || privacyUnlocked.value)

function keyOf(site: string, vodId: string): string {
  return `${site}|${vodId}`
}

export function isPrivate(site?: string, vodId?: string): boolean {
  if (!site || !vodId) return false
  return !!privacyFlags.value[keyOf(site, vodId)]
}

export function togglePrivate(site: string, vodId: string, next?: boolean): boolean {
  const key = keyOf(site, vodId)
  const want = next === undefined ? !privacyFlags.value[key] : !!next
  const nextMap = { ...privacyFlags.value }
  if (want) nextMap[key] = true
  else delete nextMap[key]
  privacyFlags.value = nextMap
  try {
    localStorage.setItem(FLAG_KEY, JSON.stringify(nextMap))
  } catch { /* 配额满忽略 */ }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('meow:privacy-changed'))
  }
  return want
}

/** 列出私有 key（`site|vod_id`），按添加顺序 */
export function listPrivateKeys(): string[] {
  return Object.keys(privacyFlags.value).filter((k) => !!privacyFlags.value[k])
}

async function hashPin(pin: string): Promise<string> {
  const data = `meow-privacy-v1:${pin}`
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data))
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
    }
  } catch { /* 回退 FNV */ }
  let h = 2166136261
  for (let i = 0; i < data.length; i++) {
    h ^= data.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return `fnv:${(h >>> 0).toString(16)}`
}

function validatePin(pin: string): void {
  if (!/^\d{4,6}$/.test(pin)) throw new Error('PIN 必须是 4–6 位数字')
}

export async function setPrivacyPin(pin: string): Promise<void> {
  validatePin(pin)
  const hash = await hashPin(pin)
  privacyPinHash.value = hash
  privacyUnlocked.value = true
  try {
    localStorage.setItem(PIN_KEY, hash)
    sessionStorage.setItem(SESSION_KEY, '1')
  } catch { /* 隐私模式：仅本会话有效 */ }
}

export async function verifyPrivacyPin(pin: string): Promise<boolean> {
  if (!privacyPinHash.value) return false
  const hash = await hashPin(pin)
  if (hash !== privacyPinHash.value) return false
  privacyUnlocked.value = true
  try {
    sessionStorage.setItem(SESSION_KEY, '1')
  } catch { /* ignore */ }
  return true
}

export async function changePrivacyPin(oldPin: string, newPin: string): Promise<void> {
  if (!(await verifyPrivacyPin(oldPin))) throw new Error('原 PIN 不正确')
  await setPrivacyPin(newPin)
}

export function lockPrivacy(): void {
  privacyUnlocked.value = false
  try {
    sessionStorage.removeItem(SESSION_KEY)
  } catch { /* ignore */ }
}

export function clearPrivacyPin(): void {
  privacyPinHash.value = ''
  privacyUnlocked.value = false
  try {
    localStorage.removeItem(PIN_KEY)
    sessionStorage.removeItem(SESSION_KEY)
  } catch { /* ignore */ }
}

/**
 * 忘记 PIN / 清除 PIN：同时撤掉私密标记，条目回到普通收藏/历史。
 *
 * <p>只删 PIN 哈希会留下永远被 isPrivate() 隐藏的孤儿条目（锁屏页又进不去），
 * 所以清除 Pin 时一起把 FLAG_KEY 清掉；不做内容加密，本来也不存在找回原 PIN。
 */
export function resetPrivacy(): void {
  clearPrivacyPin()
  privacyFlags.value = {}
  try {
    localStorage.removeItem(FLAG_KEY)
  } catch { /* ignore */ }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('meow:privacy-changed'))
  }
}