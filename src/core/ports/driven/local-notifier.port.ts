export type LocalNotificationPermission = 'unsupported' | 'default' | 'granted' | 'denied'

export interface LocalNotification {
  /** Stable id: scheduling the same id again replaces the earlier one. */
  id: string
  title: string
  body: string
  /** Opaque values handed back when the notification is opened. */
  data?: Record<string, string | number | boolean | null>
}

/**
 * How a scheduled notification will be delivered.
 * - `os`: the platform fires it, even if the app is closed.
 * - `in-app`: fires only while the app is running (or is resumed after the time has passed).
 * - `unsupported`: nothing was scheduled (no notification support or no permission).
 */
export type LocalNotificationDelivery = 'os' | 'in-app' | 'unsupported'

/** On-device notifications. No server involved, so nothing can fire while the app is not running unless the platform schedules it. */
export interface LocalNotifierPort {
  permission(): LocalNotificationPermission
  requestPermission(): Promise<LocalNotificationPermission>
  /** Shows now. Resolves false when notifications are unsupported or not permitted. */
  show(notification: LocalNotification): Promise<boolean>
  schedule(notification: LocalNotification, at: number): Promise<LocalNotificationDelivery>
  cancel(id: string): Promise<void>
  /** Fires in-app reminders that came due while the app was closed and re-arms the rest. Call on start and when the app becomes visible. */
  resume(): Promise<void>
}
