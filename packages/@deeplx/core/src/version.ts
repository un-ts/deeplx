import { IOS_APP_VERSION } from './constants.ts'
import type { TransportInit } from './transport.ts'

/**
 * Runtime DeepL iOS marketing version resolver, mirroring
 * `translate/appversion.go` in OwO-Network/DLX (#238).
 *
 * DeepL's `oneshot-free` edge answers stale iOS client versions with HTTP 429
 * ("Too many requests"). Apple's public App Store lookup API is key-less and
 * returns the live `CFBundleShortVersionString` in `results[0].version` (and
 * sends `Access-Control-Allow-Origin: *`), so resolving it lazily on the first
 * translation keeps the advertised `User-Agent` and
 * `app_information.app_version` coherent across DeepL releases without a
 * rebuild.
 */
export const DEEPL_APP_STORE_TRACK_ID = 1_552_407_475
export const DEEPL_APP_STORE_BUNDLE_ID = 'com.linguee.DeepLMobileTranslator'
export const DEEPL_APP_STORE_SELLER = 'DeepL SE'
export const DEEPL_APP_STORE_LOOKUP_URL = `https://itunes.apple.com/lookup?id=${DEEPL_APP_STORE_TRACK_ID}&country=us`

const HOURS_PER_DAY = 24
const MINUTES_PER_HOUR = 60
const RETRY_BACKOFF_MINUTES = 15
const SECONDS_PER_MINUTE = 60
const MS_PER_SECOND = 1000

export const APP_VERSION_CACHE_TTL_MS =
  HOURS_PER_DAY * MINUTES_PER_HOUR * SECONDS_PER_MINUTE * MS_PER_SECOND
export const APP_VERSION_RETRY_BACKOFF_MS =
  RETRY_BACKOFF_MINUTES * SECONDS_PER_MINUTE * MS_PER_SECOND
export const APP_VERSION_LOOKUP_TIMEOUT_MS = 3 * MS_PER_SECOND

const MIN_VERSION_PARTS = 2
const MAX_VERSION_PARTS = 4

interface AppStoreResult {
  artistName?: string
  bundleId?: string
  trackId?: number
  version?: string
}

interface AppStoreLookup {
  resultCount?: number
  results?: AppStoreResult[]
}

let cachedVersion = ''
let fetchedAt = 0
let attemptedAt = 0
let inflightLookup: Promise<string> | null = null

export function isValidAppVersion(version: string): boolean {
  const parts = version.split('.')
  if (parts.length < MIN_VERSION_PARTS || parts.length > MAX_VERSION_PARTS) {
    return false
  }
  return parts.every(part => /^\d+$/.test(part))
}

function cachedOrFallback(): string {
  return isValidAppVersion(cachedVersion) ? cachedVersion : IOS_APP_VERSION
}

function extractDeepLVersion(lookup: AppStoreLookup | null): string | null {
  if (lookup?.resultCount !== 1 || lookup.results?.length !== 1) {
    return null
  }
  const [result] = lookup.results
  if (
    result.trackId !== DEEPL_APP_STORE_TRACK_ID ||
    result.bundleId !== DEEPL_APP_STORE_BUNDLE_ID ||
    result.artistName !== DEEPL_APP_STORE_SELLER ||
    typeof result.version !== 'string' ||
    !isValidAppVersion(result.version)
  ) {
    return null
  }
  return result.version
}

/**
 * Returns the DeepL iOS marketing version to advertise in both `User-Agent` and
 * `app_information.app_version`. Cached for 24 hours on success, backed off for
 * 15 minutes on failure, and falls back to the last resolved version or the
 * pinned `IOS_APP_VERSION` constant.
 */
export async function resolveIOSAppVersion(
  transport?: TransportInit,
): Promise<string> {
  const now = Date.now()
  if (
    isValidAppVersion(cachedVersion) &&
    now - fetchedAt < APP_VERSION_CACHE_TTL_MS
  ) {
    return cachedVersion
  }
  if (inflightLookup !== null) {
    return inflightLookup
  }
  if (attemptedAt > 0 && now - attemptedAt < APP_VERSION_RETRY_BACKOFF_MS) {
    return cachedOrFallback()
  }

  attemptedAt = now
  const lookup = (async () => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const controller = new AbortController()
      timer = setTimeout(() => {
        controller.abort()
      }, APP_VERSION_LOOKUP_TIMEOUT_MS)
      const response = await globalThis.fetch(DEEPL_APP_STORE_LOOKUP_URL, {
        signal: controller.signal,
        ...transport,
      })
      if (!response.ok) {
        return cachedOrFallback()
      }
      const parsed = JSON.parse(await response.text()) as AppStoreLookup | null
      const version = extractDeepLVersion(parsed)
      if (version) {
        cachedVersion = version
        fetchedAt = Date.now()
        return version
      }
      return cachedOrFallback()
    } catch {
      return cachedOrFallback()
    } finally {
      if (timer) {
        clearTimeout(timer)
      }
    }
  })()

  inflightLookup = lookup
  try {
    return await lookup
  } finally {
    inflightLookup = null
  }
}
