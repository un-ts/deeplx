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
 * OwO-Network/DLX#250 (`SetTLSFingerprintSafari`).
 */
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
  ecdhCurve: 'X25519:P-256:P-384:P-521',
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

function createDirectConnector(): UndiciConnector {
  return (opts, callback) => {
    const port =
      Number(opts.port) ||
      (opts.protocol === 'https:' ? HTTPS_DEFAULT_PORT : HTTP_DEFAULT_PORT)
    if (opts.protocol !== 'https:') {
      const socket = net.connect({ host: opts.hostname, port })
      const onError = (err: Error) => {
        socket.destroy()
        callback(err, null)
      }
      socket.once('error', onError)
      socket.once('connect', () => {
        socket.off('error', onError)
        callback(null, socket)
      })
      return
    }
    const servername =
      opts.servername || (net.isIP(opts.hostname) ? undefined : opts.hostname)
    const tlsSocket = tls.connect({
      host: opts.hostname,
      port,
      servername,
      ALPNProtocols: ['http/1.1'],
      ...SAFARI_TLS_OPTIONS,
    })
    const onError = (err: Error) => {
      tlsSocket.destroy()
      callback(err, null)
    }
    tlsSocket.once('error', onError)
    tlsSocket.once('secureConnect', () => {
      tlsSocket.off('error', onError)
      callback(null, tlsSocket)
    })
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

    let settled = false
    const fail = (err: Error) => {
      if (settled) {
        return
      }
      settled = true
      tunnel.destroy()
      callback(err, null)
    }
    tunnel.once('error', fail)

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
          settled = true
          tunnel.off('error', fail)
          callback(null, tunnel)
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
            if (settled) {
              return
            }
            settled = true
            tunnel.off('error', fail)
            tlsSocket.off('error', fail)
            callback(null, tlsSocket)
          },
        )
        tlsSocket.once('error', fail)
      }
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
    const { agent } = createProxy({ url: effectiveProxy })
    return { agent, dispatcher: undefined }
  }
  return {
    agent: 'WebSocketPair' in globalThis ? undefined : getDirectHttpsAgent(),
    dispatcher: undefined,
  }
}
