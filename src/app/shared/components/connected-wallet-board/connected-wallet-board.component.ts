import {
  AfterViewInit,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  ActiveWalletFacade,
  type ActiveWalletState,
  type ActiveWalletBalances,
} from '@domains/wallet/application/active-wallet.facade';
import {
  balanceAmountExact,
  balanceQuantity,
  balanceTokenAvatarFallback,
  balanceTokenIconUrl,
  formatBalanceUsdDisplay,
} from '../../../pages/auth/profile/profile-balance-display.utils';
import { PortfolioApiService } from '../../../pages/portfolio/portfolio-api.service';
import type {
  PortfolioPosition,
  PortfolioSnapshot,
} from '../../../pages/portfolio/portfolio.models';
import { hasPositiveBalance } from '@shared/utils/balance-asset.utils';
import { MarketSnapshotsService } from '@shared/services/market-snapshots.service';
import type { WalletBalance } from '@shared/services/wallet-balances.service';
import {
  emptyMarketSnapshot,
  formatChangePercent,
  formatUsdPrice,
  marketIsDown,
  marketIsUp,
  type WalletMarketSnapshot,
} from '@shared/utils/market-display.util';
import {
  isNearWalletAddress,
  nearNetworkForAddress,
} from '@shared/utils/network.utils';
import { concat, interval, of, switchMap, type Subscription } from 'rxjs';
import {
  EVM_CHAINS,
  findKnownEvmChain,
  type EvmChainMock,
  type SupportedChainFamily,
} from './connected-wallet-board.mock';
import {
  swapSuggestionRiskLabel,
  WALLET_SWAP_SUGGESTIONS_PLACEHOLDER,
  type WalletSwapSuggestionMock,
} from './connected-wallet-board.suggestions.mock';

const MAX_TOKEN_FRACTION_DIGITS = 6;
const DUST_TOKEN_LABEL = '<0.000001';

/**
 * Mock NEAR→USDC (etc.) cards are markup samples only. Keep off in the
 * production drawer until Review swap has a real host action.
 * Flip to true on a local demo path when designing the sheet.
 */
const WALLET_SWAP_SUGGESTION_DEMOS = false;

function formatHoldingAmountDisplay(row: WalletBalance): string {
  const quantity = balanceQuantity(row);
  if (quantity === 0) {
    return '0';
  }
  const compact = quantity.toLocaleString('en-US', {
    maximumFractionDigits: MAX_TOKEN_FRACTION_DIGITS,
    minimumFractionDigits: 0,
  });
  const compactValue = Number(compact.replace(/,/g, ''));
  if (!Number.isFinite(compactValue) || compactValue === 0) {
    return DUST_TOKEN_LABEL;
  }
  return compact;
}

function parseUsdField(value: string | null | undefined): number | null {
  if (value == null || value === '') {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export type ConnectedWalletBoardRow = {
  id: string;
  symbol: string;
  amountDisplay: string;
  amountFull: string;
  usdValue: number | null;
  usdLabel: string;
  iconUrl: string;
  avatarFallback: string;
  stale: boolean;
  market: WalletMarketSnapshot;
};

const marketRefreshMs = 60_000;
/** Delay before agent suggestions sheet slides up after the wallet panel opens. */
const SUGGESTIONS_AUTO_OPEN_MS = 1000;

type PortfolioLoadStatus = 'idle' | 'loading' | 'ready' | 'error';

@Component({
  selector: 'app-connected-wallet-board',
  standalone: false,
  templateUrl: './connected-wallet-board.component.html',
})
export class ConnectedWalletBoardComponent implements AfterViewInit {
  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly destroyRef = inject(DestroyRef);
  private readonly activeWallet = inject(ActiveWalletFacade);
  private readonly marketSnapshots = inject(MarketSnapshotsService);
  private readonly portfolioApi = inject(PortfolioApiService);

  public state?: ActiveWalletState;
  public balances?: ActiveWalletBalances;
  public selectedEvmChainId: number | null = null;
  public readonly networks = EVM_CHAINS;
  /** Starts closed so the sheet can animate in when the wallet panel opens. */
  public suggestionsOpen = false;
  /** Demo mocks stay gated; production drawer shows an unavailable state. */
  public readonly suggestions: WalletSwapSuggestionMock[] =
    WALLET_SWAP_SUGGESTION_DEMOS
      ? WALLET_SWAP_SUGGESTIONS_PLACEHOLDER.slice(0, 1)
      : [];
  public readonly suggestionsUnavailable = this.suggestions.length === 0;
  public copyFeedback: string | null = null;
  private marketRequestKey: string | undefined;
  private marketSubscription: Subscription | undefined;
  private markets = new Map<string, WalletMarketSnapshot>();
  private portfolio: PortfolioSnapshot | null = null;
  private portfolioStatus: PortfolioLoadStatus = 'idle';
  private portfolioRequestKey: string | undefined;
  private portfolioRequestId = 0;
  private copyFeedbackTimer: ReturnType<typeof setTimeout> | undefined;
  private autoOpenTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    this.activeWallet.revalidateBalances();
    this.activeWallet.state$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(state => {
        this.state = state;
        this.selectedEvmChainId = state.network?.startsWith('eip155:')
          ? Number(state.network.split(':')[1])
          : null;
        this.refreshPortfolioValuation();
      });
    this.activeWallet.balances$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(state => {
        this.balances = state;
        this.refreshMarkets(state.rows);
        // Balance refreshes can change which holdings need valuation.
        this.refreshPortfolioValuation(true);
      });
    this.destroyRef.onDestroy(() => {
      if (this.autoOpenTimer != null) {
        clearTimeout(this.autoOpenTimer);
      }
    });
  }

  public ngAfterViewInit(): void {
    // Wait a beat after mount so closed→open CSS transition is visible.
    // Skip auto-open when demos are gated — no personalized cards to surface.
    if (this.suggestionsUnavailable) {
      return;
    }
    this.autoOpenTimer = setTimeout(() => {
      this.suggestionsOpen = true;
      this.changeDetector.markForCheck();
      this.autoOpenTimer = undefined;
    }, SUGGESTIONS_AUTO_OPEN_MS);
  }

  public connectForSigning(): void {
    this.activeWallet.requestConnection();
  }

  public switchWallet(): void {
    this.activeWallet.requestConnection();
  }

  public get account(): string {
    return this.state?.wallet?.address ?? '';
  }

  public get walletTypeLabel(): string {
    return this.state?.wallet?.walletType ?? 'external';
  }

  public get chainFamily(): SupportedChainFamily {
    const fromIdentity = this.state?.wallet?.chainType;
    if (
      fromIdentity === 'near' ||
      fromIdentity === 'ton' ||
      fromIdentity === 'ethereum'
    ) {
      return fromIdentity;
    }
    const account = this.account;
    if (isNearWalletAddress(account)) {
      return 'near';
    }
    return 'ethereum';
  }

  public get isEvm(): boolean {
    return this.chainFamily === 'ethereum';
  }

  public get knownActiveNetwork(): EvmChainMock | undefined {
    return findKnownEvmChain(this.selectedEvmChainId);
  }

  public get networkChipLabel(): string {
    return this.activeNetworkLabel();
  }

  public get rows(): ConnectedWalletBoardRow[] {
    return (this.balances?.rows ?? [])
      .filter(row => hasPositiveBalance(row))
      .map(row => this.toHoldingRow(row))
      .sort((left, right) => {
        const leftUsd = left.usdValue;
        const rightUsd = right.usdValue;
        const leftPriced = leftUsd != null && Number.isFinite(leftUsd);
        const rightPriced = rightUsd != null && Number.isFinite(rightUsd);
        if (leftPriced && rightPriced && leftUsd !== rightUsd) {
          return (rightUsd as number) - (leftUsd as number);
        }
        if (leftPriced !== rightPriced) {
          return leftPriced ? -1 : 1;
        }
        return left.symbol.localeCompare(right.symbol);
      });
  }

  public get totalWalletValueLabel(): string {
    const status = this.balances?.status;
    const hasHoldings = this.rows.length > 0;

    if (!hasHoldings) {
      if (status === 'loading') {
        return formatBalanceUsdDisplay(null, {
          isZeroBalance: false,
          portfolioLoading: true,
        });
      }
      if (status === 'error' || status === 'partial') {
        return formatBalanceUsdDisplay(null, { isZeroBalance: false });
      }
      if (status === 'ready') {
        return formatBalanceUsdDisplay(null, { isZeroBalance: true });
      }
      return formatBalanceUsdDisplay(null, {
        isZeroBalance: false,
        portfolioLoading: true,
      });
    }

    if (this.portfolioStatus === 'loading' || this.portfolioStatus === 'idle') {
      return formatBalanceUsdDisplay(null, {
        isZeroBalance: false,
        portfolioLoading: true,
      });
    }

    if (this.portfolioStatus === 'error' || !this.portfolio) {
      return formatBalanceUsdDisplay(null, { isZeroBalance: false });
    }

    const total = parseUsdField(this.portfolio.totalValue);
    const unpriced = this.portfolio.unpricedPositionCount ?? 0;
    if (unpriced > 0) {
      const anyPriced = this.portfolio.positions.some(
        position => parseUsdField(position.valueUsd) != null
      );
      if (!anyPriced || total == null) {
        return formatBalanceUsdDisplay(null, { isZeroBalance: false });
      }
      return `${formatBalanceUsdDisplay(total, { isZeroBalance: false })} · partial`;
    }

    return formatBalanceUsdDisplay(total, { isZeroBalance: false });
  }

  public get balancesCopy(): string {
    const status = this.balances?.status;
    if (!status) {
      return '';
    }
    if (status === 'error' || status === 'partial') {
      return this.balances?.errorMessage ?? 'Failed to load balances.';
    }
    if (status === 'loading' && this.rows.length === 0) {
      return 'Loading balances...';
    }
    if (status === 'ready' && this.rows.length === 0) {
      return 'No balance on this wallet detected';
    }
    return '';
  }

  public get showPriceColumn(): boolean {
    return this.rows.some(row => row.market.priceUsd > 0);
  }

  public get showChangeColumn(): boolean {
    return this.rows.some(
      row => row.market.priceUsd > 0 && row.market.change24hPercent !== 0
    );
  }

  public get showSparklineColumn(): boolean {
    return this.rows.some(row => this.hasSparkline(row.market));
  }

  public get showUsdColumn(): boolean {
    return (
      this.portfolioStatus === 'loading' ||
      this.portfolioStatus === 'idle' ||
      this.rows.some(
        row => row.usdValue != null && Number.isFinite(row.usdValue)
      )
    );
  }

  public activeNetworkName(): string {
    if (this.chainFamily === 'near') {
      return 'NEAR';
    }
    if (this.chainFamily === 'ton') {
      return 'TON';
    }
    return this.knownActiveNetwork?.name ?? 'EVM';
  }

  public activeNetworkLabel(): string {
    if (this.chainFamily === 'near') {
      const account = this.account;
      return nearNetworkForAddress(account) === 'near:testnet'
        ? 'NEAR · testnet'
        : 'NEAR · mainnet';
    }
    if (this.chainFamily === 'ton') {
      return this.state?.network === 'ton:testnet'
        ? 'TON · testnet'
        : 'TON · mainnet';
    }
    const known = this.knownActiveNetwork;
    if (known) {
      return `${known.name} · chain ${known.chainId}`;
    }
    if (this.selectedEvmChainId != null) {
      return `Unsupported · chain ${this.selectedEvmChainId}`;
    }
    return 'Unsupported · unknown chain';
  }

  public shortAddress(address: string): string {
    if (!address.startsWith('0x') || address.length < 12) {
      return address;
    }
    return `${address.slice(0, 6)}...${address.slice(-4)}`;
  }

  public isActiveNetwork(chain: EvmChainMock): boolean {
    return (
      this.selectedEvmChainId != null &&
      chain.chainId === this.selectedEvmChainId
    );
  }

  public retryBalances(): void {
    this.activeWallet.refreshBalances();
    this.refreshPortfolioValuation(true);
  }

  public toggleSuggestions(): void {
    this.suggestionsOpen = !this.suggestionsOpen;
  }

  public riskLabel(suggestion: WalletSwapSuggestionMock): string {
    return swapSuggestionRiskLabel(suggestion.risk);
  }

  public priceLabel(market: WalletMarketSnapshot): string {
    if (!(market.priceUsd > 0)) {
      return '';
    }
    return formatUsdPrice(market.priceUsd);
  }

  public changeLabel(market: WalletMarketSnapshot): string {
    if (!(market.priceUsd > 0)) {
      return '';
    }
    return formatChangePercent(market.change24hPercent);
  }

  public isTokenUp(market: WalletMarketSnapshot): boolean {
    return marketIsUp(market);
  }

  public isTokenDown(market: WalletMarketSnapshot): boolean {
    return marketIsDown(market);
  }

  public sparklineLabel(row: ConnectedWalletBoardRow): string {
    return `${row.symbol} 7-day price trend`;
  }

  public hasSparkline(market: WalletMarketSnapshot): boolean {
    if (market.sparkline7d.length < 2) {
      return false;
    }
    return market.sparkline7d.some(value => value !== 0);
  }

  public tokenIconUrl(symbol: string): string {
    return balanceTokenIconUrl(symbol.trim().toUpperCase());
  }

  public tokenAvatarFallback(symbol: string): string {
    return balanceTokenAvatarFallback(symbol.trim().toUpperCase());
  }

  public async copyText(value: string, feedback = 'Copied'): Promise<void> {
    const trimmed = value.trim();
    if (!trimmed) {
      return;
    }
    try {
      await navigator.clipboard.writeText(trimmed);
      this.showCopyFeedback(feedback);
    } catch {
      this.showCopyFeedback('Copy failed');
    }
  }

  public copyWalletAddress(): void {
    void this.copyText(this.account, 'Address copied');
  }

  public copyAmount(row: ConnectedWalletBoardRow): void {
    void this.copyText(row.amountFull, 'Amount copied');
  }

  public reviewSwap(suggestion: WalletSwapSuggestionMock): void {
    if (this.suggestionsUnavailable) {
      return;
    }
    // Markup-only demo path — Token Exchange prefill lands in a follow-up.
    void suggestion.id;
  }

  private toHoldingRow(row: WalletBalance): ConnectedWalletBoardRow {
    const symbol = row.symbol.trim().toUpperCase();
    const snapshot = this.markets.get(symbol) ?? emptyMarketSnapshot(symbol);
    const position = this.portfolioPositionFor(row);
    const quantity = balanceQuantity(row);
    const usdValue = parseUsdField(position?.valueUsd ?? null);
    const bffPrice = parseUsdField(position?.priceUsd ?? null);
    // Prefer BFF asset-specific price so same-ticker holdings stay distinct.
    const market: WalletMarketSnapshot = {
      ...snapshot,
      priceUsd:
        bffPrice != null && bffPrice > 0
          ? bffPrice
          : this.portfolioStatus === 'ready'
            ? 0
            : snapshot.priceUsd,
    };

    return {
      id: `${row.network}:${row.assetId}`,
      symbol: row.symbol,
      amountDisplay: formatHoldingAmountDisplay(row),
      amountFull: balanceAmountExact(row),
      usdValue,
      usdLabel: formatBalanceUsdDisplay(usdValue, {
        isZeroBalance: quantity === 0,
        portfolioLoading:
          this.portfolioStatus === 'loading' || this.portfolioStatus === 'idle',
      }),
      iconUrl: balanceTokenIconUrl(symbol),
      avatarFallback: balanceTokenAvatarFallback(symbol),
      stale: row.stale,
      market,
    };
  }

  private portfolioPositionFor(
    balance: WalletBalance
  ): PortfolioPosition | undefined {
    const positions = this.portfolio?.positions ?? [];
    return (
      positions.find(position => position.assetId === balance.assetId) ??
      positions.find(
        position =>
          position.symbol === balance.symbol &&
          position.walletRef === balance.walletAddress
      )
    );
  }

  private refreshPortfolioValuation(force = false): void {
    const account = this.account.trim();
    const network = this.state?.network?.trim() ?? '';
    if (!account || !network) {
      this.portfolio = null;
      this.portfolioStatus = 'idle';
      this.portfolioRequestKey = undefined;
      return;
    }

    const key = `${account}|${network}`;
    if (!force && key === this.portfolioRequestKey) {
      return;
    }

    this.portfolioRequestKey = key;
    const requestId = ++this.portfolioRequestId;
    this.portfolioStatus = 'loading';

    void this.portfolioApi
      .loadPortfolio({ walletAddress: account, network })
      .then(snapshot => {
        if (requestId !== this.portfolioRequestId) {
          return;
        }
        this.portfolio = snapshot;
        this.portfolioStatus = 'ready';
        this.changeDetector.markForCheck();
      })
      .catch(() => {
        if (requestId !== this.portfolioRequestId) {
          return;
        }
        this.portfolio = null;
        this.portfolioStatus = 'error';
        this.changeDetector.markForCheck();
      });
  }

  private showCopyFeedback(message: string): void {
    this.copyFeedback = message;
    if (this.copyFeedbackTimer != null) {
      clearTimeout(this.copyFeedbackTimer);
    }
    this.copyFeedbackTimer = setTimeout(() => {
      this.copyFeedback = null;
      this.copyFeedbackTimer = undefined;
    }, 1600);
  }

  private refreshMarkets(rows: WalletBalance[]): void {
    const symbols = [
      ...new Set(
        rows
          .filter(row => hasPositiveBalance(row))
          .map(row => row.symbol.trim().toUpperCase())
          .filter(symbol => symbol.length > 0)
      ),
    ].sort();
    const key = symbols.join(',');
    if (key === this.marketRequestKey) {
      return;
    }

    this.marketRequestKey = key;
    this.marketSubscription?.unsubscribe();
    this.marketSubscription = undefined;
    if (!key) {
      this.markets = new Map();
      return;
    }

    this.marketSubscription = concat(of(0), interval(marketRefreshMs))
      .pipe(
        switchMap(() => this.marketSnapshots.load(symbols)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(snapshots => {
        if (this.marketRequestKey !== key) {
          return;
        }
        this.markets = new Map(
          snapshots.map(snapshot => [snapshot.symbol, snapshot])
        );
      });
  }
}
