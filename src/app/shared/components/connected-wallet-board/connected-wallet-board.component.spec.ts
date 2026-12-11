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

describe('shared active wallet details', () => {
  let fixture: ComponentFixture<ConnectedWalletBoardComponent>;
  let state: BehaviorSubject<ActiveWalletState>;
  let balances: BehaviorSubject<ActiveWalletBalances>;
  let refresh: jasmine.Spy;
  let revalidate: jasmine.Spy;
  let markets: jasmine.Spy;
  let connect: jasmine.Spy;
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
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(ConnectedWalletBoardComponent);
    fixture.detectChanges();
  });
  afterEach(() => {
    fixture.destroy();
  });
  const text = () => document.body.textContent ?? '';
  it('renders compact header holdings without soon placeholders', () => {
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
  });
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
  it('auto-opens swap suggestions when the wallet board mounts', fakeAsync(() => {
    const local = TestBed.createComponent(ConnectedWalletBoardComponent);
    local.detectChanges();
    expect(local.componentInstance.suggestionsOpen).toBe(false);
    expect(local.componentInstance.suggestions.length).toBe(1);
    tick(1000);
    local.detectChanges();
    expect(local.componentInstance.suggestionsOpen).toBe(true);
    const sheet = local.nativeElement.querySelector(
      '.connected-wallet-board__sheet'
    ) as HTMLElement;
    expect(sheet.classList.contains('connected-wallet-board__sheet--open')).toBe(
      true
    );
    expect(sheet.getAttribute('aria-hidden')).toBe('false');
    expect(local.nativeElement.textContent).toContain('Placeholder mock data');
    expect(local.nativeElement.textContent).toContain('Review swap');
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
