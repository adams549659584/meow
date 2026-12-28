// 红果详情每集 vertical 映射回归（2026-12-28）
// 上游 video_list[].vertical 是竖屏/横屏短剧的唯一提前方向信号；
// parseEpisodeDetail 必须原样保留，不能被映射层丢掉。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const here = path.dirname(fileURLToPath(import.meta.url))
const clientPath = path.resolve(here, '..', 'hongguo', 'server', 'src', 'service', 'client.js')
// 必须在 require client 之前指定数据目录：模块加载会初始化设备身份
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hongguo-vertical-'))
process.env.HONGGUO_DATA_DIR = tmpDir
const Client = require(clientPath)

const detail = Client.parseEpisodeDetail('9001', {
  series_title: '测试短剧',
  series_intro: '简介',
  video_list: [
    { vid_index: 1, vid: '101', title: '', duration: 60, vertical: true },
    { vid_index: 2, vid: '102', title: '横屏集', duration: 70, vertical: false },
    { vid_index: 3, vid: '103', title: '缺省集', duration: 80 },
    { vid_index: 4, vid: '104', title: '字符串真', duration: 90, vertical: '1' },
  ],
})
assert.equal(detail.episodes.length, 4)
assert.equal(detail.episodes[0].vertical, true)
assert.equal(detail.episodes[1].vertical, false)
assert.equal(detail.episodes[2].vertical, undefined)
assert.equal(detail.episodes[3].vertical, true)
fs.rmSync(tmpDir, { recursive: true, force: true })
console.log('PASS | 红果详情每集 vertical 映射保留（true/false/缺省/字符串）')