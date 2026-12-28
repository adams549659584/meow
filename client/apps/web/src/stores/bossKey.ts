/**
 * 桌面端老板键（隐私快捷键）。
 *
 * <p>触发一次：暂停正在播放的视频 + 静音 + 隐藏窗口（桌面端走托盘隐藏，Web 仅作
 * 隐藏元素模拟）；再按一次：恢复原静音/音量与播放状态并显示窗口。
 *
 * <p>快捷键只存本机 localStorage（不进 prefs，不跨端同步）。Windows 走壳内
 * Win32 系统级热键（应用隐藏后仍生效）；其他平台/普通 Web 退化为应用内快捷键。
 */

import { ref } from 'vue'
import { isDesktop, tauriInvoke } from '@/api'

export const DEFAULT_BOSS_SHORTCUT = 'CommandOrControl+Alt+B'
const STORAGE_KEY = 'meow.bossKey.shortcut'

export const bossShortcut = ref(loadShortcut())
export const bossActive = ref(false)
export const bossSupported = ref(false)
export const bossError = ref('')

function loadShortcut(): string {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    return v && v.trim() ? v.trim() : DEFAULT_BOSS_SHORTCUT
  } catch {
    return DEFAULT_BOSS_SHORTCUT
  }
}

type Parsed = {
  /** 规范化排序后的修饰键集合 */
  mods: { ctrl?: boolean; meta?: boolean; alt?: boolean; shift?: boolean; commandOrControl?: boolean }
  key: string
}

const MOD_ALIASES: Record<string, keyof Parsed['mods'] | 'commandOrControl'> = {
  commandorcontrol: 'commandOrControl',
  cmdorctrl: 'commandOrControl',
  ctrl: 'ctrl',
  control: 'ctrl',
  alt: 'alt',
  option: 'alt',
  shift: 'shift',
  cmd: 'meta',
  command: 'meta',
  meta: 'meta',
  super: 'meta',
  win: 'meta',
}

const NAMED_KEYS = new Set([
  'space', 'enter', 'return', 'tab', 'escape', 'esc', 'backspace', 'delete', 'del',
  'insert', 'ins', 'home', 'end', 'pageup', 'pgup', 'pagedown', 'pgdn',
  'up', 'down', 'left', 'right',
])

/** 与系统/浏览器常用快捷键冲突的精确组合（仅作明显冲突提示，OS 占用由壳注册报错兜底） */
const RESERVED_COMBOS = new Set([
  'ctrl+w', 'ctrl+t', 'ctrl+n', 'ctrl+l', 'ctrl+r', 'ctrl+f', 'ctrl+p', 'ctrl+s',
  'alt+f4', 'ctrl+alt+delete', 'meta+q', 'meta+w', 'meta+t', 'meta+n', 'meta+r',
])

function normalizeKey(k: string): string {
  const s = k.trim().toLowerCase()
  if (s.length === 1) return s
  if (/^f([1-9]|1[0-9]|2[0-4])$/.test(s)) return s
  if (NAMED_KEYS.has(s)) return s === 'return' ? 'enter' : s === 'esc' ? 'escape' : s
  return ''
}

export function parseBossShortcut(input: string): Parsed | string {
  const raw = String(input || '').trim()
  if (!raw) return '老板键不能为空'
  const parts = raw.split('+').map((s) => s.trim()).filter(Boolean)
  if (!parts.length) return '老板键格式无效'
  const mods: Parsed['mods'] = {}
  let key = ''
  for (const part of parts) {
    const low = part.toLowerCase()
    const m = MOD_ALIASES[low]
    if (m) {
      if (m === 'commandOrControl') {
        // CommandOrControl 与显式 Ctrl/Command 不能同时出现（容易写错语义）
        if (mods.commandOrControl || mods.ctrl || mods.meta) return '修饰键重复或冲突'
        mods.commandOrControl = true
      } else {
        if (mods[m] || (mods.commandOrControl && (m === 'ctrl' || m === 'meta'))) {
          return '修饰键重复或冲突'
        }
        mods[m] = true
      }
      continue
    }
    if (key) return '只能指定一个主键（例如 CommandOrControl+Alt+B）'
    const k = normalizeKey(low)
    if (!k) return `不支持的主键：${part}`
    key = k
  }
  if (!key) return '缺少主键（例如 B、F8）'
  if (!mods.commandOrControl && !mods.ctrl && !mods.meta && !mods.alt && !mods.shift) {
    return '至少需要一个修饰键（Ctrl/Alt/Shift/Cmd）'
  }
  const normalizedCombo = [
    mods.commandOrControl ? 'ctrl' : mods.ctrl ? 'ctrl' : mods.meta ? 'meta' : '',
    mods.alt ? 'alt' : '',
    mods.shift ? 'shift' : '',
    key,
  ].filter(Boolean).sort().join('+')
  if (RESERVED_COMBOS.has(normalizedCombo)) return '与常用系统/浏览器快捷键冲突，请换一个组合'
  return { mods, key }
}

/** 给设置页与提示用的显示文案（macOS 用符号） */
export function formatBossShortcut(input?: string): string {
  const raw = input || bossShortcut.value
  const p = parseBossShortcut(raw)
  if (typeof p === 'string') return raw
  const mac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || '')
  const keyLabel = p.key.length === 1 ? p.key.toUpperCase() : p.key.toUpperCase()
  if (mac) {
    const parts: string[] = []
    if (p.mods.commandOrControl) parts.push('⌘')
    if (p.mods.ctrl) parts.push('⌃')
    if (p.mods.meta) parts.push('⌘')
    if (p.mods.alt) parts.push('⌥')
    if (p.mods.shift) parts.push('⇧')
    parts.push(keyLabel)
    return parts.join('')
  }
  const parts: string[] = []
  if (p.mods.commandOrControl) parts.push('Ctrl')
  if (p.mods.ctrl) parts.push('Ctrl')
  if (p.mods.meta) parts.push('Win')
  if (p.mods.alt) parts.push('Alt')
  if (p.mods.shift) parts.push('Shift')
  parts.push(keyLabel)
  return parts.join('+')
}

function matchesEvent(e: KeyboardEvent, p: Parsed): boolean {
  if (e.repeat) return false
  const mods = p.mods
  const wantCtrl = !!mods.ctrl || !!mods.commandOrControl
  const wantMeta = !!mods.meta || (!!mods.commandOrControl && /Mac/i.test(navigator.platform || ''))
  // CommandOrControl 在 Windows/Linux 是 Ctrl；macOS 是 Cmd；任选其一匹配即可
  if (mods.commandOrControl) {
    if (!(e.ctrlKey || e.metaKey)) return false
    if (e.ctrlKey && e.metaKey) return false
  } else {
    if (e.ctrlKey !== wantCtrl) return false
    if (e.metaKey !== !!mods.meta) return false
  }
  if (e.altKey !== !!mods.alt) return false
  if (e.shiftKey !== !!mods.shift) return false
  void wantMeta
  const k = e.key.toLowerCase()
  const codeKey = k === ' ' ? 'space' : k
  const named = codeKey === 'esc' ? 'escape' : codeKey
  return named === p.key || (p.key === 'space' && e.code === 'Space')
}

let videoSnapshot: Array<{ el: HTMLVideoElement; paused: boolean; muted: boolean; volume: number }> = []

export function toggleBossKey() {
  if (!bossActive.value) {
    videoSnapshot = Array.from(document.querySelectorAll('video')).map((el) => ({
      el,
      paused: el.paused,
      muted: el.muted,
      volume: el.volume,
    }))
    for (const s of videoSnapshot) {
      try {
        if (!s.el.paused) s.el.pause()
        s.el.muted = true
      } catch { /* 元素已卸载 */ }
    }
    bossActive.value = true
    if (isDesktop()) {
      // 老板键已自行暂停/静音，隐藏时不能再走 __meowPauseMedia 钩子：
      // WebView2 隐藏期间该 eval 可能延后到恢复显示后才执行，把刚刚恢复的播放又暂停掉。
      // 新壳用纯隐藏命令；旧壳没有该命令时退回原入口。
      void tauriInvoke('desktop_boss_hide').catch(() => tauriInvoke('desktop_hide_to_tray').catch(() => {}))
    } else {
      document.body.style.visibility = 'hidden'
    }
    return
  }
  bossActive.value = false
  for (const s of videoSnapshot) {
    try {
      s.el.muted = s.muted
      s.el.volume = s.volume
      if (!s.paused && s.el.paused) void s.el.play().catch(() => {})
    } catch { /* 元素已卸载 */ }
  }
  videoSnapshot = []
  if (isDesktop()) {
    void tauriInvoke('desktop_show_window').catch(() => {})
  } else {
    document.body.style.visibility = ''
  }
}

/** 保存并注册（桌面 Windows 调壳注册系统热键；失败抛出可展示的错误） */
export async function saveBossShortcut(next: string): Promise<void> {
  const trimmed = next.trim()
  const p = parseBossShortcut(trimmed)
  if (typeof p === 'string') throw new Error(p)
  if (isDesktop()) {
    try {
      const supported = await tauriInvoke<boolean>('desktop_boss_key_supported')
      bossSupported.value = !!supported
      if (supported) {
        await tauriInvoke('desktop_boss_key_set', { shortcut: trimmed })
      }
    } catch (e) {
      bossSupported.value = false
      // 旧壳不认识命令 → 仅应用内快捷键；注册失败（被占用）必须让用户看到
      const msg = e instanceof Error ? e.message : String(e)
      if (!/unknown command|not found|command .* not found/i.test(msg)) throw new Error(msg)
    }
  }
  bossShortcut.value = trimmed
  bossError.value = ''
  try {
    localStorage.setItem(STORAGE_KEY, trimmed)
  } catch { /* 隐私模式 */ }
}

let inited = false
/** 启动时调用一次：挂载全局热键监听与本地按键兜底 */
export function initBossKey() {
  if (inited || typeof window === 'undefined') return
  inited = true
  window.addEventListener('meow:boss-key', () => toggleBossKey())
  window.addEventListener(
    'keydown',
    (e) => {
      const p = parseBossShortcut(bossShortcut.value)
      if (typeof p === 'string') return
      if (!matchesEvent(e, p)) return
      e.preventDefault()
      e.stopPropagation()
      toggleBossKey()
    },
    true,
  )
  let saved = bossShortcut.value
  if (typeof parseBossShortcut(saved) === 'string') {
    saved = DEFAULT_BOSS_SHORTCUT
    bossShortcut.value = DEFAULT_BOSS_SHORTCUT
    bossError.value = ''
  }
  // 桌面端把保存的组合注册到壳（失败时留给设置页提示/重设）
  void saveBossShortcut(saved).catch((e) => {
    bossError.value = e instanceof Error ? e.message : String(e)
  })
}