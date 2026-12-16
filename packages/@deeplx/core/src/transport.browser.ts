import { IOS_APP_VERSION } from './constants.ts'

/**
 * The browser build of `transport.ts`: browsers manage their own TLS stack,
 * ignore Node-only proxy options, and send their own `User-Agent` (extension
 * manifests also have no `itunes.apple.com` permission), so no Node built-ins
 * or App Store lookup reach a browser bundle.
 */
export const createTransport = (
  _proxyUrl?: string,
): Promise<{ agent?: undefined; dispatcher?: undefined }> => Promise.resolve({})

export const resolveIOSAppVersion = (_transport?: {
  agent?: undefined
  dispatcher?: undefined
}): Promise<string> => Promise.resolve(IOS_APP_VERSION)
