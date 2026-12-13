import {
  HttpClientTestingModule,
  HttpTestingController,
} from '@angular/common/http/testing';
import { fakeAsync, flushMicrotasks, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import type { BackendWallet } from './auth-session.types';
import { AuthSessionService } from './auth-session.service';
import { environment } from '../../../environments/environment';
import { AuthProviderService } from './auth-provider.service';
import type { AuthProviderSnapshot } from '../../mfe-contracts/auth-provider.types';
import { WalletGatewayBridgeService } from '@shared/mfe/wallets/wallet-gateway.bridge.service';
import { WalletsService } from '@shared/mfe/wallets/wallets.service';
import { ProductEventsService } from '@core/product-events/product-events.service';
import { TelemetryGateway } from '@core/telemetry/telemetry-gateway.service';
import { LocalizedRoutingService } from '@core/routing/localized-routing.service';

describe('AuthSessionService', () => {
  let service: AuthSessionService;
  let httpMock: HttpTestingController;
  let router: { navigateByUrl: jasmine.Spy };
  let authProvider: jasmine.SpyObj<AuthProviderService>;
  let walletGatewayBridge: jasmine.SpyObj<WalletGatewayBridgeService>;
  let walletsService: jasmine.SpyObj<WalletsService>;
  let productEvents: jasmine.SpyObj<ProductEventsService>;
  let localizedRouting: jasmine.SpyObj<LocalizedRoutingService>;

  beforeEach(() => {
    window.sessionStorage.clear();
    router = { navigateByUrl: jasmine.createSpy('navigateByUrl') };
    authProvider = jasmine.createSpyObj<AuthProviderService>(
      'AuthProviderService',
      [
        'login',
        'sendEmailCode',
        'verifyEmailCode',
        'linkPasskey',
        'logout',
        'getAccessToken',
        'ensureEmbeddedWallet',
        'whenSettled',
      ],
      {
        snapshot: {
          status: 'ready',
          loginMethods: ['email', 'passkey'],
          passkeyLoginEnabled: true,
          passkeySignupEnabled: false,
          passkeyLinkEnabled: true,
          embeddedWalletEnabled: true,
        },
      }
    );
    // Keep constructor restore idle unless a test resolves whenSettled.
    authProvider.whenSettled.and.returnValue(new Promise(() => undefined));
    authProvider.login.and.resolveTo({
      user: {
        id: 'account-1',
        providerUserId: 'provider-user-1',
        sessionId: 'session-1',
        email: 'user@example.com',
        authMethod: 'email',
      },
      wallets: [],
    });
    authProvider.getAccessToken.and.resolveTo('provider-token');
    authProvider.sendEmailCode.and.resolveTo();
    authProvider.verifyEmailCode.and.resolveTo({
      user: {
        id: 'account-1',
        providerUserId: 'provider-user-1',
        sessionId: 'session-1',
        email: 'user@example.com',
        authMethod: 'email',
      },
      wallets: [],
    });
    authProvider.linkPasskey.and.resolveTo({
      user: {
        id: 'account-1',
        providerUserId: 'provider-user-1',
        sessionId: 'session-1',
        email: 'user@example.com',
        authMethod: 'email',
        passkeyEnabled: true,
      },
      wallets: [],
    });
    authProvider.logout.and.resolveTo();
    authProvider.ensureEmbeddedWallet.and.resolveTo({
      id: 'wallet-1',
      providerWalletId: 'provider-wallet-1',
      address: '0x1111111111111111111111111111111111111111',
      chainType: 'ethereum',
      walletType: 'embedded',
      isPrimary: true,
    });
    walletGatewayBridge = jasmine.createSpyObj<WalletGatewayBridgeService>(
      'WalletGatewayBridgeService',
      ['disconnectWallet', 'syncConnectedWallet']
    );
    walletGatewayBridge.syncConnectedWallet.and.resolveTo({
      status: 'connected',
      account: '0x1111111111111111111111111111111111111111',
      chainId: null,
      isVerified: false,
      safetyStatus: null,
      isBypassed: false,
      executionState: 'operating.idle',
    });
    walletsService = jasmine.createSpyObj<WalletsService>('WalletsService', [
      'setAccount',
      'clearLastConnectedWallet',
      'hydrateLastConnectedForUser',
    ]);
    productEvents = jasmine.createSpyObj<ProductEventsService>(
      'ProductEventsService',
      ['record', 'recordFailure', 'reason', 'message']
    );
    productEvents.reason.and.returnValue('test_error');
    productEvents.message.and.callFake((error: unknown) =>
      error instanceof Error ? error.message : undefined
    );
    localizedRouting = jasmine.createSpyObj<LocalizedRoutingService>(
      'LocalizedRoutingService',
      ['path']
    );
    localizedRouting.path.and.callFake(path =>
      path === '/' ? '/en' : `/en${path}`
    );

    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [
        { provide: Router, useValue: router },
        { provide: AuthProviderService, useValue: authProvider },
        { provide: WalletGatewayBridgeService, useValue: walletGatewayBridge },
        { provide: WalletsService, useValue: walletsService },
        { provide: ProductEventsService, useValue: productEvents },
        { provide: LocalizedRoutingService, useValue: localizedRouting },
      ],
    });

    service = TestBed.inject(AuthSessionService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
    window.sessionStorage.clear();
  });

  it('uses runtime auth config login methods', () => {
    expect(service.enabledLoginMethods).toEqual(['email', 'passkey']);
  });

  it('uses runtime passkey linking capability', () => {
    expect(service.passkeyLinkEnabled).toBeTrue();
  });

  it('logs in through the account provider without provider-specific host calls', fakeAsync(() => {
    let resolvedSession: unknown;

    service.login('email').then(session => {
      resolvedSession = session;
    });
    flushMicrotasks();
    expect(resolvedSession).toEqual({
      user: {
        id: 'account-1',
        providerUserId: 'provider-user-1',
        sessionId: 'session-1',
        email: 'user@example.com',
        authMethod: 'email',
      },
      wallets: [],
    });
    expect(service.session?.user.id).toBe('account-1');
    expect(productEvents.record).toHaveBeenCalledTimes(2);
  }));

  it('uses only the authenticated gateway for a successful passkey sign-in when enabled', fakeAsync(() => {
    const telemetry = TestBed.inject(TelemetryGateway);
    spyOnProperty(telemetry, 'handlesLoginEvents').and.returnValue(true);
    spyOn(telemetry, 'track');
    spyOn(telemetry, 'trackAuthenticatedLogin');

    void service.login('passkey');
    flushMicrotasks();

    expect(telemetry.track).toHaveBeenCalledOnceWith(
      'account.login.passkey',
      'attempted'
    );
    expect(telemetry.trackAuthenticatedLogin).toHaveBeenCalledOnceWith(
      'account.login.passkey',
      'provider-token'
    );
    expect(productEvents.record).not.toHaveBeenCalled();
    expect(productEvents.recordFailure).not.toHaveBeenCalled();
  }));

  it('discards the browser telemetry identity at sign-out', fakeAsync(() => {
    const telemetry = TestBed.inject(TelemetryGateway);
    spyOn(telemetry, 'resetAnonymousSession');

    void service.login('email');
    flushMicrotasks();
    void service.logout();
    flushMicrotasks();

    expect(telemetry.resetAnonymousSession).toHaveBeenCalledTimes(1);
  }));

  it('rotates the telemetry identity before linking a different account', fakeAsync(() => {
    const telemetry = TestBed.inject(TelemetryGateway);
    spyOnProperty(telemetry, 'handlesLoginEvents').and.returnValue(true);
    spyOn(telemetry, 'track');
    const trackLogin = spyOn(telemetry, 'trackAuthenticatedLogin');
    spyOn(telemetry, 'resetAnonymousSession');

    void service.login('email');
    flushMicrotasks();
    const session = service.session;
    if (!session) throw new Error('Expected the first session');
    expect(telemetry.resetAnonymousSession).not.toHaveBeenCalled();
    trackLogin.calls.reset();

    authProvider.login.and.resolveTo({
      ...session,
      user: { ...session.user, id: 'account-2' },
    });
    void service.login('email');
    flushMicrotasks();

    expect(telemetry.resetAnonymousSession).toHaveBeenCalledBefore(trackLogin);
  }));

  it('sends and verifies an email code through the account provider', fakeAsync(() => {
    const telemetry = TestBed.inject(TelemetryGateway);
    spyOn(telemetry, 'trackAuthenticatedLogin');
    let resolvedSession: unknown;

    service.sendEmailCode('user@example.com');
    service.verifyEmailCode('user@example.com', '123456').then(session => {
      resolvedSession = session;
    });
    flushMicrotasks();

    expect(authProvider.sendEmailCode).toHaveBeenCalledOnceWith(
      'user@example.com'
    );
    expect(authProvider.verifyEmailCode).toHaveBeenCalledOnceWith({
      email: 'user@example.com',
      code: '123456',
    });
    expect(resolvedSession).toEqual({
      user: {
        id: 'account-1',
        providerUserId: 'provider-user-1',
        sessionId: 'session-1',
        email: 'user@example.com',
        authMethod: 'email',
      },
      wallets: [],
    });
    expect(service.session?.user.authMethod).toBe('email');
    expect(telemetry.trackAuthenticatedLogin).toHaveBeenCalledOnceWith(
      'auth.login',
      'provider-token'
    );
    expect(productEvents.record).not.toHaveBeenCalled();
  }));

  it('enables passkey through the account provider and updates the session', fakeAsync(() => {
    let resolvedSession: unknown;

    service.enablePasskey().then(session => {
      resolvedSession = session;
    });
    flushMicrotasks();

    expect(authProvider.linkPasskey).toHaveBeenCalledTimes(1);
    expect(resolvedSession).toEqual({
      user: {
        id: 'account-1',
        providerUserId: 'provider-user-1',
        sessionId: 'session-1',
        email: 'user@example.com',
        authMethod: 'email',
        passkeyEnabled: true,
      },
      wallets: [],
    });
    expect(service.session?.user.passkeyEnabled).toBeTrue();
  }));

  it('logs out through the provider and clears host wallet state', fakeAsync(() => {
    service.login('email');
    flushMicrotasks();
    expect(service.session?.user.id).toBe('account-1');
    expect(service.presence).toBe('authenticated');
    expect(walletsService.hydrateLastConnectedForUser).toHaveBeenCalledWith(
      'account-1'
    );

    service.logout();
    flushMicrotasks();

    expect(authProvider.logout).toHaveBeenCalledTimes(1);
    expect(walletGatewayBridge.disconnectWallet).toHaveBeenCalledTimes(1);
    expect(walletsService.setAccount).toHaveBeenCalledOnceWith(undefined);
    expect(walletsService.clearLastConnectedWallet).toHaveBeenCalledWith(
      'account-1'
    );
    expect(walletsService.hydrateLastConnectedForUser).toHaveBeenCalledWith(
      null
    );
    expect(service.session).toBeNull();
    expect(service.presence).toBe('guest');
    expect(router.navigateByUrl).toHaveBeenCalledOnceWith('/en');
  }));

  it('marks presence expired when a live session is cleared unexpectedly', fakeAsync(() => {
    service.login('email');
    flushMicrotasks();
    expect(service.presence).toBe('authenticated');

    service.clear();

    expect(service.session).toBeNull();
    expect(service.presence).toBe('expired');
    expect(
      window.sessionStorage.getItem('cs-host.auth-presence-expired.v1')
    ).toBe('1');
    expect(walletsService.hydrateLastConnectedForUser).toHaveBeenCalledWith(
      null
    );
  }));

  it('keeps expired presence after a tab reload when a prior login is known', fakeAsync(() => {
    service.login('email');
    flushMicrotasks();
    expect(window.sessionStorage.getItem('cs-host.auth-known-session.v1')).toBe(
      '1'
    );

    TestBed.resetTestingModule();
    authProvider.getAccessToken.and.resolveTo(null);
    authProvider.whenSettled.and.resolveTo({
      status: 'ready',
      loginMethods: ['email', 'passkey'],
      passkeyLoginEnabled: true,
      passkeySignupEnabled: false,
      passkeyLinkEnabled: true,
      embeddedWalletEnabled: true,
    });
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [
        { provide: Router, useValue: router },
        { provide: AuthProviderService, useValue: authProvider },
        { provide: WalletGatewayBridgeService, useValue: walletGatewayBridge },
        { provide: WalletsService, useValue: walletsService },
        { provide: ProductEventsService, useValue: productEvents },
        { provide: LocalizedRoutingService, useValue: localizedRouting },
      ],
    });
    const reloaded = TestBed.inject(AuthSessionService);
    flushMicrotasks();

    expect(reloaded.session).toBeNull();
    expect(reloaded.presence).toBe('expired');
    expect(
      window.sessionStorage.getItem('cs-host.auth-presence-expired.v1')
    ).toBe('1');
  }));

  it('does not hydrate user A remembered wallet when user B signs in after logout', fakeAsync(() => {
    service.login('email');
    flushMicrotasks();
    expect(walletsService.hydrateLastConnectedForUser).toHaveBeenCalledWith(
      'account-1'
    );

    service.logout();
    flushMicrotasks();
    expect(walletsService.clearLastConnectedWallet).toHaveBeenCalledWith(
      'account-1'
    );
    expect(walletsService.hydrateLastConnectedForUser).toHaveBeenCalledWith(
      null
    );

    walletsService.hydrateLastConnectedForUser.calls.reset();
    authProvider.login.and.resolveTo({
      user: {
        id: 'account-2',
        providerUserId: 'provider-user-2',
        sessionId: 'session-2',
        email: 'user-b@example.com',
        authMethod: 'email',
      },
      wallets: [],
    });

    service.login('email');
    flushMicrotasks();

    expect(service.session?.user.id).toBe('account-2');
    expect(walletsService.hydrateLastConnectedForUser).toHaveBeenCalledOnceWith(
      'account-2'
    );
    expect(walletsService.hydrateLastConnectedForUser).not.toHaveBeenCalledWith(
      'account-1'
    );
  }));

  it('clears credentials and wallet state after requesting account deletion', fakeAsync(() => {
    let deletionAvailableAt: string | undefined;

    service.requestDeletion().then(value => {
      deletionAvailableAt = value;
    });
    flushMicrotasks();

    const deletion = httpMock.expectOne(`${environment.apiUrl}/api/v1/me`);
    expect(deletion.request.method).toBe('DELETE');
    expect(deletion.request.headers.get('Authorization')).toBe(
      'Bearer provider-token'
    );
    deletion.flush({
      status: 'pending',
      deletionAvailableAt: '2026-09-10T00:00:00.000Z',
    });
    flushMicrotasks();

    expect(authProvider.logout).toHaveBeenCalledTimes(1);
    expect(walletGatewayBridge.disconnectWallet).toHaveBeenCalledTimes(1);
    expect(walletsService.setAccount).toHaveBeenCalledOnceWith(undefined);
    expect(walletsService.clearLastConnectedWallet).toHaveBeenCalled();
    expect(service.session).toBeNull();
    expect(router.navigateByUrl).toHaveBeenCalledOnceWith('/en');
    expect(deletionAvailableAt).toBe('2026-09-10T00:00:00.000Z');
  }));

  it('syncs the wallet gateway after ensuring an embedded wallet', fakeAsync(() => {
    service.ensureEmbeddedWallet();
    flushMicrotasks();

    expect(authProvider.ensureEmbeddedWallet).toHaveBeenCalledTimes(1);
    expect(walletGatewayBridge.syncConnectedWallet).toHaveBeenCalledTimes(1);
  }));

  it('refreshes session and wallets using the provider access token', fakeAsync(() => {
    let resolvedSession: unknown;

    service.refresh().then(session => {
      resolvedSession = session;
    });
    flushMicrotasks();

    const me = httpMock.expectOne(`${environment.apiUrl}/api/v1/me`);
    const wallets = httpMock.expectOne(`${environment.apiUrl}/api/v1/wallets`);
    expect(me.request.headers.get('Authorization')).toBe(
      'Bearer provider-token'
    );
    expect(wallets.request.headers.get('Authorization')).toBe(
      'Bearer provider-token'
    );
    me.flush({
      user: {
        id: 'account-1',
        providerUserId: 'provider-user-1',
        sessionId: 'session-1',
      },
    });
    wallets.flush({ wallets: [] });
    flushMicrotasks();

    expect(resolvedSession).toEqual({
      user: {
        id: 'account-1',
        providerUserId: 'provider-user-1',
        sessionId: 'session-1',
      },
      wallets: [],
    });
  }));

  it('sets a primary wallet and reloads wallet state', fakeAsync(() => {
    service.refresh();
    flushMicrotasks();

    httpMock.expectOne(`${environment.apiUrl}/api/v1/me`).flush({
      user: {
        id: 'account-1',
        providerUserId: 'provider-user-1',
        sessionId: 'session-1',
      },
    });
    httpMock.expectOne(`${environment.apiUrl}/api/v1/wallets`).flush({
      wallets: [
        {
          id: 'wallet-1',
          providerWalletId: 'wallet-1',
          address: '0x1111111111111111111111111111111111111111',
          chainType: 'ethereum',
          walletType: 'embedded',
          source: 'provider',
          status: 'active',
          isPrimary: false,
          deletedAt: null,
        },
      ],
    });
    flushMicrotasks();

    service.setPrimaryWallet('wallet-1');
    flushMicrotasks();

    const setPrimary = httpMock.expectOne(
      `${environment.apiUrl}/api/v1/wallets/wallet-1/primary`
    );
    expect(setPrimary.request.method).toBe('PATCH');
    expect(setPrimary.request.headers.get('Authorization')).toBe(
      'Bearer provider-token'
    );
    setPrimary.flush({
      wallet: {
        id: 'wallet-1',
        providerWalletId: 'wallet-1',
        address: '0x1111111111111111111111111111111111111111',
        chainType: 'ethereum',
        walletType: 'embedded',
        source: 'provider',
        status: 'active',
        isPrimary: true,
        deletedAt: null,
      },
    });
    flushMicrotasks();
    const reload = httpMock.expectOne(`${environment.apiUrl}/api/v1/wallets`);
    reload.flush({
      wallets: [
        {
          id: 'wallet-1',
          providerWalletId: 'wallet-1',
          address: '0x1111111111111111111111111111111111111111',
          chainType: 'ethereum',
          walletType: 'embedded',
          source: 'provider',
          status: 'active',
          isPrimary: true,
          deletedAt: null,
        },
      ],
    });
    flushMicrotasks();

    expect(service.session?.wallets[0].isPrimary).toBeTrue();
  }));

  it('keeps the confirmed primary selection when an earlier reload arrives late', fakeAsync(() => {
    const first: BackendWallet = {
      id: 'first',
      providerWalletId: 'first',
      address: 'first.near',
      chainType: 'near',
      walletType: 'external',
      isPrimary: true,
    };
    const second: BackendWallet = {
      ...first,
      id: 'second',
      address: 'second.near',
      isPrimary: false,
    };
    service.login('email');
    flushMicrotasks();
    service.reloadWallets();
    flushMicrotasks();
    httpMock
      .expectOne(`${environment.apiUrl}/api/v1/wallets`)
      .flush({ wallets: [first, second] });
    flushMicrotasks();

    service.reloadWallets();
    flushMicrotasks();
    const stale = httpMock.expectOne(`${environment.apiUrl}/api/v1/wallets`);
    service.setPrimaryWallet('second');
    flushMicrotasks();
    httpMock
      .expectOne(`${environment.apiUrl}/api/v1/wallets/second/primary`)
      .flush({ wallet: { ...second, isPrimary: true } });
    flushMicrotasks();
    expect(service.session?.wallets.find(wallet => wallet.isPrimary)?.id).toBe(
      'second'
    );
    stale.flush({ wallets: [first, second] });
    flushMicrotasks();
    expect(service.session?.wallets.find(wallet => wallet.isPrimary)?.id).toBe(
      'second'
    );
    httpMock.expectOne(`${environment.apiUrl}/api/v1/wallets`).flush({
      wallets: [
        { ...first, isPrimary: false },
        { ...second, isPrimary: true },
      ],
    });
    flushMicrotasks();
    expect(service.session?.wallets.find(wallet => wallet.isPrimary)?.id).toBe(
      'second'
    );
  }));

  it('ignores refresh results and failures during a primary change', fakeAsync(() => {
    service.login('email');
    flushMicrotasks();
    service.refresh();
    flushMicrotasks();
    const oldMe = httpMock.expectOne(`${environment.apiUrl}/api/v1/me`);
    const oldWallets = httpMock.expectOne(
      `${environment.apiUrl}/api/v1/wallets`
    );
    service.setPrimaryWallet('new');
    flushMicrotasks();
    oldMe.flush({}, { status: 503, statusText: 'Unavailable' });
    oldWallets.flush({ wallets: [] });
    flushMicrotasks();
    expect(service.session?.user.id).toBe('account-1');
    service.refresh();
    flushMicrotasks();
    httpMock
      .expectOne(`${environment.apiUrl}/api/v1/me`)
      .flush({ user: service.session?.user });
    httpMock
      .expectOne(`${environment.apiUrl}/api/v1/wallets`)
      .flush({ wallets: [{ id: 'stale', isPrimary: true }] });
    flushMicrotasks();
    expect(service.session?.wallets).toEqual([]);
    httpMock
      .expectOne(`${environment.apiUrl}/api/v1/wallets/new/primary`)
      .flush({ wallet: { id: 'new', isPrimary: true } });
    flushMicrotasks();
    httpMock
      .expectOne(`${environment.apiUrl}/api/v1/wallets`)
      .flush({ wallets: [{ id: 'new', isPrimary: true }] });
    flushMicrotasks();
    expect(service.session?.wallets[0].id).toBe('new');
  }));

  it('ignores a wallet response after logout and a different login', fakeAsync(() => {
    service.login('email');
    flushMicrotasks();
    service.reloadWallets();
    flushMicrotasks();
    const stale = httpMock.expectOne(`${environment.apiUrl}/api/v1/wallets`);
    service.clear();
    authProvider.login.and.resolveTo({
      user: { id: 'other', providerUserId: 'other', sessionId: 'other' },
      wallets: [],
    });
    service.login('email');
    flushMicrotasks();
    stale.flush({ wallets: [{ id: 'old-wallet', isPrimary: true }] });
    flushMicrotasks();
    expect(service.session?.user.id).toBe('other');
    expect(service.session?.wallets).toEqual([]);
  }));

  it('does not reuse a cached token after the provider session expires', fakeAsync(() => {
    service.login('email');
    flushMicrotasks();
    authProvider.getAccessToken.and.resolveTo(null);
    let failure: unknown;
    service.reloadWallets().catch(error => {
      failure = error;
    });
    flushMicrotasks();
    expect(failure).toEqual(jasmine.any(Error));
    expect(service.session).toBeNull();
    httpMock.expectNone(`${environment.apiUrl}/api/v1/wallets`);
  }));

  it('deletes a wallet and reloads wallet state', fakeAsync(() => {
    service.refresh();
    flushMicrotasks();

    httpMock.expectOne(`${environment.apiUrl}/api/v1/me`).flush({
      user: {
        id: 'account-1',
        providerUserId: 'provider-user-1',
        sessionId: 'session-1',
      },
    });
    httpMock.expectOne(`${environment.apiUrl}/api/v1/wallets`).flush({
      wallets: [
        {
          id: 'wallet-1',
          providerWalletId: 'wallet-1',
          address: '0x1111111111111111111111111111111111111111',
          chainType: 'ethereum',
          walletType: 'embedded',
          isPrimary: true,
        },
      ],
    });
    flushMicrotasks();

    service.deleteWallet('wallet-1');
    flushMicrotasks();

    const deleted = httpMock.expectOne(
      `${environment.apiUrl}/api/v1/wallets/wallet-1`
    );
    expect(deleted.request.method).toBe('DELETE');
    expect(deleted.request.headers.get('Authorization')).toBe(
      'Bearer provider-token'
    );
    deleted.flush({});
    flushMicrotasks();
    const reload = httpMock.expectOne(`${environment.apiUrl}/api/v1/wallets`);
    reload.flush({ wallets: [] });
    flushMicrotasks();

    expect(service.session?.wallets).toEqual([]);
  }));

  it('loads balances using the provider access token', fakeAsync(() => {
    let resolvedBalances: unknown;

    service.loadBalances().then(balances => {
      resolvedBalances = balances;
    });
    flushMicrotasks();

    const req = httpMock.expectOne(`${environment.apiUrl}/api/v1/balances`);
    expect(req.request.method).toBe('GET');
    expect(req.request.headers.get('Authorization')).toBe(
      'Bearer provider-token'
    );
    req.flush({
      data: [
        {
          walletId: 'wallet-1',
          walletAddress: '0x1111111111111111111111111111111111111111',
          chainType: 'near',
          assetId: 'nep141:usdc.near',
          symbol: 'USDC',
          decimals: 6,
          balanceRaw: '1250000',
          balanceDecimal: '1.25',
          source: 'postgres_cache',
          fetchedAt: '2026-06-23T12:00:00.000Z',
          expiresAt: '2026-06-23T12:01:00.000Z',
        },
      ],
      meta: {
        source: 'postgres_cache',
        cached: true,
        fetchedAt: '2026-06-23T12:00:00.000Z',
      },
    });
    flushMicrotasks();

    expect(resolvedBalances).toEqual([
      {
        walletId: 'wallet-1',
        walletAddress: '0x1111111111111111111111111111111111111111',
        chainType: 'near',
        assetId: 'nep141:usdc.near',
        symbol: 'USDC',
        decimals: 6,
        balanceRaw: '1250000',
        balanceDecimal: '1.25',
        source: 'postgres_cache',
        fetchedAt: '2026-06-23T12:00:00.000Z',
        expiresAt: '2026-06-23T12:01:00.000Z',
      },
    ]);
  }));
});

describe('AuthSessionService provider restore', () => {
  let service: AuthSessionService;
  let httpMock: HttpTestingController;
  let authProvider: jasmine.SpyObj<AuthProviderService>;

  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    window.sessionStorage.clear();
  });

  const readySnapshot: AuthProviderSnapshot = {
    status: 'ready',
    loginMethods: ['email', 'passkey'],
    passkeyLoginEnabled: true,
    passkeySignupEnabled: false,
    passkeyLinkEnabled: true,
    embeddedWalletEnabled: true,
  };

  function configure(
    whenSettled: Promise<AuthProviderSnapshot>,
    accessToken: string | null = 'provider-token'
  ): void {
    const router = { navigateByUrl: jasmine.createSpy('navigateByUrl') };
    authProvider = jasmine.createSpyObj<AuthProviderService>(
      'AuthProviderService',
      [
        'login',
        'sendEmailCode',
        'verifyEmailCode',
        'linkPasskey',
        'logout',
        'getAccessToken',
        'ensureEmbeddedWallet',
        'whenSettled',
      ],
      { snapshot: readySnapshot }
    );
    authProvider.whenSettled.and.returnValue(whenSettled);
    authProvider.getAccessToken.and.resolveTo(accessToken);
    authProvider.login.and.resolveTo({
      user: {
        id: 'account-1',
        providerUserId: 'provider-user-1',
        sessionId: 'session-1',
        email: 'user@example.com',
        authMethod: 'email',
      },
      wallets: [],
    });
    authProvider.logout.and.resolveTo();

    const walletGatewayBridge =
      jasmine.createSpyObj<WalletGatewayBridgeService>(
        'WalletGatewayBridgeService',
        ['disconnectWallet', 'syncConnectedWallet']
      );
    const walletsService = jasmine.createSpyObj<WalletsService>(
      'WalletsService',
      ['setAccount', 'clearLastConnectedWallet', 'hydrateLastConnectedForUser']
    );
    const productEvents = jasmine.createSpyObj<ProductEventsService>(
      'ProductEventsService',
      ['record', 'recordFailure', 'reason', 'message']
    );
    productEvents.reason.and.returnValue('test_error');
    productEvents.message.and.callFake((error: unknown) =>
      error instanceof Error ? error.message : undefined
    );
    const localizedRouting = jasmine.createSpyObj<LocalizedRoutingService>(
      'LocalizedRoutingService',
      ['path']
    );
    localizedRouting.path.and.callFake(path =>
      path === '/' ? '/en' : `/en${path}`
    );

    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [
        { provide: Router, useValue: router },
        { provide: AuthProviderService, useValue: authProvider },
        { provide: WalletGatewayBridgeService, useValue: walletGatewayBridge },
        { provide: WalletsService, useValue: walletsService },
        { provide: ProductEventsService, useValue: productEvents },
        { provide: LocalizedRoutingService, useValue: localizedRouting },
      ],
    });

    service = TestBed.inject(AuthSessionService);
    httpMock = TestBed.inject(HttpTestingController);
  }

  afterEach(() => {
    httpMock.verify();
    TestBed.resetTestingModule();
  });

  it('restores host session when the provider is ready with a token', fakeAsync(() => {
    configure(Promise.resolve(readySnapshot));
    flushMicrotasks();

    const me = httpMock.expectOne(`${environment.apiUrl}/api/v1/me`);
    const wallets = httpMock.expectOne(`${environment.apiUrl}/api/v1/wallets`);
    me.flush({
      user: {
        id: 'account-1',
        providerUserId: 'provider-user-1',
        sessionId: 'session-1',
      },
    });
    wallets.flush({ wallets: [] });
    flushMicrotasks();

    expect(service.session?.user.id).toBe('account-1');
  }));

  it('does not clear an existing session when provider restore refresh fails', fakeAsync(() => {
    configure(Promise.resolve(readySnapshot));
    flushMicrotasks();

    void service.login('email');
    flushMicrotasks();
    expect(service.session?.user.id).toBe('account-1');

    httpMock
      .expectOne(`${environment.apiUrl}/api/v1/me`)
      .flush(
        { message: 'unavailable' },
        { status: 503, statusText: 'Service Unavailable' }
      );
    httpMock
      .expectOne(`${environment.apiUrl}/api/v1/wallets`)
      .flush(
        { message: 'unavailable' },
        { status: 503, statusText: 'Service Unavailable' }
      );
    flushMicrotasks();

    expect(service.session?.user.id).toBe('account-1');
  }));

  it('ignores an older session refresh that completes after a newer wallet list', fakeAsync(() => {
    configure(Promise.resolve(readySnapshot));
    flushMicrotasks();
    const oldMe = httpMock.expectOne(`${environment.apiUrl}/api/v1/me`);
    const oldWallets = httpMock.expectOne(
      `${environment.apiUrl}/api/v1/wallets`
    );
    void service.refresh();
    flushMicrotasks();
    const user = {
      id: 'account-1',
      providerUserId: 'provider-user-1',
      sessionId: 'session-1',
    };
    httpMock.expectOne(`${environment.apiUrl}/api/v1/me`).flush({ user });
    httpMock.expectOne(`${environment.apiUrl}/api/v1/wallets`).flush({
      wallets: [
        {
          id: 'new',
          address: 'new.near',
          chainType: 'near',
          walletType: 'external',
          isPrimary: true,
        },
      ],
    });
    flushMicrotasks();
    oldMe.flush({ user });
    oldWallets.flush({
      wallets: [
        {
          id: 'old',
          address: 'old.near',
          chainType: 'near',
          walletType: 'external',
          isPrimary: true,
        },
      ],
    });
    flushMicrotasks();
    expect(service.session?.wallets[0].id).toBe('new');
  }));

  it('skips restore when the provider settles without a ready status', fakeAsync(() => {
    configure(
      Promise.resolve({
        status: 'disabled',
        loginMethods: [],
        passkeyLoginEnabled: false,
        passkeySignupEnabled: false,
        passkeyLinkEnabled: false,
        embeddedWalletEnabled: false,
      })
    );
    flushMicrotasks();

    httpMock.expectNone(`${environment.apiUrl}/api/v1/me`);
    httpMock.expectNone(`${environment.apiUrl}/api/v1/wallets`);
    expect(service.session).toBeNull();
  }));

  it('does not mark expired when provider restore fails with a known prior login', fakeAsync(() => {
    window.sessionStorage.setItem('cs-host.auth-known-session.v1', '1');
    configure(Promise.reject(new Error('provider init failed')));
    flushMicrotasks();

    expect(service.session).toBeNull();
    expect(service.presence).toBe('guest');
    expect(
      window.sessionStorage.getItem('cs-host.auth-presence-expired.v1')
    ).toBeNull();
  }));

  it('does not mark expired when the provider is not ready with a known prior login', fakeAsync(() => {
    window.sessionStorage.setItem('cs-host.auth-known-session.v1', '1');
    configure(
      Promise.resolve({
        status: 'failed',
        loginMethods: [],
        passkeyLoginEnabled: false,
        passkeySignupEnabled: false,
        passkeyLinkEnabled: false,
        embeddedWalletEnabled: false,
      })
    );
    flushMicrotasks();

    httpMock.expectNone(`${environment.apiUrl}/api/v1/me`);
    expect(service.presence).toBe('guest');
    expect(
      window.sessionStorage.getItem('cs-host.auth-presence-expired.v1')
    ).toBeNull();
  }));

  it('does not mark expired when restore refresh fails while a token remains', fakeAsync(() => {
    window.sessionStorage.setItem('cs-host.auth-known-session.v1', '1');
    configure(Promise.resolve(readySnapshot));
    flushMicrotasks();

    httpMock
      .expectOne(`${environment.apiUrl}/api/v1/me`)
      .flush(
        { message: 'unavailable' },
        { status: 503, statusText: 'Service Unavailable' }
      );
    httpMock
      .expectOne(`${environment.apiUrl}/api/v1/wallets`)
      .flush(
        { message: 'unavailable' },
        { status: 503, statusText: 'Service Unavailable' }
      );
    flushMicrotasks();

    expect(service.session).toBeNull();
    expect(service.presence).toBe('guest');
    expect(
      window.sessionStorage.getItem('cs-host.auth-presence-expired.v1')
    ).toBeNull();
  }));

  it('marks expired when a known prior login has no access token after restore', fakeAsync(() => {
    window.sessionStorage.setItem('cs-host.auth-known-session.v1', '1');
    configure(Promise.resolve(readySnapshot), null);
    flushMicrotasks();

    httpMock.expectNone(`${environment.apiUrl}/api/v1/me`);
    expect(service.session).toBeNull();
    expect(service.presence).toBe('expired');
    expect(
      window.sessionStorage.getItem('cs-host.auth-presence-expired.v1')
    ).toBe('1');
  }));
});
