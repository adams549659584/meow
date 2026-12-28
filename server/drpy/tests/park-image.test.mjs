// Park 图片元数据透传 · 离线金标
//
// 覆盖：imageHeaders(Referer/Accept)、imageNetwork.origin 回退 Referer、
// imageDecrypt(aes-cbc) 转成 URL 尾巴；空 cover / 非 http 不改写。
//
// 用法：node tests/park-image.test.mjs

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const here = path.dirname(fileURLToPath(import.meta.url))
const sources = fs.mkdtempSync(path.join(os.tmpdir(), 'park-image-src-'))
const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'park-image-cache-'))
process.env.PARKRT_SOURCES = sources
process.env.PARKRT_CACHE = cache

fs.writeFileSync(path.join(sources, 'demo-image.js'), `
Park.register({
  key: 'demo-image', name: 'Demo Image', feeds: [{ key: 'hot', label: '热门' }],
  homepage: 'https://demo.example/',
  imageHeaders: { Referer: 'https://demo.example/page', Accept: 'image/jpeg' },
  imageNetwork: { mode: 'browser', origin: 'https://fallback.example' },
  imageDecrypt: { type: 'aes-cbc', key: 'f5d965df75336270', iv: '97b60394abc2fbe1' },
  async feed() { return { items: [{ id: '1', title: '一', cover: 'https://img.example/a.jpg?x=1' }] } },
  async search() { return { items: [{ id: '2', title: '二', cover: 'http://img.example/b.jpg' }] } },
  async detail(id) { return { id, title: '详情', cover: 'https://img.example/' + id + '.jpg' } },
})
`)
fs.writeFileSync(path.join(sources, 'demo-fallback.js'), `
Park.register({
  key: 'demo-fallback', name: 'Demo Fallback', feeds: [{ key: 'hot', label: '热门' }],
  homepage: 'https://fallback.example/',
  imageNetwork: { mode: 'browser', origin: 'https://fallback.example' },
  async feed() { return { items: [{ id: '3', title: '三', cover: 'https://img.example/c.jpg' }] } },
  async search() { return { items: [] } },
  async detail(id) { return { id, title: '详情', cover: '' } },
})
`)

const engine = require('../park-engine.js')

let pass = 0
let fail = 0
function check(name, ok, detail) {
  if (ok) {
    pass++
    console.log('PASS | ' + name)
  } else {
    fail++
    console.log('FAIL | ' + name + (detail === undefined ? '' : ' → ' + String(detail)))
  }
}

const keyHex = Buffer.from('f5d965df75336270', 'utf8').toString('hex')
const ivHex = Buffer.from('97b60394abc2fbe1', 'utf8').toString('hex')
const suffix = '@Referer=https://demo.example/page@Accept=image/jpeg'
  + `@Meow-Image-Decrypt=aes-cbc:${keyHex}:${ivHex}`

const home = await engine.handle('demo-image', 'home', {})
check('home 注入图片头与解密参数', home.list[0].vod_pic === 'https://img.example/a.jpg?x=1' + suffix, home.list[0].vod_pic)
const search = await engine.handle('demo-image', 'search', { wd: 'x' })
check('search 注入图片头与解密参数', search.list[0].vod_pic === 'http://img.example/b.jpg' + suffix, search.list[0].vod_pic)
const detail = await engine.handle('demo-image', 'detail', { id: '1' })
check('detail 注入图片头与解密参数', detail.list[0].vod_pic === 'https://img.example/1.jpg' + suffix, detail.list[0].vod_pic)

const fallback = await engine.handle('demo-fallback', 'home', {})
check('imageNetwork.origin 回退 Referer', fallback.list[0].vod_pic === 'https://img.example/c.jpg@Referer=https://fallback.example/', fallback.list[0].vod_pic)
const fallbackDetail = await engine.handle('demo-fallback', 'detail', { id: '3' })
check('空 cover 不追加尾巴', fallbackDetail.list[0].vod_pic === '', fallbackDetail.list[0].vod_pic)

fs.rmSync(sources, { recursive: true, force: true })
fs.rmSync(cache, { recursive: true, force: true })
if (fail > 0) {
  console.error(`park-image tests FAILED: ${fail}`)
  process.exit(1)
}
console.log(`park-image tests OK (${pass})`)