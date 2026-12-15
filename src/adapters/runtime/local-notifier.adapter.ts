import type {
  LocalNotification,
  LocalNotificationDelivery,
  LocalNotificationPermission,
  LocalNotifierPort,
} from '@/core/ports/driven/local-notifier.port'

export interface BrowserNotificationOptions {
  tag: string
  body: string
  data?: LocalNotification['data']
  /** Epoch ms. Set only when the platform should fire it later. */
  showAt?: number
}

export interface LocalNotifierBrowser {
  permission(): LocalNotificationPermission
  requestPermission(): Promise<LocalNotificationPermission>
  /** True when the platform can fire a notification at a set time while the app is closed. */
  supportsTriggers(): boolean
  show(title: string, options: BrowserNotificationOptions): Promise<void>
  /** Drops a shown or platform-scheduled notification with this tag. */
  closeScheduled(tag: string): Promise<void>
}

export interface LocalNotifierDeps {
  now(): number
  setTimer(fn: () => void, ms: number): unknown
  clearTimer(handle: unknown): void
  browser: LocalNotifierBrowser
  ledger: { load(): string | null; save(value: string): void }
}

interface Entry {
  notification: LocalNotification
  at: number
}

const LEDGER_KEY = 'zappi-local-notifications'
/** Browsers clamp or drop timers beyond ~24.8 days; longer waits are re-armed on resume. */
const MAX_TIMER_MS = 2_147_000_000

export class LocalNotifierAdapter implements LocalNotifierPort {
  private readonly timers = new Map<string, unknown>()

  constructor(private readonly deps: LocalNotifierDeps) {}

  permission(): LocalNotificationPermission {
    return this.deps.browser.permission()
  }

  requestPermission(): Promise<LocalNotificationPermission> {
    return this.deps.browser.requestPermission()
  }

  async show(notification: LocalNotification): Promise<boolean> {
    if (this.permission() !== 'granted') return false
    try {
      await this.deps.browser.show(notification.title, {
        tag: notification.id,
        body: notification.body,
        data: notification.data,
      })
      return true
    } catch {
      return false
    }
  }

  async schedule(notification: LocalNotification, at: number): Promise<LocalNotificationDelivery> {
    if (this.permission() !== 'granted') return 'unsupported'
    await this.cancel(notification.id)
    if (at > this.deps.now() && this.deps.browser.supportsTriggers()) {
      try {
        await this.deps.browser.show(notification.title, {
          tag: notification.id,
          body: notification.body,
          data: notification.data,
          showAt: at,
        })
        return 'os'
      } catch {
        // fall through to the in-app timer
      }
    }
    this.save([...this.load().filter((entry) => entry.notification.id !== notification.id), { notification, at }])
    this.arm({ notification, at })
    return 'in-app'
  }

  async cancel(id: string): Promise<void> {
    const timer = this.timers.get(id)
    if (timer !== undefined) {
      this.deps.clearTimer(timer)
      this.timers.delete(id)
    }
    this.save(this.load().filter((entry) => entry.notification.id !== id))
    try {
      await this.deps.browser.closeScheduled(id)
    } catch {
      // nothing to close
    }
  }

  async resume(): Promise<void> {
    for (const entry of this.load()) this.arm(entry)
  }

  private arm(entry: Entry): void {
    const { notification, at } = entry
    const existing = this.timers.get(notification.id)
    if (existing !== undefined) this.deps.clearTimer(existing)
    const wait = at - this.deps.now()
    if (wait <= 0) {
      this.timers.delete(notification.id)
      void this.fire(entry)
      return
    }
    this.timers.set(
      notification.id,
      this.deps.setTimer(() => {
        this.timers.delete(notification.id)
        if (this.deps.now() < at) {
          this.arm(entry)
          return
        }
        void this.fire(entry)
      }, Math.min(wait, MAX_TIMER_MS)),
    )
  }

  private async fire(entry: Entry): Promise<void> {
    this.save(this.load().filter((item) => item.notification.id !== entry.notification.id))
    await this.show(entry.notification)
  }

  private load(): Entry[] {
    try {
      const raw = this.deps.ledger.load()
      if (!raw) return []
      const parsed: unknown = JSON.parse(raw)
      return Array.isArray(parsed) ? (parsed as Entry[]) : []
    } catch {
      return []
    }
  }

  private save(entries: Entry[]): void {
    try {
      this.deps.ledger.save(JSON.stringify(entries))
    } catch {
      // a full or blocked store only loses the in-app fallback
    }
  }
}

type TriggerOptions = NotificationOptions & { showTrigger?: unknown }

/** The real browser pieces: service-worker notifications, localStorage ledger, window timers. */
export function createLocalNotifier(): LocalNotifierAdapter {
  const supported = typeof Notification !== 'undefined' && 'serviceWorker' in navigator
  const registration = async () => (await navigator.serviceWorker.ready)
  return new LocalNotifierAdapter({
    now: () => Date.now(),
    setTimer: (fn, ms) => window.setTimeout(fn, ms),
    clearTimer: (handle) => window.clearTimeout(handle as number),
    ledger: {
      load: () => localStorage.getItem(LEDGER_KEY),
      save: (value) => localStorage.setItem(LEDGER_KEY, value),
    },
    browser: {
      permission: () => (supported ? Notification.permission : 'unsupported'),
      requestPermission: async () => (supported ? await Notification.requestPermission() : 'unsupported'),
      supportsTriggers: () => supported && 'showTrigger' in Notification.prototype && 'TimestampTrigger' in globalThis,
      show: async (title, options) => {
        const triggerCtor = (globalThis as { TimestampTrigger?: new (at: number) => unknown }).TimestampTrigger
        const payload: TriggerOptions = {
          tag: options.tag,
          body: options.body,
          data: options.data,
          ...(options.showAt !== undefined && triggerCtor ? { showTrigger: new triggerCtor(options.showAt) } : {}),
        }
        await (await registration()).showNotification(title, payload)
      },
      closeScheduled: async (tag) => {
        const reg = await registration()
        const list = await reg.getNotifications({ tag, includeTriggered: true } as GetNotificationOptions)
        for (const item of list) item.close()
      },
    },
  })
}
