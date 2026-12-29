/**
 * 忘记 PIN 时的安全重置：永久删除本机私密收藏与私密历史，再清除 PIN / 标记。
 *
 * <p>不能沿用普通 resetPrivacy：只撤标记会把私密条目放回普通收藏/历史，
 * 知道「忘记 PIN → 重置」入口的人就能绕过 PIN 看到它们。
 * 清理必须只动本机，不能把私密条目的 key 写进跨端同步墓碑。
 */
import { listPrivateKeys, resetPrivacy } from './privacy'
import { removeFavorite } from './favorites'
import { removeHistory } from './history'

export function purgePrivateEntries(): number {
  const keys = listPrivateKeys()
  let n = 0
  for (const key of keys) {
    const i = key.indexOf('|')
    if (i <= 0) continue
    const site = key.slice(0, i)
    const vodId = key.slice(i + 1)
    if (!site || !vodId) continue
    removeFavorite(site, vodId, { notify: false })
    removeHistory(site, vodId, { force: true, localOnly: true })
    n++
  }
  return n
}

export function resetPrivacyAndPurge(): number {
  const n = purgePrivateEntries()
  resetPrivacy()
  return n
}