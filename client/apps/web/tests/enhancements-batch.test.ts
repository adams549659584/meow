import { beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { nextSeasonOf, sortedSeasons, hasMultipleSeasons, currentSeasonNo } from '@/utils/seriesQueue'
import { episodeStop, setEpisodeStop, onEpisodeCompleted, clearEpisodeStop } from '@/stores/stopPolicy'
import { incognito, setIncognito, canRecord, isIncognito } from '@/stores/recordPolicy'
import {
  clearPrivacyPin,
  isPrivate,
  lockPrivacy,
  privacyOpen,
  privacyPinSet,
  setPrivacyPin,
  togglePrivate,
  verifyPrivacyPin,
  privacyUnlocked,
  changePrivacyPin,
} from '@/stores/privacy'
import { parseBossShortcut, formatBossShortcut, DEFAULT_BOSS_SHORTCUT } from '@/stores/bossKey'
import { saveWatchSnapshot } from '@/stores/watchSnapshot'
import { clearFavorites, listFavorites, toggleFavorite } from '@/stores/favorites'
import type { SeriesInfo } from '@/api/types'

const series: SeriesInfo = {
  series_id: '100',
  season_no: 2,
  seasons: [
    { vod_id: 's3', season_no: 3, title: '第三季' },
    { vod_id: 's1', season_no: 1, title: '第一季' },
    { vod_id: 's2', season_no: 2, title: '第二季' },
  ],
}

beforeEach(() => {
  clearEpisodeStop()
  setIncognito(false)
  clearPrivacyPin()
  privacyUnlocked.value = false
  localStorage.clear()
  sessionStorage.clear()
})

describe('多季聚合 / 下一季接续', () => {
  it('按季序号排序，不依赖源返回顺序', () => {
    expect(sortedSeasons(series).map((x) => x.vod_id)).toEqual(['s1', 's2', 's3'])
    expect(currentSeasonNo(series, 's2')).toBe(2)
    expect(hasMultipleSeasons(series)).toBe(true)
  })

  it('有下一季返回最近一季，最后一季/无元数据返回 null', () => {
    expect(nextSeasonOf(series)?.vod_id).toBe('s3')
    expect(nextSeasonOf({ ...series, season_no: 3 })).toBeNull()
    expect(nextSeasonOf(null)).toBeNull()
    expect(hasMultipleSeasons({ series_id: '1', season_no: 1, seasons: [{ vod_id: 'a' }] })).toBe(false)
  })

  it('没有 season_no 时不猜季', () => {
    expect(nextSeasonOf({ seasons: [{ vod_id: 's1' }, { vod_id: 's2' }] })).toBeNull()
  })
})

describe('按集数定时停止', () => {
  it('只在自然完集时扣减，归零执行一次并清空', () => {
    setEpisodeStop('pause', 2)
    expect(episodeStop.value?.remaining).toBe(2)
    expect(onEpisodeCompleted()).toBeNull()
    expect(episodeStop.value?.remaining).toBe(1)
    expect(onEpisodeCompleted()).toBe('pause')
    expect(episodeStop.value).toBeNull()
    expect(onEpisodeCompleted()).toBeNull()
  })

  it('集数至少为 1，可手动取消', () => {
    setEpisodeStop('quit', 0)
    expect(episodeStop.value?.remaining).toBe(1)
    clearEpisodeStop()
    expect(episodeStop.value).toBeNull()
  })
})

describe('无痕记录策略', () => {
  it('开启后禁止所有记录写入，关闭恢复', () => {
    expect(canRecord()).toBe(true)
    setIncognito(true)
    expect(isIncognito()).toBe(true)
    expect(incognito.value).toBe(true)
    expect(canRecord()).toBe(false)
    expect(sessionStorage.getItem('meow.incognito.active')).toBe('1')
    setIncognito(false)
    expect(canRecord()).toBe(true)
    expect(sessionStorage.getItem('meow.incognito.active')).toBeNull()
  })

  it('无痕播放连“继续观看”画面快照也不写入', () => {
    const img = 'data:image/jpeg;base64,AAAA'
    setIncognito(true)
    expect(saveWatchSnapshot('s', '1', img, '第1集')).toBe(false)
    expect(Object.keys(localStorage).filter((k) => k.startsWith('meow.watch.snapshot.'))).toEqual([])
    setIncognito(false)
    expect(saveWatchSnapshot('s', '1', img, '第1集')).toBe(true)
    expect(Object.keys(localStorage).filter((k) => k.startsWith('meow.watch.snapshot.'))).toHaveLength(1)
  })
})

describe('私密空间 PIN 门禁', () => {
  it('设置 PIN 后本会话解锁，上锁后需重新验证，错误 PIN 不放行', async () => {
    await setPrivacyPin('1234')
    expect(privacyPinSet.value).toBe(true)
    expect(privacyOpen.value).toBe(true)
    lockPrivacy()
    expect(privacyOpen.value).toBe(false)
    expect(await verifyPrivacyPin('0000')).toBe(false)
    expect(await verifyPrivacyPin('1234')).toBe(true)
    expect(privacyOpen.value).toBe(true)
  })

  it('PIN 必须是 4–6 位数字；可修改；清除后恢复无门禁', async () => {
    await expect(setPrivacyPin('12ab')).rejects.toThrow()
    await setPrivacyPin('123456')
    await expect(changePrivacyPin('0000', '2222')).rejects.toThrow('原 PIN 不正确')
    await changePrivacyPin('123456', '2222')
    lockPrivacy()
    expect(await verifyPrivacyPin('123456')).toBe(false)
    expect(await verifyPrivacyPin('2222')).toBe(true)
    clearPrivacyPin()
    expect(privacyPinSet.value).toBe(false)
    expect(privacyOpen.value).toBe(true)
  })

  it('私密标记按站点+影片隔离', () => {
    expect(isPrivate('a', '1')).toBe(false)
    expect(togglePrivate('a', '1', true)).toBe(true)
    expect(isPrivate('a', '1')).toBe(true)
    expect(isPrivate('b', '1')).toBe(false)
    expect(togglePrivate('a', '1', false)).toBe(false)
    expect(isPrivate('a', '1')).toBe(false)
  })

  it('普通收藏清空保留私密收藏', () => {
    toggleFavorite({ site: 's', vod_id: '1', vod_name: '普通' })
    toggleFavorite({ site: 's', vod_id: '2', vod_name: '私密' })
    togglePrivate('s', '2', true)
    clearFavorites({ keep: (it) => isPrivate(it.site, it.vod_id) })
    expect(listFavorites().map((x) => x.vod_id)).toEqual(['2'])
    togglePrivate('s', '2', false)
    expect(isPrivate('s', '2')).toBe(false)
  })
})

describe('老板键组合校验与显示', () => {
  it('默认组合有效并显示为 Ctrl+Alt+B（非 macOS）', () => {
    const p = parseBossShortcut(DEFAULT_BOSS_SHORTCUT)
    expect(typeof p).not.toBe('string')
    expect(formatBossShortcut(DEFAULT_BOSS_SHORTCUT)).toBe('Ctrl+Alt+B')
  })

  it('拒绝无修饰键、重复修饰键、未知主键与常见冲突组合', () => {
    expect(parseBossShortcut('B')).toBeTypeOf('string')
    expect(parseBossShortcut('Ctrl+Alt+H')).not.toBeTypeOf('string')
    expect(parseBossShortcut('Ctrl+Ctrl+H')).toBeTypeOf('string')
    expect(parseBossShortcut('Alt+F25')).toBeTypeOf('string')
    expect(parseBossShortcut('Ctrl+W')).toContain('冲突')
    expect(parseBossShortcut('Alt+F4')).toContain('冲突')
  })

  it('桌面隐藏走不触发暂停钩子的专用命令，避免恢复播放后被延后的暂停钩子打断', () => {
    const src = readFileSync(join(__dirname, '..', 'src', 'stores', 'bossKey.ts'), 'utf8')
    expect(src).toContain("tauriInvoke('desktop_boss_hide')")
    expect(src).toContain("tauriInvoke('desktop_hide_to_tray')")
    const native = readFileSync(
      join(__dirname, '..', '..', 'desktop', 'src-tauri', 'src', 'lib.rs'),
      'utf8',
    )
    expect(native).toContain('fn desktop_boss_hide')
    expect(native).toContain('desktop_boss_hide,')
  })
})