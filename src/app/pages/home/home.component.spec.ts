import { LinkedWalletBalancesFacade } from '@domains/wallet/application/linked-wallet-balances.facade';
import { nearNetworkForAddress } from '@shared/utils/network.utils';
import {
  ActiveWalletFacade,
  type ActiveWalletState,
} from '@domains/wallet/application/active-wallet.facade';
import { ConnectedWalletBalancesFacade } from '@domains/wallet/application/connected-wallet-balances.facade';
import { Injectable, CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  HttpClientTestingModule,
  HttpTestingController,
} from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormsModule } from '@angular/forms';
import {
  BehaviorSubject,
  Subject,
  map,
  of,
  combineLatest,
  switchMap,
  shareReplay,
  throwError,
} from 'rxjs';
import { SwapFlowFacade } from '@domains/exchange/application/swap-flow.facade';
import {
  SwapFlowError,
  SwapFlowState,
  SwapQuotePreview,
} from '@domains/exchange/models/swap.models';
import { WalletAccount } from '@domains/wallet/models/wallet.models';
import { ExchangeToken } from '@shared/models/exchange-token.model';
import {
  WalletsService,
  type WalletDrawerMode,
} from '@shared/mfe/wallets/wallets.service';
import { WalletGatewayBridgeService } from '@shared/mfe/wallets/wallet-gateway.bridge.service';
import { RecipientAddressPanelComponent } from '@shared/components/recipient-address-panel/recipient-address-panel.component';
import { ExchangeAssetsService } from '@shared/services/exchange-assets.service';
import { MarketSnapshotsService } from '@shared/services/market-snapshots.service';
import {
  WalletBalance,
  WalletBalancesService,
} from '@shared/services/wallet-balances.service';
import { environment } from '../../../environments/environment';
import { SwapExecutableQuoteCoordinator } from '@domains/exchange/application/swap-executable-quote.coordinator';
import { HomeComponent } from './home.component';

class WalletsServiceStub {
  public swapSettled = new Subject<{
    traceId: string;
    status: 'SUCCESS' | 'REFUNDED' | 'FAILED' | 'INCOMPLETE_DEPOSIT';
  }>();
  public account = new BehaviorSubject<WalletAccount | undefined>(undefined);
  public drawerMode = new BehaviorSubject<WalletDrawerMode>('wallet');
  public swapSubmitted = new BehaviorSubject<
    { traceId: string; intentHash: string } | undefined
  >(undefined);
  public swapPreviewRefreshRequested = new BehaviorSubject<string | undefined>(
    undefined
  );
  public swapReviewBackRequested = new Subject<string>();
  public swapPrepareFailed = new Subject<{
    traceId: string;
    error: SwapFlowError;
  }>();
  public requestOpen = jasmine.createSpy('requestOpen');
  public requestClose = jasmine.createSpy('requestClose');
}

class SwapFlowFacadeStub {
  private readonly stateSubject = new BehaviorSubject<SwapFlowState>('idle');
  private readonly quotePreviewSubject = new BehaviorSubject<
    SwapQuotePreview | undefined
  >(undefined);
  private readonly errorSubject = new BehaviorSubject<
    SwapFlowError | undefined
  >(undefined);
  private readonly intentHashSubject = new BehaviorSubject<string | undefined>(
    undefined
  );

  public readonly state$ = this.stateSubject.asObservable();
  public readonly quotePreview$ = this.quotePreviewSubject.asObservable();
  public readonly error$ = this.errorSubject.asObservable();
  public readonly intentHash$ = this.intentHashSubject.asObservable();
  public readonly quotePreview: SwapQuotePreview | undefined = undefined;

  public watchQuotePreview = jasmine.createSpy('watchQuotePreview');

  public refreshQuotePreview = jasmine.createSpy('refreshQuotePreview');

  public emitState(state: SwapFlowState): void {
    this.stateSubject.next(state);
  }

  public emitError(error: SwapFlowError): void {
    this.quotePreviewSubject.next(undefined);
    this.errorSubject.next(error);
    this.stateSubject.next('idle');
  }

  public emitQuote(preview: SwapQuotePreview): void {
    this.quotePreviewSubject.next(preview);
    this.settleQuote();
  }

  public emitPendingPreview(preview?: SwapQuotePreview): void {
    this.stateSubject.next('requestingQuote');
    this.quotePreviewSubject.next(preview);
  }

  public settleQuote(): void {
    this.stateSubject.next('idle');
  }

  public reset(): void {
    this.quotePreviewSubject.next(undefined);
    this.errorSubject.next(undefined);
    this.intentHashSubject.next(undefined);
    this.stateSubject.next('idle');
  }
}

const assetPriceUpdates = new Subject<ExchangeToken[]>();

class ExchangeAssetsServiceStub {
  public watchPrices() {
    return assetPriceUpdates.asObservable();
  }
  public tokens: ExchangeToken[] = [];

  public loadAssets() {
    return of(this.tokens);
  }
}

class SwapExecutableQuoteCoordinatorStub {
  public getPolicy = jasmine.createSpy('getPolicy').and.returnValue(of(1000));
  public getSpendable = jasmine
    .createSpy('getSpendable')
    .and.returnValue(of('1200000000000000000000000'));
  public lastCancel = jasmine.createSpy('cancelExecutableQuote');
  public start = jasmine.createSpy('start').and.callFake(() => {
    this.lastCancel = jasmine.createSpy('cancelExecutableQuote');
    return { cancel: this.lastCancel };
  });
}

class MarketSnapshotsServiceStub {
  public load = jasmine.createSpy('load').and.returnValue(of([]));
}

class WalletBalancesServiceStub {
  public balances: WalletBalance[] = [];
  public balancesSubject?: Subject<WalletBalance[]>;
  public calls: Array<{
    walletAddress?: string;
    network?: string;
    assetId?: string;
    assetIds?: string[];
  }> = [];

  public loadBalances(params?: {
    walletAddress?: string;
    network?: string;
    assetId?: string;
    assetIds?: string[];
  }) {
    this.calls.push(params ?? {});
    return this.balancesSubject ?? of(this.balances);
  }

  public loadBalancesWithMeta(params?: {
    walletAddress?: string;
    network?: string;
    assetId?: string;
    assetIds?: string[];
  }) {
    this.calls.push(params ?? {});
    if (this.balancesSubject) {
      return this.balancesSubject.pipe(
        map(balances => ({ balances, partial: false }))
      );
    }
    return of({ balances: this.balances, partial: false });
  }
}

@Injectable()
class ActiveWalletStub {
  private refresh = new BehaviorSubject(0);
  readonly state$ = this.wallets.account.pipe(
    map(account => {
      const state: ActiveWalletState = {
        userId: 'user',
        sessionId: 'session',
        connected: Boolean(account),
        canRequestSwap: Boolean(account),
        presence: account ? 'authenticated' : 'guest',
        reason: account ? '' : 'Connect wallet',
        wallet: account
          ? {
              id: account.account,
              address: account.account,
              chainType:
                account.identity?.chainType ??
                (account.account.startsWith('0x') ? 'ethereum' : 'near'),
              walletType: 'external',
              providerWalletId: '',
              isPrimary: true,
            }
          : undefined,
        snapshot: account
          ? {
              status: 'connected',
              account: account.account,
              chainId: account.chainId,
              isVerified: true,
              safetyStatus: 'safe',
              isBypassed: false,
              executionState: 'operating.idle',
            }
          : undefined,
        network: account
          ? account.identity?.chainType === 'ton'
            ? 'ton:mainnet'
            : account.account.startsWith('0x')
              ? `eip155:${account.chainId}`
              : nearNetworkForAddress(account.account)
          : undefined,
      };
      return state;
    })
  );
  readonly balances$ = combineLatest([this.state$, this.refresh]).pipe(
    switchMap(([state]) =>
      state.wallet && state.network
        ? this.balances.load({
            account: state.wallet.address,
            network: state.network,
          })
        : of({ status: 'idle', rows: [] })
    ),
    shareReplay({ bufferSize: 1, refCount: true })
  );
  constructor(
    private wallets: WalletsService,
    private balances: ConnectedWalletBalancesFacade
  ) {
    this.wallets.swapSettled.subscribe(() => this.refreshBalances());
  }
  async selectFundingWallet(): Promise<void> {}
  cancelFundingSelection(): void {}
  revalidateBalances() {}
  refreshBalances() {
    this.refresh.next(this.refresh.value + 1);
  }
  requestVerification() {}
  requestConnection() {
    this.wallets.requestOpen();
  }
}

describe('HomeComponent market overview', () => {
  let component: HomeComponent;
  let fixture: ComponentFixture<HomeComponent>;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [CommonModule, FormsModule, HttpClientTestingModule],
      declarations: [HomeComponent, RecipientAddressPanelComponent],
      providers: [
        {
          provide: LinkedWalletBalancesFacade,
          useValue: {
            state$: of({ holdings: [], loading: false, incomplete: false }),
            refresh: () => undefined,
            close: () => undefined,
          },
        },
        { provide: ActiveWalletFacade, useClass: ActiveWalletStub },
        { provide: WalletsService, useClass: WalletsServiceStub },
        { provide: SwapFlowFacade, useClass: SwapFlowFacadeStub },
        { provide: WalletsServiceStub, useExisting: WalletsService },
        {
          provide: SwapExecutableQuoteCoordinatorStub,
          useExisting: SwapExecutableQuoteCoordinator,
        },
        { provide: SwapFlowFacadeStub, useExisting: SwapFlowFacade },
        { provide: ExchangeAssetsService, useClass: ExchangeAssetsServiceStub },
        {
          provide: ExchangeAssetsServiceStub,
          useExisting: ExchangeAssetsService,
        },
        {
          provide: MarketSnapshotsService,
          useClass: MarketSnapshotsServiceStub,
        },
        { provide: WalletBalancesService, useClass: WalletBalancesServiceStub },
        {
          provide: WalletBalancesServiceStub,
          useExisting: WalletBalancesService,
        },
        {
          provide: SwapExecutableQuoteCoordinator,
          useClass: SwapExecutableQuoteCoordinatorStub,
        },
      ],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
    });

    fixture = TestBed.createComponent(HomeComponent);
    component = fixture.componentInstance;
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('preserves a valid quote after a funding switch failure and ignores completion after close', async () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));
    TestBed.inject(WalletsServiceStub).account.next(nearWallet());
    component.fromToken = {
      assetId: 'near:native',
      executionAssetId: 'nep141:wrap.near',
      symbol: 'NEAR',
      name: 'NEAR Protocol',
      color: '#2fd17c',
      decimals: 24,
      blockchain: 'near',
    };
    component.toToken = {
      assetId: 'nep141:usdc.near',
      symbol: 'USDC',
      name: 'USD Coin',
      color: '#2f8cff',
      decimals: 6,
      blockchain: 'near',
    };
    component.amount = '1';
    const flow = TestBed.inject(SwapFlowFacadeStub);
    const preview: SwapQuotePreview = {
      amountOut: '1000000',
      amountOutAtomic: '1000000',
      expiresAt: '2099-01-01T00:00:00.000Z',
      raw: {},
    };
    flow.emitQuote(preview);
    expect(component.canReviewSwap()).toBeTrue();
    const reset = spyOn(flow, 'reset').and.callThrough();
    const funding = spyOn(
      TestBed.inject(ActiveWalletFacade),
      'selectFundingWallet'
    ).and.rejectWith(new Error('offline'));
    const select = spyOn(component, 'handleTokenSelected');
    const holding = {
      token: component.fromToken,
      wallet: {
        id: 'alice',
        providerWalletId: 'alice',
        address: 'alice.near',
        chainType: 'near',
        walletType: 'external',
        isPrimary: false,
      },
      network: 'near:mainnet',
    };
    component.openTokenSelector('from');
    await component.handleFundingSelected(holding);
    expect(component.isTokenSelectorOpen).toBeTrue();
    expect(component.tokenSelectionError).toContain('retry');
    expect(select).not.toHaveBeenCalled();
    component.closeTokenSelector();
    expect(component.quotePreview).toBe(preview);
    expect(component.canReviewSwap()).toBeTrue();
    expect(reset).not.toHaveBeenCalled();
    component.openTokenSelector('from');
    funding.and.resolveTo();
    const pending = component.handleFundingSelected(holding);
    component.closeTokenSelector();
    await pending;
    expect(select).not.toHaveBeenCalled();
  });

  it('ignores funding completion after navigating away', async () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));
    spyOn(
      TestBed.inject(ActiveWalletFacade),
      'selectFundingWallet'
    ).and.resolveTo();
    const cancel = spyOn(
      TestBed.inject(ActiveWalletFacade),
      'cancelFundingSelection'
    );
    const select = spyOn(component, 'handleTokenSelected');
    component.openTokenSelector('from');
    const pending = component.handleFundingSelected({
      token: component.fromToken,
      wallet: {
        id: 'alice',
        providerWalletId: 'alice',
        address: 'alice.near',
        chainType: 'near',
        walletType: 'external',
        isPrimary: false,
      },
      network: 'near:mainnet',
    });
    fixture.destroy();
    await pending;
    expect(cancel).toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
  });

  it('refreshes an open picker when the asset catalog arrives', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));
    const refresh = spyOn(
      TestBed.inject(LinkedWalletBalancesFacade),
      'refresh'
    );
    component.openTokenSelector('from');
    refresh.calls.reset();
    assetPriceUpdates.next(
      component.exchangeTokens.map(token => ({
        ...token,
        sourceNetwork: 'near:mainnet',
      }))
    );
    expect(refresh).toHaveBeenCalledOnceWith(component.exchangeTokens);
  });

  it('filters a backend-advertised EVM network without a host chain-map entry', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));
    component.walletAddress = '0x' + '11'.repeat(20);
    component.walletChainType = 'ethereum';
    component.walletChainId = 99999;
    component.activeWallet = {
      ...component.activeWallet,
      network: 'eip155:99999',
    };
    const source = {
      ...component.fromToken,
      assetId: 'future-token',
      blockchain: 'future',
      sourceNetwork: 'eip155:99999',
    };
    const other = {
      ...source,
      assetId: 'other-token',
      blockchain: 'eth',
      sourceNetwork: 'eip155:1',
    };
    component.exchangeTokens = [source, other];
    component.openTokenSelector('from');
    expect(component.tokenSelectorTokens()).toEqual(component.exchangeTokens);
    component.toToken = other;
    expect(component.isForeignDestination()).toBeTrue();
    component.toToken = source;
    expect(component.isForeignDestination()).toBeFalse();
  });

  it('invalidates a quote when the backend corrects only the balance asset identity', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));
    const flow = TestBed.inject(SwapFlowFacadeStub);
    flow.watchQuotePreview.calls.reset();
    assetPriceUpdates.next([
      { ...component.fromToken, balanceAssetId: 'corrected/native' },
      component.toToken,
    ]);
    expect(component.fromToken.balanceAssetId).toBe('corrected/native');
    expect(flow.watchQuotePreview).toHaveBeenCalledWith(undefined);
    expect(component.quotePreview).toBeUndefined();
  });

  it('values canonical six-decimal USDC at cents without changing its atomic amount', () => {
    const response = comparisonResponse('USDC', 'NEAR', '1W');
    response.baseToken.currentPrice = 0.999734;
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(response);
    component.fromToken = {
      ...component.fromToken,
      priceUsd: 0.999734,
      priceUpdatedAt: new Date().toISOString(),
    };
    component.amount = '0.146146';
    expect(component.fromFiatEstimate()).toBe('$0.15');
    expect(component.fromAmountDisplay()).toBe('0.146146');
    component.fromToken = { ...component.fromToken, priceUsd: undefined };
    expect(component.fromFiatEstimate()).toBe('—');
  });

  it('updates fiat by asset identity without replacing the active selection or quote', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));
    const source = component.fromToken;
    const destination = component.toToken;
    component.amount = '2';
    const quote = component.quotePreview;
    assetPriceUpdates.next([
      { ...source, priceUsd: '3', priceUpdatedAt: new Date().toISOString() },
      {
        ...source,
        assetId: 'same-symbol-other-asset',
        priceUsd: '999',
        priceUpdatedAt: new Date().toISOString(),
      },
    ]);
    expect(component.fromFiatEstimate()).toBe('$6.00');
    expect(component.fromToken.assetId).toBe(source.assetId);
    expect(component.toToken.assetId).toBe(destination.assetId);
    expect(component.amount).toBe('2');
    expect(component.quotePreview).toBe(quote);
    assetPriceUpdates.next([
      {
        ...source,
        priceUsd: '4',
        priceUpdatedAt: new Date(Date.now() - 301_000).toISOString(),
      },
    ]);
    expect(component.fromFiatEstimate()).toBe('—');
    assetPriceUpdates.next([]);
    expect(component.fromFiatEstimate()).toBe('—');
  });

  it('does not offer a separate verification action for the selected wallet', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));
    component.activeWallet = {
      ...component.activeWallet,
      connected: false,
      canRequestSwap: true,
      restoring: true,
      reason: '',
      wallet: {
        id: 'near',
        address: 'alice.near',
        chainType: 'near',
        walletType: 'external',
        providerWalletId: '',
        isPrimary: true,
      },
    };
    expect(component.primaryActionLabel()).toBe('Review');
    expect(component.canReviewSwap()).toBeFalse();
    expect(component.isPrimaryActionDisabled()).toBeTrue();
  });

  it('requests comparison data with backend-supported symbols and timeframes', () => {
    // 1M/1Y stay gated until the BFF comparison endpoint accepts them.
    expect(component.comparisonTimeframes).toEqual(['1H', '1D', '1W']);
    expect(component.selectedComparisonTimeframe).toBe('1W');

    const initialRequest = expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    });
    initialRequest.flush(comparisonResponse('USDC', 'NEAR', '1W'));

    expect(component.comparisonError).toBe('');
    expect(component.comparisonChartSeries.length).toBe(2);
    expect(component.comparisonChartSeries.map(line => line.id)).toEqual([
      'USDC',
      'NEAR',
    ]);
    expect(component.comparisonChartSeries.map(line => line.label)).toEqual([
      'USDC',
      'NEAR',
    ]);
    expect(component.selectedMarketChartMode).toBe('price');
    expect(component.comparisonChartSeries[0].points[0].value).toBe(0);

    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('.chart__empty')).toBeNull();
    expect(compiled.querySelector('app-market-overview-chart')).toBeTruthy();
  });

  it('aligns chart baselines when one token starts later and warns about limited history', () => {
    const early = 1_700_000_000;
    const late = early + 86_400;
    const end = early + 604_800;
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush({
      ...comparisonResponse('USDC', 'NEAR', '1W'),
      series: [
        {
          symbol: 'USDC',
          points: [
            { time: early, value: 100 },
            { time: late, value: 110 },
            { time: end, value: 120 },
          ],
        },
        {
          symbol: 'NEAR',
          points: [
            { time: late, value: 200 },
            { time: end, value: 220 },
          ],
        },
      ],
    });

    const starts = component.comparisonChartSeries.map(
      series => series.points[0]?.time
    );
    expect(starts[0]).toBe(late);
    expect(starts[1]).toBe(late);
    expect(component.comparisonHistoryLimitedNote()).toContain(
      'Limited history'
    );
  });

  it('labels chart series from the selected tokens even when API symbols are ambiguous', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush({
      ...comparisonResponse('USDC', 'NEAR', '1W'),
      series: [
        {
          symbol: 'NEAR',
          points: [
            { time: 1_700_000_000, value: 100 },
            { time: 1_700_003_600, value: 101 },
          ],
        },
        {
          symbol: 'USDC',
          points: [
            { time: 1_700_000_000, value: 1 },
            { time: 1_700_003_600, value: 1 },
          ],
        },
      ],
    });

    expect(component.comparisonChartSeries.map(line => line.label)).toEqual([
      'USDC',
      'NEAR',
    ]);
    expect(component.comparisonChartSeries.map(line => line.id)).toEqual([
      'USDC',
      'NEAR',
    ]);
    expect(
      new Set(component.comparisonChartSeries.map(line => line.id)).size
    ).toBe(2);
  });

  it('uses display symbols for wrapped assets when the timeframe changes', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    component.toToken = {
      assetId: 'nep141:btc.omft.near',
      symbol: 'wBTC',
      displaySymbol: 'BTC',
      name: 'Wrapped Bitcoin',
      color: '#f7931a',
      blockchain: 'near',
    };

    component.changeComparisonTimeframe('1D');

    expectComparisonRequest({
      base: 'USDC',
      quote: 'BTC',
      timeframe: '1D',
    }).flush(comparisonResponse('USDC', 'BTC', '1D'));
  });

  it('shows an unavailable state when there is not enough data to render a spread', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush({
      ...comparisonResponse('USDC', 'NEAR', '1W'),
      status: 'ready',
      series: [
        {
          symbol: 'USDC',
          points: [{ time: 1_700_000_000, value: 100 }],
        },
        {
          symbol: 'NEAR',
          points: [{ time: 1_700_000_000, value: 100 }],
        },
      ],
    });

    expect(component.comparisonChartSeries).toEqual([]);
    expect(component.comparisonError).toBe('Comparison data unavailable');

    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('.chart__empty')?.textContent?.trim()).toBe(
      'Comparison data unavailable'
    );
    expect(compiled.querySelector('app-market-overview-chart')).toBeNull();
  });

  it('shows relative chart baseline when switching to relative mode', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    expect(component.marketSummaryHeadline()).toContain('1 USDC =');
    expect(component.marketSummaryChangeText()).toBe('+3.40% (1W)');

    component.changeMarketChartMode('relative');

    expect(component.selectedMarketChartMode).toBe('relative');
    expect(component.comparisonChartSeries.length).toBe(1);
    expect(component.comparisonChartSeries[0].id).toBe('NEAR-USDC');
    expect(component.comparisonChartSeries[0].points[0].value).toBe(0);
    expect(component.marketSummaryHeadline()).toBe('NEAR +2.20% vs USDC');
    expect(component.marketSummaryChangeText()).toBe(
      'USDC +1.20% · NEAR +3.40% (1W)'
    );
  });

  it('renders compact From/To token details inside the market overview', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    component.fromToken = {
      ...component.fromToken,
      name: 'USD Coin',
      contractAddress: '0x1234567890abcdef1234567890abcdef12345678',
      decimals: 6,
    };
    component.toToken = {
      ...component.toToken,
      name: 'NEAR Protocol',
      contractAddress: undefined,
      decimals: 24,
    };
    fixture.detectChanges();

    const details = fixture.nativeElement.querySelector(
      '.tokenDetails'
    ) as HTMLElement | null;
    const standalone = fixture.nativeElement.querySelector('.tokenOverview');
    expect(standalone).toBeNull();
    expect(details).toBeTruthy();
    expect(details?.textContent).toContain('USD Coin');
    expect(details?.textContent).toContain('NEAR Protocol');
    expect(details?.textContent).not.toContain('Market Cap');
    expect(details?.textContent).not.toContain('$32B');
    expect(details?.textContent).not.toContain('24h Volume');
    expect(details?.textContent).not.toContain('Price');
    expect(details?.textContent).toContain('Website');
    expect(details?.textContent).toContain('Whitepaper');
    expect(details?.textContent).toContain('Socials');
    expect(details?.textContent).toContain('Explorers');
    expect(details?.textContent).not.toContain('Network');
    expect(details?.textContent).not.toContain('Contract');
    expect(details?.textContent).not.toContain('Decimals');
    expect(details?.textContent).not.toContain('—');
    expect(
      component.tokenOverviewHasMarketCap(component.fromToken)
    ).toBeFalse();
    expect(component.tokenOverviewHasPrice(component.fromToken)).toBeTrue();
    expect(component.tokenOverviewHasPrice(component.toToken)).toBeTrue();
  });

  it('shows quote-token USD price from the active comparison pair', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    component.toToken = {
      assetId:
        'nep141:eth-0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9.omft.near',
      symbol: 'AAVE',
      displaySymbol: 'AAVE',
      name: 'Aave',
      color: '#b6509e',
      blockchain: 'eth',
      decimals: 18,
      contractAddress: '0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9',
    };
    component['loadMarketComparison']();

    expectComparisonRequest({
      base: 'USDC',
      quote: 'AAVE',
      timeframe: '1W',
    }).flush({
      ...comparisonResponse('USDC', 'AAVE', '1W'),
      baseToken: {
        symbol: 'USDC',
        currentPrice: 0.9999,
        changePercent: 0.1,
        historyAvailable: true,
      },
      quoteToken: {
        symbol: 'AAVE',
        currentPrice: 184.2,
        changePercent: 2.1,
        historyAvailable: true,
      },
    });

    expect(component.tokenOverviewHasPrice(component.fromToken)).toBeTrue();
    expect(component.tokenOverviewHasPrice(component.toToken)).toBeTrue();
    expect(component.tokenOverviewPriceLabel(component.fromToken)).toContain(
      '0.9999'
    );
    expect(component.tokenOverviewPriceLabel(component.toToken)).toContain(
      '184'
    );
  });

  it('renders market cap, volume, and project chips only when snapshots include them', () => {
    const markets = TestBed.inject(
      MarketSnapshotsService
    ) as unknown as MarketSnapshotsServiceStub;
    markets.load.and.returnValue(
      of([
        {
          symbol: 'USDC',
          priceUsd: 1,
          change24hPercent: 0,
          marketCapUsd: 32_000_000_000,
          volume24hUsd: 4_500_000_000,
          sparkline7d: [1, 1],
          websiteUrl: 'https://www.circle.com/en/usdc',
          whitepaperUrl: 'https://www.circle.com/en/usdc/whitepaper',
          explorerUrl:
            'https://etherscan.io/token/0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
          socialLinks: [
            {
              kind: 'x' as const,
              url: 'https://x.com/circle',
              label: 'X',
            },
            {
              kind: 'github' as const,
              url: 'https://github.com/circlefin',
              label: 'GitHub',
            },
          ],
        },
        {
          symbol: 'NEAR',
          priceUsd: 5,
          change24hPercent: 0,
          marketCapUsd: 0,
          volume24hUsd: 0,
          sparkline7d: [5, 5],
        },
      ])
    );

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));
    component['loadTokenMarketingSnapshots']();
    fixture.detectChanges();

    const details = fixture.nativeElement.querySelector(
      '.tokenDetails'
    ) as HTMLElement | null;
    expect(details?.textContent).toContain('Market Cap');
    expect(details?.textContent).toContain('$32B');
    expect(details?.textContent).not.toContain('24h Volume');
    expect(details?.textContent).not.toContain('Price');
    expect(details?.textContent).toContain('Website');
    expect(details?.textContent).toContain('Whitepaper');
    expect(details?.textContent).toContain('Socials');
    expect(details?.textContent).toContain('Explorers');
    expect(details?.textContent).toContain('etherscan.io');
    expect(details?.textContent).not.toContain('Network');
    expect(details?.textContent).not.toContain('Decimals');
    expect(component.tokenOverviewHasMarketCap(component.fromToken)).toBeTrue();
    expect(component.tokenOverviewHasMarketCap(component.toToken)).toBeFalse();
    expect(component.tokenOverviewWebsiteUrl(component.toToken)).toBe(
      'https://near.org'
    );
    expect(
      details?.querySelector('a.tokenDetails__chip')?.getAttribute('href')
    ).toBe('https://www.circle.com/en/usdc');
  });

  it('prefers the selected network explorer over the symbol mock', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    component.fromToken = {
      ...component.fromToken,
      symbol: 'USDC',
      displaySymbol: 'USDC',
      blockchain: 'base',
      contractAddress: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
      assetId:
        'nep141:base-0x833589fcd6edb6e08f4c7c32d4f71b54bda02913.omft.near',
    };
    fixture.detectChanges();

    expect(component.tokenOverviewExplorerUrl(component.fromToken)).toBe(
      'https://basescan.org/token/0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
    );
  });

  it('does not substitute market chart prices for an executable swap rate', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    component.amount = '1';
    component.quoteResult = undefined;
    component.fromToken = {
      ...component.fromToken,
      symbol: 'NEAR',
      displaySymbol: 'NEAR',
    };
    component.toToken = {
      ...component.toToken,
      symbol: 'ETH',
      displaySymbol: 'ETH',
    };
    component.changeComparisonTimeframe('1D');
    expectComparisonRequest({
      base: 'NEAR',
      quote: 'ETH',
      timeframe: '1D',
    }).flush(comparisonResponse('NEAR', 'ETH', '1D'));

    expect(component.swapRateLabel()).toBe('1 NEAR ≈ — ETH');
  });

  it('normalizes integer quote amount using destination decimals', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    component.toToken = {
      ...component.toToken,
      symbol: 'ETH',
      decimals: 6,
      blockchain: 'eth',
    };
    component.quoteResult = { amountOut: '7385926' };

    expect(component.toAmountDisplay()).toBe('7.385926');
  });

  it('does not scale an already formatted whole-token quote a second time', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));
    component.toToken = { ...component.toToken, decimals: 6 };
    component.quoteResult = {
      quote: { amountOut: '1000000', amountOutFormatted: '1' },
    };
    expect(component.toAmountDisplay()).toBe('1');
  });

  it('normalizes NEAR quote raw amount using 24 destination decimals', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    component.toToken = {
      ...component.toToken,
      decimals: 24,
    };
    component.quoteResult = {
      quote: {
        amountOut: '450318543814579873646208',
      },
    };

    expect(component.toAmountDisplay()).toBe('0.450318543814579873646208');
    expect(component.toAmountFormatted()).toBe('0.4503');
  });

  it('shows Enter a valid amount in the CTA after the amount field is edited', () => {
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    expect(component.primaryActionLabel()).toBe('Connect wallet');
    walletsService.account.next({
      account: 'alice.near',
      chainId: null,
      identity: {
        connectorId: 'near',
        address: 'alice.near',
        chainType: 'near',
        walletType: 'external',
      },
    });

    expect(component.primaryActionLabel()).toBe('Review');
    expect(component.primaryActionShowsError()).toBeFalse();
    expect(component.canReviewSwap()).toBeFalse();

    component['applySanitizedAmount']('0');
    expect(component.primaryActionLabel()).toBe('Enter a valid amount.');
    expect(component.primaryActionShowsError()).toBeTrue();

    fixture.detectChanges();
    const action = (
      fixture.nativeElement as HTMLElement
    ).querySelector<HTMLButtonElement>('.connectMain');
    expect(action?.textContent?.trim()).toBe('ENTER A VALID AMOUNT.');
    expect(action?.classList.contains('connectMain--error')).toBeTrue();
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('.exchange-error')
    ).toBeNull();
  });

  it('uses 0.5% as the default quote slippage', () => {
    const balancesService = TestBed.inject(
      WalletBalancesService
    ) as unknown as WalletBalancesServiceStub;
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    const swapFlowFacade = TestBed.inject(
      SwapFlowFacade
    ) as unknown as SwapFlowFacadeStub;
    balancesService.balances = [nearBalance()];

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    walletsService.account.next(nearWallet());
    component.amount = '1';
    component['refreshSwapQuotePreview']();

    expect(component.slippageLabel()).toBe('0.5%');
    expect(swapFlowFacade.watchQuotePreview).toHaveBeenCalledWith(
      jasmine.objectContaining({ slippageToleranceBps: 50 })
    );
  });

  it('applies a saved slippage preset to later quote requests', () => {
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    const swapFlowFacade = TestBed.inject(
      SwapFlowFacade
    ) as unknown as SwapFlowFacadeStub;

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    walletsService.account.next(nearWallet());
    component.amount = '1';
    component.saveSlippageSettings(100);

    expect(component.slippageLabel()).toBe('1%');
    expect(component.isSlippageSettingsOpen).toBeFalse();
    expect(swapFlowFacade.watchQuotePreview).toHaveBeenCalledWith(
      jasmine.objectContaining({ slippageToleranceBps: 100 })
    );
  });

  it('opens slippage settings from the swap settings control and slippage row', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    expect(component.isSlippageSettingsOpen).toBeFalse();
    component.openSlippageSettings();
    expect(component.isSlippageSettingsOpen).toBeTrue();
    expect(component.slippageDraftBps).toBe(component.slippageToleranceBps);
  });

  it('toggles the mobile swap/market flip face', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    expect(component.showMobileMarketFace).toBeFalse();
    component.toggleMobileMarketFace();
    expect(component.showMobileMarketFace).toBeTrue();
    component.toggleMobileMarketFace();
    expect(component.showMobileMarketFace).toBeFalse();
  });

  it('keeps only the visible mobile face interactive and moves focus when flipping (PR 223)', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));
    component.handleMobileSwapMarketLayoutChange({ matches: true });
    fixture.detectChanges();
    const root: unknown = fixture.nativeElement;
    if (!(root instanceof HTMLElement)) throw new Error('Missing home element');
    const front = root.querySelector<HTMLElement>(
      '.swapMarketFlip__face--front'
    );
    const back = root.querySelector<HTMLElement>('.swapMarketFlip__face--back');
    if (!front || !back) throw new Error('Missing flip-card faces');
    expect(front.inert).toBeFalse();
    expect(back.inert).toBeTrue();

    component.toggleMobileMarketFace();
    expect(front.inert).toBeTrue();
    expect(back.inert).toBeFalse();
    expect(document.activeElement).toBe(
      back.querySelector('.swap-market-toggle')
    );
    front.querySelector<HTMLInputElement>('input')?.focus();
    expect(document.activeElement).toBe(
      back.querySelector('.swap-market-toggle')
    );

    component.toggleMobileMarketFace();
    expect(front.inert).toBeFalse();
    expect(back.inert).toBeTrue();
    expect(document.activeElement).toBe(
      front.querySelector('.swap-market-toggle')
    );

    component.handleMobileSwapMarketLayoutChange({ matches: false });
    fixture.detectChanges();
    expect(front.inert).toBeFalse();
    expect(back.inert).toBeFalse();
  });

  it('treats empty swap amounts as no swap details yet', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    component.amount = '';
    component.receiveAmount = '';
    expect(component.hasSwapAmountEntered()).toBeFalse();

    component.amount = '0';
    expect(component.hasSwapAmountEntered()).toBeFalse();

    component.amount = '1.5';
    expect(component.hasSwapAmountEntered()).toBeTrue();

    component.swapType = 'EXACT_OUTPUT';
    component.amount = '';
    component.receiveAmount = '2';
    expect(component.hasSwapAmountEntered()).toBeTrue();
  });

  it('resets the mobile market face when leaving the flip breakpoint', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    component.showMobileMarketFace = true;
    component.isMobileSwapMarketLayout = true;
    component.handleMobileSwapMarketLayoutChange({ matches: false });

    expect(component.isMobileSwapMarketLayout).toBeFalse();
    expect(component.showMobileMarketFace).toBeFalse();
  });

  it('routes native NEAR from the wallet and preserves 24/6 decimal amounts (Sep 30 swap)', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));
    component.walletAddress = 'vodis_craftscript.tg';
    component.fromToken = {
      ...component.toToken,
      assetId: 'near:native',
      executionAssetId: 'nep141:wrap.near',
      decimals: 24,
      blockchain: 'near',
    };
    const amount = component['toBaseUnits']('0.01', 24);
    expect(amount).toBe('10000000000000000000000');
    expect(component['fromBaseUnits']('50446', 6)).toBe('0.050446');
    expect(component['buildSwapInput'](amount)).toEqual(
      jasmine.objectContaining({
        source: jasmine.objectContaining({
          executionAssetId: 'nep141:wrap.near',
        }),
        amount,
        recipient: 'vodis_craftscript.tg',
        slippageToleranceBps: 50,
      })
    );
    component.toToken = {
      ...component.toToken,
      symbol: 'BTC',
      blockchain: 'btc',
    };
    expect(component['buildSwapInput'](amount)).toEqual(
      jasmine.objectContaining({
        network: jasmine.objectContaining({ label: 'NEAR' }),
        destinationNetwork: { label: 'Bitcoin' },
      })
    );
    const input = component['buildSwapInput'](amount);
    expect(Object.keys(input)).not.toContain('depositType');
    expect(Object.keys(input)).not.toContain('authMethod');
    expect(Object.keys(input)).not.toContain('deadline');
  });

  it('passes privacy choices without selecting funding channels', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    component.walletAddress = 'alice.near';
    component.fromToken = {
      assetId: 'nep141:usdc.near',
      symbol: 'USDC',
      name: 'USD Coin',
      color: '#2f8cff',
      decimals: 6,
      blockchain: 'near',
    };
    component.toToken = {
      assetId: 'nep141:wrap.near',
      symbol: 'wNEAR',
      name: 'Wrapped NEAR',
      color: '#2fd17c',
      decimals: 24,
      blockchain: 'near',
    };

    expect(component['buildSwapInput']('1000000')).toEqual(
      jasmine.objectContaining({ confidential: false })
    );

    component.setConfidentialSwap(true);
    expect(component['buildSwapInput']('1000000')).toEqual(
      jasmine.objectContaining({ confidential: true })
    );
  });

  it('enables a manual quote retry after a quote request fails', () => {
    const balancesService = TestBed.inject(
      WalletBalancesService
    ) as unknown as WalletBalancesServiceStub;
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    const swapFlowFacade = TestBed.inject(
      SwapFlowFacade
    ) as unknown as SwapFlowFacadeStub;
    balancesService.balances = [nearBalance()];

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    walletsService.account.next(nearWallet());
    component.fromToken = { ...component.toToken };
    component.amount = '1';
    component['refreshSwapQuotePreview']();
    swapFlowFacade.emitError({
      code: 'QUOTE_FAILED',
      message: 'Quote failed. Try again.',
      retryable: true,
      step: 'requestingQuote',
    });

    expect(component.canReviewSwap()).toBeFalse();
    expect(component.canRetryQuote()).toBeTrue();
    expect(component.isPrimaryActionDisabled()).toBeFalse();
    expect(component.primaryActionLabel()).toBe('Quote failed. Try again.');

    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    const action = compiled.querySelector<HTMLButtonElement>('.connectMain');
    expect(compiled.querySelector('.exchange-error')).toBeNull();
    expect(action?.disabled).toBeFalse();
    expect(action?.classList.contains('connectMain--error')).toBeTrue();
    expect(action?.textContent?.trim()).toBe('QUOTE FAILED. TRY AGAIN.');

    component.submitQuote();

    expect(swapFlowFacade.refreshQuotePreview).toHaveBeenCalledWith(
      jasmine.objectContaining({ slippageToleranceBps: 50 })
    );
  });

  it('shows live NEAR balance for the connected NEAR wallet', () => {
    const balancesService = TestBed.inject(
      WalletBalancesService
    ) as unknown as WalletBalancesServiceStub;
    balancesService.balances = [
      {
        walletId: 'wallet-1',
        walletAddress: 'alice.near',
        chainType: 'near',
        network: 'near:mainnet',
        assetId: 'near:native',
        symbol: 'NEAR',
        decimals: 24,
        balanceRaw: '1250000000000000000000000',
        balanceDecimal: '1.25',
        source: 'near_rpc',
        fetchedAt: '2026-08-12T12:00:00.000Z',
        expiresAt: '2099-08-12T12:00:15.000Z',
        stale: false,
      },
    ];
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    walletsService.account.next({ account: 'alice.near', chainId: null });

    expect(component.balanceLabel(component.toToken)).toBe(
      'Balance: 1.25 NEAR'
    );
  });

  it('fills only the From amount when From balance is clicked', () => {
    const balancesService = TestBed.inject(
      WalletBalancesService
    ) as unknown as WalletBalancesServiceStub;
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    const swapFlowFacade = TestBed.inject(
      SwapFlowFacade
    ) as unknown as SwapFlowFacadeStub;
    balancesService.balances = [
      {
        walletId: 'wallet-1',
        walletAddress: 'alice.near',
        chainType: 'near',
        network: 'near:mainnet',
        assetId: 'near:native',
        symbol: 'NEAR',
        decimals: 24,
        balanceRaw: '1250000000000000000000000',
        balanceDecimal: '1.25',
        source: 'near_rpc',
        fetchedAt: '2026-08-12T12:00:00.000Z',
        expiresAt: '2099-08-12T12:00:15.000Z',
        stale: false,
      },
    ];

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    walletsService.account.next({ account: 'alice.near', chainId: null });
    component.fromToken = {
      ...component.toToken,
      assetId: 'near:native',
      symbol: 'NEAR',
      decimals: 24,
    };
    component.toToken = {
      ...component.fromToken,
      assetId: 'nep141:usdc.near',
      symbol: 'USDC',
      decimals: 6,
    };
    component.toAmountManual = '9';

    expect(component.canApplyMaxBalance(component.fromToken)).toBeTrue();
    component.applyMaxBalance('from');

    expect(component.amount).toBe('1.2');
    expect(component.toAmountManual).toBe('');
    expect(swapFlowFacade.watchQuotePreview).toHaveBeenCalled();
  });

  it('fills only the To amount when To balance is clicked', () => {
    const balancesService = TestBed.inject(
      WalletBalancesService
    ) as unknown as WalletBalancesServiceStub;
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    balancesService.balances = [
      {
        walletId: 'wallet-1',
        walletAddress: 'alice.near',
        chainType: 'near',
        network: 'near:mainnet',
        assetId: 'near:native',
        symbol: 'NEAR',
        decimals: 24,
        balanceRaw: '2000000000000000000000000',
        balanceDecimal: '2',
        source: 'near_rpc',
        fetchedAt: '2026-08-12T12:00:00.000Z',
        expiresAt: '2099-08-12T12:00:15.000Z',
        stale: false,
      },
    ];

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    walletsService.account.next({ account: 'alice.near', chainId: null });
    component.amount = '0.5';

    expect(component.canApplyMaxBalance(component.toToken)).toBeTrue();
    component.applyMaxBalance('to');

    expect(component.amount).toBe('0.5');
    expect(component.toAmountManual).toBe('2');
    expect(component.toAmountFormatted()).toContain('2');
  });

  it('preserves canonical decimals when From balance is clicked', () => {
    const balancesService = TestBed.inject(
      WalletBalancesService
    ) as unknown as WalletBalancesServiceStub;
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    const swapFlowFacade = TestBed.inject(
      SwapFlowFacade
    ) as unknown as SwapFlowFacadeStub;

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    walletsService.account.next({ account: 'alice.near', chainId: null });
    component.fromToken = {
      assetId: 'near:native',
      executionAssetId: 'nep141:wrap.near',
      symbol: 'NEAR',
      name: 'NEAR Protocol',
      color: '#2fd17c',
      decimals: 24,
      blockchain: 'near',
    };
    component.toToken = {
      assetId: 'nep141:usdc.near',
      symbol: 'USDC',
      name: 'USD Coin',
      color: '#2f8cff',
      decimals: 6,
      blockchain: 'near',
    };

    const cases: Array<{
      balanceRaw: string;
      balanceDecimal: string | null;
      expectedAmount: string;
    }> = [
      {
        balanceRaw: '1000000000000000000000000',
        balanceDecimal: '1',
        expectedAmount: '1',
      },
      {
        balanceRaw: '1234000000000000000000000',
        balanceDecimal: null,
        expectedAmount: '1.234',
      },
      {
        balanceRaw: '1000000000000000000000',
        balanceDecimal: null,
        expectedAmount: '0.001',
      },
      {
        balanceRaw: '1123456789012345678901234',
        balanceDecimal: null,
        expectedAmount: '1.123456789012345678901234',
      },
    ];

    for (const testCase of cases) {
      const balance: WalletBalance = {
        walletId: 'wallet-1',
        walletAddress: 'alice.near',
        chainType: 'near',
        network: 'near:mainnet',
        assetId: 'near:native',
        symbol: 'NEAR',
        decimals: 24,
        balanceRaw: testCase.balanceRaw,
        balanceDecimal: testCase.balanceDecimal,
        source: 'near_rpc',
        fetchedAt: '2026-08-12T12:00:00.000Z',
        expiresAt: '2099-08-12T12:00:15.000Z',
        stale: false,
      };
      balancesService.balances = [balance];
      (
        component as unknown as { walletBalances: WalletBalance[] }
      ).walletBalances = [balance];
      swapFlowFacade.watchQuotePreview.calls.reset();

      TestBed.inject(
        SwapExecutableQuoteCoordinatorStub
      ).getSpendable.and.returnValue(of(testCase.balanceRaw));
      component.applyMaxBalance('from');

      expect(component.amount)
        .withContext(`raw=${testCase.balanceRaw}`)
        .toBe(testCase.expectedAmount);
      expect(swapFlowFacade.watchQuotePreview).toHaveBeenCalledWith(
        jasmine.objectContaining({ amount: testCase.balanceRaw })
      );
    }
  });

  it('preserves canonical decimals when To balance is clicked', () => {
    const balancesService = TestBed.inject(
      WalletBalancesService
    ) as unknown as WalletBalancesServiceStub;
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    walletsService.account.next({ account: 'alice.near', chainId: null });
    component.amount = '1';

    const cases: Array<{
      balanceRaw: string;
      balanceDecimal: string | null;
      expectedAmount: string;
    }> = [
      {
        balanceRaw: '1000000000000000000000000',
        balanceDecimal: '1',
        expectedAmount: '1',
      },
      {
        balanceRaw: '1234000000000000000000000',
        balanceDecimal: null,
        expectedAmount: '1.234',
      },
      {
        balanceRaw: '1000000000000000000000',
        balanceDecimal: null,
        expectedAmount: '0.001',
      },
      {
        balanceRaw: '1123456789012345678901234',
        balanceDecimal: null,
        expectedAmount: '1.123456789012345678901234',
      },
    ];

    for (const testCase of cases) {
      const balance: WalletBalance = {
        walletId: 'wallet-1',
        walletAddress: 'alice.near',
        chainType: 'near',
        network: 'near:mainnet',
        assetId: 'near:native',
        symbol: 'NEAR',
        decimals: 24,
        balanceRaw: testCase.balanceRaw,
        balanceDecimal: testCase.balanceDecimal,
        source: 'near_rpc',
        fetchedAt: '2026-08-12T12:00:00.000Z',
        expiresAt: '2099-08-12T12:00:15.000Z',
        stale: false,
      };
      balancesService.balances = [balance];
      (
        component as unknown as { walletBalances: WalletBalance[] }
      ).walletBalances = [balance];
      component.quotePreview = {
        amountOutAtomic: testCase.balanceRaw,
        amountOut: testCase.balanceRaw,
        expiresAt: '2099-01-01T00:00:00.000Z',
        traceId: 'trace-to-max',
        raw: { amountOut: testCase.balanceRaw },
      };
      component.quoteResult = {
        amountOut: testCase.balanceRaw,
        amountOutAtomic: testCase.balanceRaw,
      };

      component.applyMaxBalance('to');

      expect(component.toAmountManual)
        .withContext(`raw=${testCase.balanceRaw}`)
        .toBe(testCase.expectedAmount);
      expect(
        (
          component as unknown as {
            destinationTargetMatchesQuote: () => boolean;
          }
        ).destinationTargetMatchesQuote()
      )
        .withContext(`match raw=${testCase.balanceRaw}`)
        .toBeTrue();
      expect(
        (
          component as unknown as {
            toBaseUnits: (value: string, decimals?: number) => string;
          }
        ).toBaseUnits(component.toAmountManual, component.toToken.decimals)
      )
        .withContext(`atomic raw=${testCase.balanceRaw}`)
        .toBe(testCase.balanceRaw);
    }
  });

  it('keeps Review disabled when To balance override mismatches the quote', () => {
    const balancesService = TestBed.inject(
      WalletBalancesService
    ) as unknown as WalletBalancesServiceStub;
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    const swapFlowFacade = TestBed.inject(
      SwapFlowFacade
    ) as unknown as SwapFlowFacadeStub;
    balancesService.balances = [nearBalance()];

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    walletsService.account.next(nearWallet());
    component.fromToken = {
      assetId: 'near:native',
      executionAssetId: 'nep141:wrap.near',
      symbol: 'NEAR',
      name: 'NEAR Protocol',
      color: '#2fd17c',
      decimals: 24,
      blockchain: 'near',
    };
    component.toToken = {
      assetId: 'nep141:usdc.near',
      symbol: 'USDC',
      name: 'USD Coin',
      color: '#2f8cff',
      decimals: 6,
      blockchain: 'near',
    };
    component.amount = '1';
    component.toAmountManual = '9';
    swapFlowFacade.emitQuote({
      amountOut: '1000000',
      amountOutAtomic: '1000000',
      expiresAt: '2099-01-01T00:00:00.000Z',
      traceId: 'trace-mismatch',
      raw: { amountOut: '1000000' },
    });

    expect(component.toAmountDisplay()).toBe('9');
    expect(component.quotedToAmountDisplay()).toBe('1');
    expect(component.canReviewSwap()).toBeFalse();
    expect(component.isPrimaryActionDisabled()).toBeTrue();
  });

  it('enables Review only when the To target matches the quoted output', () => {
    const balancesService = TestBed.inject(
      WalletBalancesService
    ) as unknown as WalletBalancesServiceStub;
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    const swapFlowFacade = TestBed.inject(
      SwapFlowFacade
    ) as unknown as SwapFlowFacadeStub;
    balancesService.balances = [nearBalance()];

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    walletsService.account.next(nearWallet());
    component.fromToken = {
      assetId: 'near:native',
      executionAssetId: 'nep141:wrap.near',
      symbol: 'NEAR',
      name: 'NEAR Protocol',
      color: '#2fd17c',
      decimals: 24,
      blockchain: 'near',
    };
    component.toToken = {
      assetId: 'nep141:usdc.near',
      symbol: 'USDC',
      name: 'USD Coin',
      color: '#2f8cff',
      decimals: 6,
      blockchain: 'near',
    };
    component.amount = '1';
    component.toAmountManual = '1';
    swapFlowFacade.emitQuote({
      amountOut: '1000000',
      amountOutAtomic: '1000000',
      expiresAt: '2099-01-01T00:00:00.000Z',
      traceId: 'trace-match',
      raw: { amountOut: '1000000' },
    });

    expect(component.canReviewSwap()).toBeTrue();
    component.activeWallet = {
      ...component.activeWallet,
      canRequestSwap: false,
      reason: 'Select a supported wallet network.',
    };
    expect(component.canReviewSwap()).toBeFalse();
    expect(component.reviewBlockingReason()).toContain('network');
    component.activeWallet = {
      ...component.activeWallet,
      canRequestSwap: true,
      reason: '',
    };
    if (!component.quotePreview) throw new Error('Missing quote fixture');
    const validPreview = component.quotePreview;
    component.quotePreview = { ...validPreview, expiresAt: 'invalid' };
    expect(component.canReviewSwap()).toBeFalse();
    expect(component.reviewBlockingReason()).toContain('expired');
    expect(component.canRetryQuote()).toBeTrue();
    component.quotePreview = validPreview;
    expect(component.canReviewSwap()).toBeTrue();

    swapFlowFacade.emitQuote({
      amountOut: '1',
      amountOutAtomic: '1000000',
      expiresAt: '2099-01-01T00:00:00.000Z',
      raw: {},
      action: {
        supported: false,
        label: 'Swap unavailable',
        description: 'Choose a supported source asset.',
      },
    });
    expect(component.canReviewSwap()).toBeFalse();
    expect(component.primaryActionLabel()).toBe('Swap unavailable');
    expect(component.fundingSourceError()).toBe(
      'Choose a supported source asset.'
    );
  });

  for (const [
    blockchain,
    network,
    assetId,
    balanceAssetId,
    symbol,
    decimals,
    account,
    chainId,
  ] of [
    [
      'eth',
      'eip155:1',
      'nep141:eth.omft.near',
      'eip155:1/native',
      'ETH',
      18,
      '0x' + '1'.repeat(40),
      1,
    ],
    [
      'ton',
      'ton:mainnet',
      'nep245:v2_1.omni.hot.tg:1117_',
      'ton:native',
      'GRAM',
      9,
      'UQ' + 'A'.repeat(46),
      -239,
    ],
  ] as const) {
    it(`allows review for funded native ${blockchain} using backend balance identity`, () => {
      const balances = TestBed.inject(
        WalletBalancesService
      ) as unknown as WalletBalancesServiceStub;
      const wallets = TestBed.inject(
        WalletsService
      ) as unknown as WalletsServiceStub;
      const flow = TestBed.inject(
        SwapFlowFacade
      ) as unknown as SwapFlowFacadeStub;
      balances.balances = [
        {
          ...nearBalance(),
          walletAddress: account,
          chainType: blockchain === 'eth' ? 'ethereum' : 'ton',
          network,
          assetId: balanceAssetId,
          symbol,
          decimals,
          balanceRaw: (10n ** BigInt(decimals)).toString(),
        },
      ];
      expectComparisonRequest({
        base: 'USDC',
        quote: 'NEAR',
        timeframe: '1W',
      }).flush(comparisonResponse('USDC', 'NEAR', '1W'));
      wallets.account.next({
        account,
        chainId,
        identity: {
          connectorId: blockchain === 'eth' ? 'metamask' : 'tonkeeper',
          address: account,
          chainType: blockchain === 'eth' ? 'ethereum' : 'ton',
          walletType: 'external',
        },
      });
      component.fromToken = {
        assetId,
        balanceAssetId,
        executionAssetId: assetId,
        symbol,
        name: symbol,
        color: '',
        decimals,
        blockchain,
      };
      component.toToken = {
        assetId: 'usdc',
        symbol: 'USDC',
        name: 'USDC',
        color: '',
        decimals: 6,
        blockchain,
      };
      component.amount = '0.1';
      flow.emitQuote({
        amountOut: '100000',
        amountOutAtomic: '100000',
        expiresAt: '2099-01-01T00:00:00.000Z',
        traceId: 'native',
        raw: {},
      });
      expect(component.reviewBlockingReason()).toBe('');
      expect(component.canReviewSwap()).toBeTrue();
    });
  }

  it('opens Review with quoted amountOutDisplay, never the To override', () => {
    const balancesService = TestBed.inject(
      WalletBalancesService
    ) as unknown as WalletBalancesServiceStub;
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    const swapFlowFacade = TestBed.inject(
      SwapFlowFacade
    ) as unknown as SwapFlowFacadeStub;
    const walletGateway = TestBed.inject(WalletGatewayBridgeService);
    const openReview = spyOn(walletGateway, 'openSwapReview');
    balancesService.balances = [nearBalance()];

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    walletsService.account.next(nearWallet());
    component.fromToken = {
      assetId: 'near:native',
      executionAssetId: 'nep141:wrap.near',
      symbol: 'NEAR',
      name: 'NEAR Protocol',
      color: '#2fd17c',
      decimals: 24,
      blockchain: 'near',
    };
    component.toToken = {
      assetId: 'nep141:usdc.near',
      symbol: 'USDC',
      name: 'USD Coin',
      color: '#2f8cff',
      decimals: 6,
      blockchain: 'near',
    };
    component.amount = '1';
    component.toAmountManual = '1';
    swapFlowFacade.emitQuote({
      amountOut: '1000000',
      amountOutAtomic: '1000000',
      expiresAt: '2099-01-01T00:00:00.000Z',
      traceId: 'trace-quoted-display',
      raw: { amountOut: '1000000' },
    });

    expect(component.canReviewSwap()).toBeTrue();
    component.submitQuote();

    expect(openReview).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({
        traceId: 'trace-quoted-display',
        preview: jasmine.objectContaining({
          amountOutAtomic: '1000000',
          amountOutDisplay: '1',
        }),
      })
    );
  });

  it('clears the To balance override when the destination token changes', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    component.toAmountManual = '9';
    component.tokenSelectorSide = 'to';
    component.handleTokenSelected({
      assetId: 'nep141:usdt.near',
      symbol: 'USDT',
      name: 'Tether USD',
      color: '#26a17b',
      decimals: 6,
      blockchain: 'near',
    });

    expectComparisonRequest({
      base: 'USDC',
      quote: 'USDT',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'USDT', '1W'));

    expect(component.toAmountManual).toBe('');
    expect(component.toToken.assetId).toBe('nep141:usdt.near');
  });

  it('still requests a dry quote when the entered amount exceeds the displayed balance', () => {
    const balancesService = TestBed.inject(
      WalletBalancesService
    ) as unknown as WalletBalancesServiceStub;
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    const swapFlowFacade = TestBed.inject(
      SwapFlowFacade
    ) as unknown as SwapFlowFacadeStub;
    balancesService.balances = [
      {
        walletId: 'wallet-1',
        walletAddress: 'alice.near',
        chainType: 'near',
        network: 'near:mainnet',
        assetId: 'near:native',
        symbol: 'NEAR',
        decimals: 24,
        balanceRaw: '1000000000000000000000000',
        balanceDecimal: '1',
        source: 'near_rpc',
        fetchedAt: '2026-08-12T12:00:00.000Z',
        expiresAt: '2099-08-12T12:00:15.000Z',
        stale: false,
      },
    ];

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    walletsService.account.next({ account: 'alice.near', chainId: null });
    component.fromToken = {
      ...component.toToken,
      symbol: 'NEAR',
      decimals: 24,
    };
    component.amount = '2';
    swapFlowFacade.refreshQuotePreview.calls.reset();

    component.submitQuote();

    expect(component.quoteError).toBe('');
    expect(component.reviewActionError).toBe('');
    expect(swapFlowFacade.refreshQuotePreview).toHaveBeenCalledWith(
      jasmine.objectContaining({
        amount: '2000000000000000000000000',
      })
    );
  });

  it('shows insufficient balance on Review and cancels the executable quote', () => {
    const balancesService = TestBed.inject(
      WalletBalancesService
    ) as unknown as WalletBalancesServiceStub;
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    const swapFlowFacade = TestBed.inject(
      SwapFlowFacade
    ) as unknown as SwapFlowFacadeStub;
    const quotes = TestBed.inject(
      SwapExecutableQuoteCoordinator
    ) as unknown as SwapExecutableQuoteCoordinatorStub;
    const walletGateway = TestBed.inject(WalletGatewayBridgeService);
    const openReview = spyOn(walletGateway, 'openSwapReview');
    balancesService.balances = [
      {
        walletId: 'wallet-1',
        walletAddress: 'alice.near',
        chainType: 'near',
        network: 'near:mainnet',
        assetId: 'near:native',
        symbol: 'NEAR',
        decimals: 24,
        balanceRaw: '1000000000000000000000000',
        balanceDecimal: '1',
        source: 'near_rpc',
        fetchedAt: '2026-08-12T12:00:00.000Z',
        expiresAt: '2099-08-12T12:00:15.000Z',
        stale: false,
      },
    ];

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    walletsService.account.next(nearWallet());
    component.fromToken = {
      assetId: 'near:native',
      executionAssetId: 'nep141:wrap.near',
      symbol: 'NEAR',
      name: 'NEAR Protocol',
      color: '#2fd17c',
      decimals: 24,
      blockchain: 'near',
    };
    component.amount = '2';
    swapFlowFacade.emitQuote({
      amountOut: '1000000',
      amountOutAtomic: '1000000',
      expiresAt: '2099-01-01T00:00:00.000Z',
      traceId: 'trace-review',
      raw: { amountOut: '1000000' },
    });

    component.submitQuote();

    expect(component.quoteError).toBe('');
    expect(component.primaryActionLabel()).toBe('Insufficient NEAR balance');
    expect(component.isPrimaryActionDisabled()).toBeFalse();
    fixture.detectChanges();
    const action = (fixture.nativeElement as HTMLElement).querySelector(
      '.connectMain'
    );
    expect(action?.textContent?.trim()).toBe('INSUFFICIENT NEAR BALANCE');
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain(
      'balance is loading'
    );
    expect(quotes.start).toHaveBeenCalled();
    expect(quotes.lastCancel).toHaveBeenCalled();
    expect(openReview).not.toHaveBeenCalled();
    expect(
      balancesService.calls.some(
        call =>
          call.walletAddress === 'alice.near' &&
          call.assetIds?.[0] === 'near:native'
      )
    ).toBeTrue();
  });

  for (const route of [
    {
      symbol: 'ETH',
      blockchain: 'eth',
      chainType: 'ethereum',
      account: '0xAbC',
      network: 'eip155:1',
      assetId: 'nep141:eth.omft.near',
      balanceAssetId: 'eip155:1/native',
    },
    {
      symbol: 'GRAM',
      blockchain: 'ton',
      chainType: 'ton',
      account: 'EQtonAccount',
      network: 'ton:mainnet',
      assetId: 'nep245:v2_1.omni.hot.tg:1117_',
      balanceAssetId: 'ton:native',
    },
    {
      symbol: 'USDC',
      blockchain: 'near',
      chainType: 'near',
      account: 'alice.near',
      network: 'near:mainnet',
      assetId: '1cs_v1:near:nep141:usdc.near',
      balanceAssetId: undefined,
    },
  ] satisfies Array<{
    symbol: string;
    blockchain: string;
    chainType: 'ethereum' | 'ton' | 'near';
    account: string;
    network: string;
    assetId: string;
    balanceAssetId: string | undefined;
  }>) {
    it(`confirms ${route.symbol} aliases while rejecting foreign accounts, networks and assets`, () => {
      expectComparisonRequest({
        base: 'USDC',
        quote: 'NEAR',
        timeframe: '1W',
      }).flush(comparisonResponse('USDC', 'NEAR', '1W'));
      TestBed.inject(WalletsServiceStub).account.next({
        account: route.account,
        chainId: route.chainType === 'ethereum' ? 1 : null,
        identity: {
          address: route.account,
          chainType: route.chainType,
          connectorId: 'test',
          walletType: 'external',
        },
      });
      component.fromToken = {
        ...component.fromToken,
        ...route,
        name: route.symbol,
        decimals: 6,
      };
      component.toToken = {
        ...component.toToken,
        assetId: 'destination',
        blockchain: route.blockchain,
      };
      component.amount = '1';
      TestBed.inject(SwapFlowFacadeStub).emitQuote({
        amountOut: '1000000',
        amountOutAtomic: '1000000',
        expiresAt: '2099-01-01T00:00:00.000Z',
        raw: {},
      });
      const balance: WalletBalance = {
        ...nearBalance(),
        network: route.network,
        walletAddress:
          route.chainType === 'ethereum'
            ? route.account.toLowerCase()
            : route.account,
        assetId: route.balanceAssetId ?? 'nep141:usdc.near',
        balanceRaw: '2000000',
        decimals: 6,
      };
      const load = spyOn(
        TestBed.inject(WalletBalancesService),
        'loadBalancesWithMeta'
      );
      const open = spyOn(
        TestBed.inject(WalletGatewayBridgeService),
        'openSwapReview'
      );
      for (const invalid of [
        { ...balance, walletAddress: 'other-account' },
        { ...balance, network: 'other-network' },
        { ...balance, assetId: 'other-asset' },
      ]) {
        load.and.returnValue(of({ balances: [invalid], partial: false }));
        component.submitQuote();
        expect(open).not.toHaveBeenCalled();
        expect(component.reviewActionError).toBe(
          `Could not confirm ${route.symbol} balance`
        );
      }
      load.and.returnValue(of({ balances: [balance], partial: false }));
      component.submitQuote();
      expect(component.reviewActionError).toBe('');
      expect(open).toHaveBeenCalledTimes(1);
      expect(load).toHaveBeenCalledWith({
        walletAddress: route.account,
        network: route.network,
        assetIds: [route.assetId],
      });
    });
  }

  it('treats a sell-amount edit as an exact-input swap', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));
    component.swapType = 'EXACT_OUTPUT';
    component.amount = '2';
    component.receiveAmount = '5';
    const input = document.createElement('input');
    input.value = '99';
    input.addEventListener('input', event => component.onAmountInput(event));
    input.dispatchEvent(new Event('input'));
    expect(component.swapType).toBe('EXACT_INPUT');
    expect(component.amount).toBe('99');
    expect(component.receiveAmount).toBe('');
  });

  it('treats a receive-amount edit as an exact-output swap', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));
    component.amount = '1';
    const input = document.createElement('input');
    input.value = '4,5';
    input.addEventListener('input', event =>
      component.onReceiveAmountInput(event)
    );
    input.dispatchEvent(new Event('input'));
    expect(component.swapType).toBe('EXACT_OUTPUT');
    expect(component.receiveAmount).toBe('4.5');
  });

  it('keeps exact-output token precision in storage while display stays shorter', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    component.toToken = {
      ...component.toToken,
      symbol: 'BTC',
      displaySymbol: 'BTC',
      decimals: 8,
    };
    const btcInput = document.createElement('input');
    btcInput.value = '0.00005';
    btcInput.addEventListener('input', event =>
      component.onReceiveAmountInput(event)
    );
    btcInput.dispatchEvent(new Event('input'));
    expect(component.receiveAmount).toBe('0.00005');
    expect(btcInput.value).toBe('0.00005');

    component.toToken = {
      ...component.toToken,
      symbol: 'USDC',
      displaySymbol: 'USDC',
      decimals: 6,
    };
    const usdcInput = document.createElement('input');
    usdcInput.value = '1.234567';
    usdcInput.addEventListener('input', event =>
      component.onReceiveAmountInput(event)
    );
    usdcInput.dispatchEvent(new Event('input'));
    expect(component.receiveAmount).toBe('1.234567');
    expect(usdcInput.value).toBe('1.234567');
    // Read-only surfaces still use the shorter USDC display cap (2).
    expect(
      (
        component as unknown as {
          receiveDisplayFractionDigits(): number;
        }
      ).receiveDisplayFractionDigits()
    ).toBe(2);
  });

  it('moves a cross-chain pair onto one network from swap settings', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));
    spyOn(
      component as unknown as { loadMarketComparison(): void },
      'loadMarketComparison'
    );
    component.exchangeTokens = [
      component.fromToken,
      component.toToken,
      {
        ...component.fromToken,
        assetId: 'dai-on-eth',
        symbol: 'DAI',
        name: 'Dai',
      },
    ];
    expect(component.routeMode()).toBe('cross-chain');

    component.saveSwapSettings({
      slippageToleranceBps: 50,
      route: 'direct',
      privacy: 'confidential',
    });

    expect(component.routeMode()).toBe('direct');
    expect(component.toToken.blockchain).toBe(component.fromToken.blockchain);
    expect(component.confidentialSwap).toBeTrue();
    expect(component.isSlippageSettingsOpen).toBeFalse();
  });

  it('requests a one-click preview when an amount is pasted into From', () => {
    const balancesService = TestBed.inject(
      WalletBalancesService
    ) as unknown as WalletBalancesServiceStub;
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    const swapFlowFacade = TestBed.inject(
      SwapFlowFacade
    ) as unknown as SwapFlowFacadeStub;
    balancesService.balances = [nearBalance()];

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    walletsService.account.next(nearWallet());
    component.fromToken = {
      assetId: 'near:native',
      executionAssetId: 'nep141:wrap.near',
      symbol: 'NEAR',
      name: 'NEAR Protocol',
      color: '#2fd17c',
      decimals: 24,
      blockchain: 'near',
    };
    component.toToken = {
      assetId: 'nep141:usdc.near',
      symbol: 'USDC',
      name: 'USD Coin',
      color: '#2f8cff',
      decimals: 6,
      blockchain: 'near',
    };
    swapFlowFacade.watchQuotePreview.calls.reset();

    const input = document.createElement('input');
    const preventDefault = jasmine.createSpy('preventDefault');
    component.onAmountPaste({
      preventDefault,
      clipboardData: {
        getData: (type: string) =>
          type === 'text/plain' || type === 'text' ? '0.09' : '',
      },
      target: input,
    } as unknown as ClipboardEvent);

    expect(preventDefault).toHaveBeenCalled();
    expect(component.amount).toBe('0.09');
    expect(input.value).toBe('0.09');
    expect(swapFlowFacade.watchQuotePreview).toHaveBeenCalledWith(
      jasmine.objectContaining({
        source: jasmine.objectContaining({
          executionAssetId: 'nep141:wrap.near',
        }),
        destination: jasmine.objectContaining({
          executionAssetId: 'nep141:usdc.near',
        }),
        amount: '90000000000000000000000',
      })
    );
  });

  it('still requests a one-click preview when the pasted amount exceeds balance', () => {
    const balancesService = TestBed.inject(
      WalletBalancesService
    ) as unknown as WalletBalancesServiceStub;
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    const swapFlowFacade = TestBed.inject(
      SwapFlowFacade
    ) as unknown as SwapFlowFacadeStub;
    balancesService.balances = [nearBalance()];

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    walletsService.account.next(nearWallet());
    component.fromToken = {
      assetId: 'near:native',
      executionAssetId: 'nep141:wrap.near',
      symbol: 'NEAR',
      name: 'NEAR Protocol',
      color: '#2fd17c',
      decimals: 24,
      blockchain: 'near',
    };
    swapFlowFacade.watchQuotePreview.calls.reset();

    const input = document.createElement('input');
    component.onAmountPaste({
      preventDefault: jasmine.createSpy('preventDefault'),
      clipboardData: {
        getData: () => '5',
      },
      target: input,
    } as unknown as ClipboardEvent);

    expect(component.amount).toBe('5');
    expect(swapFlowFacade.watchQuotePreview).toHaveBeenCalledWith(
      jasmine.objectContaining({
        amount: '5000000000000000000000000',
      })
    );
  });

  it('keeps Review available when the displayed balance is stale', () => {
    const balancesService = TestBed.inject(
      WalletBalancesService
    ) as unknown as WalletBalancesServiceStub;
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    const swapFlowFacade = TestBed.inject(
      SwapFlowFacade
    ) as unknown as SwapFlowFacadeStub;
    balancesService.balances = [
      {
        ...nearBalance(),
        expiresAt: '2020-01-01T00:00:00.000Z',
      },
    ];

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    walletsService.account.next(nearWallet());
    component.fromToken = {
      assetId: 'near:native',
      executionAssetId: 'nep141:wrap.near',
      symbol: 'NEAR',
      name: 'NEAR Protocol',
      color: '#2fd17c',
      decimals: 24,
      blockchain: 'near',
    };
    component.amount = '0.09';
    swapFlowFacade.emitQuote({
      amountOut: '0.0001',
      amountOutAtomic: '100',
      expiresAt: '2099-01-01T00:00:00.000Z',
      raw: { amountOut: '100' },
    });

    expect(component.balanceLabel(component.fromToken)).not.toContain('stale');
    expect(component.canReviewSwap()).toBeTrue();
    expect(component.isPrimaryActionDisabled()).toBeFalse();
    expect(component.primaryActionLabel()).toBe('Review');
    expect(component.quoteError).toBe('');
  });

  it('keeps Review disabled when a formatted quote lacks atomic output', () => {
    const balancesService = TestBed.inject(
      WalletBalancesService
    ) as unknown as WalletBalancesServiceStub;
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    const swapFlowFacade = TestBed.inject(
      SwapFlowFacade
    ) as unknown as SwapFlowFacadeStub;
    balancesService.balances = [nearBalance()];

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    walletsService.account.next(nearWallet());
    component.fromToken = {
      assetId: 'near:native',
      executionAssetId: 'nep141:wrap.near',
      symbol: 'NEAR',
      name: 'NEAR Protocol',
      color: '#2fd17c',
      decimals: 24,
      blockchain: 'near',
    };
    component.amount = '0.09';
    swapFlowFacade.emitQuote({
      amountOut: '0.0001',
      amountOutAtomic: '',
      expiresAt: '2099-01-01T00:00:00.000Z',
      raw: { amountOutFormatted: '0.0001' },
    });

    expect(component.canReviewSwap()).toBeFalse();
    expect(component.isPrimaryActionDisabled()).toBeTrue();
  });

  it('offers a quote retry after the preview expiry passes', () => {
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    const swapFlowFacade = TestBed.inject(
      SwapFlowFacade
    ) as unknown as SwapFlowFacadeStub;

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    walletsService.account.next(nearWallet());
    component.fromToken = {
      assetId: 'near:native',
      executionAssetId: 'nep141:wrap.near',
      symbol: 'NEAR',
      name: 'NEAR Protocol',
      color: '#2fd17c',
      decimals: 24,
      blockchain: 'near',
    };
    component.amount = '0.09';
    swapFlowFacade.emitQuote({
      amountOut: '0.0001',
      amountOutAtomic: '100',
      expiresAt: '2020-01-01T00:00:00.000Z',
      raw: {
        quote: {
          amountOutFormatted: '0.0001',
        },
      },
    });

    expect(component.canReviewSwap()).toBeFalse();
    expect(component.canRetryQuote()).toBeTrue();
    expect(component.isPrimaryActionDisabled()).toBeFalse();
    expect(component.primaryActionLabel()).toBe(
      'Quote expired. Request a new quote.'
    );
  });

  it('refreshes wallet balances after confirmed settlement, not just submission', () => {
    const wallets = TestBed.inject(WalletsService);
    const loadBalances = spyOn(
      TestBed.inject(WalletBalancesService),
      'loadBalancesWithMeta'
    ).and.callThrough();
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));
    wallets.account.next(nearWallet());
    loadBalances.calls.reset();
    wallets.swapSettled.next({ traceId: 'settled-swap', status: 'SUCCESS' });
    expect(loadBalances).toHaveBeenCalledTimes(1);
    expect(loadBalances).toHaveBeenCalledWith(
      jasmine.objectContaining({ walletAddress: 'alice.near' })
    );
  });

  it('uses the testnet balance network for a .testnet wallet', () => {
    const balancesService = TestBed.inject(
      WalletBalancesService
    ) as unknown as WalletBalancesServiceStub;
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    walletsService.account.next({ account: 'alice.testnet', chainId: null });

    expect(balancesService.calls).toEqual([
      {
        walletAddress: 'alice.testnet',
        network: 'near:testnet',
      },
    ]);
  });

  it('opens Select recipient from the main CTA on cross-network swaps', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    component.crossNetworkRecipientIntentSignEnabled = true;
    walletsService.account.next({
      account: '0x0000000000000000000000000000000000000001',
      chainId: 1,
    });
    component.fromToken = {
      ...component.fromToken,
      blockchain: 'eth',
      sourceNetwork: 'eip155:1',
    };
    component.toToken = {
      assetId: 'nep141:sol-usdc.omft.near',
      symbol: 'USDC',
      name: 'USD Coin',
      color: '#2f8cff',
      decimals: 6,
      blockchain: 'sol',
      sourceNetwork: 'solana:mainnet',
    };
    component.amount = '1';
    component.recipientAddress = '';

    expect(component.needsCrossNetworkRecipientStep()).toBeTrue();
    expect(component.primaryActionLabel()).toBe('Enter a recipient address');
    expect(component.isPrimaryActionDisabled()).toBeFalse();
    expect(component.primaryActionShowsError()).toBeFalse();

    component.submitQuote();
    expect(component.isRecipientPanelOpen).toBeTrue();
  });

  it('requires a fresh wallet quote after saving a recipient during an indicative preview', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));
    const account = '0x0000000000000000000000000000000000000001';
    const walletsService = TestBed.inject(WalletsServiceStub);
    const swapFlowFacade = TestBed.inject(SwapFlowFacadeStub);
    const executableQuote = TestBed.inject(SwapExecutableQuoteCoordinatorStub);
    const openReview = spyOn(
      TestBed.inject(WalletGatewayBridgeService),
      'openSwapReview'
    );
    component.crossNetworkRecipientIntentSignEnabled = true;
    walletsService.account.next({ account, chainId: 1 });
    component.fromToken = {
      ...component.fromToken,
      assetId:
        'nep141:eth-0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48.omft.near',
      symbol: 'USDC',
      blockchain: 'eth',
      sourceNetwork: 'eip155:1',
      decimals: 6,
    };
    component.toToken = {
      assetId: 'nep141:sol-usdc.omft.near',
      symbol: 'USDC',
      name: 'USD Coin',
      color: '#2f8cff',
      decimals: 6,
      blockchain: 'sol',
      sourceNetwork: 'solana:mainnet',
    };
    TestBed.inject(WalletBalancesServiceStub).balances = [
      {
        ...nearBalance(),
        walletAddress: account,
        chainType: 'ethereum',
        network: 'eip155:1',
        assetId: component.fromToken.assetId,
        symbol: 'USDC',
        decimals: 6,
        balanceRaw: '2000000',
        source: 'evm_rpc',
      },
    ];
    component.amount = '1';
    component.recipientAddress = '';
    swapFlowFacade.watchQuotePreview.calls.reset();

    component['refreshSwapQuotePreview']();

    expect(component.recipientAddress).toBe('');
    expect(swapFlowFacade.watchQuotePreview).toHaveBeenCalledWith(
      jasmine.objectContaining({ recipient: '', account })
    );
    const preview = {
      amountOut: '900000',
      amountOutAtomic: '900000',
      expiresAt: '2099-01-01T00:00:00.000Z',
      raw: {},
    };
    swapFlowFacade.emitQuote({ ...preview, indicative: true });

    expect(component.quotedToAmountDisplay()).toBe('0.9');
    expect(component.needsCrossNetworkRecipientStep()).toBeTrue();
    expect(component.canReviewSwap()).toBeFalse();
    expect(component.primaryActionLabel()).toBe('Enter a recipient address');

    fixture.detectChanges();
    const trade: HTMLElement = fixture.nativeElement;
    expect(trade.querySelector('.exchange-notice')?.textContent).toContain(
      'Indicative estimate before destination network fees.'
    );
    expect(trade.querySelector('.swap-limit')).toBeNull();
    expect(component.slippageReceiveAtLeastLabel()).toBe('');

    component.submitQuote();
    expect(component.isRecipientPanelOpen).toBeTrue();
    const recipient = 'BYPsjxa3YuZESQz1dKuBw1QSFCSpecsm8nCQhY5xbU1Z';
    component.saveRecipientAddress(recipient);

    expect(swapFlowFacade.watchQuotePreview).toHaveBeenCalledWith(
      jasmine.objectContaining({ recipient })
    );
    expect(component.canReviewSwap()).toBeFalse();
    expect(openReview).not.toHaveBeenCalled();

    swapFlowFacade.emitPendingPreview(preview);
    expect(component.isRecipientPanelOpen).toBeTrue();
    expect(executableQuote.start).not.toHaveBeenCalled();
    expect(openReview).not.toHaveBeenCalled();

    swapFlowFacade.settleQuote();
    expect(component.isRecipientPanelOpen).toBeFalse();
    expect(component.canReviewSwap()).toBeTrue();
    expect(executableQuote.start).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({ recipient })
    );
    expect(openReview).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({
        input: jasmine.objectContaining({ recipient }),
        showRecipientBack: true,
      })
    );
    fixture.detectChanges();
    expect(trade.querySelector('.exchange-notice')).toBeNull();
    expect(trade.querySelector('.swap-limit')?.textContent).toContain(
      'Minimum received'
    );

    const resetQuotes = spyOn(swapFlowFacade, 'reset').and.callThrough();
    fixture.destroy();
    expect(resetQuotes).toHaveBeenCalledTimes(1);
  });

  it('cancels pending recipient review when switching to the destination network', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));
    const account = '0x0000000000000000000000000000000000000001';
    const recipient = '0x0000000000000000000000000000000000000002';
    const wallets = TestBed.inject(WalletsServiceStub);
    const quotes = TestBed.inject(SwapFlowFacadeStub);
    const executableQuote = TestBed.inject(SwapExecutableQuoteCoordinatorStub);
    component.crossNetworkRecipientIntentSignEnabled = true;
    wallets.account.next({ account, chainId: 1 });
    component.fromToken = {
      ...component.fromToken,
      blockchain: 'eth',
      sourceNetwork: 'eip155:1',
    };
    component.toToken = {
      ...component.toToken,
      blockchain: 'base',
      sourceNetwork: 'eip155:8453',
    };
    component.exchangeTokens = [
      {
        ...component.fromToken,
        assetId: 'base-usdc',
        blockchain: 'base',
        sourceNetwork: 'eip155:8453',
      },
      component.toToken,
    ];
    component.amount = '1';
    component.submitQuote();
    expect(component.isRecipientPanelOpen).toBeTrue();
    component.saveRecipientAddress(recipient);
    quotes.emitPendingPreview();

    wallets.account.next({ account, chainId: 8453 });
    expect(component.recipientAddress).toBe('');
    expect(quotes.watchQuotePreview).toHaveBeenCalledWith(
      jasmine.objectContaining({
        recipient: account,
        network: jasmine.objectContaining({ id: 'eip155:8453' }),
      })
    );
    quotes.emitQuote({
      amountOut: '1000000',
      amountOutAtomic: '1000000',
      expiresAt: '2099-01-01T00:00:00.000Z',
      raw: {},
    });

    expect(component.canReviewSwap()).toBeTrue();
    expect(component.isRecipientPanelOpen).toBeFalse();
    expect(executableQuote.start).not.toHaveBeenCalled();
  });

  it('keeps using the connected wallet for same-network dry quotes', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    const swapFlowFacade = TestBed.inject(
      SwapFlowFacade
    ) as unknown as SwapFlowFacadeStub;
    component.crossNetworkRecipientIntentSignEnabled = true;
    walletsService.account.next({
      account: '0x0000000000000000000000000000000000000001',
      chainId: 1,
    });
    component.fromToken = {
      ...component.fromToken,
      blockchain: 'eth',
      sourceNetwork: 'eip155:1',
    };
    component.toToken = {
      ...component.toToken,
      blockchain: 'eth',
      sourceNetwork: 'eip155:1',
    };
    component.amount = '1';
    component.recipientAddress = '';
    swapFlowFacade.watchQuotePreview.calls.reset();

    component['refreshSwapQuotePreview']();

    expect(swapFlowFacade.watchQuotePreview).toHaveBeenCalledWith(
      jasmine.objectContaining({
        recipient: '0x0000000000000000000000000000000000000001',
      })
    );
  });

  it('keeps Enter a recipient enabled while a dry preview quote is loading', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    component.crossNetworkRecipientIntentSignEnabled = true;
    walletsService.account.next({
      account: '0x0000000000000000000000000000000000000001',
      chainId: 1,
    });
    component.fromToken = {
      ...component.fromToken,
      blockchain: 'eth',
      sourceNetwork: 'eip155:1',
    };
    component.toToken = {
      assetId: 'nep141:sol-usdc.omft.near',
      symbol: 'USDC',
      name: 'USD Coin',
      color: '#2f8cff',
      decimals: 6,
      blockchain: 'sol',
      sourceNetwork: 'solana:mainnet',
    };
    component.amount = '1';
    component.recipientAddress = '';
    component['swapFlowState'] = 'requestingQuote';

    expect(component.isQuoteLoading()).toBeTrue();
    expect(component.needsCrossNetworkRecipientStep()).toBeTrue();
    expect(component.primaryActionLabel()).toBe('Enter a recipient address');
    expect(component.isPrimaryActionDisabled()).toBeFalse();
    expect(component.canReviewSwap()).toBeFalse();
  });

  it('advances from Save recipient to confirm without another main-button click', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    const balancesService = TestBed.inject(
      WalletBalancesService
    ) as unknown as WalletBalancesServiceStub;
    const swapFlowFacade = TestBed.inject(
      SwapFlowFacade
    ) as unknown as SwapFlowFacadeStub;
    const openReview = spyOn(
      TestBed.inject(WalletGatewayBridgeService),
      'openSwapReview'
    );
    component.crossNetworkRecipientIntentSignEnabled = true;
    walletsService.account.next({
      account: '0x0000000000000000000000000000000000000001',
      chainId: 1,
    });
    component.fromToken = {
      ...component.fromToken,
      assetId:
        'nep141:eth-0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48.omft.near',
      symbol: 'USDC',
      blockchain: 'eth',
      sourceNetwork: 'eip155:1',
      decimals: 6,
    };
    component.toToken = {
      assetId: 'nep141:sol-usdc.omft.near',
      symbol: 'USDC',
      name: 'USD Coin',
      color: '#2f8cff',
      decimals: 6,
      blockchain: 'sol',
      sourceNetwork: 'solana:mainnet',
    };
    component.amount = '1';
    component.isRecipientPanelOpen = true;
    balancesService.balances = [
      {
        walletId: 'wallet-1',
        walletAddress: '0x0000000000000000000000000000000000000001',
        chainType: 'ethereum',
        network: 'eip155:1',
        assetId: component.fromToken.assetId,
        symbol: 'USDC',
        decimals: 6,
        balanceRaw: '100000000',
        balanceDecimal: '100',
        source: 'evm_rpc',
        fetchedAt: '2026-08-12T12:00:00.000Z',
        expiresAt: '2099-08-12T12:00:15.000Z',
        stale: false,
      },
    ];

    component.saveRecipientAddress(
      'BYPsjxa3YuZESQz1dKuBw1QSFCSpecsm8nCQhY5xbU1Z'
    );
    expect(component.isRecipientPanelOpen).toBeTrue();

    swapFlowFacade.emitError({
      step: 'requestingQuote',
      code: 'ROUTE_UNAVAILABLE',
      message: 'Quoting for this pair is not available',
      retryable: false,
    });
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    expect(
      root.querySelector('app-recipient-address-panel [role="alert"]')
        ?.textContent
    ).toContain("This pair isn't available right now.");
    expect(component.isRecipientPanelOpen).toBeTrue();
    expect(openReview).not.toHaveBeenCalled();
    component.saveRecipientAddress(
      'BYPsjxa3YuZESQz1dKuBw1QSFCSpecsm8nCQhY5xbU1Z'
    );
    expect(swapFlowFacade.refreshQuotePreview).toHaveBeenCalledWith(
      jasmine.objectContaining({
        recipient: 'BYPsjxa3YuZESQz1dKuBw1QSFCSpecsm8nCQhY5xbU1Z',
      })
    );

    swapFlowFacade.emitState('requestingQuote');
    swapFlowFacade.emitQuote({
      amountOut: '1000000',
      amountOutAtomic: '1000000',
      expiresAt: '2099-01-01T00:00:00.000Z',
      traceId: 'trace-recipient-advance',
      raw: { amountOut: '1000000' },
      action: {
        supported: true,
        label: 'Review wallet transfer',
        description: '',
      },
    });

    expect(component.isRecipientPanelOpen).toBeFalse();
    expect(openReview).toHaveBeenCalledTimes(1);
    expect(openReview.calls.mostRecent().args[0].showRecipientBack).toBeTrue();
  });

  it('displays guest quote errors without replacing the connect-wallet action', () => {
    const timeframe = component.selectedComparisonTimeframe;
    expectComparisonRequest({ base: 'USDC', quote: 'NEAR', timeframe }).flush(
      comparisonResponse('USDC', 'NEAR', timeframe)
    );
    TestBed.inject(SwapFlowFacadeStub).emitError({
      step: 'requestingQuote',
      code: 'ROUTE_UNAVAILABLE',
      message: 'Quoting for this pair is not available',
      retryable: false,
    });
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    expect(
      root.querySelector('.exchange-notice[role="alert"]')?.textContent
    ).toContain("This pair isn't available right now.");
    expect(component.primaryActionLabel()).toBe('Connect wallet');
  });

  it('uses a confirmed foreign-network recipient in quote previews', () => {
    const balancesService = TestBed.inject(
      WalletBalancesService
    ) as unknown as WalletBalancesServiceStub;
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    const swapFlowFacade = TestBed.inject(
      SwapFlowFacade
    ) as unknown as SwapFlowFacadeStub;
    const assetsService = TestBed.inject(
      ExchangeAssetsService
    ) as unknown as ExchangeAssetsServiceStub;

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    balancesService.balances = [
      {
        walletId: 'wallet-evm',
        walletAddress: '0x0000000000000000000000000000000000000001',
        chainType: 'ethereum',
        network: 'eip155:1',
        assetId:
          'nep141:eth-0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48.omft.near',
        symbol: 'USDC',
        decimals: 6,
        balanceRaw: '10000000',
        balanceDecimal: '10',
        source: 'evm_rpc',
        fetchedAt: '2026-08-12T12:00:00.000Z',
        expiresAt: '2099-08-12T12:00:15.000Z',
        stale: false,
      },
    ];
    assetsService.tokens = [
      {
        assetId:
          'nep141:eth-0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48.omft.near',
        symbol: 'USDC',
        name: 'USD Coin',
        color: '#2f8cff',
        decimals: 6,
        blockchain: 'eth',
        contractAddress: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
      },
    ];
    component.crossNetworkRecipientIntentSignEnabled = true;
    walletsService.account.next({
      account: '0x0000000000000000000000000000000000000001',
      chainId: 1,
    });
    component.toToken = {
      assetId: 'nep141:sol-usdc.omft.near',
      symbol: 'USDC',
      name: 'USD Coin',
      color: '#2f8cff',
      decimals: 6,
      blockchain: 'sol',
    };
    component.amount = '1';
    component.saveRecipientAddress(
      'BYPsjxa3YuZESQz1dKuBw1QSFCSpecsm8nCQhY5xbU1Z'
    );

    expect(component.isForeignDestination()).toBeTrue();
    expect(swapFlowFacade.watchQuotePreview).toHaveBeenCalledWith(
      jasmine.objectContaining({
        account: '0x0000000000000000000000000000000000000001',
        recipient: 'BYPsjxa3YuZESQz1dKuBw1QSFCSpecsm8nCQhY5xbU1Z',
      })
    );
    expect(balancesService.calls).toContain(
      jasmine.objectContaining({
        walletAddress: '0x0000000000000000000000000000000000000001',
        network: 'eip155:1',
        assetIds: [
          'nep141:eth-0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48.omft.near',
        ],
      })
    );
  });

  it('shows stale balances but does not use them to authorize a quote', () => {
    const balancesService = TestBed.inject(
      WalletBalancesService
    ) as unknown as WalletBalancesServiceStub;
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    balancesService.balances = [
      {
        walletId: 'wallet-1',
        walletAddress: 'alice.near',
        chainType: 'near',
        network: 'near:mainnet',
        assetId: 'near:native',
        symbol: 'NEAR',
        decimals: 24,
        balanceRaw: '2000000000000000000000000',
        balanceDecimal: '2',
        source: 'near_rpc',
        fetchedAt: '2026-08-12T12:00:00.000Z',
        expiresAt: '2099-08-12T12:00:15.000Z',
        stale: true,
      },
    ];

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    walletsService.account.next({ account: 'alice.near', chainId: null });
    component.fromToken = { ...component.toToken, decimals: 24 };
    component.amount = '1';

    expect(component.balanceLabel(component.fromToken)).toBe('Balance: 2 NEAR');
    const swapFlowFacade = TestBed.inject(
      SwapFlowFacade
    ) as unknown as SwapFlowFacadeStub;
    const quotes = TestBed.inject(
      SwapExecutableQuoteCoordinator
    ) as unknown as SwapExecutableQuoteCoordinatorStub;
    const openReview = spyOn(
      TestBed.inject(WalletGatewayBridgeService),
      'openSwapReview'
    );
    swapFlowFacade.emitQuote({
      amountOut: '1000000',
      amountOutAtomic: '1000000',
      expiresAt: '2099-01-01T00:00:00.000Z',
      traceId: 'trace-stale',
      raw: { amountOut: '1000000' },
    });
    component.submitQuote();

    expect(component.quoteError).toBe('');
    expect(component.primaryActionLabel()).toBe(
      'Could not confirm NEAR balance'
    );
    expect(quotes.lastCancel).toHaveBeenCalled();
    expect(openReview).not.toHaveBeenCalled();
  });

  it('does not loop balance requests when the source is stale and another balance is fresh', () => {
    const balancesService = TestBed.inject(
      WalletBalancesService
    ) as unknown as WalletBalancesServiceStub;
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    balancesService.balances = [
      {
        walletId: 'wallet-1',
        walletAddress: 'alice.near',
        chainType: 'near',
        network: 'near:mainnet',
        assetId: 'near:native',
        symbol: 'NEAR',
        decimals: 24,
        balanceRaw: '2000000000000000000000000',
        balanceDecimal: '2',
        source: 'near_rpc',
        fetchedAt: '2026-08-12T12:00:00.000Z',
        expiresAt: '2099-08-12T12:00:15.000Z',
        stale: true,
      },
      {
        walletId: 'wallet-1',
        walletAddress: 'alice.near',
        chainType: 'near',
        network: 'near:mainnet',
        assetId: 'nep141:usdc.near',
        symbol: 'USDC',
        decimals: 6,
        balanceRaw: '1000000',
        balanceDecimal: '1',
        source: 'near_rpc',
        fetchedAt: '2026-08-12T12:00:00.000Z',
        expiresAt: '2099-08-12T12:00:15.000Z',
        stale: false,
      },
    ];

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    component.amount = '1';
    walletsService.account.next({ account: 'alice.near', chainId: null });

    expect(balancesService.calls.length).toBe(1);
  });

  it('loads and authorizes balances for an implicit NEAR account', () => {
    const balancesService = TestBed.inject(
      WalletBalancesService
    ) as unknown as WalletBalancesServiceStub;
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    const implicitAccount = 'a'.repeat(64);
    balancesService.balances = [
      {
        walletId: 'wallet-1',
        walletAddress: implicitAccount,
        chainType: 'near',
        network: 'near:mainnet',
        assetId: 'near:native',
        symbol: 'NEAR',
        decimals: 24,
        balanceRaw: '2000000000000000000000000',
        balanceDecimal: '2',
        source: 'near_rpc',
        fetchedAt: '2026-08-12T12:00:00.000Z',
        expiresAt: '2099-08-12T12:00:15.000Z',
        stale: false,
      },
    ];

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    walletsService.account.next({ account: implicitAccount, chainId: null });
    component.fromToken = { ...component.toToken };
    component.amount = '1';
    component.submitQuote();

    expect(balancesService.calls).toEqual([
      {
        walletAddress: implicitAccount,
        network: 'near:mainnet',
      },
    ]);
    expect(component.quoteError).toBe('');
  });

  it('opens native NEAR review with origin-chain funding', () => {
    const balancesService = TestBed.inject(
      WalletBalancesService
    ) as unknown as WalletBalancesServiceStub;
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    const swapFlowFacade = TestBed.inject(
      SwapFlowFacade
    ) as unknown as SwapFlowFacadeStub;
    const walletGateway = TestBed.inject(WalletGatewayBridgeService);
    const openReview = spyOn(walletGateway, 'openSwapReview');
    balancesService.balances = [
      {
        walletId: 'wallet-1',
        walletAddress: 'alice.near',
        chainType: 'near',
        network: 'near:mainnet',
        assetId: 'near:native',
        symbol: 'NEAR',
        decimals: 24,
        balanceRaw: '2000000000000000000000000',
        balanceDecimal: '2',
        source: 'near_rpc',
        fetchedAt: '2026-09-17T12:00:00.000Z',
        expiresAt: '2099-09-17T12:00:15.000Z',
        stale: false,
      },
    ];

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    component.fromToken = {
      assetId: 'near:native',
      executionAssetId: 'nep141:wrap.near',
      symbol: 'NEAR',
      name: 'NEAR Protocol',
      color: '#2fd17c',
      decimals: 24,
      blockchain: 'near',
    };
    component.toToken = {
      assetId: 'nep141:usdc.near',
      symbol: 'USDC',
      name: 'USD Coin',
      color: '#2f8cff',
      decimals: 6,
      blockchain: 'near',
    };
    component.amount = '1';
    walletsService.account.next({
      account: 'alice.near',
      chainId: null,
      identity: {
        connectorId: 'near',
        address: 'alice.near',
        chainType: 'near',
        walletType: 'external',
      },
    });
    swapFlowFacade.emitQuote({
      amountOut: '1000000',
      amountOutAtomic: '1000000',
      expiresAt: '2099-01-01T00:00:00.000Z',
      traceId: 'trace-review',
      raw: { amountOut: '1000000' },
    });

    component.submitQuote();

    expect(openReview).toHaveBeenCalledOnceWith(
      jasmine.objectContaining({
        traceId: 'trace-review',
        contractVersion: '2.0.0',
        input: jasmine.objectContaining({
          source: jasmine.objectContaining({
            assetId: 'near:native',
            executionAssetId: 'nep141:wrap.near',
          }),
        }),
      })
    );
    expect(walletsService.requestOpen).toHaveBeenCalledOnceWith('swap-review');
  });

  it('fails closed when the foreign-recipient backend contract is disabled', () => {
    component.crossNetworkRecipientIntentSignEnabled = false;
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    const swapFlowFacade = TestBed.inject(
      SwapFlowFacade
    ) as unknown as SwapFlowFacadeStub;

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    walletsService.account.next({
      account: '0x0000000000000000000000000000000000000001',
      chainId: 1,
    });
    component.toToken = {
      assetId: 'nep141:sol-usdc.omft.near',
      symbol: 'USDC',
      name: 'USD Coin',
      color: '#2f8cff',
      decimals: 6,
      blockchain: 'sol',
    };
    component.amount = '1';
    component.recipientAddress = 'BYPsjxa3YuZESQz1dKuBw1QSFCSpecsm8nCQhY5xbU1Z';
    swapFlowFacade.watchQuotePreview.calls.reset();

    component.submitQuote();

    expect(component.quoteError).toContain(
      'Cross-network recipients are not available'
    );
    expect(swapFlowFacade.watchQuotePreview).not.toHaveBeenCalled();
    component.openTokenSelector('to');
    expect(component.tokenSelectorTokens()).toEqual(component.exchangeTokens);
    component.openTokenSelector('from');
    expect(component.tokenSelectorTokens()).toEqual(component.exchangeTokens);
  });

  it('requests a dry quote without waiting for a wallet balance', () => {
    const balancesService = TestBed.inject(
      WalletBalancesService
    ) as unknown as WalletBalancesServiceStub;
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    const swapFlowFacade = TestBed.inject(
      SwapFlowFacade
    ) as unknown as SwapFlowFacadeStub;
    balancesService.balancesSubject = new Subject<WalletBalance[]>();

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    component.crossNetworkRecipientIntentSignEnabled = true;
    component.fromToken = {
      ...component.toToken,
      symbol: 'NEAR',
      decimals: 24,
    };
    component.toToken = {
      assetId:
        'nep141:eth-0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48.omft.near',
      symbol: 'USDC',
      name: 'USD Coin',
      color: '#2f8cff',
      decimals: 6,
      blockchain: 'eth',
    };
    component.amount = '1';
    walletsService.account.next({ account: 'alice.near', chainId: null });
    expect(balancesService.balancesSubject?.observed).toBeTrue();
    expect(swapFlowFacade.watchQuotePreview).toHaveBeenCalledWith(undefined);

    component.saveRecipientAddress(
      '0x0000000000000000000000000000000000000002'
    );

    expect(swapFlowFacade.watchQuotePreview).toHaveBeenCalledWith(
      jasmine.objectContaining({
        amount: '1000000000000000000000000',
        account: 'alice.near',
        recipient: '0x0000000000000000000000000000000000000002',
      })
    );
    expect(component.quoteError).toBe('');
  });

  it('does not authorize review from an expired balance', () => {
    const balancesService = TestBed.inject(
      WalletBalancesService
    ) as unknown as WalletBalancesServiceStub;
    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;
    balancesService.balances = [
      {
        walletId: 'wallet-1',
        walletAddress: 'alice.near',
        chainType: 'near',
        network: 'near:mainnet',
        assetId: 'near:native',
        symbol: 'NEAR',
        decimals: 24,
        balanceRaw: '2000000000000000000000000',
        balanceDecimal: '2',
        source: 'near_rpc',
        fetchedAt: '2026-08-12T12:00:00.000Z',
        expiresAt: '2026-08-12T12:00:15.000Z',
        stale: false,
      },
    ];

    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    walletsService.account.next({ account: 'alice.near', chainId: null });
    component.fromToken = {
      ...component.toToken,
      symbol: 'NEAR',
      decimals: 24,
    };
    component.amount = '1';

    expect(component.balanceLabel(component.fromToken)).toBe('Balance: 2 NEAR');
    const swapFlowFacade = TestBed.inject(
      SwapFlowFacade
    ) as unknown as SwapFlowFacadeStub;
    const openReview = spyOn(
      TestBed.inject(WalletGatewayBridgeService),
      'openSwapReview'
    );
    swapFlowFacade.emitQuote({
      amountOut: '1000000',
      amountOutAtomic: '1000000',
      expiresAt: '2099-01-01T00:00:00.000Z',
      traceId: 'trace-expired',
      raw: { amountOut: '1000000' },
    });

    component.submitQuote();

    expect(
      balancesService.calls.some(call => call.assetIds?.[0] === 'near:native')
    ).toBeTrue();
    expect(component.quoteError).toBe('');
    expect(component.primaryActionLabel()).toBe(
      'Could not confirm NEAR balance'
    );
    expect(openReview).not.toHaveBeenCalled();
  });

  it('prefers backend formatted quote amount from nested quote response', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    component.toToken = {
      ...component.toToken,
      decimals: 24,
    };
    component.amount = '100';
    component.quoteResult = {
      quote: {
        amountOut: '450318543814579873646208',
        amountOutFormatted: '0.450318543814579873646208',
      },
    };

    expect(component.toAmountDisplay()).toBe('0.450318543814579873646208');
    expect(component.swapRateLabel()).toBe('1 USDC ≈ 0.0045 NEAR');
  });

  describe('amount input formatting', () => {
    beforeEach(() => {
      expectComparisonRequest({
        base: 'USDC',
        quote: 'NEAR',
        timeframe: '1W',
      }).flush(comparisonResponse('USDC', 'NEAR', '1W'));
    });

    it('formats stored amount for display with dot decimals', () => {
      component.amount = '0.886767';
      expect(component.fromAmountDisplay()).toBe('0.886767');
    });

    it('formats large stored amounts with thousand commas', () => {
      component.amount = '10000000000.1000';
      expect(component.fromAmountDisplay()).toBe('10,000,000,000.1000');
    });

    it('sanitizes grouped display input into dot-decimal storage', () => {
      const input = document.createElement('input');
      input.value = '1,250.5';

      component.onAmountInput({ target: input } as unknown as Event);

      expect(component.amount).toBe('1250.5');
      expect(input.value).toBe('1,250.5');
    });

    it('supports entering fractional digits beyond six places', () => {
      component.amount = '0.8867671234';
      expect(component.fromAmountDisplay()).toBe('0.8867671234');
    });

    it('keeps the current amount when the input is focused', () => {
      component.amount = '0.886767';
      const input = document.createElement('input');

      component.onAmountFocus({ target: input } as unknown as FocusEvent);

      expect(component.amount).toBe('0.886767');
      expect(input.value).toBe('0.886767');
    });

    it('inserts decimal from physical Comma key regardless of keyboard layout', () => {
      const input = document.createElement('input');
      input.value = '0';
      input.setSelectionRange(1, 1);

      const preventDefault = jasmine.createSpy('preventDefault');
      component.onAmountKeydown({
        key: 'б',
        code: 'Comma',
        preventDefault,
        target: input,
      } as unknown as KeyboardEvent);

      expect(preventDefault).toHaveBeenCalled();
      expect(component.amount).toBe('0.');
      expect(input.value).toBe('0.');
      expect(input.selectionStart).toBe(2);
    });

    it('places caret after decimal so 0.1 can be entered', () => {
      const input = document.createElement('input');
      input.value = '0';
      input.setSelectionRange(1, 1);

      component.onAmountKeydown({
        key: 'б',
        code: 'Comma',
        preventDefault: jasmine.createSpy('preventDefault'),
        target: input,
      } as unknown as KeyboardEvent);

      input.value = '0.1';
      component.onAmountInput({ target: input } as unknown as Event);

      expect(component.amount).toBe('0.1');
      expect(input.value).toBe('0.1');
    });
  });

  function expectComparisonRequest(expected: {
    base: string;
    quote: string;
    timeframe: string;
  }) {
    const request = httpMock.expectOne(req => {
      return (
        req.url === `${environment.apiUrl}/api/v1/markets/comparison` &&
        req.params.get('base') === expected.base &&
        req.params.get('quote') === expected.quote &&
        req.params.get('timeframe') === expected.timeframe
      );
    });

    expect(request.request.method).toBe('GET');
    return request;
  }

  function nearWallet(): WalletAccount {
    return {
      account: 'alice.near',
      chainId: null,
      identity: {
        connectorId: 'near',
        address: 'alice.near',
        chainType: 'near',
        walletType: 'external',
      },
    };
  }

  function nearBalance(): WalletBalance {
    return {
      walletId: 'wallet-1',
      walletAddress: 'alice.near',
      chainType: 'near',
      network: 'near:mainnet',
      assetId: 'near:native',
      symbol: 'NEAR',
      decimals: 24,
      balanceRaw: '2000000000000000000000000',
      balanceDecimal: '2',
      source: 'near_rpc',
      fetchedAt: '2026-09-20T12:00:00.000Z',
      expiresAt: '2099-09-20T12:00:15.000Z',
      stale: false,
    };
  }

  function comparisonResponse(
    base: string,
    quote: string,
    timeframe: '1H' | '1D' | '1W' | '1M' | '1Y'
  ) {
    return {
      base,
      quote,
      timeframe,
      status: 'ready',
      baseToken: {
        symbol: base,
        currentPrice: 1,
        changePercent: 1.2,
        historyAvailable: true,
      },
      quoteToken: {
        symbol: quote,
        currentPrice: 4,
        changePercent: 3.4,
        historyAvailable: true,
      },
      relativeStrength: -2.2,
      series: [
        {
          symbol: base,
          points: [
            { time: 1_700_000_000, value: 100 },
            { time: 1_700_003_600, value: 101.2 },
          ],
        },
        {
          symbol: quote,
          points: [
            { time: 1_700_000_000, value: 100 },
            { time: 1_700_003_600, value: 103.4 },
          ],
        },
      ],
    };
  }

  describe('slippage exceeded guidance', () => {
    const preview: SwapQuotePreview = {
      amountOut: '1000000',
      amountOutAtomic: '1000000',
      expiresAt: '2099-01-01T00:00:00.000Z',
      traceId: 'trace-1',
      raw: { amountOut: '1000000' },
    };
    const slippageFailure = (
      overrides: Partial<{
        amountOut: string;
        minAcceptableOut: string;
        slippageTolerance: number;
      }> = {}
    ): SwapFlowError => ({
      code: 'SLIPPAGE_EXCEEDED',
      message: 'Best quote exceeds the requested slippage tolerance',
      retryable: false,
      step: 'requestingQuote',
      details: {
        providerId: 'one-click',
        amountOut: '144496',
        minAcceptableOut: '146624',
        slippageTolerance: 50,
        ...overrides,
      },
    });

    let wallets: WalletsServiceStub;
    let flow: SwapFlowFacadeStub;
    let refresh: jasmine.Spy;
    let getPolicy: jasmine.Spy;
    const refreshPreview = (): void => {
      flow.emitState('requestingQuote');
      flow.emitQuote({ ...preview, traceId: 'trace-2' });
    };
    const text = (): string =>
      (fixture.nativeElement as HTMLElement).textContent ?? '';
    const queryButton = (label: string): HTMLButtonElement | undefined =>
      Array.from(
        (
          fixture.nativeElement as HTMLElement
        ).querySelectorAll<HTMLButtonElement>('.slippage-guidance button')
      ).find(button =>
        button.textContent?.replace(/\s+/g, ' ').includes(label)
      );

    beforeEach(() => {
      expectComparisonRequest({
        base: 'USDC',
        quote: 'NEAR',
        timeframe: '1W',
      }).flush(comparisonResponse('USDC', 'NEAR', '1W'));
      wallets = TestBed.inject(WalletsServiceStub);
      wallets.account.next(nearWallet());
      wallets.drawerMode.next('swap-review');
      component.amount = '1';
      flow = TestBed.inject(SwapFlowFacadeStub);
      flow.emitQuote(preview);
      component['activeReview'] = {
        traceId: 'trace-1',
        generation: component['reviewGeneration'],
        preview,
      };
      getPolicy = TestBed.inject(SwapExecutableQuoteCoordinatorStub).getPolicy;
      refresh = flow.watchQuotePreview;
      refresh.calls.reset();
    });

    it('shows the banner with the suggested percent and role=alert', () => {
      fixture.detectChanges();
      const trade: HTMLElement = fixture.nativeElement;
      const limit = trade.querySelector('.swap-limit');
      if (!limit) throw new Error('Expected a delivery limit');
      expect(getComputedStyle(limit).display).not.toBe('none');

      wallets.swapPrepareFailed.next({
        traceId: 'trace-1',
        error: slippageFailure(),
      });
      fixture.detectChanges();

      const banner = trade.querySelector('.slippage-guidance');
      expect(banner?.querySelector('[role="alert"]')).not.toBeNull();
      expect(banner?.textContent).toContain('0.5%');
      expect(banner?.textContent).toContain('2.1%');
      expect(banner?.textContent).not.toContain('Receive at least');
      expect(getComputedStyle(limit).display).toBe('none');
      expect(wallets.requestClose).toHaveBeenCalledTimes(1);
      expect(
        (fixture.nativeElement as HTMLElement)
          .querySelector('.stat--action')
          ?.getAttribute('aria-label')
      ).toContain('too low for this swap');
    });

    it('ignores failures for another trace', () => {
      wallets.swapPrepareFailed.next({
        traceId: 'other',
        error: slippageFailure(),
      });
      fixture.detectChanges();

      expect(component.slippageGuidance).toBeUndefined();
      expect(wallets.requestClose).not.toHaveBeenCalled();
      expect(getPolicy).not.toHaveBeenCalled();
    });

    it('does not replace a wallet drawer with a late review failure', () => {
      wallets.drawerMode.next('wallet');
      wallets.swapPrepareFailed.next({
        traceId: 'trace-1',
        error: slippageFailure(),
      });

      expect(component.slippageGuidance).toBeUndefined();
      expect(wallets.requestClose).not.toHaveBeenCalled();
    });

    it('ignores a slippage rejection after the quote inputs change', () => {
      component.setConfidentialSwap(true);
      wallets.swapPrepareFailed.next({
        traceId: 'trace-1',
        error: slippageFailure(),
      });

      expect(component.slippageGuidance).toBeUndefined();
      expect(wallets.requestClose).not.toHaveBeenCalled();
    });

    it('ignores a rejection for the previous quote after automatic refresh', () => {
      refreshPreview();
      wallets.swapPrepareFailed.next({
        traceId: 'trace-1',
        error: slippageFailure(),
      });

      expect(component.slippageGuidance).toBeUndefined();
      expect(wallets.requestClose).not.toHaveBeenCalled();
      expect(getPolicy).not.toHaveBeenCalled();
    });

    it('discards guidance and ignores the pending policy when the quote refreshes', () => {
      const policy = new Subject<number>();
      getPolicy.and.returnValue(policy);
      wallets.swapPrepareFailed.next({
        traceId: 'trace-1',
        error: slippageFailure(),
      });
      expect(component.slippageGuidance).toBeDefined();
      expect(component.canApplySuggestedSlippage()).toBeFalse();

      refreshPreview();
      policy.next(1000);
      fixture.detectChanges();

      expect(component.slippageGuidance).toBeUndefined();
      expect(queryButton('Set slippage to')).toBeUndefined();
    });

    it('applies the suggested slippage, re-quotes and shows a status notice', () => {
      const save = spyOn(component, 'saveSlippageSettings').and.callThrough();
      wallets.swapPrepareFailed.next({
        traceId: 'trace-1',
        error: slippageFailure(),
      });
      fixture.detectChanges();

      queryButton('Set slippage to')?.click();
      fixture.detectChanges();

      expect(save).toHaveBeenCalledWith(210);
      expect(refresh).toHaveBeenCalled();
      expect(component.slippageGuidance).toBeUndefined();
      const notice = (fixture.nativeElement as HTMLElement).querySelector(
        '[role="status"].slippage-guidance'
      );
      expect(notice?.textContent).toContain(
        'Slippage updated to 2.1%. Review to continue.'
      );
    });

    it('requires confirmation above the high-slippage threshold', () => {
      const save = spyOn(component, 'saveSlippageSettings').and.callThrough();
      // required 647 bps -> suggested 680 bps (6.8%)
      wallets.swapPrepareFailed.next({
        traceId: 'trace-1',
        error: slippageFailure({
          amountOut: '94000',
          minAcceptableOut: '100000',
        }),
      });
      fixture.detectChanges();

      queryButton('Set slippage to')?.click();
      fixture.detectChanges();
      expect(save).not.toHaveBeenCalled();
      expect(text()).toContain('front-running (MEV / sandwich)');

      queryButton('Cancel')?.click();
      fixture.detectChanges();
      expect(component.slippageGuidance?.confirmHigh).toBeFalse();

      queryButton('Set slippage to')?.click();
      fixture.detectChanges();
      queryButton('Confirm')?.click();
      expect(save).toHaveBeenCalledWith(680);
    });

    it('discards an open high-slippage confirmation when the quote refreshes', () => {
      const save = spyOn(component, 'saveSlippageSettings');
      wallets.swapPrepareFailed.next({
        traceId: 'trace-1',
        error: slippageFailure({
          amountOut: '94000',
          minAcceptableOut: '100000',
        }),
      });
      fixture.detectChanges();
      queryButton('Set slippage to')?.click();
      expect(queryButton('Confirm')).toBeDefined();

      refreshPreview();
      fixture.detectChanges();
      component.applySuggestedSlippage();

      expect(queryButton('Confirm')).toBeUndefined();
      expect(save).not.toHaveBeenCalled();
    });

    it('hides the primary action when the suggestion exceeds the maximum', () => {
      getPolicy.and.returnValue(of(200));
      wallets.swapPrepareFailed.next({
        traceId: 'trace-1',
        error: slippageFailure(),
      });
      fixture.detectChanges();

      expect(queryButton('Set slippage to')).toBeUndefined();
      expect(queryButton('Slippage settings')).toBeDefined();
      expect(text().replace(/\s+/g, ' ')).toContain(
        '2.1% exceeds the allowed maximum of 2%'
      );
    });

    it('offers only settings when the current slippage policy is unavailable', () => {
      getPolicy.and.returnValue(
        throwError(() => new Error('Policy unavailable'))
      );
      wallets.swapPrepareFailed.next({
        traceId: 'trace-1',
        error: slippageFailure(),
      });
      fixture.detectChanges();

      expect(queryButton('Set slippage to')).toBeUndefined();
      expect(queryButton('Slippage settings')).toBeDefined();
      expect(component.quoteError).toBe('');
    });

    it('respects the editor limit if the server allows higher slippage', () => {
      getPolicy.and.returnValue(of(10_000));
      wallets.swapPrepareFailed.next({
        traceId: 'trace-1',
        error: slippageFailure({
          amountOut: '40000',
          minAcceptableOut: '100000',
        }),
      });
      fixture.detectChanges();

      expect(queryButton('Set slippage to')).toBeUndefined();
      expect(text().replace(/\s+/g, ' ')).toContain('allowed maximum of 50%');
    });
  });

  it('opens wallet connector when connect wallet is submitted without a session', () => {
    expectComparisonRequest({
      base: 'USDC',
      quote: 'NEAR',
      timeframe: '1W',
    }).flush(comparisonResponse('USDC', 'NEAR', '1W'));

    const walletsService = TestBed.inject(
      WalletsService
    ) as unknown as WalletsServiceStub;

    component.submitQuote();

    expect(walletsService.requestOpen).toHaveBeenCalled();
    expect(component.quoteError).toBe('');
  });
});
