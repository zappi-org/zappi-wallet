/**
 * [pure] Which push services the server will send to. A push target comes from a friend's card, so its endpoint
 * is chosen by someone else: sending to whatever host it names would make the server a way to reach any address.
 * Only the services browsers actually use are allowed, over https on the default port.
 */

const BUILT_IN_HOSTS = [
  'fcm.googleapis.com', // Chrome, Edge, Brave, Samsung Internet on Android and desktop
  'push.services.mozilla.com', // Firefox
  'push.apple.com', // Safari and home screen apps on iOS and macOS (web.push.apple.com)
  'notify.windows.com', // Windows Notification Service
] as const

export function isAllowedPushEndpoint(endpoint: string, extraHosts: readonly string[] = []): boolean {
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return false
  if (url.port !== '' && url.port !== '443') return false
  const host = url.hostname.toLowerCase()
  return [...BUILT_IN_HOSTS, ...extraHosts].some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
}
