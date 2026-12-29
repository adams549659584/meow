// B 站新版弹幕 protobuf 解码（/x/v2/dm/web/seg.so）
//
// 只实现本引擎用到的两个 message，零第三方依赖，Node 18 / 桌面 Node 均可用：
//   DmSegMobileReply { repeated DanmakuElem elems = 1; ... }
//   DanmakuElem {
//     int64 id = 1; int32 progress = 2; int32 mode = 3; int32 fontsize = 4;
//     uint32 color = 5; string midHash = 6; string content = 7; int64 ctime = 8;
//     int32 weight = 9; string action = 10; int32 pool = 11; string idStr = 12;
//     int32 attr = 13;
//   }
//
// 输出统一转成既有 B 站 XML（<d p="...">），前端弹幕引擎无需改解析路径。

'use strict'

const EMPTY_DANMAKU_XML = '<?xml version="1.0" encoding="UTF-8"?><i></i>'

function escapeXml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function readVarint(buf, start, end) {
  let result = 0n
  let shift = 0n
  let pos = start
  while (pos < end && shift <= 70n) {
    const byte = buf[pos++]
    result |= BigInt(byte & 0x7f) << shift
    if ((byte & 0x80) === 0) return { value: result, pos }
    shift += 7n
  }
  throw new Error('protobuf varint 不完整')
}

function toSafeNumber(v) {
  try {
    return Number(v)
  } catch (_) {
    return 0
  }
}

function decodeDanmakuElem(buf, start, end) {
  const el = {
    id: '',
    progress: 0,
    mode: 1,
    fontsize: 25,
    color: 16777215,
    midHash: '',
    content: '',
    ctime: 0,
    weight: 0,
    action: '',
    pool: 0,
    idStr: '',
    attr: 0,
  }
  let pos = start
  while (pos < end) {
    const tag = readVarint(buf, pos, end)
    pos = tag.pos
    const field = Number(tag.value >> 3n)
    const wire = Number(tag.value & 7n)
    if (wire === 0) {
      const v = readVarint(buf, pos, end)
      pos = v.pos
      if (field === 1) el.id = v.value.toString()
      else if (field === 2) el.progress = toSafeNumber(v.value)
      else if (field === 3) el.mode = toSafeNumber(v.value)
      else if (field === 4) el.fontsize = toSafeNumber(v.value)
      else if (field === 5) el.color = toSafeNumber(v.value)
      else if (field === 8) el.ctime = toSafeNumber(v.value)
      else if (field === 9) el.weight = toSafeNumber(v.value)
      else if (field === 11) el.pool = toSafeNumber(v.value)
      else if (field === 13) el.attr = toSafeNumber(v.value)
    } else if (wire === 2) {
      const len = readVarint(buf, pos, end)
      pos = len.pos
      const n = toSafeNumber(len.value)
      if (n < 0 || pos + n > end) break
      const slice = buf.subarray(pos, pos + n)
      pos += n
      if (field === 6) el.midHash = slice.toString('utf8')
      else if (field === 7) el.content = slice.toString('utf8')
      else if (field === 10) el.action = slice.toString('utf8')
      else if (field === 12) el.idStr = slice.toString('utf8')
    } else if (wire === 1) {
      pos += 8
    } else if (wire === 5) {
      pos += 4
    } else {
      break
    }
    if (pos > end) break
  }
  if (!el.idStr && el.id) el.idStr = el.id
  return el
}

/**
 * 解码 DmSegMobileReply，返回 DanmakuElem 对象数组；坏包尽量保留已解出的条目。
 */
function decodeSegReply(buf) {
  const data = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || [])
  const out = []
  let pos = 0
  while (pos < data.length) {
    const tag = readVarint(data, pos, data.length)
    pos = tag.pos
    const field = Number(tag.value >> 3n)
    const wire = Number(tag.value & 7n)
    if (wire === 0) {
      const v = readVarint(data, pos, data.length)
      pos = v.pos
    } else if (wire === 2) {
      const len = readVarint(data, pos, data.length)
      pos = len.pos
      const n = toSafeNumber(len.value)
      if (n < 0 || pos + n > data.length) break
      if (field === 1) {
        const el = decodeDanmakuElem(data, pos, pos + n)
        if (el && el.content) out.push(el)
      }
      pos += n
    } else if (wire === 1) {
      pos += 8
    } else if (wire === 5) {
      pos += 4
    } else {
      break
    }
  }
  return out
}

function danmakuElemToXmlLine(e) {
  const idStr = String(e.idStr || e.id || '')
  const p = [
    (Math.max(0, Number(e.progress) || 0) / 1000).toFixed(3),
    Number(e.mode) || 1,
    Number(e.fontsize) || 25,
    Number(e.color) || 16777215,
    Number(e.ctime) || 0,
    Number(e.pool) || 0,
    String(e.midHash || ''),
    idStr,
    Number(e.weight) || 0,
    String(e.action || ''),
    idStr,
  ].join(',')
  return '<d p="' + escapeXml(p) + '">' + escapeXml(e.content) + '</d>'
}

function toDanmakuXml(list) {
  const arr = Array.isArray(list) ? list : []
  if (!arr.length) return EMPTY_DANMAKU_XML
  return '<?xml version="1.0" encoding="UTF-8"?><i>'
    + arr.map(danmakuElemToXmlLine).join('')
    + '</i>'
}

module.exports = {
  EMPTY_DANMAKU_XML,
  escapeXml,
  decodeDanmakuElem,
  decodeSegReply,
  toDanmakuXml,
}
