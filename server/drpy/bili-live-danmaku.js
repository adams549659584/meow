// B 站直播弹幕连接（服务端 WSS 客户端 + 房间环形缓冲，前端轮询拉取）
//
// 为什么放服务端而不是浏览器直连：
//   1. 直播 WSS 需要带登录 Cookie 换 token、带 Origin，TV WebView 的跨域/证书环境不可控；
//   2. 浏览器 protobuf / zlib 解包在旧 Chromium 66 上还要另带库；Node 18 自带 tls/zlib；
//   3. 一个房间只保持一条连接，播放页/多个入口轮询同一份缓冲，断线由服务端统一重连。
//
// 协议：B 站直播 WebSocket（/sub），16 字节包头 + body；
//   op=2 心跳 / op=3 心跳回复 / op=5 消息（protover=2 为 zlib 压缩的多包）/
//   op=7 认证 / op=8 认证回复。DANMU_MSG 的 info[1]=文本，info[2]=[uid, uname, ...]。

'use strict'

const crypto = require('crypto')
const tls = require('tls')
const zlib = require('zlib')

const MAX_WS_FRAME = 8 * 1024 * 1024
const MAX_MESSAGES = 200
const POLL_IDLE_MS = 35 * 1000
const HEARTBEAT_MS = 25 * 1000

function encodeLivePacket(op, body, protover) {
  const payload = Buffer.isBuffer(body)
    ? body
    : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body == null ? {} : body), 'utf8')
  const header = Buffer.alloc(16)
  const len = 16 + payload.length
  header.writeUInt32BE(len, 0)
  header.writeUInt16BE(16, 4)
  header.writeUInt16BE(protover == null ? 1 : Number(protover), 6)
  header.writeUInt32BE(Number(op) || 0, 8)
  header.writeUInt32BE(1, 12)
  return Buffer.concat([header, payload])
}

function encodeWsFrame(payload, opcode) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload || [])
  const op = opcode == null ? 2 : opcode
  const len = data.length
  let header
  if (len < 126) {
    header = Buffer.from([0x80 | op, 0x80 | len])
  } else if (len < 65536) {
    header = Buffer.alloc(4)
    header[0] = 0x80 | op
    header[1] = 0x80 | 126
    header.writeUInt16BE(len, 2)
  } else {
    header = Buffer.alloc(10)
    header[0] = 0x80 | op
    header[1] = 0x80 | 127
    header.writeUInt32BE(Math.floor(len / 0x100000000), 2)
    header.writeUInt32BE(len >>> 0, 6)
  }
  const mask = crypto.randomBytes(4)
  const masked = Buffer.allocUnsafe(len)
  for (let i = 0; i < len; i++) masked[i] = data[i] ^ mask[i & 3]
  return Buffer.concat([header, mask, masked])
}

/**
 * 解析一个 B 站包缓冲区里的所有消息（protover=2/3 时递归解压）。
 * callbacks: { onJson(obj), onAuth(obj), onHeartbeat(obj), onUnknown(op, ver) }
 */
function decodeLivePacketBuffer(buf, callbacks, depth) {
  const cb = callbacks || {}
  const d = depth || 0
  if (!Buffer.isBuffer(buf) || !buf.length || d > 5) return
  let off = 0
  while (off + 16 <= buf.length) {
    const len = buf.readUInt32BE(off)
    const hlen = buf.readUInt16BE(off + 4) || 16
    const ver = buf.readUInt16BE(off + 6)
    const op = buf.readUInt32BE(off + 8)
    if (len < hlen || off + len > buf.length) break
    const body = buf.subarray(off + hlen, off + len)
    if (op === 5) {
      let payload = body
      let decompressed = false
      try {
        if (ver === 2) {
          payload = zlib.inflateSync(body)
          decompressed = true
        } else if (ver === 3) {
          payload = zlib.brotliDecompressSync(body)
          decompressed = true
        }
      } catch (_) {
        payload = body
      }
      if (decompressed && payload.length >= 16) {
        decodeLivePacketBuffer(payload, cb, d + 1)
      } else {
        const text = payload.toString('utf8').replace(/\0+$/g, '').trim()
        if (text.startsWith('{')) {
          try {
            if (typeof cb.onJson === 'function') cb.onJson(JSON.parse(text))
          } catch (_) { /* 非 JSON 消息丢弃 */ }
        } else if (payload.length >= 16) {
          decodeLivePacketBuffer(payload, cb, d + 1)
        }
      }
    } else if (op === 8) {
      try {
        const text = body.toString('utf8').replace(/\0+$/g, '').trim()
        const obj = text.startsWith('{') ? JSON.parse(text) : null
        if (typeof cb.onAuth === 'function') cb.onAuth(obj || { code: -1, msg: text })
      } catch (_) {
        if (typeof cb.onAuth === 'function') cb.onAuth({ code: -1, msg: 'auth reply not json' })
      }
    } else if (op === 3) {
      try {
        const text = body.toString('utf8').replace(/\0+$/g, '').trim()
        const obj = text.startsWith('{') ? JSON.parse(text) : null
        if (typeof cb.onHeartbeat === 'function') cb.onHeartbeat(obj)
      } catch (_) {
        if (typeof cb.onHeartbeat === 'function') cb.onHeartbeat(null)
      }
    } else if (typeof cb.onUnknown === 'function') {
      cb.onUnknown(op, ver)
    }
    off += len
  }
}

function extractLiveChatLine(obj) {
  if (!obj || typeof obj !== 'object') return null
  const cmd = String(obj.cmd || '')
  if (cmd === 'DANMU_MSG' || cmd.startsWith('DANMU_MSG:')) {
    const info = Array.isArray(obj.info) ? obj.info : []
    const text = String(info[1] || '').trim()
    if (!text) return null
    const user = Array.isArray(info[2]) ? info[2] : []
    const style = Array.isArray(info[0]) ? info[0] : []
    return {
      type: 'danmaku',
      uid: String(user[0] == null ? '' : user[0]),
      uname: String(user[1] || ''),
      text,
      color: Number(style[3]) || 16777215,
      mode: Number(style[1]) || 1,
    }
  }
  if (cmd === 'SUPER_CHAT_MESSAGE') {
    const d = obj.data && typeof obj.data === 'object' ? obj.data : {}
    const text = String(d.message || '').trim()
    if (!text) return null
    const user = d.user_info && typeof d.user_info === 'object' ? d.user_info : {}
    return {
      type: 'super_chat',
      uid: String(d.uid || ''),
      uname: String(user.uname || ''),
      text,
      price: Number(d.price) || 0,
    }
  }
  if (cmd === 'SEND_GIFT') {
    const d = obj.data && typeof obj.data === 'object' ? obj.data : {}
    const text = String(d.action || '投喂').trim()
    const gift = String(d.giftName || '').trim()
    if (!gift) return null
    return {
      type: 'gift',
      uid: String(d.uid || ''),
      uname: String(d.uname || ''),
      text: text + ' ' + gift + (Number(d.num) > 1 ? ' ×' + Number(d.num) : ''),
      price: Number(d.total_coin) || 0,
    }
  }
  return null
}

/**
 * 极简 WebSocket 帧解析器（服务端->客户端方向不掩码）。
 * push(chunk) 返回 { frames: [{opcode, payload}], error? }
 */
function createWsFrameParser() {
  let buf = Buffer.alloc(0)
  let fragments = Buffer.alloc(0)
  let fragmentOpcode = 0
  function push(chunk) {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk
    const frames = []
    while (buf.length >= 2) {
      const b0 = buf[0]
      const b1 = buf[1]
      const fin = (b0 & 0x80) !== 0
      const opcode = b0 & 0x0f
      const masked = (b1 & 0x80) !== 0
      let len = b1 & 0x7f
      let pos = 2
      if (len === 126) {
        if (buf.length < 4) break
        len = buf.readUInt16BE(2)
        pos = 4
      } else if (len === 127) {
        if (buf.length < 10) break
        const hi = buf.readUInt32BE(2)
        const lo = buf.readUInt32BE(6)
        len = hi * 0x100000000 + lo
        pos = 10
      }
      if (len > MAX_WS_FRAME) return { frames, error: new Error('WebSocket 帧过大') }
      let mask = null
      if (masked) {
        if (buf.length < pos + 4) break
        mask = buf.subarray(pos, pos + 4)
        pos += 4
      }
      if (buf.length < pos + len) break
      let payload = buf.subarray(pos, pos + len)
      if (masked) {
        const un = Buffer.allocUnsafe(len)
        for (let i = 0; i < len; i++) un[i] = payload[i] ^ mask[i & 3]
        payload = un
      }
      buf = buf.subarray(pos + len)
      if (opcode === 0) {
        if (!fragmentOpcode) continue
        fragments = Buffer.concat([fragments, payload])
        if (fin) {
          frames.push({ opcode: fragmentOpcode, payload: fragments })
          fragments = Buffer.alloc(0)
          fragmentOpcode = 0
        }
      } else if (opcode === 9 || opcode === 10 || opcode === 8) {
        frames.push({ opcode, payload })
      } else if (!fin) {
        fragments = payload
        fragmentOpcode = opcode
      } else {
        frames.push({ opcode, payload })
      }
    }
    return { frames }
  }
  return { push }
}

function errText(e) {
  return String((e && e.message) || e || '未知错误')
}

function createLiveDanmakuManager() {
  const rooms = new Map()

  function removeAllTimers(room) {
    if (room.heartbeatTimer) {
      clearInterval(room.heartbeatTimer)
      room.heartbeatTimer = null
    }
    if (room.connectTimer) {
      clearTimeout(room.connectTimer)
      room.connectTimer = null
    }
    if (room.idleTimer) {
      clearInterval(room.idleTimer)
      room.idleTimer = null
    }
  }

  function closeRoom(room) {
    if (!room) return
    room.closing = true
    removeAllTimers(room)
    try {
      if (room.socket) {
        room.socket.removeAllListeners()
        room.socket.destroy()
      }
    } catch (_) { /* ignore */ }
    room.socket = null
    room.connected = false
    room.upgraded = false
    room.connecting = false
    room.status = 'closed'
    rooms.delete(room.roomid)
  }

  function teardownSocket(room, reason) {
    if (room.closing) return
    if (room.heartbeatTimer) {
      clearInterval(room.heartbeatTimer)
      room.heartbeatTimer = null
    }
    if (room.connectTimer) {
      clearTimeout(room.connectTimer)
      room.connectTimer = null
    }
    const sock = room.socket
    room.socket = null
    room.upgraded = false
    room.connected = false
    room.connecting = false
    if (sock) {
      try {
        sock.removeAllListeners()
        sock.destroy()
      } catch (_) { /* ignore */ }
    }
    room.status = reason ? 'error' : 'closed'
    if (reason) room.error = reason
    room.retryAt = Date.now() + (reason ? 5000 : 2500)
  }

  function appendMessage(room, line) {
    if (!line) return
    room.seq += 1
    const msg = Object.assign({ seq: room.seq, at: Date.now() }, line)
    room.messages.push(msg)
    if (room.messages.length > MAX_MESSAGES) room.messages.splice(0, room.messages.length - MAX_MESSAGES)
  }

  function startHeartbeat(room, sock) {
    if (room.heartbeatTimer) clearInterval(room.heartbeatTimer)
    room.heartbeatTimer = setInterval(() => {
      if (!room.socket || room.socket !== sock || room.socket.destroyed) return
      try {
        sock.write(encodeWsFrame(encodeLivePacket(2, '', 1), 2))
      } catch (_) { /* next error event handles reconnect */ }
    }, HEARTBEAT_MS)
    if (typeof room.heartbeatTimer.unref === 'function') room.heartbeatTimer.unref()
  }

  function handleWsFrames(room, sock, frames) {
    for (const fr of frames) {
      if (fr.opcode === 8) {
        teardownSocket(room, '直播弹幕连接被服务端关闭')
        return
      }
      if (fr.opcode === 9) {
        try { sock.write(encodeWsFrame(fr.payload, 10)) } catch (_) { /* ignore */ }
        continue
      }
      if (fr.opcode === 10) continue
      if (fr.opcode !== 1 && fr.opcode !== 2) continue
      decodeLivePacketBuffer(fr.payload, {
        onJson: (obj) => {
          const line = extractLiveChatLine(obj)
          if (line) appendMessage(room, line)
        },
        onAuth: (obj) => {
          if (!obj || Number(obj.code) !== 0) {
            teardownSocket(room, '直播弹幕认证失败：' + String((obj && (obj.message || obj.msg)) || '未知错误'))
            return
          }
          room.connected = true
          room.connecting = false
          room.status = 'connected'
          room.error = ''
          room.retryAt = 0
          startHeartbeat(room, sock)
        },
        onHeartbeat: () => { /* keep-alive ack */ },
      })
    }
  }

  function connectHost(room, index, resolveInfo) {
    const hosts = Array.isArray(room.hosts) ? room.hosts : []
    if (!hosts.length) {
      room.connecting = false
      room.status = 'error'
      room.error = '没有可用的直播弹幕服务器'
      room.retryAt = Date.now() + 8000
      return
    }
    const host = hosts[index % hosts.length]
    const port = Number(host.port) || 443
    const wsKey = crypto.randomBytes(16).toString('base64')
    let handshakeDone = false
    let handshakeBuf = Buffer.alloc(0)
    const parser = createWsFrameParser()
    let sock
    try {
      sock = tls.connect({
        host: host.host,
        port,
        servername: host.host,
      })
    } catch (e) {
      room.status = 'error'
      room.error = '连接直播弹幕服务器失败：' + errText(e)
      room.connecting = false
      room.retryAt = Date.now() + 5000
      return
    }
    room.socket = sock
    room.connecting = true
    room.status = 'connecting'
    room.upgraded = false
    if (room.connectTimer) clearTimeout(room.connectTimer)
    room.connectTimer = setTimeout(() => {
      if (room.socket === sock && !room.connected) {
        teardownSocket(room, '连接直播弹幕服务器超时')
      }
    }, 9000)
    if (typeof room.connectTimer.unref === 'function') room.connectTimer.unref()

    sock.on('secureConnect', () => {
      if (room.socket !== sock) return
      const headers = [
        'GET /sub HTTP/1.1',
        'Host: ' + host.host + ':' + port,
        'Upgrade: websocket',
        'Connection: Upgrade',
        'Sec-WebSocket-Key: ' + wsKey,
        'Sec-WebSocket-Version: 13',
        'Origin: https://live.bilibili.com',
        'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
        'Accept-Language: zh-CN,zh;q=0.9',
        '',
        '',
      ].join('\r\n')
      try { sock.write(headers) } catch (e) { teardownSocket(room, errText(e)) }
    })

    sock.on('data', (chunk) => {
      if (room.socket !== sock || room.closing) return
      if (!handshakeDone) {
        handshakeBuf = Buffer.concat([handshakeBuf, chunk])
        const idx = handshakeBuf.indexOf('\r\n\r\n')
        if (idx < 0) {
          if (handshakeBuf.length > 16384) teardownSocket(room, '直播弹幕握手响应过大')
          return
        }
        const head = handshakeBuf.subarray(0, idx).toString('utf8')
        const rest = handshakeBuf.subarray(idx + 4)
        handshakeBuf = Buffer.alloc(0)
        const firstLine = head.split('\r\n')[0] || ''
        if (!/\s101\s/.test(firstLine)) {
          teardownSocket(room, '直播弹幕握手失败：' + firstLine.slice(0, 80))
          return
        }
        handshakeDone = true
        room.upgraded = true
        // 认证：uid=0 游客也能收（登录 Cookie 已由后端换取 token / 昵称）
        try {
          const auth = {
            uid: Number(room.uid) || 0,
            roomid: Number(room.realRoom) || Number(room.roomid),
            protover: 2,
            platform: 'web',
            type: 2,
            key: room.token,
          }
          sock.write(encodeWsFrame(encodeLivePacket(7, auth, 1), 2))
        } catch (e) {
          teardownSocket(room, errText(e))
          return
        }
        if (rest.length) {
          const r = parser.push(rest)
          if (r.error) {
            teardownSocket(room, errText(r.error))
            return
          }
          handleWsFrames(room, sock, r.frames)
        }
        return
      }
      const r = parser.push(chunk)
      if (r.error) {
        teardownSocket(room, errText(r.error))
        return
      }
      handleWsFrames(room, sock, r.frames)
    })
    sock.on('error', (e) => {
      if (room.socket !== sock) return
      // 单台 host 失败换下一台 hosts（最多试 2 台）
      if (handshakeDone === false && index + 1 < hosts.length && index < 1) {
        teardownSocket(room, '')
        room.retryAt = 0
        connectHost(room, index + 1, resolveInfo)
        return
      }
      teardownSocket(room, '直播弹幕连接错误：' + errText(e))
    })
    sock.on('close', () => {
      if (room.socket !== sock) return
      if (room.connected) teardownSocket(room, '直播弹幕连接已断开')
      else if (room.status === 'connecting') teardownSocket(room, '直播弹幕连接失败')
    })
  }

  function startConnection(room, resolveInfo) {
    if (room.connecting || (room.socket && !room.socket.destroyed) || room.closing) return
    room.status = 'connecting'
    room.error = ''
    let info
    try {
      info = typeof resolveInfo === 'function' ? resolveInfo(room.roomid) : null
    } catch (e) {
      room.status = 'error'
      room.error = errText(e)
      room.retryAt = Date.now() + 8000
      return
    }
    if (!info || !info.token) {
      room.status = 'error'
      room.error = '直播弹幕认证信息为空'
      room.retryAt = Date.now() + 8000
      return
    }
    room.realRoom = String(info.roomid || room.roomid)
    room.uid = String(info.uid || '0')
    room.token = String(info.token)
    room.hosts = Array.isArray(info.hosts) ? info.hosts.slice() : []
    room.connecting = true
    connectHost(room, 0, resolveInfo)
  }

  function ensureRoom(roomid) {
    let room = rooms.get(roomid)
    if (!room) {
      room = {
        roomid,
        realRoom: roomid,
        messages: [],
        seq: 0,
        status: 'idle',
        error: '',
        connected: false,
        connecting: false,
        closing: false,
        socket: null,
        hosts: [],
        token: '',
        uid: '0',
        retryAt: 0,
        lastPollAt: 0,
        heartbeatTimer: null,
        connectTimer: null,
        idleTimer: null,
      }
      room.idleTimer = setInterval(() => {
        if (!rooms.has(roomid)) {
          clearInterval(room.idleTimer)
          return
        }
        if (Date.now() - room.lastPollAt > POLL_IDLE_MS) closeRoom(room)
      }, 10 * 1000)
      if (typeof room.idleTimer.unref === 'function') room.idleTimer.unref()
      rooms.set(roomid, room)
    }
    return room
  }

  function poll(roomid, since, resolveInfo) {
    const id = String(roomid || '').trim()
    if (!/^\d+$/.test(id)) throw new Error('缺少有效的直播间号')
    const room = ensureRoom(id)
    room.lastPollAt = Date.now()
    if ((!room.socket || room.socket.destroyed) && !room.connecting && Date.now() >= room.retryAt) {
      startConnection(room, resolveInfo)
    }
    const s = Math.max(0, Number(since) || 0)
    const messages = s > 0
      ? room.messages.filter((m) => m.seq > s)
      : room.messages.slice(-20)
    return {
      ok: true,
      status: room.status,
      connected: !!room.connected,
      roomid: room.realRoom || room.roomid,
      messages,
      cursor: room.seq,
      error: room.error || '',
    }
  }

  function close(roomid) {
    const id = String(roomid || '').trim()
    const room = rooms.get(id)
    if (room) closeRoom(room)
    return { ok: true }
  }

  function stats() {
    return { rooms: rooms.size }
  }

  return { poll, close, stats }
}

module.exports = {
  encodeLivePacket,
  encodeWsFrame,
  decodeLivePacketBuffer,
  extractLiveChatLine,
  createWsFrameParser,
  createLiveDanmakuManager,
}
