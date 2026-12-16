import http from 'node:http'
import net from 'node:net'
import tls from 'node:tls'

import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { HTTP_STATUS_OK } from '@deeplx/core'

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  delete process.env.https_proxy
  delete process.env.no_proxy
  delete (globalThis as Record<string, unknown>).WebSocketPair
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test('createTransport reuses a cached undici dispatcher for direct and proxied calls', async () => {
  const { createTransport } = await import('../src/transport.ts')
  const first = await createTransport()
  const second = await createTransport()
  expect(first.dispatcher).toBeDefined()
  expect(first.dispatcher).toBe(second.dispatcher)
  expect(first.agent).toBeUndefined()

  const proxied = await createTransport('http://127.0.0.1:8080')
  expect(proxied.dispatcher).toBeDefined()
  expect(proxied.dispatcher).not.toBe(first.dispatcher)
})

test('createProxyConnector rejects unsupported proxy URL protocols', async () => {
  const { createProxyConnector } = await import('../src/transport.ts')
  expect(() => createProxyConnector('socks5://127.0.0.1:1080')).toThrow(
    'Unsupported protocol for proxy URL',
  )
})

test('createProxyConnector tunnels HTTP and HTTPS through a CONNECT proxy with auth and no_proxy bypass', async () => {
  const httpOrigin = http.createServer((_req, res) => {
    res.writeHead(HTTP_STATUS_OK, { 'content-type': 'text/plain' })
    res.end('plain-ok')
  })
  const tlsOrigin = tls.createServer((socket: tls.TLSSocket) => {
    socket.end()
  })
  await Promise.all([
    new Promise<void>(resolve => {
      httpOrigin.listen(0, '127.0.0.1', resolve)
    }),
    new Promise<void>(resolve => {
      tlsOrigin.listen(0, '127.0.0.1', resolve)
    }),
  ])
  const httpPort = (httpOrigin.address() as net.AddressInfo).port
  const httpsPort = (tlsOrigin.address() as net.AddressInfo).port

  const seenAuth: Array<string | undefined> = []
  const proxyServer = http.createServer()
  proxyServer.on('connect', (req, clientSocket, head) => {
    seenAuth.push(req.headers['proxy-authorization'])
    if (req.url?.endsWith(':1')) {
      clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n')
      clientSocket.end()
      return
    }
    const [host, port] = (req.url ?? '').split(':')
    const upstream = net.connect(Number(port), host, () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head.length > 0) {
        upstream.write(head)
      }
      upstream.pipe(clientSocket)
      clientSocket.pipe(upstream)
    })
    upstream.on('error', () => clientSocket.destroy())
    clientSocket.on('error', () => upstream.destroy())
  })
  await new Promise<void>(resolve => {
    proxyServer.listen(0, '127.0.0.1', resolve)
  })
  const proxyPort = (proxyServer.address() as net.AddressInfo).port

  const { createProxyConnector } = await import('../src/transport.ts')
  const connect = createProxyConnector(
    `http://user:pass@127.0.0.1:${proxyPort}`,
    'localhost,.internal.local',
  )

  const connectAsync = (opts: {
    hostname: string
    port?: string
    protocol: string
    servername?: string
  }) =>
    new Promise<net.Socket>((resolve, reject) => {
      connect(opts, (err, socket) => {
        if (err || !socket) {
          reject(err ?? new Error('missing socket'))
        } else {
          resolve(socket)
        }
      })
    })

  try {
    // 1. Proxied plain HTTP tunnel
    const plainTunnel = await connectAsync({
      hostname: '127.0.0.1',
      port: String(httpPort),
      protocol: 'http:',
    })
    plainTunnel.destroy()
    expect(seenAuth[0]).toBe(
      `Basic ${Buffer.from('user:pass').toString('base64')}`,
    )

    // 2. Proxied HTTPS tunnel (upgrade to TLS over CONNECT; self-signed fails cert verification after 200 CONNECT)
    await expect(
      connectAsync({
        hostname: '127.0.0.1',
        port: String(httpsPort),
        protocol: 'https:',
        servername: 'localhost',
      }),
    ).rejects.toThrow()

    // 3. Non-200 proxy CONNECT refusal
    await expect(
      connectAsync({
        hostname: '127.0.0.1',
        port: '1',
        protocol: 'https:',
      }),
    ).rejects.toThrow('Proxy CONNECT failed with status 502')

    // 4. Bypassed plain HTTP via `no_proxy` (`localhost`)
    const bypassedPlain = await connectAsync({
      hostname: 'localhost',
      port: String(httpPort),
      protocol: 'http:',
    })
    bypassedPlain.destroy()

    // 5. Bypassed HTTPS via `no_proxy` (`localhost`, self-signed cert rejects during direct TLS handshake)
    await expect(
      connectAsync({
        hostname: 'localhost',
        port: String(httpsPort),
        protocol: 'https:',
      }),
    ).rejects.toThrow()
  } finally {
    httpOrigin.close()
    tlsOrigin.close()
    proxyServer.close()
  }
})

test('createTransport falls back gracefully on edge/non-undici runtimes', async () => {
  ;(globalThis as Record<string, unknown>).WebSocketPair = Boolean
  const { createTransport } = await import('../src/transport.ts')

  await expect(createTransport()).resolves.toStrictEqual({
    agent: undefined,
    dispatcher: undefined,
  })

  const proxied = await createTransport('http://127.0.0.1:8080')
  expect(proxied.dispatcher).toBeUndefined()
  expect(proxied.agent).toBeDefined()
})
