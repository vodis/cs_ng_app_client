import { fakeAsync, TestBed, tick } from '@angular/core/testing';
import { NavigationEnd, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  TELEMETRY_ANON_ID_KEY,
  TELEMETRY_GATEWAY_ENABLED,
  TelemetryGateway,
} from './telemetry-gateway.service';
import type { TelemetryBatch, TelemetryEvent } from './telemetry.types';

const URL = `${environment.apiUrl}/api/v1/product-events/batch`;
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('TelemetryGateway', () => {
  let routerEvents: Subject<unknown>;
  let fetchSpy: jasmine.Spy<typeof fetch>;
  let beaconSpy: jasmine.Spy;

  function create(enabled = true): TelemetryGateway {
    TestBed.configureTestingModule({
      providers: [
        { provide: TELEMETRY_GATEWAY_ENABLED, useValue: enabled },
        { provide: Router, useValue: { events: routerEvents } },
      ],
    });
    return TestBed.inject(TelemetryGateway);
  }

  function bodies(spy: jasmine.Spy<typeof fetch>): TelemetryBatch[] {
    return spy.calls.allArgs().map(([, init]) => {
      if (typeof init?.body !== 'string')
        throw new Error('Expected a JSON body');
      return JSON.parse(init.body);
    });
  }

  async function beaconBody(): Promise<TelemetryBatch> {
    const blob = beaconSpy.calls.mostRecent().args[1] as Blob;
    return JSON.parse(await blob.text());
  }

  function setPrivacy(name: string, value: unknown) {
    Object.defineProperty(navigator, name, { value, configurable: true });
  }

  beforeEach(() => {
    routerEvents = new Subject();
    window.localStorage.removeItem(TELEMETRY_ANON_ID_KEY);
    fetchSpy = spyOn(window, 'fetch').and.resolveTo(new Response(null));
    beaconSpy = jasmine.createSpy('sendBeacon').and.returnValue(true);
    setPrivacy('sendBeacon', beaconSpy);
  });

  afterEach(() => {
    for (const name of ['globalPrivacyControl', 'doNotTrack', 'sendBeacon']) {
      Reflect.deleteProperty(navigator, name);
    }
    window.localStorage.removeItem(TELEMETRY_ANON_ID_KEY);
  });

  it('queues and sends nothing when the flag is off', fakeAsync(() => {
    const gateway = create(false);
    gateway.init();
    for (let i = 0; i < 30; i++) gateway.track('swap.quote', 'succeeded');
    routerEvents.next(new NavigationEnd(1, '/a', '/a'));
    tick(10_000);
    gateway.flush();
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide'));

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(beaconSpy).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(TELEMETRY_ANON_ID_KEY)).toBeNull();
  }));

  it('flushes after 5 seconds', fakeAsync(() => {
    const gateway = create();
    gateway.track('auth.login', 'succeeded');
    tick(4_999);
    expect(fetchSpy).not.toHaveBeenCalled();
    tick(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.calls.mostRecent().args[0]).toBe(URL);
    expect(bodies(fetchSpy)[0].events.length).toBe(1);
  }));

  it('flushes once 20 events are queued', fakeAsync(() => {
    const gateway = create();
    for (let i = 0; i < 19; i++) gateway.track('swap.quote', 'succeeded');
    expect(fetchSpy).not.toHaveBeenCalled();
    gateway.track('swap.quote', 'succeeded');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(bodies(fetchSpy)[0].events.length).toBe(20);
  }));

  it('never sends more than 50 events per request', fakeAsync(() => {
    const gateway = create();
    const queue = Array.from(
      { length: 120 },
      (): TelemetryEvent => ({
        eventId: 'x',
        eventName: 'swap.quote',
        source: 'app-client',
        status: 'succeeded',
        occurredAt: '',
        anonymousId: 'a',
        metadata: {},
      })
    );
    Object.assign(gateway, { queue });
    gateway.flush();
    const sizes = bodies(fetchSpy).map(b => b.events.length);
    expect(sizes).toEqual([50, 50, 20]);
  }));

  it('sends queued events with sendBeacon when the page is hidden', async () => {
    const gateway = create();
    gateway.init();
    gateway.track('swap.quote', 'succeeded', { network: 'near:mainnet' });
    spyOnProperty(document, 'visibilityState').and.returnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));

    expect(beaconSpy).toHaveBeenCalledTimes(1);
    expect(beaconSpy.calls.mostRecent().args[0]).toBe(URL);
    expect((await beaconBody()).events[0].eventName).toBe('swap.quote');
    expect(fetchSpy).not.toHaveBeenCalled();
    gateway.ngOnDestroy();
  });

  it('flushes on pagehide and falls back to keepalive fetch', () => {
    beaconSpy.and.returnValue(false);
    const gateway = create();
    gateway.init();
    gateway.track('swap.quote', 'succeeded');
    window.dispatchEvent(new Event('pagehide'));

    expect(beaconSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.calls.mostRecent().args[1]?.keepalive).toBe(true);
    gateway.ngOnDestroy();
  });

  it('sends nothing with Global Privacy Control', fakeAsync(() => {
    setPrivacy('globalPrivacyControl', true);
    const gateway = create();
    gateway.track('auth.login', 'succeeded');
    gateway.trackAuthenticatedLogin('auth.login', 'provider-token');
    tick(10_000);
    gateway.flush();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(beaconSpy).not.toHaveBeenCalled();
  }));

  it('sends nothing with Do-Not-Track', fakeAsync(() => {
    setPrivacy('doNotTrack', '1');
    const gateway = create();
    for (let i = 0; i < 25; i++) gateway.track('auth.login', 'succeeded');
    tick(10_000);
    expect(fetchSpy).not.toHaveBeenCalled();
  }));

  it('sends page views in the backend batch format with only a route template', fakeAsync(() => {
    const gateway = create();
    gateway.init();
    routerEvents.next(
      new NavigationEnd(1, '/swap/9f2c4a1b8d?x=1', '/swap/9f2c4a1b8d?x=1')
    );
    tick(5_000);
    const [event] = bodies(fetchSpy)[0].events;
    expect(event).toEqual({
      eventId: jasmine.stringMatching(UUID_V4),
      eventName: 'page.view',
      source: 'app-client',
      status: 'succeeded',
      occurredAt: jasmine.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      anonymousId: jasmine.stringMatching(UUID_V4),
      metadata: { route: '/swap/[id]' },
    });
    gateway.ngOnDestroy();
  }));

  it('authenticates sign-in separately and shares the same browser ID', fakeAsync(() => {
    const gateway = create();
    gateway.pageView('/en');
    gateway.trackAuthenticatedLogin('account.login.passkey', 'provider-token');

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.calls.first().args[0]).toBe(`${URL}/sign-in`);
    expect(fetchSpy.calls.first().args[1]?.headers).toEqual({
      'Content-Type': 'application/json',
      Authorization: 'Bearer provider-token',
    });
    expect(fetchSpy.calls.first().args[1]?.body).not.toContain(
      'provider-token'
    );
    const [login] = bodies(fetchSpy)[0].events;
    expect(login.eventName).toBe('account.login.passkey');

    tick(5_000);
    expect(fetchSpy.calls.mostRecent().args[0]).toBe(URL);
    expect(fetchSpy.calls.mostRecent().args[1]?.headers).toEqual({
      'Content-Type': 'application/json',
    });
    expect(bodies(fetchSpy)[1].events[0].anonymousId).toBe(login.anonymousId);
  }));

  it('adds a UUIDv4 eventId and a stable anonymous id', fakeAsync(() => {
    const gateway = create();
    gateway.track('auth.login', 'succeeded');
    gateway.track('auth.login', 'failed');
    tick(5_000);
    const [a, b] = bodies(fetchSpy)[0].events;
    expect(a.eventId).toMatch(UUID_V4);
    expect(a.eventId).not.toBe(b.eventId);
    expect(a.anonymousId).toMatch(UUID_V4);
    expect(a.anonymousId).toBe(b.anonymousId);
  }));

  it('rotates the anonymous id after 24 hours', fakeAsync(() => {
    const old = {
      id: '11111111-1111-4111-8111-111111111111',
      createdAt: Date.now() - 24 * 60 * 60 * 1_000,
    };
    window.localStorage.setItem(TELEMETRY_ANON_ID_KEY, JSON.stringify(old));
    const gateway = create();
    gateway.track('auth.login', 'succeeded');
    tick(5_000);
    expect(bodies(fetchSpy)[0].events[0].anonymousId).not.toBe(old.id);
  }));

  it('discards queued events and retries when the anonymous session resets', fakeAsync(() => {
    fetchSpy.and.rejectWith(new TypeError('network down'));
    const gateway = create();
    gateway.trackAuthenticatedLogin('auth.login', 'provider-token');
    gateway.pageView('/old');
    tick(0);
    const [oldLogin] = bodies(fetchSpy)[0].events;

    gateway.resetAnonymousSession();
    expect(window.localStorage.getItem(TELEMETRY_ANON_ID_KEY)).toBeNull();
    fetchSpy.and.resolveTo(new Response(null));
    gateway.pageView('/new');
    tick(5_000);

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const events = bodies(fetchSpy)[1].events;
    expect(events.length).toBe(1);
    expect(events[0].metadata).toEqual({ route: '/new' });
    expect(events[0].anonymousId).not.toBe(oldLogin.anonymousId);
  }));

  it('drops the timed queue after another tab resets the shared ID', fakeAsync(() => {
    const gateway = create();
    gateway.pageView('/old');
    const oldRecord = window.localStorage.getItem(TELEMETRY_ANON_ID_KEY);

    window.localStorage.removeItem(TELEMETRY_ANON_ID_KEY);
    tick(5_000);
    expect(fetchSpy).not.toHaveBeenCalled();

    gateway.pageView('/new');
    tick(5_000);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(
      bodies(fetchSpy)[0].events.map(event => event.metadata.route)
    ).toEqual(['/new']);
    expect(window.localStorage.getItem(TELEMETRY_ANON_ID_KEY)).not.toBe(
      oldRecord
    );
  }));

  it('drops an authenticated retry after a cross-tab reset even when writing storage fails', fakeAsync(() => {
    window.localStorage.setItem(
      TELEMETRY_ANON_ID_KEY,
      JSON.stringify({
        id: crypto.randomUUID(),
        createdAt: Date.now() - 24 * 60 * 60 * 1_000,
      })
    );
    spyOn(Storage.prototype, 'setItem').and.throwError('storage full');
    fetchSpy.and.rejectWith(new TypeError('network down'));
    const gateway = create();
    gateway.trackAuthenticatedLogin('auth.login', 'provider-token');
    tick(0);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    window.localStorage.removeItem(TELEMETRY_ANON_ID_KEY);
    tick(2_000);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  }));

  it('drops a fallback retry when another tab creates a previously absent shared ID', fakeAsync(() => {
    const setItem = spyOn(Storage.prototype, 'setItem').and.throwError(
      'storage full'
    );
    fetchSpy.and.rejectWith(new TypeError('network down'));
    const gateway = create();
    gateway.trackAuthenticatedLogin('auth.login', 'provider-token');
    tick(0);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    setItem.and.callThrough();
    window.localStorage.setItem(
      TELEMETRY_ANON_ID_KEY,
      JSON.stringify({ id: crypto.randomUUID(), createdAt: Date.now() })
    );
    tick(2_000);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  }));

  it('drops the old queue before adopting a replacement shared ID', fakeAsync(() => {
    const gateway = create();
    gateway.pageView('/old');
    const replacement = crypto.randomUUID();
    window.localStorage.setItem(
      TELEMETRY_ANON_ID_KEY,
      JSON.stringify({ id: replacement, createdAt: Date.now() })
    );

    gateway.pageView('/new');
    tick(5_000);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const events = bodies(fetchSpy)[0].events;
    expect(events.map(event => event.metadata.route)).toEqual(['/new']);
    expect(events[0].anonymousId).toBe(replacement);
  }));

  it('does not send an unload beacon after another tab resets the shared ID', fakeAsync(() => {
    const gateway = create();
    gateway.init();
    gateway.pageView('/old');
    window.localStorage.removeItem(TELEMETRY_ANON_ID_KEY);

    window.dispatchEvent(new Event('pagehide'));
    tick(5_000);

    expect(beaconSpy).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();

    gateway.pageView('/new');
    window.dispatchEvent(new Event('pagehide'));
    expect(beaconSpy).toHaveBeenCalledTimes(1);
  }));

  it('keeps the anonymous id when it is recent', fakeAsync(() => {
    const recent = {
      id: '22222222-2222-4222-8222-222222222222',
      createdAt: Date.now() - 1_000,
    };
    window.localStorage.setItem(TELEMETRY_ANON_ID_KEY, JSON.stringify(recent));
    const gateway = create();
    gateway.track('auth.login', 'succeeded');
    tick(5_000);
    expect(bodies(fetchSpy)[0].events[0].anonymousId).toBe(recent.id);
  }));

  it('never sends personal identifiers in the payload', fakeAsync(() => {
    const gateway = create();
    gateway.track('swap.quote', 'succeeded', {
      network: 'near:mainnet',
      wallet_type: 'external',
      email: 'alice@example.com',
      address: '0x52908400098527886E0F7030069857D2E4169EE7',
      amount: '12.5',
      token: 'secret-token',
    });
    gateway.track('deposit.started', 'succeeded', {
      network: 'alice.near',
      wallet_type: 'bob@example.com',
      route: '/profile?email=a@b.c',
      error_category: '0x52908400098527886E0F7030069857D2E4169EE7',
    });
    tick(5_000);
    const events = bodies(fetchSpy)[0].events;
    expect(events[0].metadata).toEqual({
      network: 'near:mainnet',
      wallet_type: 'external',
    });
    expect(events[1].metadata).toEqual({});
    const raw = JSON.stringify(events);
    for (const secret of ['alice', 'bob', '@', '0x5290', '12.5', 'secret']) {
      expect(raw).not.toContain(secret);
    }
  }));

  it('retries a failed send at most once and then drops the batch', fakeAsync(() => {
    fetchSpy.and.rejectWith(new TypeError('network down'));
    const gateway = create();
    gateway.track('auth.login', 'succeeded');
    tick(5_000);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    tick(2_000);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(bodies(fetchSpy)[1]).toEqual(bodies(fetchSpy)[0]);
    tick(60_000);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  }));

  it('does not throw when sending fails synchronously', fakeAsync(() => {
    fetchSpy.and.throwError('boom');
    const gateway = create();
    expect(() => {
      gateway.track('auth.login', 'succeeded');
      tick(5_000);
      tick(2_000);
    }).not.toThrow();
  }));
});
