import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { IOS_APP_VERSION } from '@deeplx/core'

const VALID_PAYLOAD = {
  resultCount: 1,
  results: [
    {
      trackId: 1_552_407_475,
      bundleId: 'com.linguee.DeepLMobileTranslator',
      artistName: 'DeepL SE',
      version: '26.99',
    },
  ],
}

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test('isValidAppVersion accepts 2-to-4 numeric segments and rejects others', async () => {
  const { isValidAppVersion } = await import('../src/version.ts')
  expect(isValidAppVersion('26.62')).toBe(true)
  expect(isValidAppVersion('26.62.1')).toBe(true)
  expect(isValidAppVersion('26.620.1.0')).toBe(true)
  expect(isValidAppVersion('26')).toBe(false)
  expect(isValidAppVersion('26.620.1.0.5')).toBe(false)
  expect(isValidAppVersion('26..1')).toBe(false)
  expect(isValidAppVersion('26.62-beta')).toBe(false)
  expect(isValidAppVersion('')).toBe(false)
})

test('resolveIOSAppVersion caches a valid App Store result for 24h and refreshes after TTL', async () => {
  const fetchMock = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(
      new Response(JSON.stringify(VALID_PAYLOAD), { status: 200 }),
    )
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          resultCount: 1,
          results: [{ ...VALID_PAYLOAD.results[0], version: '27.10' }],
        }),
        { status: 200 },
      ),
    )
  vi.stubGlobal('fetch', fetchMock)

  const { APP_VERSION_CACHE_TTL_MS, resolveIOSAppVersion } =
    await import('../src/version.ts')

  await expect(resolveIOSAppVersion()).resolves.toBe('26.99')
  await expect(resolveIOSAppVersion()).resolves.toBe('26.99')
  expect(fetchMock).toHaveBeenCalledOnce()

  vi.advanceTimersByTime(APP_VERSION_CACHE_TTL_MS + 1)
  await expect(resolveIOSAppVersion()).resolves.toBe('27.10')
  expect(fetchMock).toHaveBeenCalledTimes(2)
})

test('resolveIOSAppVersion shares an in-flight lookup across concurrent callers', async () => {
  let resolveFetch: ((value: Response) => void) | undefined
  const fetchMock = vi.fn<typeof globalThis.fetch>().mockImplementation(
    () =>
      new Promise<Response>(resolve => {
        resolveFetch = resolve
      }),
  )
  vi.stubGlobal('fetch', fetchMock)

  const { resolveIOSAppVersion } = await import('../src/version.ts')
  const first = resolveIOSAppVersion()
  const second = resolveIOSAppVersion()

  expect(fetchMock).toHaveBeenCalledOnce()
  resolveFetch!(new Response(JSON.stringify(VALID_PAYLOAD), { status: 200 }))

  await expect(Promise.all([first, second])).resolves.toStrictEqual([
    '26.99',
    '26.99',
  ])
})

test('resolveIOSAppVersion backs off for 15m on failure and preserves last resolved version', async () => {
  const fetchMock = vi
    .fn<typeof globalThis.fetch>()
    // Initial cold failure -> pinned IOS_APP_VERSION
    .mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
    // Retry after backoff -> resolves 26.99
    .mockResolvedValueOnce(
      new Response(JSON.stringify(VALID_PAYLOAD), { status: 200 }),
    )
    // TTL expired, next lookup throws -> falls back to cached 26.99
    .mockRejectedValueOnce(new Error('network error'))
  vi.stubGlobal('fetch', fetchMock)

  const {
    APP_VERSION_CACHE_TTL_MS,
    APP_VERSION_RETRY_BACKOFF_MS,
    resolveIOSAppVersion,
  } = await import('../src/version.ts')

  await expect(resolveIOSAppVersion()).resolves.toBe(IOS_APP_VERSION)
  // Still within 15m backoff: no second fetch
  await expect(resolveIOSAppVersion()).resolves.toBe(IOS_APP_VERSION)
  expect(fetchMock).toHaveBeenCalledOnce()

  vi.advanceTimersByTime(APP_VERSION_RETRY_BACKOFF_MS + 1)
  await expect(resolveIOSAppVersion()).resolves.toBe('26.99')
  expect(fetchMock).toHaveBeenCalledTimes(2)

  vi.advanceTimersByTime(APP_VERSION_CACHE_TTL_MS + 1)
  await expect(resolveIOSAppVersion()).resolves.toBe('26.99')
  expect(fetchMock).toHaveBeenCalledTimes(3)
})

test('resolveIOSAppVersion rejects mismatched app metadata or timed-out lookups', async () => {
  const fetchMock = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ resultCount: 0, results: [] }), {
        status: 200,
      }),
    )
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          resultCount: 1,
          results: [{ ...VALID_PAYLOAD.results[0], bundleId: 'com.wrong.app' }],
        }),
        { status: 200 },
      ),
    )
    .mockImplementationOnce(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new Error('aborted'))
          })
        }),
    )
  vi.stubGlobal('fetch', fetchMock)

  const {
    APP_VERSION_LOOKUP_TIMEOUT_MS,
    APP_VERSION_RETRY_BACKOFF_MS,
    resolveIOSAppVersion,
  } = await import('../src/version.ts')

  await expect(resolveIOSAppVersion()).resolves.toBe(IOS_APP_VERSION)

  vi.advanceTimersByTime(APP_VERSION_RETRY_BACKOFF_MS + 1)
  await expect(resolveIOSAppVersion()).resolves.toBe(IOS_APP_VERSION)

  vi.advanceTimersByTime(APP_VERSION_RETRY_BACKOFF_MS + 1)
  const pending = resolveIOSAppVersion()
  vi.advanceTimersByTime(APP_VERSION_LOOKUP_TIMEOUT_MS + 1)
  await expect(pending).resolves.toBe(IOS_APP_VERSION)
})

test('resolveIOSAppVersion falls back and retries when AbortController is unavailable', async () => {
  const NativeAbortController = globalThis.AbortController
  const fetchMock = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(
      new Response(JSON.stringify(VALID_PAYLOAD), { status: 200 }),
    )
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('AbortController', void 0)

  const { APP_VERSION_RETRY_BACKOFF_MS, resolveIOSAppVersion } =
    await import('../src/version.ts')

  await expect(resolveIOSAppVersion()).resolves.toBe(IOS_APP_VERSION)
  expect(fetchMock).not.toHaveBeenCalled()

  vi.stubGlobal('AbortController', NativeAbortController)
  vi.advanceTimersByTime(APP_VERSION_RETRY_BACKOFF_MS + 1)
  await expect(resolveIOSAppVersion()).resolves.toBe('26.99')
  expect(fetchMock).toHaveBeenCalledOnce()
})
