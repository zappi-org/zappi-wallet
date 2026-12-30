/**
 * [shell] Web Push delivery (VAPID). This sender never builds content: the payload is a wake-up hint, or
 * for a v3 trigger the text the sending friend sealed to the receiving device, passed on unread.
 */

import webpush from 'web-push'
import type { PushMaterial } from 'kkachi/protocol'
import type { VapidConfig } from './config.ts'

export class PushGoneError extends Error {
  readonly endpoint: string
  constructor(endpoint: string) {
    super(`push subscription gone: ${endpoint}`)
    this.name = 'PushGoneError'
    this.endpoint = endpoint
  }
}

/** `ttl`: seconds the push service may hold the push for a device that is off. Default 60. */
export type PushSender = (sub: PushMaterial, payload: string, options?: { ttl?: number }) => Promise<void>

/** Injected for tests; defaults to web-push's real sender. */
export type WebPushSend = (
  subscription: PushMaterial,
  payload: string,
  options: Record<string, unknown>,
) => Promise<unknown>

export function createWebPushSender(
  vapid: VapidConfig,
  send: WebPushSend = webpush.sendNotification as unknown as WebPushSend,
): PushSender {
  webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey)
  return async (sub, payload, options) => {
    try {
      await send(sub, payload, { TTL: options?.ttl ?? 60, urgency: 'normal' })
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode
      if (status === 404 || status === 410) throw new PushGoneError(sub.endpoint)
      throw err
    }
  }
}
