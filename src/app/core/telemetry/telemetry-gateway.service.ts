import { Inject, Injectable, InjectionToken, OnDestroy } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { filter, Subscription } from 'rxjs';
import { environment } from '../../../environments/environment';
import { toRouteTemplate } from './telemetry-route';
import type {
  TelemetryBatch,
  TelemetryEvent,
  TelemetryEventName,
  TelemetryLoginEventName,
  TelemetryProperties,
  TelemetryStatus,
} from './telemetry.types';

/** Feature flag `telemetryGateway` (off by default). */
export const TELEMETRY_GATEWAY_ENABLED = new InjectionToken<boolean>(
  'TELEMETRY_GATEWAY_ENABLED',
  {
    providedIn: 'root',
    factory: () =>
      (environment as { telemetryGateway?: boolean }).telemetryGateway === true,
  }
);

export const TELEMETRY_FLUSH_INTERVAL_MS = 5_000;
export const TELEMETRY_FLUSH_THRESHOLD = 20;
export const TELEMETRY_MAX_BATCH_SIZE = 50;
export const TELEMETRY_RETRY_DELAY_MS = 2_000;
export const TELEMETRY_ANON_ID_ROTATION_MS = 24 * 60 * 60 * 1000;
export const TELEMETRY_ANON_ID_KEY = 'cs_telemetry_anonymous_id';
const MAX_QUEUE_SIZE = 500;
const MAX_PROPERTY_LENGTH = 40;
/** Short slug-like values only; rejects emails, addresses and account names. */
const SAFE_PROPERTY_VALUE = /^[A-Za-z0-9_\-/[\]]+$/;
const SAFE_NETWORK_ID = /^[a-z0-9-]{3,8}:[A-Za-z0-9-]{1,32}$/;
const LONG_HEX = /^(?:0x)?[0-9a-fA-F]{16,}$/;
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PROPERTY_KEYS = [
  'route',
  'network',
  'wallet_type',
  'error_category',
] as const;

export function telemetryErrorCategory(error: unknown): string {
  const text =
    error instanceof Error
      ? `${error.name} ${error.message}`.toLowerCase()
      : '';
  if (/cancel|abort|denied|reject|dismiss/.test(text)) return 'cancelled';
  if (/network|fetch|timeout|offline|unreachable/.test(text)) return 'network';
  if (/unavailable|unsupported|not.?found/.test(text)) return 'unavailable';
  return 'unknown';
}

/**
 * First-party, best-effort product analytics sent to our own backend. Does
 * nothing unless the `telemetryGateway` flag is on and the browser does not
 * signal Global Privacy Control / Do-Not-Track. Never throws, never blocks the
 * caller and never surfaces errors.
 */
@Injectable({ providedIn: 'root' })
export class TelemetryGateway implements OnDestroy {
  private readonly url = `${environment.apiUrl}/api/v1/product-events/batch`;
  private queue: TelemetryEvent[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private subscription?: Subscription;
  private started = false;
  private fallbackAnonymousId?: { id: string; createdAt: number };
  private storedAnonymousRecord?: string | null;
  private identityRevision = 0;

  constructor(
    private readonly router: Router,
    @Inject(TELEMETRY_GATEWAY_ENABLED) private readonly enabled: boolean
  ) {}

  get handlesLoginEvents(): boolean {
    return this.enabled;
  }

  /** Starts page-view capture and page-hide flushing. Safe to call twice. */
  init(): void {
    if (this.started || !this.enabled) return;
    this.started = true;
    try {
      this.subscription = this.router.events
        .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
        .subscribe(e => this.pageView(e.urlAfterRedirects));
      document.addEventListener('visibilitychange', this.onVisibilityChange);
      window.addEventListener('pagehide', this.onPageHide);
    } catch {
      /* best effort */
    }
  }

  ngOnDestroy(): void {
    this.subscription?.unsubscribe();
    this.identityRevision++;
    this.clearTimer();
    if (this.started) {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
      window.removeEventListener('pagehide', this.onPageHide);
    }
  }

  pageView(url: string): void {
    this.track('page.view', 'succeeded', { route: toRouteTemplate(url) });
  }

  trackAuthenticatedLogin(
    eventName: TelemetryLoginEventName,
    accessToken: string
  ): void {
    try {
      if (!this.canSend()) return;
      const events = [this.createEvent(eventName, 'succeeded', {})];
      // Send separately so the bearer token never enters an anonymous batch.
      void this.send(this.serialize(events), true, { accessToken });
    } catch {
      /* best effort */
    }
  }

  resetAnonymousSession(): void {
    this.discardAnonymousSession();
    try {
      window.localStorage.removeItem(TELEMETRY_ANON_ID_KEY);
    } catch {
      /* best effort */
    }
  }

  track(
    name: TelemetryEventName,
    status: TelemetryStatus,
    properties: Record<string, unknown> = {}
  ): void {
    try {
      if (!this.canSend()) {
        this.queue = [];
        this.clearTimer();
        return;
      }
      const event = this.createEvent(name, status, properties);
      if (this.queue.length >= MAX_QUEUE_SIZE) this.queue.shift();
      this.queue.push(event);
      if (this.queue.length >= TELEMETRY_FLUSH_THRESHOLD) {
        this.flush();
      } else if (!this.timer) {
        this.timer = setTimeout(() => {
          this.timer = undefined;
          this.flush();
        }, TELEMETRY_FLUSH_INTERVAL_MS);
      }
    } catch {
      /* best effort */
    }
  }

  /** Sends everything queued, at most 50 events per request. */
  flush(): void {
    this.sendQueued(false);
  }

  private sendQueued(unloading: boolean): void {
    try {
      this.clearTimer();
      if (!this.canSend()) {
        this.queue = [];
        return;
      }
      if (this.storedAnonymousRecord !== undefined) {
        this.readStoredAnonymousRecord();
      }
      while (this.queue.length > 0) {
        const events = this.queue.splice(0, TELEMETRY_MAX_BATCH_SIZE);
        const body = this.serialize(events);
        if (unloading) this.sendOnUnload(body);
        else void this.send(body, true);
      }
    } catch {
      /* best effort */
    }
  }

  private createEvent(
    eventName: TelemetryEventName,
    status: TelemetryStatus,
    properties: Record<string, unknown>
  ): TelemetryEvent {
    return {
      eventId: this.uuid(),
      eventName,
      source: 'app-client',
      status,
      occurredAt: new Date().toISOString(),
      anonymousId: this.anonymousId(),
      metadata: this.sanitize(properties),
    };
  }

  private serialize(events: TelemetryEvent[]): string {
    return JSON.stringify({ events } satisfies TelemetryBatch);
  }

  private readonly onVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') this.sendQueued(true);
  };

  private readonly onPageHide = (): void => this.sendQueued(true);

  private sendOnUnload(body: string): void {
    try {
      const blob = new Blob([body], { type: 'application/json' });
      if (
        typeof navigator.sendBeacon === 'function' &&
        navigator.sendBeacon(this.url, blob)
      ) {
        return;
      }
    } catch {
      /* fall through to keepalive fetch */
    }
    void this.send(body, false, { keepalive: true });
  }

  /** One attempt, plus at most one retry for network/5xx failures. */
  private async send(
    body: string,
    allowRetry: boolean,
    options: { accessToken?: string; keepalive?: boolean } = {}
  ): Promise<void> {
    const revision = this.identityRevision;
    try {
      const url = options.accessToken ? `${this.url}/sign-in` : this.url;
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(options.accessToken && {
            Authorization: `Bearer ${options.accessToken}`,
          }),
        },
        credentials: 'omit',
        keepalive: options.keepalive ?? false,
        body,
      });
      if (response.ok || response.status < 500) return;
    } catch {
      /* retry once below */
    }
    if (!allowRetry) return;
    await new Promise(resolve => setTimeout(resolve, TELEMETRY_RETRY_DELAY_MS));
    try {
      if (this.storedAnonymousRecord !== undefined) {
        this.readStoredAnonymousRecord();
      }
      if (revision === this.identityRevision && this.canSend()) {
        await this.send(body, false, options);
      }
    } catch {
      /* dropped */
    }
  }

  private canSend(): boolean {
    return this.enabled && !this.privacySignal();
  }

  private privacySignal(): boolean {
    try {
      const nav = navigator as Navigator & {
        globalPrivacyControl?: boolean;
        msDoNotTrack?: string;
      };
      const win = window as Window & { doNotTrack?: string };
      const dnt = [nav.doNotTrack, win.doNotTrack, nav.msDoNotTrack];
      return (
        nav.globalPrivacyControl === true ||
        dnt.some(value => value === '1' || value === 'yes')
      );
    } catch {
      return false;
    }
  }

  private sanitize(input: Record<string, unknown>): TelemetryProperties {
    const out: TelemetryProperties = {};
    for (const key of PROPERTY_KEYS) {
      const value = input[key];
      if (
        typeof value === 'string' &&
        value.length > 0 &&
        value.length <= MAX_PROPERTY_LENGTH &&
        (key === 'network' ? SAFE_NETWORK_ID : SAFE_PROPERTY_VALUE).test(
          value
        ) &&
        !LONG_HEX.test(value)
      ) {
        out[key] = value;
      }
    }
    return out;
  }

  private anonymousId(): string {
    const now = Date.now();
    try {
      const raw = this.readStoredAnonymousRecord();
      if (raw) {
        const stored = JSON.parse(raw) as { id?: string; createdAt?: number };
        if (
          typeof stored.id === 'string' &&
          UUID_V4.test(stored.id) &&
          typeof stored.createdAt === 'number' &&
          stored.createdAt <= now &&
          now - stored.createdAt < TELEMETRY_ANON_ID_ROTATION_MS
        ) {
          return stored.id;
        }
      }
      const fresh = { id: this.uuid(), createdAt: now };
      const record = JSON.stringify(fresh);
      window.localStorage.setItem(TELEMETRY_ANON_ID_KEY, record);
      this.storedAnonymousRecord = record;
      return fresh.id;
    } catch {
      const current = this.fallbackAnonymousId;
      if (current && now - current.createdAt < TELEMETRY_ANON_ID_ROTATION_MS) {
        return current.id;
      }
      return (this.fallbackAnonymousId = { id: this.uuid(), createdAt: now })
        .id;
    }
  }

  private readStoredAnonymousRecord(): string | null {
    let current: string | null | undefined;
    try {
      current = window.localStorage.getItem(TELEMETRY_ANON_ID_KEY);
      return current;
    } finally {
      if (
        this.storedAnonymousRecord !== undefined &&
        current !== this.storedAnonymousRecord
      ) {
        this.discardAnonymousSession();
      }
      this.storedAnonymousRecord = current;
    }
  }

  private discardAnonymousSession(): void {
    this.identityRevision++;
    this.queue = [];
    this.clearTimer();
    this.fallbackAnonymousId = undefined;
    this.storedAnonymousRecord = undefined;
  }

  private uuid(): string {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(
      ''
    );
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }
}
