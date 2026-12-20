import { createSocket } from 'node:dgram'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
// TuyAPI 7.7.1 also uses this public broadcast parser in its LAN discovery path.
const { UDP_KEY } = require('tuyapi/lib/config.js') as { UDP_KEY: string }
const { MessageParser } = require('tuyapi/lib/message-parser.js') as {
  MessageParser: new (options: { key: string; version: string }) => {
    parse: (message: Buffer) => { payload?: { gwId?: string; ip?: string } }[]
  }
}

export function discoverRelay(id: string, version: string, acceptAddress: (address: string) => boolean) {
  const parser = new MessageParser({ key: UDP_KEY, version })
  return new Promise<string | undefined>((resolve) => {
    const sockets = [6666, 6667].map(port => ({ port, socket: createSocket({ type: 'udp4', reuseAddr: true }) }))
    let active = sockets.length
    let finished = false
    const timeout = setTimeout(() => finish(), 7000)
    timeout.unref()
    function finish(address?: string) {
      if (finished) return
      finished = true
      clearTimeout(timeout)
      for (const { socket } of sockets) {
        try { socket.close() } catch { /* The socket may have failed to bind. */ }
      }
      resolve(address)
    }
    for (const { port, socket } of sockets) {
      socket.unref()
      socket.on('error', () => { if (--active === 0) finish() })
      socket.on('message', (message, sender) => {
        if (message.length > 2048 || !acceptAddress(sender.address)) return
        try {
          if (parser.parse(message).some(({ payload }) => payload?.gwId === id && payload.ip === sender.address)) {
            finish(sender.address)
          }
        } catch { /* Other devices on the LAN may use a different protocol version. */ }
      })
      socket.bind(port)
    }
  })
}
