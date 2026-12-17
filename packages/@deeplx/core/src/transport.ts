import { Agent as HttpsAgent } from 'node:https'
import net from 'node:net'
import tls from 'node:tls'

import { createProxy } from 'node-fetch-native/proxy'

/**
 * Safari / URLSession TLS profile matching Apple's TLS stack (17 cipher suites,
 * JA4_b `5b57614c22b0`). DeepL's `oneshot-free.www.deepl.com` edge rejects
 * Node's default OpenSSL server cipher set (52 suites, JA4_b `b262b3658495`)
 * with HTTP 429; trimming the connection options to Safari's set aligns the TLS
 * ClientHello with the iOS `User-Agent` and `app_information` profile, mirroring
 * OwO-Network/DLX#250 (`SetTLSFingerprintSafari`). Runtimes with hybrid key
 * exchange also offer X25519MLKEM768 ahead of Safari's classical groups.
 */
function getKeyExchangeGroups(): string {
  const groups = ['X25519', 'P-256', 'P-384', 'P-521']
  try {
    tls.createSecureContext({ ecdhCurve: 'X25519MLKEM768' })
    groups.unshift('X25519MLKEM768')
  } catch {
    // Older OpenSSL versions do not recognize the hybrid group.
  }
  return groups.join(':')
}

export const SAFARI_TLS_OPTIONS: tls.ConnectionOptions = {
  ciphers: [
    'TLS_AES_128_GCM_SHA256',
    'TLS_AES_256_GCM_SHA384',
    'TLS_CHACHA20_POLY1305_SHA256',
    'ECDHE-ECDSA-AES256-GCM-SHA384',
    'ECDHE-ECDSA-AES128-GCM-SHA256',
    'ECDHE-ECDSA-CHACHA20-POLY1305',
    'ECDHE-RSA-AES256-GCM-SHA384',
    'ECDHE-RSA-AES128-GCM-SHA256',
    'ECDHE-RSA-CHACHA20-POLY1305',
    'ECDHE-ECDSA-AES256-SHA',
    'ECDHE-ECDSA-AES128-SHA',
    'ECDHE-RSA-AES256-SHA',
    'ECDHE-RSA-AES128-SHA',
    'AES256-GCM-SHA384',
    'AES128-GCM-SHA256',
    'AES256-SHA',
    'AES128-SHA',
  ].join(':'),
  ecdhCurve: getKeyExchangeGroups(),
  sigalgs: [
    'ecdsa_secp256r1_sha256',
    'rsa_pss_rsae_sha256',
    'rsa_pkcs1_sha256',
    'ecdsa_secp384r1_sha384',
    'rsa_pss_rsae_sha384',
    'rsa_pkcs1_sha384',
    'rsa_pss_rsae_sha512',
    'rsa_pkcs1_sha512',
  ].join(':'),
}

interface ConnectEndpoint {
  hostname: string
  port?: string
  protocol: string
  servername?: string
}

type ConnectCallback = (
  err: Error | null,
  socket: net.Socket | tls.TLSSocket | null,
) => void

type UndiciConnector = (
  options: ConnectEndpoint,
  callback: ConnectCallback,
) => void

type UndiciDispatcher = RequestInit extends { dispatcher?: infer D }
  ? NonNullable<D>
  : never

type UndiciAgentConstructor = new (options: {
  connect: tls.ConnectionOptions | UndiciConnector
}) => UndiciDispatcher

const HTTP_DEFAULT_PORT = 80
const HTTPS_DEFAULT_PORT = 443
const HTTP_STATUS_OK = 200
const HEADER_TERMINATOR = '\r\n\r\n'
// Match Undici's default connection timeout for custom connectors.
const CONNECT_TIMEOUT_MS = 10_000
const CONNECT_TIMEOUT_MESSAGE = `Connection timed out after ${CONNECT_TIMEOUT_MS}ms`
const PREMATURE_CLOSE_MESSAGE = 'Connection closed before setup completed'

let directHttpsAgent: HttpsAgent | undefined
let agentConstructorPromise: Promise<UndiciAgentConstructor | null> | undefined
const dispatcherCache = new Map<string, UndiciDispatcher>()

function getDirectHttpsAgent(): HttpsAgent {
  // eslint-disable-next-line sonarjs/no-nested-assignment
  return (directHttpsAgent ??= new HttpsAgent({
    keepAlive: true,
    ...SAFARI_TLS_OPTIONS,
  }))
}

function findGlobalUndiciAgent(): UndiciAgentConstructor | null {
  const globalRecord = globalThis as Record<symbol, unknown>
  for (const sym of Object.getOwnPropertySymbols(globalThis)) {
    if (String(sym.description).startsWith('undici.globalDispatcher.')) {
      const dispatcher = globalRecord[sym] as
        { constructor?: UndiciAgentConstructor } | undefined
      const ctor = dispatcher?.constructor
      if (typeof ctor === 'function' && ctor.name === 'Agent') {
        return ctor
      }
    }
  }
  return null
}

async function getUndiciAgentConstructor(): Promise<UndiciAgentConstructor | null> {
  // Cloudflare Workers (`workerd` with `nodejs_compat`) provides its own edge
  // BoringSSL stack and ignores or rejects Node's internal undici symbols.
  if ('WebSocketPair' in globalThis || typeof globalThis.fetch !== 'function') {
    return null
  }
  const existing = findGlobalUndiciAgent()
  if (existing) {
    return existing
  }
  // Node initializes `undici.globalDispatcher.*` lazily on the first `fetch`;
  // a local `data:` URL resolves in memory without touching the network.
  // eslint-disable-next-line sonarjs/no-nested-assignment
  return (agentConstructorPromise ??= (async () => {
    try {
      await globalThis.fetch('data:,')
    } catch {
      // ignore if `data:` is unsupported on a custom fetch polyfill
    }
    return findGlobalUndiciAgent()
  })())
}

function resolveProxyUrl(proxyUrl?: string): string | undefined {
  return (
    proxyUrl ||
    process.env.https_proxy ||
    process.env.http_proxy ||
    process.env.HTTPS_PROXY ||
    process.env.HTTP_PROXY ||
    undefined
  )
}

function parseBypassList(noProxy?: string): string[] {
  if (!noProxy) {
    return []
  }
  return noProxy
    .split(',')
    .map(entry => entry.trim().toLowerCase())
    .filter(Boolean)
}

function shouldBypassProxy(hostname: string, list: readonly string[]): boolean {
  const host = hostname.toLowerCase()
  for (const pattern of list) {
    if (pattern === '*' || pattern === host) {
      return true
    }
    const suffix = pattern.startsWith('.') ? pattern.slice(1) : pattern
    if (host === suffix || host.endsWith(`.${suffix}`)) {
      return true
    }
  }
  return false
}

interface ConnectionAttempt {
  settled: boolean
  timer?: ReturnType<typeof setTimeout>
}

function completeConnection(
  attempt: ConnectionAttempt,
  socket: net.Socket | tls.TLSSocket,
  callback: ConnectCallback,
  cleanup: () => void,
): void {
  if (attempt.settled) {
    return
  }
  attempt.settled = true
  cleanup()
  callback(null, socket)
}

function createDirectConnector(): UndiciConnector {
  return (opts, callback) => {
    const isHttps = opts.protocol === 'https:'
    const port =
      Number(opts.port) || (isHttps ? HTTPS_DEFAULT_PORT : HTTP_DEFAULT_PORT)
    const socket = isHttps
      ? tls.connect({
          host: opts.hostname,
          port,
          servername:
            opts.servername ||
            (net.isIP(opts.hostname) ? undefined : opts.hostname),
          ALPNProtocols: ['http/1.1'],
          ...SAFARI_TLS_OPTIONS,
        })
      : net.connect({ host: opts.hostname, port })
    const connectEvent = isHttps ? 'secureConnect' : 'connect'
    const attempt: ConnectionAttempt = { settled: false }

    function cleanup() {
      if (attempt.timer) {
        clearTimeout(attempt.timer)
      }
      socket.off(connectEvent, onConnect)
      socket.off('error', fail)
      socket.off('end', onPrematureClose)
      socket.off('close', onPrematureClose)
    }
    function fail(err: Error) {
      if (attempt.settled) {
        return
      }
      attempt.settled = true
      cleanup()
      socket.destroy()
      callback(err, null)
    }
    function onConnect() {
      completeConnection(attempt, socket, callback, cleanup)
    }
    function onPrematureClose() {
      fail(new Error(PREMATURE_CLOSE_MESSAGE))
    }

    attempt.timer = setTimeout(() => {
      fail(new Error(CONNECT_TIMEOUT_MESSAGE))
    }, CONNECT_TIMEOUT_MS)
    socket.once(connectEvent, onConnect)
    socket.once('error', fail)
    socket.once('end', onPrematureClose)
    socket.once('close', onPrematureClose)
  }
}

export function createProxyConnector(
  proxyUrlString: string,
  noProxy?: string,
): UndiciConnector {
  const proxyUrl = new URL(proxyUrlString)
  const isHttpsProxy = proxyUrl.protocol === 'https:'
  if (proxyUrl.protocol !== 'http:' && !isHttpsProxy) {
    throw new Error(`Unsupported protocol for proxy URL: ${proxyUrlString}`)
  }
  const proxyHost = proxyUrl.hostname.replaceAll(/^\[|\]$/g, '')
  const proxyPort =
    Number(proxyUrl.port) ||
    (isHttpsProxy ? HTTPS_DEFAULT_PORT : HTTP_DEFAULT_PORT)
  const proxyAuth =
    proxyUrl.username || proxyUrl.password
      ? `Basic ${Buffer.from(
          `${decodeURIComponent(proxyUrl.username)}:${decodeURIComponent(proxyUrl.password)}`,
        ).toString('base64')}`
      : undefined
  const bypassList = parseBypassList(noProxy)
  const directConnect = createDirectConnector()

  return (opts, callback) => {
    if (shouldBypassProxy(opts.hostname, bypassList)) {
      directConnect(opts, callback)
      return
    }

    const tunnel = isHttpsProxy
      ? tls.connect({
          host: proxyHost,
          port: proxyPort,
          servername: net.isIP(proxyHost) ? undefined : proxyHost,
        })
      : net.connect({ host: proxyHost, port: proxyPort })

    let destination: tls.TLSSocket | undefined
    let proxyDataListener: ((chunk: Buffer) => void) | undefined
    const attempt: ConnectionAttempt = { settled: false }

    function cleanup() {
      if (attempt.timer) {
        clearTimeout(attempt.timer)
      }
      tunnel.off('error', fail)
      tunnel.off('end', onPrematureClose)
      tunnel.off('close', onPrematureClose)
      if (proxyDataListener) {
        tunnel.off('data', proxyDataListener)
      }
      destination?.off('error', fail)
      destination?.off('end', onPrematureClose)
      destination?.off('close', onPrematureClose)
    }
    function fail(err: Error) {
      if (attempt.settled) {
        return
      }
      attempt.settled = true
      cleanup()
      destination?.destroy()
      tunnel.destroy()
      callback(err, null)
    }
    function succeed(socket: net.Socket | tls.TLSSocket) {
      completeConnection(attempt, socket, callback, cleanup)
    }
    function onPrematureClose() {
      fail(new Error(PREMATURE_CLOSE_MESSAGE))
    }

    attempt.timer = setTimeout(() => {
      fail(new Error(CONNECT_TIMEOUT_MESSAGE))
    }, CONNECT_TIMEOUT_MS)
    tunnel.once('error', fail)
    tunnel.once('end', onPrematureClose)
    tunnel.once('close', onPrematureClose)

    const targetPort =
      Number(opts.port) ||
      (opts.protocol === 'https:' ? HTTPS_DEFAULT_PORT : HTTP_DEFAULT_PORT)
    const authority = net.isIPv6(opts.hostname)
      ? `[${opts.hostname}]:${targetPort}`
      : `${opts.hostname}:${targetPort}`

    tunnel.once(isHttpsProxy ? 'secureConnect' : 'connect', () => {
      const headers = [
        `CONNECT ${authority} HTTP/1.1`,
        `Host: ${authority}`,
        ...(proxyAuth ? [`Proxy-Authorization: ${proxyAuth}`] : []),
        'Proxy-Connection: Keep-Alive',
        '',
        '',
      ]
      tunnel.write(headers.join('\r\n'))

      let buffered = Buffer.alloc(0)
      const onData = (chunk: Buffer) => {
        buffered = Buffer.concat([buffered, chunk])
        const headerEnd = buffered.indexOf(HEADER_TERMINATOR)
        if (headerEnd === -1) {
          return
        }
        tunnel.off('data', onData)
        proxyDataListener = undefined
        const lineEnd = buffered.indexOf('\r\n')
        const statusLine = buffered.subarray(0, lineEnd).toString('latin1')
        const statusCode = Number(statusLine.split(' ')[1])
        if (statusCode !== HTTP_STATUS_OK) {
          fail(
            new Error(
              `Proxy CONNECT failed with status ${statusCode || statusLine}`,
            ),
          )
          return
        }
        const leftover = buffered.subarray(headerEnd + HEADER_TERMINATOR.length)
        if (leftover.length > 0) {
          tunnel.unshift(leftover)
        }

        if (opts.protocol !== 'https:') {
          succeed(tunnel)
          return
        }

        const servername =
          opts.servername ||
          (net.isIP(opts.hostname) ? undefined : opts.hostname)
        const tlsSocket = tls.connect(
          {
            socket: tunnel,
            servername,
            ALPNProtocols: ['http/1.1'],
            ...SAFARI_TLS_OPTIONS,
          },
          () => {
            succeed(tlsSocket)
          },
        )
        destination = tlsSocket
        tlsSocket.once('error', fail)
        tlsSocket.once('end', onPrematureClose)
        tlsSocket.once('close', onPrematureClose)
      }
      proxyDataListener = onData
      tunnel.on('data', onData)
    })
  }
}

export { resolveIOSAppVersion } from './version.ts'
export type TransportInit = ReturnType<typeof createProxy>

export async function createTransport(
  proxyUrl?: string,
): Promise<TransportInit> {
  const effectiveProxy = resolveProxyUrl(proxyUrl)
  const noProxy = process.env.no_proxy || process.env.NO_PROXY
  const UndiciAgent = await getUndiciAgentConstructor()

  if (UndiciAgent) {
    const cacheKey = effectiveProxy ? `${effectiveProxy}\0${noProxy ?? ''}` : ''
    let dispatcher = dispatcherCache.get(cacheKey)
    if (!dispatcher) {
      dispatcher = effectiveProxy
        ? new UndiciAgent({
            connect: createProxyConnector(effectiveProxy, noProxy),
          })
        : new UndiciAgent({ connect: SAFARI_TLS_OPTIONS })
      dispatcherCache.set(cacheKey, dispatcher)
    }
    return { agent: undefined, dispatcher }
  }

  // Fallback for Node < 18 (`node-fetch-native` polyfill uses `agent`) or
  // runtimes without undici's global dispatcher symbol.
  if (effectiveProxy) {
    return createProxy({ url: effectiveProxy })
  }
  return {
    agent: 'WebSocketPair' in globalThis ? undefined : getDirectHttpsAgent(),
    dispatcher: undefined,
  }
}
