/**
 * 源信息给出的视频方向（只用于移动端是否自动横屏的判断）。
 *
 * <p>B 站：播放接口的 dash.video 已带 width/height；红果：详情每集带
 * vertical，由 /hongguo/stream 地址的 vertical=1/0 透传到播放页。
 * 未知/缺失一律返回 null，调用方按原来的默认横屏兜底。
 */

export type VideoOrientation = 'portrait' | 'landscape'

export function orientationFromSize(
  width?: number | string | null,
  height?: number | string | null,
): VideoOrientation | null {
  const w = Number(width)
  const h = Number(height)
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null
  return h > w ? 'portrait' : 'landscape'
}

function firstPlayUrl(rawUrl: unknown): string {
  if (typeof rawUrl === 'string') return rawUrl
  if (Array.isArray(rawUrl)) {
    for (const item of rawUrl) {
      if (typeof item === 'string' && item.trim()) return item
    }
  }
  return ''
}

/**
 * 从红果播放地址（含 /api/proxy/stream?url=... 包装）解析每集竖屏标记。
 *
 * <p>只认 `/hongguo/stream`，避免把其它源 URL 上的同名参数误当方向。
 */
export function hongguoOrientationFromPlayUrl(
  rawUrl: unknown,
  base: string = 'http://localhost/',
): VideoOrientation | null {
  const playUrl = firstPlayUrl(rawUrl)
  if (!playUrl.trim()) return null
  try {
    let u = new URL(playUrl, base)
    if (/\/api\/proxy\/stream\/?$/.test(u.pathname)) {
      const target = u.searchParams.get('url')
      if (target) u = new URL(target, base)
    }
    if (!/\/hongguo\/stream\/?$/.test(u.pathname)) return null
    const v = String(u.searchParams.get('vertical') || '').trim().toLowerCase()
    if (v === '1' || v === 'true') return 'portrait'
    if (v === '0' || v === 'false') return 'landscape'
    return null
  } catch {
    return null
  }
}

/**
 * 汇总当前播放结果的方向：B 站看宽高；红果依次从播放地址/当前集地址/
 * 路由 id 找 vertical 参数；其余（含未知/缺失）返回 null 走默认横屏。
 */
export function resolvePlayOrientation(input: {
  isBili: boolean
  isHongguo: boolean
  width?: number | string | null
  height?: number | string | null
  urls?: unknown[]
  base?: string
}): VideoOrientation | null {
  if (input.isBili) return orientationFromSize(input.width, input.height)
  if (input.isHongguo) {
    for (const raw of input.urls || []) {
      const o = hongguoOrientationFromPlayUrl(raw, input.base)
      if (o) return o
    }
  }
  return null
}