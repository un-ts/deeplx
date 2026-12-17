import { afterEach, beforeEach, expect, test, vi, type Mock } from 'vitest'
import { type xfetch, type XFetchMiddlewareContext } from 'x-fetch'

import { HTTP_STATUS_FORBIDDEN, HTTP_STATUS_INTERNAL_ERROR } from '@deeplx/core'

// Each test gets a fresh module instance so module-level state is isolated.
beforeEach(() => {
  vi.resetModules()
})

// Every test in this file mocks the same two modules; keep the setup in one
// place. The actual `x-fetch` exports are kept — `XFetchError` and
// `isXFetchError` are the contract under test — and only the network call is
// replaced.
async function setupXfetchMock(mock: Mock<typeof xfetch>) {
  const actual = await vi.importActual<typeof import('x-fetch')>('x-fetch')
  vi.doMock('x-fetch', () => ({ ...actual, xfetch: mock }))
  vi.doMock('node-fetch-native/proxy', () => ({ createProxy: () => ({}) }))
  return actual
}

afterEach(() => {
  vi.doUnmock('../src/transport.ts')
})

function setupPendingVersionLookup() {
  let resolveLookup: ((version: string) => void) | undefined
  const lookup = new Promise<string>(resolve => {
    resolveLookup = resolve
  })
  const createTransport = vi
    .fn<
      (
        proxyUrl?: string,
      ) => Promise<{ agent: undefined; dispatcher: undefined }>
    >()
    .mockResolvedValue({ agent: undefined, dispatcher: undefined })
  const resolveIOSAppVersion = vi
    .fn<() => Promise<string>>()
    .mockReturnValue(lookup)
  vi.doMock('../src/transport.ts', () => ({
    createTransport,
    resolveIOSAppVersion,
  }))
  return {
    finishLookup: () => resolveLookup!('26.99'),
    resolveIOSAppVersion,
  }
}

const errorContext: XFetchMiddlewareContext = {
  url: 'https://oneshot-free.www.deepl.com/v1/translate',
  method: 'POST',
  headers: new Headers(),
}

test('getSharedCookies returns empty string initially', async () => {
  const { getSharedCookies } = await import('@deeplx/core')
  expect(getSharedCookies()).toBe('')
})

test('translateByDeepLX with cookies option uses local cookies and skips warmup fetch', async () => {
  const mockXfetch = vi.fn<typeof xfetch>().mockResolvedValue({
    translations: [{ text: 'Hello', detected_source_language: 'DE' }],
  })
  await setupXfetchMock(mockXfetch)

  const { translateByDeepLX } = await import('@deeplx/core')
  const result = await translateByDeepLX(
    'DE',
    'EN',
    'Hallo',
    undefined,
    undefined,
    undefined,
    false,
    'injected=cookie',
  )

  // Only the translation endpoint should be called – not the warmup endpoint
  expect(mockXfetch).toHaveBeenCalledOnce()
  const lastCall = mockXfetch.mock.lastCall
  expect(lastCall![0]).toBe('https://oneshot-free.www.deepl.com/v1/translate')
  expect(lastCall![1]?.method).toBe('POST')
  expect(lastCall![1]?.headers).toMatchObject({
    Cookie: 'injected=cookie',
  })

  expect(result).toMatchObject({
    code: 200,
    data: 'Hello',
    sourceLang: 'DE',
    targetLang: 'EN',
  })
})

test('translateByDeepLX with skipWarm option skips warmup fetch', async () => {
  const mockXfetch = vi.fn<typeof xfetch>().mockResolvedValue({
    translations: [{ text: 'Hello', detected_source_language: 'DE' }],
  })
  await setupXfetchMock(mockXfetch)

  const { translateByDeepLX } = await import('@deeplx/core')
  await translateByDeepLX(
    'DE',
    'EN',
    'Hallo',
    undefined,
    undefined,
    undefined,
    true,
  )

  // Only the translation endpoint should be called – not the warmup endpoint
  expect(mockXfetch).toHaveBeenCalledOnce()
  expect(mockXfetch).toHaveBeenCalledWith(
    'https://oneshot-free.www.deepl.com/v1/translate',
    expect.anything(),
  )
})

test('translate helper passes cookies option through to translateByDeepLX as local override', async () => {
  const mockXfetch = vi.fn<typeof xfetch>().mockResolvedValue({
    translations: [{ text: 'Hello', detected_source_language: 'DE' }],
  })
  await setupXfetchMock(mockXfetch)

  const { translate } = await import('@deeplx/core')
  const result = await translate('Hallo', 'EN', 'DE', {
    cookies: 'via=translate',
  })

  expect(result).toBe('Hello')
  expect(mockXfetch).toHaveBeenCalledOnce()
  expect(mockXfetch.mock.lastCall![1]?.headers).toMatchObject({
    Cookie: 'via=translate',
  })
})

test('translate helper passes skipWarm option through to translateByDeepLX', async () => {
  const mockXfetch = vi.fn<typeof xfetch>().mockResolvedValue({
    translations: [{ text: 'Hello', detected_source_language: 'DE' }],
  })
  await setupXfetchMock(mockXfetch)

  const { translate } = await import('@deeplx/core')
  const result = await translate('Hallo', 'EN', 'DE', { skipWarm: true })

  expect(result).toBe('Hello')
  expect(mockXfetch).toHaveBeenCalledOnce()
})

test('translateByDeepLX surfaces the DeepL 403 detail from the response body', async () => {
  const mockXfetch = vi.fn<typeof xfetch>()
  const { XFetchError } = await setupXfetchMock(mockXfetch)
  const error = (
    status: number,
    data?: { title?: string; message?: string },
    statusText?: string,
  ) =>
    new XFetchError(errorContext, {
      response: new Response(null, { status, statusText }),
      data,
    })

  // DeepL answers the iOS "ItaClient" outcomes with a title, a message, or
  // neither; each has to fall back in that order.
  mockXfetch
    .mockRejectedValueOnce(
      error(HTTP_STATUS_FORBIDDEN, { title: 'OutdatedClient' }),
    )
    .mockRejectedValueOnce(
      error(HTTP_STATUS_FORBIDDEN, { message: 'AuthenticationFailed' }),
    )
    .mockRejectedValueOnce(error(HTTP_STATUS_FORBIDDEN))
    // Any other status keeps the plain response-derived message.
    .mockRejectedValueOnce(
      error(HTTP_STATUS_INTERNAL_ERROR, undefined, 'Internal Server Error'),
    )

  const { translateByDeepLX } = await import('@deeplx/core')
  const call = () =>
    translateByDeepLX(
      'DE',
      'EN',
      'Hallo',
      undefined,
      undefined,
      undefined,
      true,
    )

  await expect(call()).resolves.toMatchObject({
    code: 403,
    message: 'OutdatedClient',
  })
  await expect(call()).resolves.toMatchObject({
    code: 403,
    message: 'AuthenticationFailed',
  })
  await expect(call()).resolves.toMatchObject({
    code: 403,
    message:
      'request forbidden by DeepL (auth failed, outdated client, or blocked)',
  })
  await expect(call()).resolves.toMatchObject({
    code: 500,
    message: 'Internal Server Error',
  })
})

test('translateByDeepLX reports an unparseable success body as service unavailable', async () => {
  const mockXfetch = vi.fn<typeof xfetch>()
  const { XFetchError } = await setupXfetchMock(mockXfetch)
  // `x-fetch` wraps an unparseable 2xx body in `XFetchError` too; an `ok`
  // response is not a DeepL error status and must not be reported as success.
  mockXfetch.mockRejectedValueOnce(
    new XFetchError(errorContext, {
      response: new Response('{', { status: 200 }),
      data: '{',
      cause: new SyntaxError('Unexpected end of JSON input'),
    }),
  )

  const { translateByDeepLX } = await import('@deeplx/core')
  await expect(
    translateByDeepLX(
      'DE',
      'EN',
      'Hallo',
      undefined,
      undefined,
      undefined,
      true,
    ),
  ).resolves.toMatchObject({ code: 503 })
})

test('source_lang is sent as the generic zh while targets keep their script variants', async () => {
  const mockXfetch = vi.fn<typeof xfetch>().mockResolvedValue({
    translations: [{ text: 'Hello', detected_source_language: 'ZH' }],
  })
  await setupXfetchMock(mockXfetch)

  const { translateByDeepLX } = await import('@deeplx/core')
  const lastBody = () =>
    mockXfetch.mock.lastCall?.[1]?.body as Record<string, unknown> | undefined

  // Mirrors OwO-Network/DLX translate/lang_test.go: lowercase inputs too.
  await translateByDeepLX(
    'zh-hant',
    'EN',
    '你好',
    undefined,
    undefined,
    undefined,
    true,
  )
  expect(lastBody()).toMatchObject({ source_lang: 'zh', target_lang: 'en-US' })

  await translateByDeepLX(
    'ZH-HANS',
    'EN',
    '你好',
    undefined,
    undefined,
    undefined,
    true,
  )
  // Guard against a vacuous pass: if "ZH-HANS" were rejected as a source code,
  // translateByDeepLX would return 400 before calling xfetch and lastBody()
  // would still hold the "zh-hant" request above.
  expect(mockXfetch).toHaveBeenCalledTimes(2)
  expect(lastBody()).toMatchObject({ source_lang: 'zh' })

  // The target side keeps the script variant, and "auto" still omits the field.
  await translateByDeepLX(
    undefined,
    'zh-hant',
    '你好',
    undefined,
    undefined,
    undefined,
    true,
  )
  expect(lastBody()).toMatchObject({ target_lang: 'zh-Hant' })
  expect(lastBody()?.source_lang).toBeUndefined()
})

test.each([true, false])(
  'translateByDeepLX returns transport setup errors (skipWarm=%s)',
  async skipWarm => {
    const mockXfetch = vi.fn<typeof xfetch>()
    await setupXfetchMock(mockXfetch)
    const { translateByDeepLX } = await import('@deeplx/core')

    const result = await translateByDeepLX(
      'DE',
      'EN',
      'Hallo',
      'socks5://127.0.0.1:1080',
      undefined,
      undefined,
      skipWarm,
    )
    expect(result).toMatchObject({ code: 503 })
    const message = 'message' in result ? result.message : ''
    expect(message).toContain('Unsupported protocol for proxy URL')
    expect(mockXfetch).not.toHaveBeenCalled()
  },
)

test('translateByDeepLX aborts an explicit-cookie version wait without cancelling the shared lookup', async () => {
  const mockXfetch = vi.fn<typeof xfetch>()
  await setupXfetchMock(mockXfetch)
  const { finishLookup, resolveIOSAppVersion } = setupPendingVersionLookup()
  const { translateByDeepLX } = await import('@deeplx/core')
  const controller = new AbortController()
  const pending = translateByDeepLX(
    'DE',
    'EN',
    'Hallo',
    undefined,
    undefined,
    controller.signal,
    false,
    'injected=cookie',
  )

  await vi.waitFor(() => {
    expect(resolveIOSAppVersion).toHaveBeenCalledOnce()
  })
  controller.abort()

  await expect(pending).resolves.toMatchObject({ code: 503 })
  expect(mockXfetch).not.toHaveBeenCalled()
  finishLookup()
})

test('translateByDeepLX aborts the version wait in the warmup branch', async () => {
  const mockXfetch = vi.fn<typeof xfetch>().mockResolvedValue({
    headers: new Headers(),
  })
  await setupXfetchMock(mockXfetch)
  const { finishLookup, resolveIOSAppVersion } = setupPendingVersionLookup()
  const { translateByDeepLX } = await import('@deeplx/core')
  const controller = new AbortController()
  const pending = translateByDeepLX(
    'DE',
    'EN',
    'Hallo',
    undefined,
    undefined,
    controller.signal,
  )

  await vi.waitFor(() => {
    expect(resolveIOSAppVersion).toHaveBeenCalledOnce()
    expect(mockXfetch).toHaveBeenCalledOnce()
  })
  controller.abort()

  await expect(pending).resolves.toMatchObject({ code: 503 })
  expect(mockXfetch).toHaveBeenCalledOnce()
  finishLookup()
})

test('translateByDeepLX handles a non-Error reason before starting a version lookup', async () => {
  const mockXfetch = vi.fn<typeof xfetch>()
  await setupXfetchMock(mockXfetch)
  const { resolveIOSAppVersion } = setupPendingVersionLookup()
  const { translateByDeepLX } = await import('@deeplx/core')
  const controller = new AbortController()
  controller.abort('stop')

  const result = await translateByDeepLX(
    'DE',
    'EN',
    'Hallo',
    undefined,
    undefined,
    controller.signal,
    false,
    'injected=cookie',
  )

  expect(result).toMatchObject({ code: 503 })
  const message = 'message' in result ? result.message : ''
  expect(message).toContain('AbortError')
  expect(resolveIOSAppVersion).not.toHaveBeenCalled()
  expect(mockXfetch).not.toHaveBeenCalled()
})
