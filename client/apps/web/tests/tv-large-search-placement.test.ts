import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const HEADER = readFileSync(
  join(__dirname, '..', 'src', 'components', 'layout', 'AppHeader.vue'),
  'utf8',
)

describe('TV 大屏搜索入口位置', () => {
  it('复用播放页返回键判据，只在 TV 横屏时把搜索入口放到站点下拉右侧、直播之前', () => {
    expect(HEADER).toContain(
      "import { isBigScreenLandscape, showPlayerBackButton } from '@/compat/deviceForm'",
    )
    expect(HEADER).toContain('showPlayerBackButton(isTvShell(), false, isBigScreenLandscape())')
    const site = HEADER.indexOf('id="site-trigger"')
    const tvSearch = HEADER.indexOf('v-if="searchAfterSite && !isSearchPage"')
    const live = HEADER.indexOf('to="/live"')
    const rightSearch = HEADER.indexOf('v-if="!searchAfterSite && !isSearchPage"')
    expect(site).toBeGreaterThan(-1)
    expect(tvSearch).toBeGreaterThan(site)
    expect(tvSearch).toBeLessThan(live)
    expect(rightSearch).toBeGreaterThan(live)
  })

  it('TV 竖屏与其他端保持右侧布局，窗口旋转能同步判据且不跟随指针状态', () => {
    expect(HEADER).toContain("window.addEventListener('resize', syncTvSearchLayout")
    expect(HEADER).toContain("window.addEventListener('orientationchange', syncTvSearchLayout")
    expect(HEADER).not.toContain("addEventListener('pointerdown', notePointer")
    expect(HEADER).toContain("window.removeEventListener('resize', syncTvSearchLayout")
    expect(HEADER).toContain("window.removeEventListener('orientationchange', syncTvSearchLayout")
  })
})