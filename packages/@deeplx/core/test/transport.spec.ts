import http from 'node:http'
import net from 'node:net'
import tls from 'node:tls'

import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { HTTP_STATUS_OK } from '@deeplx/core'

const CONNECT_TIMEOUT_MS = 10_000

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  delete process.env.https_proxy
  delete process.env.no_proxy
  delete (globalThis as Record<string, unknown>).WebSocketPair
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

type ProxyConnector = ReturnType<
  typeof import('../src/transport.ts').createProxyConnector
>

function connectAsync(
  connect: ProxyConnector,
  opts: Parameters<ProxyConnector>[0],
): Promise<net.Socket> {
  return new Promise<net.Socket>((resolve, reject) => {
    connect(opts, (err, socket) => {
      if (err || !socket) {
        reject(err ?? new Error('missing socket'))
      } else {
        resolve(socket)
      }
    })
  })
}

function closeServer(server: net.Server): Promise<void> {
  return new Promise(resolve => {
    server.close(() => resolve())
  })
}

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

  try {
    // 1. Proxied plain HTTP tunnel
    const plainTunnel = await connectAsync(connect, {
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
      connectAsync(connect, {
        hostname: '127.0.0.1',
        port: String(httpsPort),
        protocol: 'https:',
        servername: 'localhost',
      }),
    ).rejects.toThrow()

    // 3. Non-200 proxy CONNECT refusal
    await expect(
      connectAsync(connect, {
        hostname: '127.0.0.1',
        port: '1',
        protocol: 'https:',
      }),
    ).rejects.toThrow('Proxy CONNECT failed with status 502')

    // 4. Bypassed plain HTTP via `no_proxy` (`localhost`)
    const bypassedPlain = await connectAsync(connect, {
      hostname: 'localhost',
      port: String(httpPort),
      protocol: 'http:',
    })
    bypassedPlain.destroy()

    // 5. Bypassed HTTPS via `no_proxy` (`localhost`, self-signed cert rejects during direct TLS handshake)
    await expect(
      connectAsync(connect, {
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
  expect(proxied.dispatcher).toBeDefined()
  expect(proxied.agent).toBeDefined()
  proxied.agent?.destroy()
  await proxied.dispatcher?.close()
})

test('TLS groups include hybrid key exchange when the runtime supports it', async () => {
  const { SAFARI_TLS_OPTIONS } = await import('../src/transport.ts')
  const groups = String(SAFARI_TLS_OPTIONS.ecdhCurve).split(':')
  let supportsHybrid = true
  try {
    tls.createSecureContext({ ecdhCurve: 'X25519MLKEM768' })
  } catch {
    supportsHybrid = false
  }

  expect(groups.includes('X25519MLKEM768')).toBe(supportsHybrid)
  expect(groups.filter(group => group !== 'X25519MLKEM768')).toStrictEqual([
    'X25519',
    'P-256',
    'P-384',
    'P-521',
  ])
})

test('createTransport preserves the explicit proxy dispatcher with a non-Agent global dispatcher', async () => {
  await globalThis.fetch('data:,')
  const globalRecord = globalThis as Record<symbol, unknown>
  const previousDispatchers = Object.getOwnPropertySymbols(globalThis)
    .filter(sym =>
      String(sym.description).startsWith('undici.globalDispatcher.'),
    )
    .map(symbol => [symbol, globalRecord[symbol]] as const)
  if (previousDispatchers.length === 0) {
    throw new Error('Undici global dispatcher was not initialized')
  }
  const { createProxy } = await import('node-fetch-native/proxy')
  const globalProxy = createProxy({ url: 'http://127.0.0.1:8080' })
  const globalDispatcher = globalProxy.dispatcher
  if (!globalDispatcher) {
    throw new Error('Proxy dispatcher was not created')
  }
  // Public setGlobalDispatcher also mirrors the agent across versioned slots.
  for (const [symbol] of previousDispatchers) {
    globalRecord[symbol] = globalDispatcher
  }

  try {
    const { createTransport } = await import('../src/transport.ts')
    const transport = await createTransport('http://127.0.0.1:8081')
    try {
      expect(transport.agent).toBeDefined()
      expect(transport.dispatcher).toBeDefined()
    } finally {
      transport.agent?.destroy()
      await transport.dispatcher?.close()
    }
  } finally {
    for (const [symbol, dispatcher] of previousDispatchers) {
      if (dispatcher === undefined) {
        delete globalRecord[symbol]
      } else {
        globalRecord[symbol] = dispatcher
      }
    }
    globalProxy.agent?.destroy()
    await globalDispatcher.close()
  }
})

test('createProxyConnector rejects a clean proxy close before CONNECT completes', async () => {
  const sockets = new Set<net.Socket>()
  const server = net.createServer(socket => {
    sockets.add(socket)
    socket.end()
  })
  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', resolve)
  })

  try {
    const port = (server.address() as net.AddressInfo).port
    const { createProxyConnector } = await import('../src/transport.ts')
    const connect = createProxyConnector(`http://127.0.0.1:${port}`)
    await expect(
      connectAsync(connect, {
        hostname: 'example.com',
        port: '443',
        protocol: 'https:',
      }),
    ).rejects.toThrow('Connection closed before setup completed')
  } finally {
    for (const socket of sockets) {
      socket.destroy()
    }
    await closeServer(server)
  }
})

test('createProxyConnector preserves fragmented headers and leftover bytes', async () => {
  const payload = 'origin-early-data'
  const sockets = new Set<net.Socket>()
  const server = net.createServer(socket => {
    sockets.add(socket)
    socket.once('data', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n')
      setImmediate(() => {
        socket.write(`\r\n${payload}`)
      })
    })
  })
  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', resolve)
  })

  try {
    const port = (server.address() as net.AddressInfo).port
    const { createProxyConnector } = await import('../src/transport.ts')
    const connect = createProxyConnector(`http://127.0.0.1:${port}`)
    const received = new Promise<string>((resolve, reject) => {
      connect(
        { hostname: 'example.com', port: '80', protocol: 'http:' },
        (error, socket) => {
          if (error || !socket) {
            reject(error ?? new Error('missing socket'))
            return
          }
          // Undici attaches its socket handlers inside the connector callback.
          socket.once('error', reject)
          socket.once('data', (chunk: Buffer) => {
            socket.destroy()
            resolve(chunk.toString())
          })
        },
      )
    })
    await expect(received).resolves.toBe(payload)
  } finally {
    for (const socket of sockets) {
      socket.destroy()
    }
    await closeServer(server)
  }
})

test('createProxyConnector reports HTTPS proxy TLS failures', async () => {
  const sockets = new Set<net.Socket>()
  const server = tls.createServer(socket => {
    sockets.add(socket)
  })
  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', resolve)
  })

  try {
    const port = (server.address() as net.AddressInfo).port
    const { createProxyConnector } = await import('../src/transport.ts')
    const connect = createProxyConnector(`https://127.0.0.1:${port}`)
    await expect(
      connectAsync(connect, {
        hostname: 'example.com',
        port: '443',
        protocol: 'https:',
      }),
    ).rejects.toThrow()
  } finally {
    for (const socket of sockets) {
      socket.destroy()
    }
    await closeServer(server)
  }
})

test('proxy and bypassed direct connectors enforce a connection deadline', async () => {
  vi.useFakeTimers()
  const sockets = new Set<net.Socket>()
  const server = net.createServer(socket => {
    sockets.add(socket)
  })
  const receivedProxyRequest = new Promise<void>(resolve => {
    server.on('connection', socket => {
      socket.once('data', () => resolve())
    })
  })
  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', resolve)
  })

  try {
    const port = (server.address() as net.AddressInfo).port
    const proxyUrl = `http://127.0.0.1:${port}`
    const { createProxyConnector } = await import('../src/transport.ts')
    const proxyAttempt = connectAsync(createProxyConnector(proxyUrl), {
      hostname: 'example.com',
      port: '443',
      protocol: 'https:',
    })
    const proxyFailure = expect(proxyAttempt).rejects.toThrow(
      'Connection timed out after 10000ms',
    )
    await receivedProxyRequest
    await vi.advanceTimersByTimeAsync(CONNECT_TIMEOUT_MS)
    await proxyFailure

    const directConnection = new Promise<void>(resolve => {
      server.once('connection', () => resolve())
    })
    const directAttempt = connectAsync(createProxyConnector(proxyUrl, '*'), {
      hostname: '127.0.0.1',
      port: String(port),
      protocol: 'https:',
      servername: 'localhost',
    })
    const directFailure = expect(directAttempt).rejects.toThrow(
      'Connection timed out after 10000ms',
    )
    await directConnection
    await vi.advanceTimersByTimeAsync(CONNECT_TIMEOUT_MS)
    await directFailure
  } finally {
    for (const socket of sockets) {
      socket.destroy()
    }
    await closeServer(server)
  }
})
