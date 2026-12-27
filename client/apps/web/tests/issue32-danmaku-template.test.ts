import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * issue #32：Fongmi 模板弹幕接口返回的是分集候选列表，旧打分只看整串前缀/长度，
 * 不校验集号，副标题长一点就能把「第7集」挤到「第8集」后面；TV/iOS 往本机
 * danmu_api 注入的又是模板地址，所以分集剧会在分集间串弹幕。
 */
const ROOT = join(__dirname, '..', '..', '..', '..')
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n')
const api = read('server/host/src/shared/ApiServer.java')
const tvGateway = read('client/apps/tv/app/src/main/java/com/meow/tv/GatewayServer.java')
const iosNodeBridge = read('client/apps/ios/Meow/NodeBridge.swift')

function region(src: string, marker: string, len = 5000): string {
  const i = src.indexOf(marker)
  expect(i).toBeGreaterThan(-1)
  return src.slice(i, i + len)
}

describe('issue #32 弹幕模板候选按集号选', () => {
  it('模板打分校验集号/上下分段，片名比较键剥离分集后缀', () => {
    const body = region(api, 'private static String fetchDanmakuByTemplate', 6500)
    expect(body).toContain('fongmiCandidateEpisodeNo')
    expect(body).toContain('fongmiTemplateTitleKey')
    expect(body).toContain('parseEpisodePart')
    expect(body).toContain('epScore * 8 + titleScore')
    expect(body).toContain('for (int i = 0; i < arr.length(); i++)')
    // 旧实现按整串 startsWith / cn.length 选，会被副标题和集号位数带偏
    expect(body).not.toContain('cn.startsWith(want)')
    expect(body).not.toContain('cn.length() < bestLen')
  })

  it('本地软限流只计 comment，不把 search/bangumi 算进 3 次/分钟', () => {
    const body = region(api, 'private static boolean danmakuLocalRateAllow', 700)
    expect(body).toContain('/api/v2/comment/')
    expect(body).toContain('/api/v2/extcomment')
    expect(body).toContain('return true;')
  })

  it('TV/iOS 内置 danmu_api 注入裸基址，改走三段式精确选分集', () => {
    const tv = region(tvGateway, 'platform.Bridge.installDanmakuHost', 700)
    expect(tv).toContain('return "http://127.0.0.1:" + p;')
    expect(tv).not.toContain('fongmi/danmaku?name={name}')
    const ios = region(iosNodeBridge, 'private static func writeHostFile', 600)
    expect(ios).toContain('let base = "http://127.0.0.1:\\(port)"')
    expect(ios).not.toContain('fongmi/danmaku?name={name}')
  })
})