import {
  ComponentFixture,
  TestBed,
  fakeAsync,
  tick,
} from '@angular/core/testing';
import { BehaviorSubject, of } from 'rxjs';
import {
  ActiveWalletFacade,
  type ActiveWalletState,
  type ActiveWalletBalances,
} from '@domains/wallet/application/active-wallet.facade';
import { MarketSnapshotsService } from '@shared/services/market-snapshots.service';
import { SparklineComponent } from '@shared/components/sparkline/sparkline.component';
import { CrossingArrowsIconComponent } from '@shared/components/crossing-arrows-icon/crossing-arrows-icon.component';
import { PortfolioApiService } from '../../../pages/portfolio/portfolio-api.service';
import type { PortfolioSnapshot } from '../../../pages/portfolio/portfolio.models';
import { ConnectedWalletBoardComponent } from './connected-wallet-board.component';

const wallet = {
  id: 'alice',
  providerWalletId: 'alice',
  address: 'alice.near',
  chainType: 'near',
  walletType: 'external',
  isPrimary: true,
};
const row = {
  walletId: 'alice',
  walletAddress: 'alice.near',
  chainType: 'near',
  network: 'near:mainnet',
  assetId: 'near:native',
  symbol: 'NEAR',
  decimals: 24,
  balanceRaw: '1250000000000000000000000',
  balanceDecimal: '1.25',
  source: 'near_rpc',
  fetchedAt: '2026-10-05T00:00:00Z',
  expiresAt: '2099-01-01T00:00:00Z',
  stale: false,
};

function portfolioSnapshot(
  overrides: Partial<PortfolioSnapshot> = {}
): PortfolioSnapshot {
  return {
    asOf: '2026-10-05T00:00:00Z',
    valuationCurrency: 'USD',
    totalValue: '12.5',
    unpricedPositionCount: 0,
    positions: [
      {
        walletRef: 'alice.near',
        chain: 'near',
        assetId: 'near:native',
        symbol: 'NEAR',
        quantity: '1.25',
        priceUsd: '10',
        valueUsd: '12.5',
        allocationPercent: '100',
        priceUpdatedAt: '2026-10-05T00:00:00Z',
        balanceUpdatedAt: '2026-10-05T00:00:00Z',
      },
    ],
    ...overrides,
  };
}

describe('shared active wallet details', () => {
  let fixture: ComponentFixture<ConnectedWalletBoardComponent>;
  let state: BehaviorSubject<ActiveWalletState>;
  let balances: BehaviorSubject<ActiveWalletBalances>;
  let refresh: jasmine.Spy;
  let revalidate: jasmine.Spy;
  let markets: jasmine.Spy;
  let connect: jasmine.Spy;
  let loadPortfolio: jasmine.Spy;

  beforeEach(async () => {
    state = new BehaviorSubject<ActiveWalletState>({
      wallet,
      network: 'near:mainnet',
      connected: false,
      canRequestSwap: false,
      presence: 'authenticated',
      reason: 'Connect to sign',
    });
    balances = new BehaviorSubject<ActiveWalletBalances>({
      status: 'ready',
      account: wallet.address,
      network: 'near:mainnet',
      rows: [row],
    });
    refresh = jasmine.createSpy('refresh');
    revalidate = jasmine.createSpy('revalidate');
    connect = jasmine.createSpy('connect');
    markets = jasmine.createSpy('markets').and.returnValue(of([]));
    loadPortfolio = jasmine
      .createSpy('loadPortfolio')
      .and.resolveTo(portfolioSnapshot());
    await TestBed.configureTestingModule({
      declarations: [ConnectedWalletBoardComponent, SparklineComponent],
      imports: [CrossingArrowsIconComponent],
      providers: [
        {
          provide: ActiveWalletFacade,
          useValue: {
            state$: state,
            balances$: balances,
            refreshBalances: refresh,
            revalidateBalances: revalidate,
            requestConnection: connect,
          },
        },
        { provide: MarketSnapshotsService, useValue: { load: markets } },
        { provide: PortfolioApiService, useValue: { loadPortfolio } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(ConnectedWalletBoardComponent);
    fixture.detectChanges();
  });
  afterEach(() => {
    fixture.destroy();
  });
  const text = () => document.body.textContent ?? '';
  it('renders compact header holdings without soon placeholders', fakeAsync(() => {
    tick();
    fixture.detectChanges();
    expect(text()).toContain('alice.near');
    expect(text()).toContain('1.25');
    expect(text()).toContain('NEAR · mainnet');
    expect(text()).toContain('external');
    expect(text()).toContain('Total value');
    expect(text()).toContain('Holdings');
    expect(text()).toContain('Connect to sign');
    expect(text()).toContain('Switch wallet');
    expect(text()).toContain('Cross-token swap suggestions');
    expect(text()).not.toContain('Activity');
    expect(text()).not.toContain('Send & receive');
    expect(revalidate).toHaveBeenCalledTimes(1);
    expect(markets).toHaveBeenCalledWith(['NEAR']);
    fixture.componentInstance.retryBalances();
    expect(refresh).toHaveBeenCalledTimes(1);
  }));
  it('formats long amounts with sensible precision instead of raw strings', () => {
    balances.next({
      ...balances.value,
      rows: [
        {
          ...row,
          balanceDecimal: '369383181.123456789',
          balanceRaw: '369383181123456789000000000000000',
        },
      ],
    });
    fixture.detectChanges();
    expect(text()).toContain('369,383,181.123457');
    expect(text()).not.toContain('369383181123456789');
  });

  it('copies the token-unit amount when balanceDecimal is absent', () => {
    balances.next({
      ...balances.value,
      rows: [
        {
          ...row,
          symbol: 'USDC',
          assetId: 'near:usdc',
          decimals: 6,
          balanceRaw: '1000000',
          balanceDecimal: null,
        },
      ],
    });
    fixture.detectChanges();
    const holding = fixture.componentInstance.rows[0];
    expect(holding.amountFull).toBe('1');
  });

  it('keeps mock swap suggestions out of the production drawer', () => {
    expect(fixture.componentInstance.suggestions).toEqual([]);
    expect(fixture.componentInstance.suggestionsUnavailable).toBe(true);
    fixture.componentInstance.suggestionsOpen = true;
    fixture.detectChanges();
    const panel = fixture.nativeElement.textContent as string;
    expect(panel).toContain('Swap suggestions unavailable');
    expect(panel).not.toContain('Placeholder mock data');
    expect(panel).not.toContain('Stabilize ~20% of NEAR');
    expect(
      fixture.nativeElement.querySelector('.connected-wallet-board__review-btn')
    ).toBeNull();
  });

  it('does not auto-open the suggestions sheet when demos are gated', fakeAsync(() => {
    const local = TestBed.createComponent(ConnectedWalletBoardComponent);
    local.detectChanges();
    expect(local.componentInstance.suggestionsOpen).toBe(false);
    tick(1000);
    local.detectChanges();
    expect(local.componentInstance.suggestionsOpen).toBe(false);
    local.destroy();
  }));

  it('can collapse and re-expand suggestions from the sticky control', () => {
    fixture.componentInstance.suggestionsOpen = true;
    fixture.detectChanges();
    fixture.componentInstance.toggleSuggestions();
    fixture.detectChanges();
    expect(fixture.componentInstance.suggestionsOpen).toBe(false);
    fixture.componentInstance.toggleSuggestions();
    fixture.detectChanges();
    expect(fixture.componentInstance.suggestionsOpen).toBe(true);
  });
  it('retains available rows during refresh and shows failures without empty copy', () => {
    balances.next({ ...balances.value, status: 'loading' });
    fixture.detectChanges();
    expect(text()).toContain('1.25');
    expect(text()).not.toContain('Loading balances');
    balances.next({
      ...balances.value,
      status: 'error',
      errorMessage: 'RPC unavailable',
    });
    fixture.detectChanges();
    expect(text()).toContain('RPC unavailable');
    expect(text()).not.toContain('No balance on this wallet');
  });
  it('switches identity and rows together when the shared source changes', () => {
    state.next({
      ...state.value,
      wallet: { ...wallet, id: 'bob', address: 'bob.near' },
    });
    balances.next({
      status: 'loading',
      account: 'bob.near',
      network: 'near:mainnet',
      rows: [],
    });
    fixture.detectChanges();
    expect(text()).toContain('bob.near');
    expect(text()).not.toContain('1.25');
    expect(text()).not.toContain('alice.near');
    expect(text()).toContain('Loading balances');
  });
  it('hides zero holdings only after a successful read', () => {
    balances.next({
      ...balances.value,
      rows: [{ ...row, balanceRaw: '0', balanceDecimal: '0' }],
    });
    fixture.detectChanges();
    expect(text()).toContain('No balance on this wallet detected');
  });

  it('clears the previous valuation while loading another wallet and ignores late results after logout', fakeAsync(() => {
    tick();
    expect(fixture.componentInstance.rows[0]?.usdValue).toBe(12.5);
    let finish: (snapshot: PortfolioSnapshot) => void = () => undefined;
    loadPortfolio.and.returnValue(
      new Promise<PortfolioSnapshot>(resolve => {
        finish = resolve;
      })
    );
    state.next({
      ...state.value,
      wallet: { ...wallet, id: 'bob', address: 'bob.near' },
    });
    balances.next({
      ...balances.value,
      account: 'bob.near',
      rows: [{ ...row, walletId: 'bob', walletAddress: 'bob.near' }],
    });
    expect(fixture.componentInstance.rows[0]?.usdValue).toBeNull();
    expect(fixture.componentInstance.rows[0]?.market.priceUsd).toBe(0);
    state.next({
      ...state.value,
      wallet: undefined,
      network: undefined,
      presence: 'guest',
    });
    finish(portfolioSnapshot({ totalValue: '99' }));
    tick();
    expect(fixture.componentInstance.totalWalletValueLabel).not.toContain('99');
  }));

  it('shows Price unavailable instead of $0.00 when balance load fails empty', () => {
    balances.next({
      status: 'error',
      account: wallet.address,
      network: 'near:mainnet',
      rows: [],
      errorMessage: 'RPC unavailable',
    });
    fixture.detectChanges();
    expect(fixture.componentInstance.totalWalletValueLabel).toBe(
      'Price unavailable'
    );
    expect(text()).not.toContain('$0.00');
  });

  it('uses BFF asset valuations and marks partial wallet totals', fakeAsync(() => {
    loadPortfolio.and.resolveTo(
      portfolioSnapshot({
        totalValue: '12.5',
        unpricedPositionCount: 1,
        positions: [
          {
            walletRef: 'alice.near',
            chain: 'near',
            assetId: 'near:native',
            symbol: 'NEAR',
            quantity: '1.25',
            priceUsd: '10',
            valueUsd: '12.5',
            allocationPercent: '50',
            priceUpdatedAt: '2026-10-05T00:00:00Z',
            balanceUpdatedAt: '2026-10-05T00:00:00Z',
          },
          {
            walletRef: 'alice.near',
            chain: 'near',
            assetId: 'near:usdc.different',
            symbol: 'USDC',
            quantity: '5',
            priceUsd: null,
            valueUsd: null,
            allocationPercent: null,
            priceUpdatedAt: null,
            balanceUpdatedAt: '2026-10-05T00:00:00Z',
          },
        ],
      })
    );
    balances.next({
      ...balances.value,
      rows: [
        row,
        {
          ...row,
          assetId: 'near:usdc.different',
          symbol: 'USDC',
          decimals: 6,
          balanceRaw: '5000000',
          balanceDecimal: '5',
        },
      ],
    });
    tick();
    fixture.detectChanges();
    expect(fixture.componentInstance.totalWalletValueLabel).toBe(
      '$12.50 · partial'
    );
    const near = fixture.componentInstance.rows.find(r => r.symbol === 'NEAR');
    const usdc = fixture.componentInstance.rows.find(r => r.symbol === 'USDC');
    expect(near?.usdValue).toBe(12.5);
    expect(usdc?.usdValue).toBeNull();
    expect(usdc?.usdLabel).toBe('Price unavailable');
  }));

  it('keeps distinct BFF prices for same-ticker holdings', fakeAsync(() => {
    loadPortfolio.and.resolveTo(
      portfolioSnapshot({
        totalValue: '30',
        positions: [
          {
            walletRef: 'alice.near',
            chain: 'near',
            assetId: 'near:usdc.bridged',
            symbol: 'USDC',
            quantity: '10',
            priceUsd: '1',
            valueUsd: '10',
            allocationPercent: '33',
            priceUpdatedAt: '2026-10-05T00:00:00Z',
            balanceUpdatedAt: '2026-10-05T00:00:00Z',
          },
          {
            walletRef: 'alice.near',
            chain: 'near',
            assetId: 'near:usdc.native',
            symbol: 'USDC',
            quantity: '20',
            priceUsd: '0.999',
            valueUsd: '19.98',
            allocationPercent: '67',
            priceUpdatedAt: '2026-10-05T00:00:00Z',
            balanceUpdatedAt: '2026-10-05T00:00:00Z',
          },
        ],
      })
    );
    balances.next({
      ...balances.value,
      rows: [
        {
          ...row,
          assetId: 'near:usdc.bridged',
          symbol: 'USDC',
          decimals: 6,
          balanceRaw: '10000000',
          balanceDecimal: '10',
        },
        {
          ...row,
          assetId: 'near:usdc.native',
          symbol: 'USDC',
          decimals: 6,
          balanceRaw: '20000000',
          balanceDecimal: '20',
        },
      ],
    });
    tick();
    fixture.detectChanges();
    const rows = fixture.componentInstance.rows.filter(
      r => r.symbol === 'USDC'
    );
    expect(rows).toHaveSize(2);
    expect(rows.map(r => r.market.priceUsd).sort()).toEqual([0.999, 1]);
    expect(rows.map(r => r.usdValue).sort()).toEqual([10, 19.98]);
  }));

  it('preserves the actual EVM network instead of substituting mainnet', () => {
    state.next({
      ...state.value,
      network: 'eip155:11155111',
      wallet: {
        ...wallet,
        address: '0x' + 'a'.repeat(40),
        chainType: 'ethereum',
      },
    });
    fixture.detectChanges();
    expect(text()).toContain('Unsupported · chain 11155111');
    expect(text()).not.toContain('Ethereum · chain 1');
  });
  it('opens connect flow from switch wallet', () => {
    fixture.componentInstance.switchWallet();
    expect(connect).toHaveBeenCalled();
  });
});
