// 红果短剧播放弹幕回归（2026-12-29）
//
// 背景：同步上游 v1.4.8 时整文件覆盖 client.js，把 Meow 的 fetchAllDanmaku /
// fetchDanmakuWindow / parseDanmakuWindow 本地补丁冲掉，导致 /hongguo/danmaku
// 报 502（Client.fetchAllDanmaku is not a function）。
//
// 这里用假 Http / PureSign 脱网验证：导出仍存在、apiOnce 兼容 {host, headers}、
// 弹幕请求打到 reading.snssdk.com 并带自定义请求头、时间窗拼接与去重正确。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const here = path.dirname(fileURLToPath(import.meta.url))
const coreBase = path.resolve(here, '..', 'hongguo', 'server', 'src')
const clientPath = require.resolve(path.join(coreBase, 'service', 'client.js'))
const httpPath = require.resolve(path.join(coreBase, 'util', 'http.js'))
const pureSignPath = require.resolve(path.join(coreBase, 'core', 'pure-sign.js'))

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hongguo-danmaku-'))
process.env.HONGGUO_DATA_DIR = tmpDir

const requests = []
let responder = null
require.cache[httpPath] = {
  id: httpPath,
  filename: httpPath,
  loaded: true,
  exports: {
    async send(req) {
      requests.push(req)
      const body = req.body ? JSON.parse(req.body.toString('utf8')) : null
      const payload = responder ? responder(req, body) : { data: {} }
      return { status: 200, text: () => JSON.stringify(payload) }
    },
  },
}
require.cache[pureSignPath] = {
  id: pureSignPath,
  filename: pureSignPath,
  loaded: true,
  exports: {
    async sign(url) {
      return { url: url + '?meow_sign=1', headers: { 'x-meow-sign': 'test' } }
    },
  },
}

const Client = require(clientPath)
const SID = '7712060374287125566'
const VID = '7712062930950310974'
const HDRS = {
  lc: '101',
  'comment-source': '601',
  'server-channel': '1000',
}

function comment(id, vid, timeMs, text, extra = {}) {
  return {
    comment: {
      comment_id: id,
      common: {
        group_id: vid,
        status: extra.status === undefined ? 1 : extra.status,
        content: { text },
      },
      expand: { offset_time: timeMs },
    },
  }
}

function page(list, nextMs, count) {
  return {
    data: {
      data_list: list,
      extra: { next_query_danmaku_list_time: nextMs },
      common_list_info: { cursor: JSON.stringify({ danmaku_count: count }) },
    },
  }
}

try {
  // 导出不能被上游覆盖掉
  assert.equal(typeof Client.fetchDanmakuWindow, 'function')
  assert.equal(typeof Client.fetchAllDanmaku, 'function')
  assert.equal(typeof Client.parseDanmakuWindow, 'function')

  // 单窗口：host、自定义请求头、签名 URL 与请求体
  requests.length = 0
  responder = () => page([
    comment('c1', VID, 1000, ' 第一窗 '),
    comment('c2', '9999999999999999', 2000, '别的集'),
    comment('c3', VID, 3000, '已屏蔽', { status: 0 }),
  ], 120000, 12)
  const win = await Client.fetchDanmakuWindow(SID, VID, 0, 143000)
  assert.equal(requests.length, 1)
  const req = requests[0]
  assert.equal(req.method, 'POST')
  assert.ok(req.url.startsWith(`https://reading.snssdk.com/novel/commentapi/comment/list/${VID}/v1/`), req.url)
  assert.ok(req.url.includes('meow_sign=1'), req.url)
  for (const [k, v] of Object.entries(HDRS)) assert.equal(req.headers[k], v, '缺请求头 ' + k)
  assert.equal(req.headers['x-meow-sign'], 'test')
  const sent = JSON.parse(req.body.toString('utf8'))
  assert.equal(sent.comment_source, 601)
  assert.equal(sent.server_channel, 1000)
  assert.equal(sent.group_id, VID)
  assert.equal(sent.comment_type, 20)
  assert.equal(sent.business_param.book_id, SID)
  assert.equal(sent.business_param.start_offset_time, 0)
  assert.equal(sent.business_param.playlet_item_duration, 143000)
  assert.deepEqual(sent.business_param.need_danmaku_guide_type, [1, 3, 4, 2])

  // 时间窗解析：过滤别的集/异常状态，清理控制字符与空白，读取总数
  const seen = new Set()
  const page1 = Client.parseDanmakuWindow(win, VID, 0, 143000, seen)
  assert.deepEqual(page1.items, [{ id: 'c1', timeMs: 1000, text: '第一窗', color: '#FFFFFF' }])
  assert.equal(page1.sourceNextMs, 120000)
  assert.equal(page1.endMs, 120000)
  assert.equal(page1.total, 12)

  // 整集拼接：两窗、跨窗重复 id 去重、按时间排序
  requests.length = 0
  responder = (r, body) => {
    const start = body.business_param.start_offset_time
    if (start === 0) {
      return page([
        comment('c1', VID, 1000, '开场'),
        comment('c4', VID, 5000, '第一窗末'),
      ], 60000, 9)
    }
    if (start === 60000) {
      return page([
        comment('c1', VID, 1000, '重复'),
        comment('c2', VID, 61000, '第二窗'),
      ], 143000, 9)
    }
    throw new Error('意外时间窗: ' + start)
  }
  const all = await Client.fetchAllDanmaku(SID, VID, 143000)
  assert.equal(requests.length, 2)
  assert.deepEqual(requests.map((r) => JSON.parse(r.body.toString('utf8')).business_param.start_offset_time), [0, 60000])
  assert.deepEqual(all.items.map((i) => [i.id, i.timeMs, i.text]), [
    ['c1', 1000, '开场'],
    ['c4', 5000, '第一窗末'],
    ['c2', 61000, '第二窗'],
  ])
  assert.equal(all.total, 9)
  assert.equal(all.seriesId, SID)
  assert.equal(all.videoId, VID)

  // 参数校验
  await assert.rejects(() => Client.fetchDanmakuWindow('bad', VID, 0, 143000), /弹幕分集编号无效/)
  await assert.rejects(() => Client.fetchDanmakuWindow(SID, VID, 100, 100), /弹幕时间范围无效/)
  await assert.rejects(() => Client.fetchAllDanmaku(SID, VID, 0), /弹幕总时长无效/)
  assert.throws(() => Client.parseDanmakuWindow({ data: null }, VID, 0, 1000, new Set()), /弹幕时间段格式无效/)

  console.log('PASS | 红果弹幕客户端补丁（导出 / host+请求头 / 时间窗解析与整集去重）')
} finally {
  delete require.cache[clientPath]
  delete require.cache[httpPath]
  delete require.cache[pureSignPath]
  fs.rmSync(tmpDir, { recursive: true, force: true })
}
