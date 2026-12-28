/**
 * 桌面端外部播放器偏好（仅本机，不跨端同步）。
 * 空 = 交给系统默认程序；填路径 = 用指定播放器打开（如 VLC / mpv / PotPlayer）。
 */
const KEY = 'meow.externalPlayer.path'

export function getExternalPlayerPath(): string {
  try {
    return (localStorage.getItem(KEY) || '').trim()
  } catch {
    return ''
  }
}

export function setExternalPlayerPath(path: string): void {
  try {
    const p = path.trim()
    if (p) localStorage.setItem(KEY, p)
    else localStorage.removeItem(KEY)
  } catch {
    /* 隐私模式 */
  }
}