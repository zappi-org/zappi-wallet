import { describe, expect, test } from 'bun:test'
import { isAllowedPushEndpoint } from '../src/push-hosts.ts'

describe('isAllowedPushEndpoint', () => {
  test.each([
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/QAbc',
    'https://wns2-par02p.notify.windows.com/w/?token=abc',
    'https://fcm.googleapis.com:443/fcm/send/abc',
    'https://FCM.GOOGLEAPIS.COM/fcm/send/abc',
  ])('allows %s', (endpoint) => {
    expect(isAllowedPushEndpoint(endpoint)).toBe(true)
  })

  test.each([
    ['http, not https', 'http://fcm.googleapis.com/fcm/send/abc'],
    ['another host', 'https://evil.example/fcm/send/abc'],
    ['a look-alike host', 'https://fcm.googleapis.com.evil.example/x'],
    ['a host that only ends the same', 'https://notfcm.googleapis.com.example/x'],
    ['the allowed name as a prefix of another', 'https://evilfcm.googleapis.com/x'],
    ['the allowed name in the path', 'https://evil.example/fcm.googleapis.com'],
    ['credentials', 'https://user:pass@fcm.googleapis.com/x'],
    ['another port', 'https://fcm.googleapis.com:8443/x'],
    ['an address', 'https://127.0.0.1/x'],
    ['a private address', 'https://10.0.0.5/x'],
    ['a local name', 'https://localhost/x'],
    ['one slash, which web-push reads as no host', 'https:/fcm.googleapis.com/x'],
    ['three slashes', 'https:///fcm.googleapis.com/x'],
    ['a backslash before userinfo', 'https://fcm.googleapis.com\\@evil.example/x'],
    ['a tab inside the scheme', 'ht\ttps://fcm.googleapis.com/x'],
    ['a leading space', ' https://fcm.googleapis.com/x'],
    ['userinfo that looks like a port', 'https://fcm.googleapis.com.:443@evil.example/x'],
    ['a tab inside the host, which URL drops and url.parse keeps', 'https://fcm.goog\tleapis.com/x'],
    ['a newline inside the host', 'https://fcm.googleapis.com\n.evil.example/x'],
    ['not a url', 'fcm.googleapis.com'],
    ['nothing', ''],
  ])('refuses %s', (_name, endpoint) => {
    expect(isAllowedPushEndpoint(endpoint)).toBe(false)
  })

  test('allows an extra host only when the operator names it, with its subdomains', () => {
    expect(isAllowedPushEndpoint('https://push.example.org/x')).toBe(false)
    expect(isAllowedPushEndpoint('https://push.example.org/x', ['example.org'])).toBe(true)
    expect(isAllowedPushEndpoint('https://a.push.example.org/x', ['example.org'])).toBe(true)
    expect(isAllowedPushEndpoint('https://badexample.org/x', ['example.org'])).toBe(false)
  })
})
