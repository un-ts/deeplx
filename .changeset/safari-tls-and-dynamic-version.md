---
"@deeplx/core": patch
---

fix: align Node TLS profile with Safari and resolve DeepL iOS version at runtime

- Trim Node's TLS connection options (`ciphers`, `ecdhCurve`, `sigalgs`) to
  Apple's 17-cipher Safari / `URLSession` profile (`JA4_b` `5b57614c22b0`) on a
  cached `undici` dispatcher (with built-in HTTP/HTTPS `CONNECT` proxy tunneling
  and `no_proxy` bypass), avoiding the HTTP 429 block on Node's default OpenSSL
  cipher set while swapping in a no-op stub for browser bundles.
- Resolve the live DeepL iOS marketing version lazily from Apple's App Store
  lookup API (24h cache, 15m failure backoff, 3s timeout) and update the pinned
  `IOS_APP_VERSION` fallback to `26.62`, mirroring `OwO-Network/DLX#238` and
  `OwO-Network/DLX#250`.
