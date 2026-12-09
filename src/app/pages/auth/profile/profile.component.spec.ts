import { DepositApiService } from '@shared/services/deposit-api.service';
import type { SwapSettlementResult } from '@mfe-contracts/swap-review.types';
import {
  ActiveWalletFacade,
  type ActiveWalletState,
} from '@domains/wallet/application/active-wallet.facade';
/// <reference types="jasmine" />

import { BehaviorSubject, Subject, combineLatest, map, of } from 'rxjs';
import { ElementRef } from '@angular/core';
import { Router } from '@angular/router';
import { AuthSessionService } from '@core/auth/auth-session.service';
import type { AuthSession, BackendWallet } from '@core/auth/auth-session.types';
import { LocalizedRoutingService } from '@core/routing/localized-routing.service';
import type { TelemetryGateway } from '@core/telemetry/telemetry-gateway.service';
import { LastConnectedWallet } from '@domains/wallet/models/wallet.models';
import { WalletsService } from '@shared/mfe/wallets/wallets.service';
import { WalletGatewayBridgeService } from '@shared/mfe/wallets/wallet-gateway.bridge.service';
import {
  MockProfileActivitySource,
  PROFILE_ACTIVITY_EXAMPLE_DATE,
} from './profile-activity.source';
import { ProfileComponent } from './profile.component';
import { ProfileFacade } from './profile.facade';
import { PortfolioApiService } from '../../portfolio/portfolio-api.service';
import { ExchangeAssetsService } from '@shared/services/exchange-assets.service';

describe('ProfileComponent', () => {
  let deposits: jasmine.SpyObj<DepositApiService>;
  let telemetry: jasmine.SpyObj<TelemetryGateway>;
  let activeWallet: jasmine.SpyObj<ActiveWalletFacade>;
  let component: ProfileComponent;
  let settlementSubject: Subject<SwapSettlementResult>;
  let authSession: jasmine.SpyObj<AuthSessionService>;
  let walletsService: jasmine.SpyObj<WalletsService>;
  let walletGatewayBridge: jasmine.SpyObj<WalletGatewayBridgeService>;
  let router: jasmine.SpyObj<Router>;
  let localizedRouting: jasmine.SpyObj<LocalizedRoutingService>;
  let portfolioApi: jasmine.SpyObj<PortfolioApiService>;
  let sessionSubject: BehaviorSubject<AuthSession | null>;
  let accountSubject: BehaviorSubject<
    { account: string; chainId: number | null } | undefined
  >;
  let lastConnectedSubject: BehaviorSubject<LastConnectedWallet | undefined>;
  let swapSubmittedSubject: BehaviorSubject<
    { traceId: string; intentHash: string } | undefined
  >;

  it('initializes the rendered portfolio label when no wallet or network is selected', () => {
    const total = document.createElement('span');
    total.textContent = 'Loading…';
    Object.assign(component, { usdBalanceValue: new ElementRef(total) });
    component.activeAccount = null;
    component.ngAfterViewInit();
    expect(total.textContent).toBe('Select a wallet');
    component.activeAccount = '0xabc';
    component.activeNetwork = undefined;
    component.ngAfterViewInit();
    expect(total.textContent).toBe('Select a network');
  });

  const enabledSession: AuthSession = {
    user: {
      id: 'account-1',
      providerUserId: 'provider-1',
      sessionId: 'session-1',
      email: 'user@example.com',
      authMethod: 'email',
      passkeyEnabled: true,
    },
    wallets: [],
  };

  const disabledSession: AuthSession = {
    user: {
      ...enabledSession.user,
      passkeyEnabled: false,
    },
    wallets: [],
  };

  const linkedWalletSession: AuthSession = {
    ...enabledSession,
    wallets: [
      {
        id: 'wallet-1',
        providerWalletId: 'provider-wallet-1',
        address: '0x6e1a000000000000000000000000000000007690',
        chainType: 'ethereum',
        walletType: 'embedded',
        source: 'provider',
        isPrimary: true,
      },
    ],
  };

  const externalWalletSession: AuthSession = {
    ...enabledSession,
    wallets: [
      {
        id: 'wallet-2',
        providerWalletId: 'provider-wallet-2',
        address: '0xabc000000000000000000000000000000000def0',
        chainType: 'ethereum',
        walletType: 'external',
        source: 'metamask',
        isPrimary: true,
      },
    ],
  };

  beforeEach(() => {
    settlementSubject = new Subject<SwapSettlementResult>();
    sessionSubject = new BehaviorSubject<AuthSession | null>(disabledSession);
    accountSubject = new BehaviorSubject<
      { account: string; chainId: number | null } | undefined
    >(undefined);
    lastConnectedSubject = new BehaviorSubject<LastConnectedWallet | undefined>(
      undefined
    );
    swapSubmittedSubject = new BehaviorSubject<
      { traceId: string; intentHash: string } | undefined
    >(undefined);
    authSession = jasmine.createSpyObj<AuthSessionService>(
      'AuthSessionService',
      [
        'enablePasskey',
        'ensureEmbeddedWallet',
        'reloadWallets',
        'loadBalances',
        'setPrimaryWallet',
        'deleteWallet',
        'requestDeletion',
        'logout',
      ],
      {
        session$: sessionSubject.asObservable(),
        presence$: of('guest' as const),
        presence: 'guest',
        loading$: of(false),
        passkeyLinkEnabled: true,
        passkeyLoginEnabled: true,
      }
    );
    authSession.enablePasskey.and.resolveTo(enabledSession);
    authSession.loadBalances.and.resolveTo([]);
    walletsService = jasmine.createSpyObj<WalletsService>(
      'WalletsService',
      ['requestOpen', 'requestClose', 'setAccount', 'rememberConnectedWallet'],
      {
        account: accountSubject,
        lastConnected: lastConnectedSubject,
        swapSubmitted: swapSubmittedSubject,
        swapSettled: settlementSubject,
      }
    );
    walletGatewayBridge = jasmine.createSpyObj<WalletGatewayBridgeService>(
      'WalletGatewayBridgeService',
      ['syncConnectedWallet', 'disconnectWallet']
    );
    walletGatewayBridge.syncConnectedWallet.and.resolveTo({
      status: 'connected',
      account: linkedWalletSession.wallets[0].address,
      chainId: null,
      isVerified: false,
      safetyStatus: null,
      isBypassed: false,
      executionState: 'operating.idle',
    });
    router = jasmine.createSpyObj<Router>('Router', ['navigateByUrl'], {
      url: '/en/profile',
    });
    router.navigateByUrl.and.resolveTo(true);
    localizedRouting = jasmine.createSpyObj<LocalizedRoutingService>(
      'LocalizedRoutingService',
      ['path']
    );
    localizedRouting.path.and.callFake((path: string) =>
      path === '/' ? '/en' : `/en${path}`
    );
    portfolioApi = jasmine.createSpyObj<PortfolioApiService>(
      'PortfolioApiService',
      ['loadPortfolio']
    );
    portfolioApi.loadPortfolio.and.resolveTo({
      asOf: null,
      valuationCurrency: 'USD',
      totalValue: '0',
      unpricedPositionCount: 0,
      positions: [],
    });

    activeWallet = jasmine.createSpyObj<ActiveWalletFacade>(
      'ActiveWalletFacade',
      ['refreshBalances', 'revalidateBalances', 'requestConnection'],
      {
        state: {
          wallet: linkedWalletSession.wallets[0],
          connected: false,
          canRequestSwap: false,
          presence: 'authenticated',
          reason: 'Reconnect',
        },
        state$: combineLatest([sessionSubject, accountSubject]).pipe(
          map(
            ([session, account]): ActiveWalletState => ({
              session: session ?? undefined,
              wallet:
                session?.wallets.find(wallet => wallet.isPrimary) ??
                session?.wallets[0],
              network:
                session?.wallets[0]?.chainType === 'near'
                  ? 'near:mainnet'
                  : account?.chainId
                    ? `eip155:${account.chainId}`
                    : undefined,
              connected: Boolean(account),
              canRequestSwap: Boolean(account),
              presence: session ? 'authenticated' : 'guest',
              reason: '',
              snapshot: account
                ? {
                    ...account,
                    status: 'connected',
                    isVerified: true,
                    safetyStatus: 'safe',
                    isBypassed: false,
                    executionState: 'operating.idle',
                  }
                : undefined,
            })
          )
        ),
        balances$: of({ status: 'idle', rows: [], account: '', network: '' }),
      }
    );
    activeWallet.requestConnection.and.callFake(() =>
      walletsService.requestOpen()
    );
    const exchangeAssets = jasmine.createSpyObj<ExchangeAssetsService>(
      'ExchangeAssetsService',
      ['loadAssets']
    );
    exchangeAssets.loadAssets.and.returnValue(
      of([
        {
          symbol: 'USDC',
          name: 'USD Coin',
          assetId: 'usdc-eth',
          blockchain: 'eth',
          color: '#2f8cff',
        },
      ])
    );
    deposits = jasmine.createSpyObj<DepositApiService>('DepositApiService', [
      'create',
    ]);
    telemetry = jasmine.createSpyObj<TelemetryGateway>('TelemetryGateway', [
      'track',
    ]);
    Object.defineProperty(authSession, 'session', {
      get: () => sessionSubject.value,
    });
    const profile = new ProfileFacade(
      authSession,
      walletsService,
      walletGatewayBridge,
      router,
      localizedRouting,
      portfolioApi,
      activeWallet,
      exchangeAssets,
      deposits,
      telemetry
    );
    component = new ProfileComponent(profile, new MockProfileActivitySource());
    component.ngOnInit();
  });

  it('allows enabling passkey when it is not enabled', async () => {
    expect(component.canEnablePasskey()).toBeTrue();

    await component.enablePasskey();

    expect(authSession.enablePasskey).toHaveBeenCalledTimes(1);
    expect(component.passkeyMessage).toBe('Passkey authentication enabled');
  });

  it('shows an empty sign-in state when the session is missing', () => {
    Object.defineProperty(authSession, 'presence', {
      configurable: true,
      get: () => 'expired' as const,
    });
    sessionSubject.next(null);
    expect(component.session).toBeNull();
    expect(component.inactiveProfileTitle()).toContain('Session expired');
    component.signIn();
    expect(router.navigateByUrl).toHaveBeenCalledOnceWith(
      '/en/login?returnUrl=%2Fen%2Fprofile'
    );
  });

  it('hides passkey enablement when linking is disabled', () => {
    Object.defineProperty(authSession, 'passkeyLinkEnabled', {
      configurable: true,
      get: () => false,
    });

    expect(component.canEnablePasskey()).toBeFalse();
  });

  it('shows linked-only messaging when passkey login is unavailable', () => {
    sessionSubject.next(enabledSession);
    Object.defineProperty(authSession, 'passkeyLoginEnabled', {
      configurable: true,
      get: () => false,
    });

    expect(component.isPasskeyLinked()).toBeTrue();
    expect(component.isPasskeyLoginAvailable()).toBeFalse();
  });

  it('treats linked backend wallets as connected for the wallet CTA', () => {
    expect(component.hasLinkedWallets()).toBeFalse();

    sessionSubject.next(linkedWalletSession);

    expect(component.hasLinkedWallets()).toBeTrue();
  });

  it('shows mock swap volume beside a GitHub-style activity heatmap', () => {
    const example = component.activity.weeks
      .flatMap(week => week.days)
      .find(day => day.isoDate === PROFILE_ACTIVITY_EXAMPLE_DATE);

    expect(component.activityVolumeLabel()).toBe('$978.51');
    expect(component.activityFiatLabel()).toBe('≈ $978.66');
    expect(component.activityTodayLabel()).toBe('+$17.98 (1.87%)');
    expect(component.isActivityTodayUp()).toBeTrue();
    expect(component.activity.weeks.length).toBe(53);
    expect(component.activity.years).toEqual([2026, 2025, 2024]);
    expect(component.activity.selectedYear).toBe(2026);
    expect(component.activityMonth).toEqual({ year: 2026, month: 10 });
    expect(component.activityMonthTitle()).toBe('November 2026');
    expect(component.activity.months.map(month => month.label)).toContain(
      'Jan'
    );
    expect(component.activity.months.map(month => month.label)).toContain(
      'Dec'
    );
    expect(example).toBeDefined();
    if (!example) {
      fail('example heatmap day was missing');
      return;
    }

    expect(component.heatmapDayTooltip(example)).toBe(
      '5 swaps and 1 deposit on Apr 23, 2026'
    );
  });

  it('switches the activity heatmap to a past calendar year', () => {
    component.selectHeatmapYear(2025);

    const inRangeDays = component.activity.weeks
      .flatMap(week => week.days)
      .filter(day => day.inRange);

    expect(component.activity.selectedYear).toBe(2025);
    // Preserve November when jumping years.
    expect(component.activityMonth).toEqual({ year: 2025, month: 10 });
    expect(component.activityMonthName()).toBe('November');
    expect(inRangeDays[0].isoDate).toBe('2025-01-01');
    expect(inRangeDays[inRangeDays.length - 1].isoDate).toBe('2025-12-31');
  });

  it('marks month-start weeks for calendar-style gaps', () => {
    const monthStartIndexes = component.activity.months
      .map(month => month.weekIndex - 1)
      .filter(index => index > 0);

    expect(monthStartIndexes.length).toBeGreaterThan(0);
    expect(component.isHeatmapMonthStart(monthStartIndexes[0])).toBeTrue();
    expect(component.isHeatmapMonthStart(0)).toBeFalse();
    expect(component.monthLabelAtWeek(0)).toBe('Jan');
  });

  it('scrolls the desktop year carousel when more than three years exist', () => {
    expect(component.visibleHeatmapYears()).toEqual([2026, 2025, 2024]);
    expect(component.canScrollHeatmapYearsNewer()).toBeFalse();
    expect(component.canScrollHeatmapYearsOlder()).toBeFalse();

    component.activity = {
      ...component.activity,
      years: [2030, 2029, 2028, 2027, 2026, 2025],
      selectedYear: 2030,
    };
    component.heatmapYearWindowStart = 0;
    expect(component.visibleHeatmapYears()).toEqual([2030, 2029, 2028]);
    expect(component.canScrollHeatmapYearsOlder()).toBeTrue();

    component.scrollHeatmapYears(1);
    expect(component.visibleHeatmapYears()).toEqual([2029, 2028, 2027]);
    expect(component.canScrollHeatmapYearsNewer()).toBeTrue();

    component.scrollHeatmapYears(1);
    component.scrollHeatmapYears(1);
    expect(component.visibleHeatmapYears()).toEqual([2027, 2026, 2025]);
    expect(component.canScrollHeatmapYearsOlder()).toBeFalse();
  });

  it('navigates the mobile month heatmap without crossing data bounds', () => {
    expect(component.canGoNextActivityMonth()).toBeFalse();
    component.shiftActivityMonth(1);
    expect(component.activityMonth).toEqual({ year: 2026, month: 10 });

    component.shiftActivityMonth(-1);
    expect(component.activityMonth).toEqual({ year: 2026, month: 9 });
    expect(component.activityMonthTitle()).toBe('October 2026');

    const octoberDays = component.monthWeeks
      .flatMap(week => week.days)
      .filter(day => day.inRange);
    expect(octoberDays[0].isoDate).toBe('2026-10-01');
    expect(octoberDays[octoberDays.length - 1].isoDate).toBe('2026-10-31');

    component.selectHeatmapYear(2024);
    expect(component.activityMonth).toEqual({ year: 2024, month: 9 });
    expect(component.canGoPrevActivityMonth()).toBeTrue();

    // October 2025 → November → December, then cross into January 2026.
    component.selectHeatmapYear(2025);
    expect(component.activityMonth).toEqual({ year: 2025, month: 9 });
    component.shiftActivityMonth(1);
    component.shiftActivityMonth(1);
    expect(component.activityMonth).toEqual({ year: 2025, month: 11 });
    component.shiftActivityMonth(1);
    expect(component.activityMonth).toEqual({ year: 2026, month: 0 });
    component.shiftActivityMonth(-1);
    expect(component.activityMonth).toEqual({ year: 2025, month: 11 });

    // December is past the latest month in 2026 — clamp when jumping years.
    component.selectHeatmapYear(2026);
    expect(component.activityMonth).toEqual({ year: 2026, month: 10 });
    expect(component.canGoNextActivityMonth()).toBeFalse();
  });

  it('selects a month day to show volume and swap count', () => {
    component.selectHeatmapYear(2026);
    component.shiftActivityMonth(-7); // April 2026
    expect(component.activityMonthTitle()).toBe('April 2026');

    const example = component.monthWeeks
      .flatMap(week => week.days)
      .find(day => day.isoDate === PROFILE_ACTIVITY_EXAMPLE_DATE);
    expect(example).toBeDefined();
    if (!example) {
      fail('example month day was missing');
      return;
    }

    component.selectActivityDay(example);
    expect(component.selectedActivityDay?.isoDate).toBe(
      PROFILE_ACTIVITY_EXAMPLE_DATE
    );
    expect(component.heatmapDayDetail(example)).toBe(
      'Apr 23, 2026 · $72.85 · 5 swaps'
    );
  });

  it('routes Analyze AI to the portfolio page', async () => {
    await component.openAnalyzeAi();
    expect(localizedRouting.path).toHaveBeenCalledWith('/portfolio');
    expect(router.navigateByUrl).toHaveBeenCalledWith('/en/portfolio');
  });

  it('keeps a visible address suffix for long wallet ids', () => {
    expect(component.addressDisplayParts('0x1234567890abcdef')).toEqual({
      prefix: '0x1234',
      suffix: 'cdef',
    });
    expect(component.shortAddress('0x1234567890abcdef')).toBe('0x1234...cdef');
    expect(component.addressDisplayParts('alice.near')).toBeNull();
    expect(component.shortAddress('alice.near')).toBe('alice.near');
  });

  it('does not claim a zero portfolio before a wallet is selected', () => {
    expect(component.usdBalanceLabel()).toBe('Select a wallet');
    expect(component.usdChangeLabel()).toBe('+$0.00');
    expect(component.usdChangePercentLabel()).toBe('0.00%');
    expect(component.walletPillLabel()).toBe('No wallet');
    expect(component.showWalletSetupActions()).toBeTrue();
  });

  it('renders the BFF portfolio total in the balance hero', async () => {
    component.activeAccount = 'alice.near';
    component.activeNetwork = 'near:mainnet';
    portfolioApi.loadPortfolio.and.resolveTo({
      asOf: '2026-08-19T12:00:00Z',
      valuationCurrency: 'USD',
      totalValue: '125.5',
      unpricedPositionCount: 0,
      positions: [
        {
          walletRef: 'wallet-ref',
          chain: 'near:mainnet',
          assetId: 'near:native',
          symbol: 'NEAR',
          quantity: '50.125',
          priceUsd: '2.503740648379052369',
          valueUsd: '125.5',
          allocationPercent: '100',
          priceUpdatedAt: '2026-08-19T12:00:00Z',
          balanceUpdatedAt: '2026-08-19T12:00:00Z',
        },
      ],
    });

    await component.refreshPortfolio();

    expect(portfolioApi.loadPortfolio).toHaveBeenCalled();
    expect(component.usdBalanceLabel()).toBe('$125.50');
    expect(component.tokenBalanceLabel()).toBe('50.125 NEAR');
  });

  it('shows an unavailable state when portfolio valuation fails', async () => {
    component.activeAccount = 'alice.near';
    component.activeNetwork = 'near:mainnet';
    portfolioApi.loadPortfolio.and.rejectWith(new Error('RPC unavailable'));

    await component.refreshPortfolio();

    expect(component.portfolio).toBeNull();
    expect(component.usdBalanceLabel()).toBe('Unavailable');
  });

  it('formats priced balances compactly and sorts them ahead of zeros', () => {
    const near = {
      walletId: 'wallet-1',
      walletAddress: 'alice.near',
      chainType: 'near',
      network: 'near:mainnet',
      assetId: 'near:native',
      symbol: 'NEAR',
      balanceRaw: '2092885010462500000000000',
      balanceDecimal: '2.0928850104625',
      decimals: 24,
      source: 'bff',
      fetchedAt: '2026-08-19T12:00:00Z',
      expiresAt: '2026-08-19T12:30:00Z',
      stale: false,
    };
    const zero = {
      ...near,
      assetId: 'btc',
      symbol: 'BTC',
      balanceRaw: '0',
      balanceDecimal: '0',
    };
    const unpriced = {
      ...near,
      assetId: 'nep141:abg.near',
      symbol: 'ABG',
      balanceRaw: '1000000000000000000',
      balanceDecimal: '1',
      decimals: 18,
    };
    component.balances = [zero, unpriced, near];
    component.showZeroBalances = false;
    component.portfolioStatus = 'ready';
    component.portfolio = {
      asOf: '2026-08-19T12:00:00Z',
      valuationCurrency: 'USD',
      totalValue: '11.78',
      unpricedPositionCount: 1,
      positions: [
        {
          walletRef: 'alice.near',
          chain: 'near',
          assetId: 'near:native',
          symbol: 'NEAR',
          quantity: '2.0928850104625',
          priceUsd: '5.63',
          valueUsd: '11.784',
          allocationPercent: '100',
          priceUpdatedAt: '2026-08-19T12:00:00Z',
          balanceUpdatedAt: '2026-08-19T12:00:00Z',
        },
        {
          walletRef: 'alice.near',
          chain: 'near',
          assetId: 'nep141:abg.near',
          symbol: 'ABG',
          quantity: '1',
          priceUsd: null,
          valueUsd: null,
          allocationPercent: null,
          priceUpdatedAt: null,
          balanceUpdatedAt: '2026-08-19T12:00:00Z',
        },
      ],
    };

    expect(component.visibleBalances().map(row => row.symbol)).toEqual([
      'NEAR',
      'ABG',
    ]);
    expect(component.balanceAmount(near)).toBe('2.092885 NEAR');
    expect(component.balanceAmountTitle(near)).toBe('2.0928850104625 NEAR');
    expect(component.balanceUsdLabel(near)).toBe('$11.78');
    expect(component.balanceUsdLabel(unpriced)).toBe('Price unavailable');
    expect(component.balanceUsdLabel(zero)).toBe('$0.00');

    component.toggleShowZeroBalances();
    expect(component.visibleBalances().map(row => row.symbol)).toEqual([
      'NEAR',
      'ABG',
      'BTC',
    ]);
  });

  it('cancels the previous CountUp before starting a new balance animation', () => {
    const el = document.createElement('span');
    (
      component as unknown as {
        usdBalanceValue?: { nativeElement: HTMLElement };
      }
    ).usdBalanceValue = { nativeElement: el };

    (
      component as unknown as { animateBalanceTo: (value: number) => void }
    ).animateBalanceTo(10);
    const first = (
      component as unknown as {
        balanceCountUp: { onDestroy: () => void } | null;
      }
    ).balanceCountUp;
    expect(first).not.toBeNull();
    const destroy = spyOn(first!, 'onDestroy').and.callThrough();

    (
      component as unknown as { animateBalanceTo: (value: number) => void }
    ).animateBalanceTo(20);

    expect(destroy).toHaveBeenCalled();
    expect(
      (component as unknown as { balanceCountUp: object | null }).balanceCountUp
    ).not.toBe(first);
  });

  it('keeps Unavailable when portfolio fails during a balance animation', async () => {
    component.activeAccount = 'alice.near';
    component.activeNetwork = 'near:mainnet';
    const el = document.createElement('span');
    (
      component as unknown as {
        usdBalanceValue?: { nativeElement: HTMLElement };
      }
    ).usdBalanceValue = { nativeElement: el };
    (
      component as unknown as { animateBalanceTo: (value: number) => void }
    ).animateBalanceTo(125.5);
    expect(
      (component as unknown as { balanceCountUp: object | null }).balanceCountUp
    ).not.toBeNull();

    portfolioApi.loadPortfolio.and.rejectWith(new Error('RPC unavailable'));
    await component.refreshPortfolio();

    expect(el.textContent).toBe('Unavailable');
    expect(
      (component as unknown as { balanceCountUp: object | null }).balanceCountUp
    ).toBeNull();
  });

  it('cancels an active balance animation on destroy', () => {
    const el = document.createElement('span');
    (
      component as unknown as {
        usdBalanceValue?: { nativeElement: HTMLElement };
      }
    ).usdBalanceValue = { nativeElement: el };
    (
      component as unknown as { animateBalanceTo: (value: number) => void }
    ).animateBalanceTo(42);
    const active = (
      component as unknown as {
        balanceCountUp: { onDestroy: () => void } | null;
      }
    ).balanceCountUp;
    expect(active).not.toBeNull();
    const destroy = spyOn(active!, 'onDestroy').and.callThrough();

    component.ngOnDestroy();

    expect(destroy).toHaveBeenCalled();
    expect(
      (component as unknown as { balanceCountUp: object | null }).balanceCountUp
    ).toBeNull();
  });

  it('ignores a stale portfolio response after a newer request completes', async () => {
    component.activeAccount = 'alice.near';
    component.activeNetwork = 'near:mainnet';
    await Promise.resolve();
    let resolveFirst!: (
      value: Awaited<ReturnType<PortfolioApiService['loadPortfolio']>>
    ) => void;
    let resolveSecond!: (
      value: Awaited<ReturnType<PortfolioApiService['loadPortfolio']>>
    ) => void;
    const first = new Promise<
      Awaited<ReturnType<PortfolioApiService['loadPortfolio']>>
    >(resolve => {
      resolveFirst = resolve;
    });
    const second = new Promise<
      Awaited<ReturnType<PortfolioApiService['loadPortfolio']>>
    >(resolve => {
      resolveSecond = resolve;
    });
    portfolioApi.loadPortfolio.and.returnValues(first, second);

    const olderRequest = component.refreshPortfolio();
    component.activeAccount = 'bob.near';
    const newerRequest = component.refreshPortfolio();
    resolveSecond({
      asOf: null,
      valuationCurrency: 'USD',
      totalValue: '20',
      unpricedPositionCount: 0,
      positions: [],
    });
    await newerRequest;
    resolveFirst({
      asOf: null,
      valuationCurrency: 'USD',
      totalValue: '10',
      unpricedPositionCount: 0,
      positions: [],
    });
    await olderRequest;

    expect(component.usdBalanceLabel()).toBe('$20.00');
  });

  it('requests live mainnet valuation for a connected .tg account', async () => {
    component.activeAccount = 'alice.near';
    component.activeNetwork = 'near:mainnet';
    sessionSubject.next({
      ...disabledSession,
      wallets: [
        {
          ...externalWalletSession.wallets[0],
          address: 'alice.tg',
          chainType: 'near',
        },
      ],
    });
    await Promise.resolve();

    expect(portfolioApi.loadPortfolio).toHaveBeenCalledWith({
      walletAddress: 'alice.tg',
      network: 'near:mainnet',
    });
  });

  it('does not refetch portfolio for the same session and account', async () => {
    component.activeAccount = 'alice.near';
    component.activeNetwork = 'near:mainnet';
    await component.ensurePortfolioLoaded();
    const callsAfterInit = portfolioApi.loadPortfolio.calls.count();

    sessionSubject.next(disabledSession);
    accountSubject.next(undefined);
    await Promise.resolve();

    expect(portfolioApi.loadPortfolio.calls.count()).toBe(callsAfterInit);
  });

  it('reuses portfolio cache when a new session object arrives for the same user/account', async () => {
    component.activeAccount = 'alice.near';
    component.activeNetwork = 'near:mainnet';
    await Promise.resolve();
    const callsAfterInit = portfolioApi.loadPortfolio.calls.count();
    expect(callsAfterInit).toBe(0);

    sessionSubject.next({
      user: { ...disabledSession.user },
      wallets: [...disabledSession.wallets],
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(portfolioApi.loadPortfolio.calls.count()).toBe(callsAfterInit);
  });

  it('forces a portfolio reload only from an explicit balances refresh', async () => {
    component.activeAccount = 'alice.near';
    component.activeNetwork = 'near:mainnet';
    await Promise.resolve();
    const callsAfterInit = portfolioApi.loadPortfolio.calls.count();

    await component.refreshBalances();

    expect(portfolioApi.loadPortfolio.calls.count()).toBe(callsAfterInit + 1);
  });

  it('refetches portfolio after a completed swap', async () => {
    component.activeAccount = 'alice.near';
    component.activeNetwork = 'near:mainnet';
    await Promise.resolve();
    const callsAfterInit = portfolioApi.loadPortfolio.calls.count();

    settlementSubject.next({
      traceId: 'trace-1',
      status: 'SUCCESS',
    });
    await Promise.resolve();

    expect(portfolioApi.loadPortfolio.calls.count()).toBe(callsAfterInit + 1);
  });

  it('labels an embedded linked wallet for onboarding', () => {
    sessionSubject.next(linkedWalletSession);

    expect(component.walletPillLabel()).toBe('CraftScript wallet');
    expect(component.showWalletSetupActions()).toBeFalse();
  });

  it('generates an embedded wallet from onboarding', async () => {
    authSession.ensureEmbeddedWallet.and.resolveTo();
    authSession.reloadWallets.and.resolveTo(linkedWalletSession.wallets);

    await component.generateWallet();

    expect(authSession.ensureEmbeddedWallet).toHaveBeenCalledTimes(1);
    expect(authSession.reloadWallets).toHaveBeenCalledTimes(1);
    expect(component.walletMessage).toBe('Wallet generated');
  });

  it('counts remaining onboarding steps and progress from wallet and passkey state', () => {
    expect(component.completedSwapCount()).toBe(
      component.activity.completedSwapCount
    );
    expect(component.onboardingRemainingCount()).toBe(2);
    expect(component.onboardingProgressPercent()).toBe(33);
    expect(component.nextOnboardingCta()).toBe('Set up wallet');
    expect(component.nextOnboardingTitle()).toBe('Connect or generate wallet');
    expect(component.showOnboardingGenerateWallet()).toBeTrue();

    sessionSubject.next(enabledSession);

    expect(component.onboardingRemainingCount()).toBe(1);
    expect(component.onboardingProgressPercent()).toBe(67);
    expect(component.nextOnboardingCta()).toBe('Set up wallet');

    sessionSubject.next(linkedWalletSession);

    expect(component.onboardingRemainingCount()).toBe(0);
    expect(component.onboardingProgressPercent()).toBe(100);
    expect(component.isOnboardingComplete()).toBeTrue();
    expect(component.showOnboardingDetailsContent()).toBeFalse();
    expect(component.onboardingDetailsOpen).toBeFalse();
    expect(component.nextOnboardingCta()).toBe('Go to Exchange');
    expect(component.showOnboardingGenerateWallet()).toBeFalse();
    expect(component.onboardingRemainingLabel()).toBe('All steps complete');
    expect(
      component.onboardingSteps().find(step => step.id === 'swaps')?.hint
    ).toBe('5/5 swaps completed');

    component.toggleOnboardingDetails();
    expect(component.onboardingDetailsOpen).toBeTrue();
    expect(component.showOnboardingDetailsContent()).toBeTrue();

    component.toggleOnboardingDetails();
    expect(component.onboardingDetailsOpen).toBeFalse();
    expect(component.showOnboardingDetailsContent()).toBeFalse();
  });

  it('keeps Send Funds unavailable and opens Add Funds host dialog', async () => {
    expect(component.profile.fundTransfersAvailable).toBeFalse();
    expect(component.profile.addFundsAvailable).toBeTrue();

    await component.openSendFunds();
    expect(walletGatewayBridge.syncConnectedWallet).not.toHaveBeenCalled();
    expect(walletsService.requestOpen).not.toHaveBeenCalled();

    await component.openAddFunds();
    expect(walletGatewayBridge.syncConnectedWallet).not.toHaveBeenCalled();
    expect(walletsService.requestOpen).not.toHaveBeenCalled();
    expect(component.profile.addFundsOpen).toBeTrue();
    expect(component.profile.addFundsTokens.length).toBe(1);
    expect(component.profile.addFundsLoading).toBeFalse();
    expect(component.profile.addFundsError).toBe('');

    component.closeAddFunds();
    expect(component.profile.addFundsOpen).toBeFalse();

    await component.openExchange();
    expect(localizedRouting.path).toHaveBeenCalledWith('/');
    expect(router.navigateByUrl).toHaveBeenCalledWith('/en');
  });

  it('clears pending deposit results when the active wallet changes', async () => {
    sessionSubject.next(linkedWalletSession);
    await component.openAddFunds();
    const token = {
      ...component.profile.addFundsTokens[0],
      sourceNetwork: 'eip155:8453',
    };
    let complete:
      | ((value: {
          assetId: string;
          address: string;
          amount: string;
          minimumReceived: string;
          expiresAt: string;
        }) => void)
      | undefined;
    deposits.create.and.returnValue(
      new Promise(resolve => (complete = resolve))
    );
    const pending = component.profile.requestDeposit({ token, amount: '1' });
    expect(deposits.create).toHaveBeenCalledWith(
      linkedWalletSession.wallets[0].id,
      token.assetId,
      token.sourceNetwork,
      linkedWalletSession.wallets[0].address,
      '1'
    );
    sessionSubject.next(externalWalletSession);
    complete?.({
      assetId: token.assetId,
      address: 'deposit-address',
      amount: '1',
      minimumReceived: '0.9',
      expiresAt: '2099-01-01T00:00:00Z',
    });
    await pending;
    expect(component.profile.depositInstructions).toBeNull();
    expect(component.profile.addFundsOpen).toBeFalse();
    expect(component.profile.depositLoading).toBeFalse();
    expect(telemetry.track).not.toHaveBeenCalled();
  });

  it('ignores a pending deposit rejection after sign-out', async () => {
    sessionSubject.next(linkedWalletSession);
    await component.openAddFunds();
    const token = {
      ...component.profile.addFundsTokens[0],
      sourceNetwork: 'eip155:8453',
    };
    let rejectDeposit: (reason: Error) => void = () => undefined;
    deposits.create.and.returnValue(
      new Promise((_, reject) => (rejectDeposit = reject))
    );

    const pending = component.profile.requestDeposit({ token, amount: '1' });
    sessionSubject.next(null);
    rejectDeposit(new Error('provider unavailable'));
    await pending;

    expect(component.profile.depositError).toBe('');
    expect(component.profile.depositLoading).toBeFalse();
    expect(telemetry.track).not.toHaveBeenCalled();
  });

  it('shows provider rejection without a fallback address', async () => {
    sessionSubject.next(linkedWalletSession);
    await component.openAddFunds();
    deposits.create.and.rejectWith(new Error('unavailable'));
    await component.profile.requestDeposit({
      amount: '1',
      token: {
        ...component.profile.addFundsTokens[0],
        sourceNetwork: 'eip155:8453',
      },
    });
    expect(component.profile.depositInstructions).toBeNull();
    expect(component.profile.depositError).toContain('unavailable');
    expect(component.profile.depositLoading).toBeFalse();
    expect(telemetry.track).toHaveBeenCalledOnceWith(
      'deposit.started',
      'failed',
      {
        network: 'eip155:8453',
        error_category: 'unavailable',
      }
    );
  });

  it('opens the wallet modal for the next wallet onboarding step', async () => {
    await component.runOnboardingStep();

    expect(walletGatewayBridge.syncConnectedWallet).toHaveBeenCalledTimes(1);
    expect(walletsService.requestOpen).toHaveBeenCalledTimes(1);
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });

  it('enables passkey from the security onboarding step', async () => {
    sessionSubject.next(linkedWalletSession);
    component.session = {
      ...linkedWalletSession,
      user: { ...linkedWalletSession.user, passkeyEnabled: false },
    };

    const securityStep = component
      .onboardingSteps()
      .find(step => step.id === 'security');

    expect(securityStep).toBeDefined();
    if (!securityStep) {
      fail('security onboarding step was missing');
      return;
    }

    await component.runOnboardingStep(securityStep);

    expect(authSession.enablePasskey).toHaveBeenCalledTimes(1);
  });

  it('routes swap onboarding to Exchange', async () => {
    sessionSubject.next(linkedWalletSession);

    await component.runOnboardingStep();

    expect(localizedRouting.path).toHaveBeenCalledWith('/');
    expect(router.navigateByUrl).toHaveBeenCalledOnceWith('/en');
  });

  it('syncs the connected wallet then opens the wallets MFE', async () => {
    await component.openWalletModal();

    expect(walletGatewayBridge.syncConnectedWallet).toHaveBeenCalledTimes(1);
    expect(walletsService.requestOpen).toHaveBeenCalledTimes(1);
  });

  it('still opens the wallets MFE when sync fails', async () => {
    walletGatewayBridge.syncConnectedWallet.and.rejectWith(
      new Error('gateway unavailable')
    );

    await component.openWalletModal();

    expect(walletsService.requestOpen).toHaveBeenCalledTimes(1);
  });

  it('disconnects through the wallet gateway and remembers the last wallet', async () => {
    accountSubject.next({
      account: linkedWalletSession.wallets[0].address,
      chainId: 1,
    });
    sessionSubject.next(linkedWalletSession);

    await component.disconnectWallet();

    expect(walletsService.rememberConnectedWallet).toHaveBeenCalled();
    expect(walletGatewayBridge.disconnectWallet).toHaveBeenCalledTimes(1);
    expect(walletsService.setAccount).toHaveBeenCalledOnceWith(undefined);
    expect(walletsService.requestClose).toHaveBeenCalledTimes(1);
    expect(component.walletMessage).toBe('Wallet disconnected');
  });

  it('keeps browser history for the orphan reconnect strip when no wallets are linked', () => {
    lastConnectedSubject.next({
      account: linkedWalletSession.wallets[0].address,
      chainId: null,
      walletType: 'embedded',
      source: 'privy',
      connectorId: 'privy',
      userId: 'account-1',
    });

    expect(component.showLastConnectedSection()).toBeTrue();
    expect(component.showEmptyConnectSection()).toBeFalse();
    expect(
      component.canRemoveLinkedWallet(linkedWalletSession.wallets[0])
    ).toBeFalse();
  });

  it('reconnects linked wallets inline instead of the last-connected strip', () => {
    sessionSubject.next(linkedWalletSession);
    lastConnectedSubject.next({
      account: linkedWalletSession.wallets[0].address,
      chainId: null,
      walletType: 'embedded',
      source: 'privy',
      connectorId: 'privy',
    });

    expect(component.showLastConnectedSection()).toBeFalse();
    expect(component.showConnectedConnectAnother()).toBeTrue();
    expect(
      component.canReconnectPrimaryWallet(linkedWalletSession.wallets[0])
    ).toBeTrue();
    expect(
      component.showPrimaryReconnectHint(linkedWalletSession.wallets[0])
    ).toBeTrue();
  });

  it('hides inline reconnect while the live wallet session is restoring', () => {
    sessionSubject.next(linkedWalletSession);
    lastConnectedSubject.next({
      account: linkedWalletSession.wallets[0].address,
      chainId: null,
      walletType: 'embedded',
      source: 'privy',
      connectorId: 'privy',
    });
    component.walletRestoring = true;

    expect(component.isLiveConnected()).toBeFalse();
    expect(component.showLastConnectedSection()).toBeFalse();
    expect(component.showConnectedConnectAnother()).toBeTrue();
    expect(
      component.canReconnectPrimaryWallet(linkedWalletSession.wallets[0])
    ).toBeFalse();
  });

  it('hides inline reconnect while a replacement wallet connect is in flight', () => {
    sessionSubject.next(linkedWalletSession);
    lastConnectedSubject.next({
      account: linkedWalletSession.wallets[0].address,
      chainId: null,
      walletType: 'embedded',
      source: 'privy',
      connectorId: 'privy',
    });
    component.walletConnecting = true;

    expect(component.showLastConnectedSection()).toBeFalse();
    expect(
      component.canReconnectPrimaryWallet(linkedWalletSession.wallets[0])
    ).toBeFalse();
  });

  it('omits provider details from last connected copy', () => {
    sessionSubject.next(linkedWalletSession);
    lastConnectedSubject.next({
      account: linkedWalletSession.wallets[0].address,
      chainId: null,
      walletType: 'embedded',
      source: 'privy',
      connectorId: 'privy',
    });

    const meta = component.lastConnectedMeta(
      component.resolveLastConnectedWallet()!
    );

    expect(meta).toBe('Ethereum • Embedded');
  });

  it('resolves chain logos for linked wallets', () => {
    expect(component.walletChainIcon('ethereum')).toContain('1027.png');
    expect(component.walletChainIcon('near')).toContain('6535.png');
    expect(component.walletChainIcon('ton')).toContain('11419.png');
    expect(component.walletChainIcon('unknown')).toBe('');

    sessionSubject.next(linkedWalletSession);
    lastConnectedSubject.next({
      account: linkedWalletSession.wallets[0].address,
      chainId: null,
      walletType: 'embedded',
      source: 'privy',
      connectorId: 'privy',
    });

    expect(
      component.lastConnectedChainIcon(component.resolveLastConnectedWallet()!)
    ).toContain('1027.png');
  });

  it('shows reconnect and allows removal for external wallets', () => {
    sessionSubject.next(externalWalletSession);
    lastConnectedSubject.next({
      account: externalWalletSession.wallets[0].address,
      chainId: null,
      walletType: 'external',
      source: 'metamask',
      connectorId: 'metamask',
    });

    expect(component.showLastConnectedSection()).toBeFalse();
    expect(
      component.canReconnectPrimaryWallet(externalWalletSession.wallets[0])
    ).toBeTrue();
    expect(
      component.isEmbeddedWallet(component.resolveLastConnectedWallet())
    ).toBeFalse();
    expect(
      component.canRemoveLinkedWallet(externalWalletSession.wallets[0])
    ).toBeTrue();
  });

  it('keeps the last-connected strip only when no wallets are linked', () => {
    sessionSubject.next({ ...linkedWalletSession, wallets: [] });
    lastConnectedSubject.next({
      account: '0xdifferent0000000000000000000000000000001',
      chainId: null,
      walletType: 'external',
      source: 'metamask',
      connectorId: 'metamask',
      userId: 'account-1',
    });

    expect(component.showLastConnectedSection()).toBeTrue();
    expect(component.showConnectedConnectAnother()).toBeFalse();
  });

  it('reconnects by syncing without opening the wallets MFE', async () => {
    activeWallet.state.connected = true;
    await component.reconnectWallet();

    expect(walletGatewayBridge.syncConnectedWallet).toHaveBeenCalledTimes(1);
    expect(walletsService.setAccount).toHaveBeenCalled();
    expect(walletsService.rememberConnectedWallet).toHaveBeenCalled();
    expect(walletsService.requestOpen).not.toHaveBeenCalled();
    expect(component.walletMessage).toBe('Wallet reconnected');
  });

  it('opens the wallets MFE when reconnect sync returns no account', async () => {
    walletGatewayBridge.syncConnectedWallet.and.resolveTo({
      status: 'disconnected',
      account: null,
      chainId: null,
      isVerified: false,
      safetyStatus: null,
      isBypassed: false,
      executionState: 'operating.idle',
    });

    await component.reconnectWallet();

    expect(walletsService.setAccount).not.toHaveBeenCalled();
    expect(walletsService.requestOpen).toHaveBeenCalledTimes(1);
  });

  it('opens the wallets MFE and sets an error when reconnect sync fails', async () => {
    walletGatewayBridge.syncConnectedWallet.and.rejectWith(
      new Error('gateway unavailable')
    );

    await component.reconnectWallet();

    expect(component.error).toBe('gateway unavailable');
    expect(walletsService.requestOpen).toHaveBeenCalledTimes(1);
  });

  it('opens the wallets MFE without sync when connecting another wallet', () => {
    component.connectAnotherWallet();

    expect(walletGatewayBridge.syncConnectedWallet).not.toHaveBeenCalled();
    expect(walletsService.requestOpen).toHaveBeenCalledOnceWith('connect');
  });

  it('shows Connect another on the wallets header while live-connected', () => {
    expect(component.showConnectedConnectAnother()).toBeFalse();

    accountSubject.next({
      account: linkedWalletSession.wallets[0].address,
      chainId: 1,
    });
    sessionSubject.next(linkedWalletSession);

    expect(component.isLiveConnected()).toBeTrue();
    expect(component.showConnectedConnectAnother()).toBeTrue();
    expect(component.showLastConnectedSection()).toBeFalse();

    component.connectAnotherWallet();
    expect(walletsService.requestOpen).toHaveBeenCalledOnceWith('connect');
  });

  it('keeps Connect another in the header when linked wallets are disconnected', () => {
    sessionSubject.next(linkedWalletSession);
    lastConnectedSubject.next({
      account: linkedWalletSession.wallets[0].address,
      chainId: 1,
      walletType: 'embedded',
    });

    expect(component.isLiveConnected()).toBeFalse();
    expect(component.showLastConnectedSection()).toBeFalse();
    expect(component.showConnectedConnectAnother()).toBeTrue();
    expect(
      component.walletPrimaryStatus(linkedWalletSession.wallets[0])
    ).toEqual({
      label: 'Active · Disconnected',
      active: 'Active',
      detail: 'Disconnected',
      detailTone: 'neutral',
    });
  });

  it('blocks competing wallet mutations until activation finishes', async () => {
    let finish: ((wallet: BackendWallet) => void) | undefined;
    authSession.setPrimaryWallet.and.returnValue(
      new Promise(resolve => {
        finish = resolve;
      })
    );
    const wallet = { ...externalWalletSession.wallets[0], isPrimary: false };
    const pending = component.setPrimaryWallet(wallet);
    await component.setPrimaryWallet({ ...wallet, id: 'other' });
    await component.deleteWallet(wallet);
    expect(authSession.setPrimaryWallet).toHaveBeenCalledTimes(1);
    expect(authSession.deleteWallet).not.toHaveBeenCalled();
    finish?.(wallet);
    await pending;
    expect(component.busyWalletId).toBe('');
  });

  it('blocks removing embedded wallets', async () => {
    sessionSubject.next(linkedWalletSession);

    await component.deleteWallet(linkedWalletSession.wallets[0]);

    expect(authSession.deleteWallet).not.toHaveBeenCalled();
    expect(component.error).toContain('cannot be removed');
  });

  it('resolves the backend primary wallet without rewriting browser history', () => {
    sessionSubject.next(linkedWalletSession);
    expect(walletsService.rememberConnectedWallet).not.toHaveBeenCalled();
    expect(component.resolveLastConnectedWallet()?.account).toBe(
      linkedWalletSession.wallets[0].address,
      '1'
    );
    expect(component.showLastConnectedSection()).toBeFalse();
    expect(
      component.canReconnectPrimaryWallet(linkedWalletSession.wallets[0])
    ).toBeTrue();
  });

  it('prefers the orphan reconnect strip over empty connect when browser history exists', () => {
    expect(component.showEmptyConnectSection()).toBeTrue();

    lastConnectedSubject.next({
      account: linkedWalletSession.wallets[0].address,
      chainId: null,
      walletType: 'embedded',
      userId: 'account-1',
    });

    expect(component.showLastConnectedSection()).toBeTrue();
    expect(component.showEmptyConnectSection()).toBeFalse();
  });

  it('hides the orphan reconnect strip when remembered wallet belongs to another user', () => {
    lastConnectedSubject.next({
      account: linkedWalletSession.wallets[0].address,
      chainId: null,
      walletType: 'embedded',
      source: 'privy',
      connectorId: 'privy',
      userId: 'account-other',
    });

    expect(component.showLastConnectedSection()).toBeFalse();
    expect(component.showEmptyConnectSection()).toBeTrue();
  });

  it('treats a live account as connected', () => {
    expect(component.isLiveConnected()).toBeFalse();

    accountSubject.next({
      account: linkedWalletSession.wallets[0].address,
      chainId: 1,
    });

    expect(component.isLiveConnected()).toBeTrue();
    expect(component.showLastConnectedSection()).toBeFalse();
  });

  it('formats wallet list meta and primary status labels', () => {
    const primary = linkedWalletSession.wallets[0];
    const secondary: BackendWallet = {
      ...primary,
      id: 'wallet-2',
      address: '0xabc',
      isPrimary: false,
      walletType: 'embedded',
    };

    expect(component.walletListMeta(primary)).toContain('Embedded');
    expect(component.walletListMeta(secondary)).toContain('Linked');
    expect(component.walletPrimaryStatusLabel(primary)).toBe(
      'Active · Disconnected'
    );

    accountSubject.next({
      account: primary.address,
      chainId: 1,
    });
    component.activeWalletId = primary.id;

    expect(component.walletPrimaryStatusLabel(primary)).toBe(
      'Active · Connected'
    );
    expect(component.walletPrimaryStatusLabel(secondary)).toBe('');
  });

  it('scopes disconnect to the live session and remove to external wallets', () => {
    const primary = linkedWalletSession.wallets[0];
    const external: BackendWallet = {
      ...primary,
      id: 'wallet-ext',
      address: 'mariia.near',
      walletType: 'external',
      isPrimary: false,
    };

    expect(component.canDisconnectWallet(primary)).toBeFalse();
    expect(component.canRemoveLinkedWallet(primary)).toBeFalse();
    expect(component.canDisconnectWallet(external)).toBeFalse();
    expect(component.canRemoveLinkedWallet(external)).toBeTrue();

    accountSubject.next({
      account: primary.address,
      chainId: 1,
    });

    expect(component.canDisconnectWallet(primary)).toBeTrue();
    expect(component.canDisconnectWallet(external)).toBeFalse();
    expect(component.canRemoveLinkedWallet(external)).toBeTrue();
  });

  it('copies the wallet address to the clipboard', async () => {
    const writeText = jasmine.createSpy('writeText').and.resolveTo(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    await component.copyWalletAddress(linkedWalletSession.wallets[0]);

    expect(writeText).toHaveBeenCalledOnceWith(
      linkedWalletSession.wallets[0].address
    );
    expect(component.walletMessage).toBe('Address copied');
    expect(component.copiedWalletId).toBe(linkedWalletSession.wallets[0].id);
  });
});
