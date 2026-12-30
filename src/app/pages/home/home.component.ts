import {
  LinkedWalletBalancesFacade,
  type LinkedBalancesState,
  type LinkedTokenHolding,
} from '@domains/wallet/application/linked-wallet-balances.facade';
import { tokenBalance } from '@shared/utils/balance-asset.utils';
import {
  afterNextRender,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  NgZone,
  ViewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpClient } from '@angular/common/http';
import { WalletsService } from '@shared/mfe/wallets/wallets.service';
import { ExchangeAssetsService } from '@shared/services/exchange-assets.service';
import { MarketSnapshotsService } from '@shared/services/market-snapshots.service';
import {
  WalletBalance,
  WalletBalancesService,
} from '@shared/services/wallet-balances.service';
import { SwapExecutableQuoteCoordinator } from '@domains/exchange/application/swap-executable-quote.coordinator';
import {
  formatCompactUsd,
  hostnameLabel,
  type WalletMarketSnapshot,
  type WalletMarketSocialLink,
} from '@shared/utils/market-display.util';
import { explorerUrlForToken } from '@shared/utils/token-explorer.utils';
import {
  TOKEN_PROJECT_MOCKS,
  type TokenProjectMock,
} from './token-project.mock';
import { catchError, EMPTY, map, of, Subscription, timer } from 'rxjs';
import { ExchangeToken } from '@shared/models/exchange-token.model';
import {
  SwapFlowFacade,
  type SwapFormInput,
} from '@domains/exchange/application/swap-flow.facade';
import type {
  SwapFlowState,
  SwapQuotePreview,
} from '@domains/exchange/models/swap.models';
import { environment } from '../../../environments/environment';
import {
  changeClass as changePriceClass,
  formatPercent as formatPricePercent,
  formatPrice as formatCurrencyPrice,
  formatSwapFiatEstimate,
  isFreshAssetPrice,
} from './home-price.utils';
import {
  AMOUNT_DECIMAL_SEPARATOR,
  atomicToDecimal,
  decimalToAtomic,
  displayHasDecimalSeparator,
  formatSwapAmountDisplay,
  isCanonicalDecimalAmount,
  normalizeAmountInputChars,
  normalizeAmountStorage as normalizeSwapAmountStorage,
  resolveAmountKeydownAction,
} from '@shared/utils/amount-format.utils';
import { formatTokenEquivalentLabel } from '@shared/utils/token-equivalent-format.utils';
import {
  EXCHANGE_TOKEN_ICON_URLS,
  enrichExchangeToken,
  resolveExchangeTokenIconUrl,
  tokenAvatarFallback,
  tokenAvatarLabel,
} from '@shared/utils/token-avatar.utils';
import type { MarketOverviewChartSeries } from '@shared/components/market-overview-chart/market-overview-chart.component';
import {
  DEFAULT_SLIPPAGE_TOLERANCE_BPS,
  MAX_SLIPPAGE_TOLERANCE_BPS,
  formatSlippagePercentLabel,
  minimumReceivedAtomic,
  type SwapRouteMode,
  type SwapSettingsSelection,
} from '@vodis/cs-ui';
import {
  networkLabel,
  recipientAddressError,
  destinationMemoError,
  walletBlockchain,
} from '@shared/utils/network.utils';
import {
  ActiveWalletFacade,
  type ActiveWalletState,
} from '@domains/wallet/application/active-wallet.facade';
import { WalletGatewayBridgeService } from '@shared/mfe/wallets/wallet-gateway.bridge.service';
import type { WalletSwapReview } from '@mfe-contracts/swap-review.types';
import {
  HIGH_SLIPPAGE_WARNING_BPS,
  parseSlippageExceeded,
  suggestSlippageBps,
  swapRecoveryMessage,
} from '@domains/exchange/models/swap-flow-error';
import { createTraceId } from '@core/trace/create-trace-id';

type TokenSelectorSide = 'from' | 'to';

interface SlippageGuidance {
  currentBps: number;
  suggestedBps: number | undefined;
  maximumBps?: number;
  confirmHigh: boolean;
}

type ComparisonTimeframe = '1H' | '1D' | '1W' | '1M' | '1Y';
type MarketChartMode = 'price' | 'relative';

/**
 * Timeframes the BFF `/markets/comparison` endpoint currently accepts.
 * Keep 1M/1Y out of the UI until backend support ships.
 */
const BFF_COMPARISON_TIMEFRAMES: readonly ComparisonTimeframe[] = [
  '1H',
  '1D',
  '1W',
] as const;

/** Expected lookback in seconds — used for limited-history notes. */
const COMPARISON_LOOKBACK_SECS: Record<ComparisonTimeframe, number> = {
  '1H': 3_600,
  '1D': 86_400,
  '1W': 604_800,
  '1M': 2_592_000,
  '1Y': 31_536_000,
};

/** Omit placeholder dashes so Confirm swap never shows raw "—". */
function optionalFiatField(
  value: string
): { fiatValue: string } | Record<string, never> {
  const trimmed = value.trim();
  if (!trimmed || trimmed === '—' || trimmed === '-' || trimmed === '–') {
    return {};
  }
  return { fiatValue: trimmed };
}

interface MarketComparisonToken {
  symbol: string;
  name?: string;
  icon?: string;
  currentPrice?: number;
  changePercent?: number;
  historyAvailable: boolean;
}

interface MarketComparisonPoint {
  time: number;
  value: number;
}

interface MarketComparisonSeries {
  symbol: string;
  points: MarketComparisonPoint[];
}

interface MarketComparisonResponse {
  base: string;
  quote: string;
  timeframe: ComparisonTimeframe;
  status: 'ready' | 'partial' | 'unavailable';
  baseToken: MarketComparisonToken;
  quoteToken: MarketComparisonToken;
  relativeStrength?: number;
  series: MarketComparisonSeries[];
}

interface ComparisonChartSeries {
  symbol: string;
  points: MarketComparisonPoint[];
  color?: string;
}

@Component({
  selector: 'app-home',
  standalone: false,
  templateUrl: './home.component.html',
  styleUrls: ['./home.component.scss'],
})
export class HomeComponent {
  private readonly destroyRef = inject(DestroyRef);
  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly ngZone = inject(NgZone);
  private readonly maxAmountFractionDigits = 18;

  public exchangeTokens: ExchangeToken[] = [
    {
      symbol: 'USDC',
      name: 'USD Coin',
      assetId:
        'nep141:eth-0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48.omft.near',
      color: '#2f8cff',
      blockchain: 'eth',
      decimals: 6,
      icon: 'https://s2.coinmarketcap.com/static/img/coins/128x128/3408.png',
    },
    {
      symbol: 'NEAR',
      name: 'NEAR Protocol',
      assetId: 'near:native',
      executionAssetId: 'nep141:wrap.near',
      color: '#2fd17c',
      blockchain: 'near',
      decimals: 24,
      icon: 'https://s2.coinmarketcap.com/static/img/coins/128x128/6535.png',
    },
  ];

  public amount = '';
  /** After the From amount field is edited, empty/zero can show in the CTA. */
  private amountFieldTouched = false;
  /** When set by clicking To balance, shown in the To field instead of the quote. */
  public toAmountManual = '';
  public walletAddress = '';
  public walletChainId: number | null = null;
  public walletChainType:
    | 'ethereum'
    | 'near'
    | 'ton'
    | 'solana'
    | 'bitcoin'
    | undefined;
  public fromToken = this.exchangeTokens[0];
  public toToken = this.exchangeTokens[1];
  public isTokenSelectorOpen = false;
  public tokenSelectorSide: TokenSelectorSide | null = null;
  public isRecipientPanelOpen = false;
  public isSlippageSettingsOpen = false;
  private maxRequestVersion = 0;
  public maxSlippageBps = 1000;
  public swapType: 'EXACT_INPUT' | 'EXACT_OUTPUT' = 'EXACT_INPUT';
  public receiveAmount = '';

  private requestedAmount(): string | undefined {
    return this.toBaseUnits(
      this.swapType === 'EXACT_OUTPUT' ? this.receiveAmount : this.amount,
      this.swapType === 'EXACT_OUTPUT'
        ? this.toToken.decimals
        : this.fromToken.decimals
    );
  }

  public slippageToleranceBps = DEFAULT_SLIPPAGE_TOLERANCE_BPS;
  public confidentialSwap = false;
  public slippageDraftBps = DEFAULT_SLIPPAGE_TOLERANCE_BPS;
  public recipientAddress = '';
  /** After Save recipient, advance into confirm once the quote is ready. */
  private advanceToReviewAfterRecipient = false;
  private removedCatalogAssets = new Set<string>();
  public destinationMemo = '';
  public crossNetworkRecipientIntentSignEnabled =
    environment.crossNetworkRecipientIntentSignEnabled;
  public swapFlowState: SwapFlowState = 'idle';
  public quoteError = '';
  public quotePreview: SwapQuotePreview | undefined;
  public quoteResult: Record<string, unknown> | undefined;
  public intentHash = '';
  public comparison?: MarketComparisonResponse;
  public comparisonChartSeries: MarketOverviewChartSeries[] = [];
  public comparisonLoading = true;
  public comparisonError = '';
  public selectedComparisonTimeframe: ComparisonTimeframe = '1W';
  public selectedMarketChartMode: MarketChartMode = 'price';
  public readonly comparisonTimeframes: ComparisonTimeframe[] = [
    ...BFF_COMPARISON_TIMEFRAMES,
  ];
  /** Temporary display labels until market/product metadata comes from the BFF. */
  public readonly marketMetaMock = {
    market: 'Spot',
    product: 'Token Exchange',
  } as const;
  public showAdvancedMarketView = false;
  /** Mobile-only: flip the swap/market card to the Market Overview face. */
  public showMobileMarketFace = false;
  /** Matches the exchange layout breakpoint where the flip card is active. */
  public isMobileSwapMarketLayout = false;
  /** Explicit card height so both absolute faces can animate without layout jumps. */
  public mobileSwapMarketCardHeight = '';
  private mobileSwapMarketMq: MediaQueryList | null = null;
  private mobileSwapMarketHeightFrame = 0;
  private mobileSwapMarketResizeObserver: ResizeObserver | null = null;
  public handleMobileSwapMarketLayoutChange(
    event: Pick<MediaQueryListEvent, 'matches'>
  ): void {
    this.isMobileSwapMarketLayout = event.matches;
    if (!event.matches) {
      this.showMobileMarketFace = false;
      this.mobileSwapMarketCardHeight = '';
    } else {
      this.queueMobileSwapMarketHeightSync();
    }
    this.changeDetector.markForCheck();
  }

  private readonly onMobileSwapMarketMqChange = (
    event: MediaQueryListEvent
  ): void => {
    this.handleMobileSwapMarketLayoutChange(event);
  };
  public exchangeAssetsLoading = false;
  public exchangeAssetsError = '';
  public balancesLoading = false;
  public balancesError = '';
  public reviewBusy = false;
  public reviewActionError = '';

  @ViewChild('fromAmountInput')
  private fromAmountInput?: ElementRef<HTMLInputElement>;
  @ViewChild('toAmountInput')
  private toAmountInput?: ElementRef<HTMLInputElement>;
  @ViewChild('swapMarketFlipCard')
  private swapMarketFlipCard?: ElementRef<HTMLElement>;
  @ViewChild('swapMarketFlipFront')
  private swapMarketFlipFront?: ElementRef<HTMLElement>;
  @ViewChild('swapMarketFlipBack')
  private swapMarketFlipBack?: ElementRef<HTMLElement>;

  private walletBalances: WalletBalance[] = [];
  private reviewBalanceSub?: Subscription;
  private reviewQuote?: { cancel: () => void };
  private reviewGeneration = 0;
  private tokenMarkets = new Map<string, WalletMarketSnapshot>();
  private comparisonRequestKey = '';
  public activeWallet: ActiveWalletState = {
    connected: false,
    canRequestSwap: false,
    presence: 'guest',
    reason: 'Sign in to use your wallet.',
  };
  private walletContextKey = '';
  private activeReview?: {
    traceId: string;
    generation: number;
    preview: SwapQuotePreview;
  };
  /** Inline guidance after a prepare failed with SLIPPAGE_EXCEEDED. */
  public slippageGuidance?: SlippageGuidance;
  public slippageUpdatedNotice = '';
  @ViewChild('slippageApplyButton')
  private slippageApplyButton?: ElementRef<HTMLButtonElement>;
  @ViewChild('slippageConfirmButton')
  private slippageConfirmButton?: ElementRef<HTMLButtonElement>;
  public linkedBalances: LinkedBalancesState = {
    holdings: [],
    loading: false,
    incomplete: false,
  };
  public tokenSelectionBusy = false;
  public tokenSelectionError = '';
  private tokenSelectionVersion = 0;
  private readonly linkedBalancesFacade = inject(LinkedWalletBalancesFacade);

  constructor(
    private readonly httpClient: HttpClient,
    private readonly walletsService: WalletsService,
    private readonly swapFlowFacade: SwapFlowFacade,
    private readonly exchangeAssetsService: ExchangeAssetsService,
    private readonly marketSnapshots: MarketSnapshotsService,
    private readonly activeWalletFacade: ActiveWalletFacade,
    private readonly walletBalancesService: WalletBalancesService,
    private readonly executableQuotes: SwapExecutableQuoteCoordinator,
    private readonly walletGatewayBridge: WalletGatewayBridgeService
  ) {
    this.linkedBalancesFacade.state$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(state => {
        this.linkedBalances = state;
      });
    this.destroyRef.onDestroy(() => this.closeTokenSelector());
    this.activeWalletFacade.revalidateBalances();
    this.activeWalletFacade.state$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(state => {
        const previous = this.activeWallet;
        if (
          previous.userId !== state.userId ||
          previous.sessionId !== state.sessionId
        )
          this.closeTokenSelector();
        if (
          previous.userId !== state.userId ||
          previous.sessionId !== state.sessionId ||
          previous.wallet?.id !== state.wallet?.id ||
          previous.network !== state.network
        ) {
          this.walletBalances = [];
          this.balancesError = '';
        }
        this.activeWallet = state;
        const key = [
          state.userId,
          state.sessionId,
          state.wallet?.id,
          state.network,
          state.canRequestSwap,
        ].join('|');
        if (key === this.walletContextKey) return;
        this.walletContextKey = key;
        this.walletAddress = state.wallet?.address ?? '';
        this.walletChainId = state.network?.startsWith('eip155:')
          ? Number(state.network.split(':')[1])
          : null;
        const chainType = state.wallet?.chainType;
        this.walletChainType =
          chainType === 'near' ||
          chainType === 'ethereum' ||
          chainType === 'ton' ||
          chainType === 'solana' ||
          chainType === 'bitcoin'
            ? chainType
            : undefined;
        this.recipientAddress = '';
        this.destinationMemo = '';
        this.closeRecipientPanel();
        this.swapFlowFacade.reset();
        this.alignSelectionsToWallet();
        this.refreshSwapQuotePreview();
      });
    this.activeWalletFacade.balances$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(state => {
        this.walletBalances = state.rows;
        this.balancesLoading = state.status === 'loading';
        this.balancesError =
          state.errorMessage ??
          (state.status === 'idle'
            ? this.activeWallet.wallet
              ? 'Select a wallet network to load balances.'
              : 'Select an active wallet to view holdings.'
            : '');
      });
    this.exchangeAssetsService
      .watchPrices()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(tokens => {
        const catalog = new Map(tokens.map(token => [token.assetId, token]));
        const identity = (token: ExchangeToken) =>
          JSON.stringify([
            token.assetId,
            token.balanceAssetId,
            token.executionAssetId,
            token.blockchain,
            token.contractAddress,
            token.decimals,
            token.sourceNetwork,
          ]);
        const nextFrom = catalog.get(this.fromToken.assetId);
        const nextTo = catalog.get(this.toToken.assetId);
        const changed =
          !nextFrom ||
          !nextTo ||
          identity(nextFrom) !== identity(this.fromToken) ||
          identity(nextTo) !== identity(this.toToken);
        this.removedCatalogAssets = new Set(
          [this.fromToken.assetId, this.toToken.assetId].filter(
            id => !catalog.has(id)
          )
        );
        this.exchangeTokens = tokens.map(token => this.enrichToken(token));
        if (this.isTokenSelectorOpen) this.refreshSelectorBalances();
        if (nextFrom) this.fromToken = this.enrichToken(nextFrom);
        if (nextTo) this.toToken = this.enrichToken(nextTo);
        if (changed) {
          this.closeRecipientPanel();
          this.cancelPendingReview();
          this.swapFlowFacade.watchQuotePreview(undefined);
          this.quotePreview = undefined;
          if (nextFrom && nextTo) this.refreshSwapQuotePreview();
        }
        this.changeDetector.markForCheck();
      });
    // Re-evaluate time-based quote/balance eligibility even without wallet events.
    timer(1_000, 1_000)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.changeDetector.markForCheck());

    this.walletsService.swapSubmitted
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(result => {
        if (!result || result.traceId !== this.activeReview?.traceId) return;
        this.activeReview = undefined;
        this.swapFlowFacade.reset();
        this.intentHash = result.intentHash;
      });

    this.walletsService.swapPreviewRefreshRequested
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(traceId => {
        if (!traceId || traceId !== this.activeReview?.traceId) return;
        this.activeReview = undefined;
        this.refreshSwapQuotePreview();
      });

    this.walletsService.swapPrepareFailed
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ traceId, error }) => {
        const review = this.activeReview;
        if (
          !traceId ||
          traceId !== review?.traceId ||
          this.reviewGeneration !== review.generation ||
          this.quotePreview !== review.preview ||
          this.walletsService.drawerMode.value !== 'swap-review' ||
          error.code !== 'SLIPPAGE_EXCEEDED'
        ) {
          return;
        }
        this.activeReview = undefined;
        const details = parseSlippageExceeded(error);
        const guidance: SlippageGuidance = {
          currentBps: this.slippageToleranceBps,
          suggestedBps:
            details?.slippageToleranceBps === this.slippageToleranceBps
              ? suggestSlippageBps(details)
              : undefined,
          confirmHigh: false,
        };
        this.slippageUpdatedNotice = '';
        this.slippageGuidance = guidance;
        this.walletsService.requestClose();
        this.changeDetector.markForCheck();

        if (guidance.suggestedBps === undefined) return;
        this.executableQuotes
          .getPolicy()
          .pipe(
            catchError(() => EMPTY),
            takeUntilDestroyed(this.destroyRef)
          )
          .subscribe(maximumBps => {
            if (this.slippageGuidance !== guidance) return;
            this.slippageGuidance = {
              ...guidance,
              maximumBps: Math.min(maximumBps, MAX_SLIPPAGE_TOLERANCE_BPS),
            };
            this.changeDetector.markForCheck();
          });
      });

    this.swapFlowFacade.state$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(state => {
        this.swapFlowState = state;
        if (state === 'idle') this.maybeAdvanceFromRecipientToReview();
      });

    this.swapFlowFacade.quotePreview$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(preview => {
        if (preview !== this.quotePreview && this.slippageGuidance) {
          this.slippageGuidance = undefined;
          this.changeDetector.markForCheck();
        }
        this.quotePreview = preview;
        this.quoteResult = preview?.raw;
        if (
          this.swapType === 'EXACT_OUTPUT' &&
          preview?.amountInAtomic &&
          /^\d+$/.test(preview.amountInAtomic)
        ) {
          this.amount = atomicToDecimal(
            preview.amountInAtomic,
            this.tokenDecimals(this.fromToken.decimals)
          );
        }
        this.syncAmountFieldsFromQuote();
        this.queueMobileSwapMarketHeightSync();
        this.maybeAdvanceFromRecipientToReview();
      });

    this.walletsService.swapReviewBackRequested
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(traceId => {
        if (!traceId || traceId !== this.activeReview?.traceId) return;
        this.activeReview = undefined;
        this.returnToRecipientFromReview();
      });

    this.swapFlowFacade.error$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(error => {
        this.quoteError = error ? swapRecoveryMessage(error) : '';
      });

    this.swapFlowFacade.intentHash$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(intentHash => {
        this.intentHash = intentHash ?? '';
      });

    this.destroyRef.onDestroy(() => {
      this.closeRecipientPanel();
      this.cancelPendingReview();
      this.swapFlowFacade.reset();
      this.mobileSwapMarketMq?.removeEventListener(
        'change',
        this.onMobileSwapMarketMqChange
      );
      this.mobileSwapMarketResizeObserver?.disconnect();
      this.mobileSwapMarketResizeObserver = null;
      if (typeof window !== 'undefined' && this.mobileSwapMarketHeightFrame) {
        window.cancelAnimationFrame(this.mobileSwapMarketHeightFrame);
      }
    });
    this.bindMobileSwapMarketLayout();
    afterNextRender(() => {
      this.bindMobileSwapMarketResizeObserver();
      this.queueMobileSwapMarketHeightSync();
    });
    this.loadExchangeAssets();
    this.loadMarketComparison();
  }

  private bindMobileSwapMarketLayout(): void {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return;
    }
    this.mobileSwapMarketMq = window.matchMedia('(max-width: 1100px)');
    this.isMobileSwapMarketLayout = this.mobileSwapMarketMq.matches;
    this.mobileSwapMarketMq.addEventListener(
      'change',
      this.onMobileSwapMarketMqChange
    );
    if (this.isMobileSwapMarketLayout) {
      this.queueMobileSwapMarketHeightSync();
    }
  }

  public submitQuote(): void {
    if (!this.activeWallet.wallet) {
      this.quoteError = '';
      this.activeWalletFacade.requestConnection();
      return;
    }

    const amount = this.requestedAmount();

    if (!amount || /^0+$/.test(amount)) {
      this.quoteError = `Enter a valid ${this.fromToken.symbol} amount.`;
      return;
    }

    // Cross-network: collect recipient in the side dialog before confirm.
    if (this.needsCrossNetworkRecipientStep()) {
      this.quoteError = '';
      this.openRecipientPanel();
      return;
    }

    const recipientError = this.recipientValidationError();
    if (recipientError) {
      this.quoteError = recipientError;
      if (this.isForeignDestination()) this.openRecipientPanel();
      return;
    }

    if (this.fundingSourceError()) {
      return;
    }

    if (this.canReviewSwap()) {
      this.beginSwapReview(amount);
      return;
    }

    this.refreshSwapQuotePreview(true);
  }

  public isQuoteLoading(): boolean {
    return (
      this.swapFlowState === 'requestingQuote' ||
      this.swapFlowState === 'validating' ||
      this.swapFlowState === 'awaitingUserSignature' ||
      this.swapFlowState === 'submittingTransaction'
    );
  }

  public canReviewSwap(): boolean {
    const preview = this.quotePreview;
    const input = this.buildQuotePreviewInput();
    return Boolean(
      this.activeWallet.canRequestSwap &&
      preview &&
      !preview.indicative &&
      input?.recipient &&
      /^\d+$/.test(preview.amountOutAtomic) &&
      !/^0+$/.test(preview.amountOutAtomic) &&
      Date.parse(preview.expiresAt) > Date.now() &&
      !this.fundingSourceError() &&
      !this.isQuoteLoading() &&
      !this.quoteError &&
      (this.swapType !== 'EXACT_OUTPUT' ||
        Boolean(
          preview.amountInAtomic && /^[1-9]\d*$/.test(preview.amountInAtomic)
        )) &&
      this.destinationTargetMatchesQuote()
    );
  }

  public canRetryQuote(): boolean {
    const input = this.buildQuotePreviewInput();
    return (
      this.activeWallet.canRequestSwap &&
      this.swapFlowState === 'idle' &&
      Boolean(
        this.quoteError ||
        (this.quotePreview &&
          !(Date.parse(this.quotePreview.expiresAt) > Date.now()))
      ) &&
      !this.canReviewSwap() &&
      Boolean(input) &&
      !this.fundingSourceError()
    );
  }

  public isPrimaryActionDisabled(): boolean {
    if (this.reviewBusy) {
      return true;
    }
    if (!this.activeWallet.wallet) {
      return false;
    }
    // Missing cross-network recipient is an actionable CTA, not a disabled error.
    // The recipient picker stays available while the indicative quote loads.
    if (this.needsCrossNetworkRecipientStep()) {
      const amount = this.requestedAmount();
      return !amount || /^0+$/.test(amount);
    }
    return !this.canReviewSwap() && !this.canRetryQuote();
  }

  private buildSwapInput(amount: string): SwapFormInput {
    return {
      swapType: this.swapType,
      source: this.reviewToken(this.fromToken),
      destination: this.reviewToken(this.toToken),
      amount,
      account: this.walletAddress,
      recipient: this.effectiveRecipient(),
      ...(this.destinationMemo
        ? { destinationMemo: this.destinationMemo }
        : {}),
      network: {
        id: this.balanceNetwork() ?? '',
        label: this.tokenNetworkLabel(this.fromToken),
      },
      ...(this.toToken.blockchain
        ? {
            destinationNetwork: { label: this.tokenNetworkLabel(this.toToken) },
          }
        : {}),
      slippageToleranceBps: this.slippageToleranceBps,
      confidential: this.confidentialSwap,
    };
  }

  private openSwapReview(amount: string): void {
    const preview = this.quotePreview;
    const network = this.balanceNetwork();
    if (!preview || !network || !this.canReviewSwap()) return;

    const input = this.buildSwapInput(amount);
    const traceId = preview.traceId ?? createTraceId();
    const minimumAtomic =
      minimumReceivedAtomic(
        preview.amountOutAtomic,
        this.slippageToleranceBps
      ) ?? '0';
    const intent: WalletSwapReview = {
      contractVersion: '2.0.0',
      traceId,
      input,
      sourceDisplay: {
        amountDisplay: this.formatSwapAmount(this.amount, 8),
        ...optionalFiatField(this.fromFiatEstimate()),
      },
      preview: {
        amountInAtomic: preview.amountInAtomic,
        amountOutAtomic: preview.amountOutAtomic,
        amountOutDisplay: this.formatSwapAmount(
          this.quotedToAmountDisplay(),
          this.receiveDisplayFractionDigits()
        ),
        ...optionalFiatField(
          this.fiatEstimate(this.toToken, this.quotedToAmountDisplay())
        ),
        expiresAt: preview.expiresAt,
        rate: this.swapRateLabel(),
        minimumReceived: `${this.formatSwapAmount(
          this.fromBaseUnits(
            minimumAtomic,
            this.tokenDecimals(this.toToken.decimals)
          ),
          this.receiveDisplayFractionDigits()
        )} ${this.tokenSymbolLabel(this.toToken)}`,
        ...(preview.quoteReference
          ? { quoteReference: preview.quoteReference }
          : {}),
      },
      ...(this.isForeignDestination() &&
      this.crossNetworkRecipientIntentSignEnabled
        ? { showRecipientBack: true }
        : {}),
    };

    try {
      this.walletGatewayBridge.openSwapReview(intent);
      this.activeReview = {
        traceId,
        generation: this.reviewGeneration,
        preview,
      };
      this.slippageGuidance = undefined;
      this.slippageUpdatedNotice = '';
      this.walletsService.requestOpen('swap-review');
      this.quoteError = '';
    } catch (error) {
      this.quoteError =
        error instanceof Error
          ? error.message
          : 'Swap review is temporarily unavailable.';
    }
  }

  private reviewToken(token: ExchangeToken) {
    return {
      assetId: token.assetId,
      executionAssetId: this.executionAssetId(token),
      symbol: this.tokenSymbolLabel(token),
      name: token.name,
      ...(this.resolveTokenIcon(token)
        ? { icon: this.resolveTokenIcon(token) }
        : {}),
      decimals: this.tokenDecimals(token.decimals),
    };
  }

  private executionAssetId(token: ExchangeToken): string {
    return token.executionAssetId ?? token.assetId;
  }

  public changeComparisonTimeframe(timeframe: ComparisonTimeframe): void {
    if (this.selectedComparisonTimeframe === timeframe) {
      return;
    }

    this.selectedComparisonTimeframe = timeframe;
    this.loadMarketComparison();
  }

  public changeMarketChartMode(mode: MarketChartMode): void {
    if (this.selectedMarketChartMode === mode) {
      return;
    }

    this.selectedMarketChartMode = mode;
    if (this.comparison) {
      this.buildComparisonChart(this.comparison);
      this.comparisonError =
        this.comparison.status === 'unavailable' ||
        this.comparisonChartSeries.length === 0
          ? 'Comparison data unavailable'
          : '';
    }
  }

  public toggleAdvancedMarketView(): void {
    this.showAdvancedMarketView = !this.showAdvancedMarketView;
  }

  public swapTokens(): void {
    const previousFrom = this.fromToken;
    this.fromToken = this.toToken;
    this.toToken = previousFrom;
    this.toAmountManual = '';
    this.refreshSwapQuotePreview();
    this.loadMarketComparison();
    this.queueMobileSwapMarketHeightSync();
  }

  public tokenSymbolLabel(token: ExchangeToken): string {
    return tokenAvatarLabel(token);
  }

  public marketSymbolFor(token: ExchangeToken): string {
    return this.tokenSymbolLabel(token).toUpperCase();
  }

  public resolveTokenIcon(token: ExchangeToken): string {
    const directIcon = resolveExchangeTokenIconUrl(token);
    if (directIcon) {
      return directIcon;
    }

    return this.tokenIcon(token.symbol) ?? '';
  }

  public tokenIconFor(token: ExchangeToken): string | undefined {
    const icon = this.resolveTokenIcon(token);
    return icon || undefined;
  }

  public tokenIcon(symbol: string): string | undefined {
    const selectedToken = this.findExchangeToken(symbol);
    if (selectedToken?.icon?.trim()) {
      return selectedToken.icon;
    }

    const comparison = this.comparison;

    if (comparison?.baseToken.symbol === symbol && comparison.baseToken.icon) {
      return comparison.baseToken.icon;
    }

    if (
      comparison?.quoteToken.symbol === symbol &&
      comparison.quoteToken.icon
    ) {
      return comparison.quoteToken.icon;
    }

    return (
      EXCHANGE_TOKEN_ICON_URLS[symbol] ??
      EXCHANGE_TOKEN_ICON_URLS[symbol.replace(/^w/i, '')]
    );
  }

  private findExchangeToken(symbol: string): ExchangeToken | undefined {
    if (this.fromToken.symbol === symbol) {
      return this.fromToken;
    }

    if (this.toToken.symbol === symbol) {
      return this.toToken;
    }

    return this.exchangeTokens.find(token => token.symbol === symbol);
  }

  public fromFiatEstimate(): string {
    return this.fiatEstimate(this.fromToken, this.amount);
  }

  public toFiatEstimate(): string {
    const amount =
      this.swapType === 'EXACT_OUTPUT'
        ? this.receiveAmount
        : this.quotedToAmountDisplay();
    return this.fiatEstimate(this.toToken, amount);
  }

  public toAmountUi(): string {
    return this.toAmountDisplay();
  }

  public fromAmountDisplay(): string {
    if (!this.amount.trim()) {
      return '';
    }

    return this.formatSwapAmount(
      this.amount,
      this.maxAmountFractionDigits,
      true
    );
  }

  public toAmountFormatted(): string {
    const raw = this.toAmountUi();
    if (!raw.trim() || this.isZeroAmountValue(raw)) {
      return '0.00';
    }

    return this.formatSwapAmount(
      this.canonicalAmountStorage(raw),
      this.receiveDisplayFractionDigits()
    );
  }

  public marketPriceDisplay(): string {
    return this.marketPriceLabel().display;
  }

  public marketPriceTitle(): string {
    return this.marketPriceLabel().title;
  }

  public marketSummaryHeadline(): string {
    if (this.selectedMarketChartMode === 'relative') {
      return this.marketRelativeHeadline();
    }

    return this.marketPriceDisplay();
  }

  public marketSummaryHeadlineTitle(): string {
    if (this.selectedMarketChartMode === 'relative') {
      return '';
    }

    return this.marketPriceTitle();
  }

  public marketSummaryChangePercent(): number | undefined {
    if (this.selectedMarketChartMode === 'relative') {
      return this.marketRelativeStrength();
    }

    return this.comparison?.quoteToken?.changePercent;
  }

  public marketSummaryChangeText(): string {
    const suffix = `(${this.selectedComparisonTimeframe})`;

    if (this.selectedMarketChartMode === 'relative') {
      const comparison = this.comparison;
      if (!comparison) {
        return `— ${suffix}`;
      }

      return `${this.tokenSymbolLabel(this.fromToken)} ${this.formatPercent(
        comparison.baseToken.changePercent
      )} · ${this.tokenSymbolLabel(this.toToken)} ${this.formatPercent(
        comparison.quoteToken.changePercent
      )} ${suffix}`;
    }

    return `${this.formatPercent(this.comparison?.quoteToken?.changePercent)} ${suffix}`;
  }

  private marketRelativeHeadline(): string {
    const relative = this.marketRelativeStrength();
    if (relative === undefined) {
      return '—';
    }

    return `${this.tokenSymbolLabel(this.toToken)} ${this.formatPercent(
      relative
    )} vs ${this.tokenSymbolLabel(this.fromToken)}`;
  }

  private marketRelativeStrength(): number | undefined {
    const comparison = this.comparison;
    if (!comparison) {
      return undefined;
    }

    const fromChange = comparison.baseToken.changePercent;
    const toChange = comparison.quoteToken.changePercent;
    if (fromChange !== undefined && toChange !== undefined) {
      return toChange - fromChange;
    }

    return comparison.relativeStrength;
  }

  public marketPriceLabel() {
    const basePrice = this.comparison?.baseToken?.currentPrice;
    const quotePrice = this.comparison?.quoteToken?.currentPrice;
    if (
      basePrice === undefined ||
      quotePrice === undefined ||
      !Number.isFinite(basePrice) ||
      !Number.isFinite(quotePrice) ||
      quotePrice <= 0
    ) {
      return { display: '—', title: '' };
    }

    const rate = basePrice / quotePrice;

    return formatTokenEquivalentLabel(
      this.tokenSymbolLabel(this.fromToken),
      this.tokenSymbolLabel(this.toToken),
      rate
    );
  }

  public toAmountDisplay(): string {
    if (this.toAmountManual.trim()) {
      return this.toAmountManual;
    }

    return this.quotedToAmountDisplay();
  }

  /** Quote output only — never the To-balance override. */
  public quotedToAmountDisplay(): string {
    const amount = this.rawQuoteAmount();
    if (!amount) {
      return '';
    }

    return amount.formatted
      ? /^\d+(\.\d+)?$/.test(amount.value)
        ? amount.value
        : ''
      : this.normalizeQuoteAmount(amount.value, this.toToken.decimals);
  }

  public primaryActionLabel(): string {
    if (this.activeWallet.wallet && this.needsCrossNetworkRecipientStep()) {
      const amount = this.requestedAmount();
      if (amount && !/^0+$/.test(amount)) {
        return 'Enter a recipient address';
      }
    }
    if (!this.activeWallet.wallet) {
      return this.activeWallet.presence === 'expired'
        ? this.activeWallet.reason
        : 'Connect wallet';
    }
    if (this.reviewBusy) return 'Checking balance…';
    if (this.isQuoteLoading()) return 'Updating quote…';
    if (this.reviewActionError) return this.reviewActionError;

    const action = this.quotePreview?.action;
    if (action && !action.supported && action.label) {
      return action.label;
    }

    const blocking = this.primaryActionBlockingMessage();
    if (blocking) return blocking;

    return this.canRetryQuote() ? 'Retry quote' : (action?.label ?? 'Review');
  }

  /** True when the primary action label is a blocking/error message, not a CTA. */
  public primaryActionShowsError(): boolean {
    if (!this.activeWallet.wallet || this.reviewBusy || this.isQuoteLoading()) {
      return false;
    }
    if (this.reviewActionError) return true;
    if (this.needsCrossNetworkRecipientStep()) {
      return false;
    }
    return Boolean(this.primaryActionBlockingMessage());
  }

  /**
   * Blocking copy shown inside the primary action. Empty amount keeps Review
   * until the From field has been edited; then invalid/empty shows the error.
   */
  private primaryActionBlockingMessage(): string {
    const blocking = this.reviewBlockingReason();
    if (
      !blocking ||
      blocking === 'Waiting for a quote.' ||
      blocking === 'Getting a quote…'
    ) {
      return '';
    }
    if (blocking === 'Enter a valid amount.' && !this.amountFieldTouched) {
      return '';
    }
    return blocking;
  }

  public tokenDisplay(symbol: string): string {
    return tokenAvatarFallback(symbol);
  }

  public balanceLabel(token: ExchangeToken): string {
    const balance = this.balanceForToken(token);
    if (balance) {
      return `Balance: ${this.formatBalance(balance)} ${this.tokenSymbolLabel(token)}`;
    }

    return `Balance: — ${this.tokenSymbolLabel(token)}`;
  }

  public canApplyMaxBalance(token: ExchangeToken): boolean {
    return this.canUseBalanceAsMax(this.balanceForToken(token));
  }

  public applyMaxBalance(side: 'from' | 'to'): void {
    if (side === 'from') {
      this.toAmountManual = '';
      this.swapType = 'EXACT_INPUT';
      const nativeId = this.fromToken.balanceAssetId ?? this.fromToken.assetId;
      if (
        nativeId === 'near:native' ||
        nativeId === 'ton:native' ||
        nativeId.endsWith('/native')
      ) {
        const generation = ++this.maxRequestVersion;
        this.swapFlowFacade.watchQuotePreview(undefined);
        const assetId = this.fromToken.assetId;
        const account = this.walletAddress;
        const network = this.balanceNetwork();
        if (!network) return;
        this.executableQuotes
          .getSpendable({
            sourceAssetId: assetId,
            originAsset: this.executionAssetId(this.fromToken),
            signerId: account,
            network,
            authMethod:
              this.walletChainType === 'ethereum'
                ? 'evm'
                : (this.walletChainType ?? 'near'),
          })
          .pipe(takeUntilDestroyed(this.destroyRef))
          .subscribe({
            next: amount => {
              if (
                generation === this.maxRequestVersion &&
                this.fromToken.assetId === assetId &&
                this.walletAddress === account &&
                this.balanceNetwork() === network
              )
                this.fillAmountValue(
                  atomicToDecimal(
                    amount,
                    this.tokenDecimals(this.fromToken.decimals)
                  )
                );
            },
            error: () => {
              if (generation !== this.maxRequestVersion) return;
              this.quoteError =
                'Could not estimate network fees. Enter a smaller amount and leave funds for gas.';
            },
          });
        return;
      }
      this.toAmountManual = '';
      this.fillAmountFromTokenBalance(this.fromToken);
      return;
    }

    const toBalance = this.balanceForToken(this.toToken);
    if (!this.canUseBalanceAsMax(toBalance)) {
      return;
    }

    const canonical = this.balanceCanonicalDecimal(toBalance);
    if (!canonical) {
      return;
    }

    this.toAmountManual = canonical;
  }

  public swapRateLabel(): string {
    const amountIn = this.parseAmount(this.amount);
    const amountOut = this.parseQuoteAmount(this.toAmountUi());
    const rate =
      Number.isFinite(amountIn) && amountIn > 0 && Number.isFinite(amountOut)
        ? amountOut / amountIn
        : undefined;

    if (rate === undefined) {
      return `1 ${this.fromToken.symbol} ≈ — ${this.toToken.symbol}`;
    }

    return `1 ${this.fromToken.symbol} ≈ ${this.formatSwapRate(rate)} ${this.toToken.symbol}`;
  }

  public swapPriceImpactLabel(): string {
    const quote = this.quoteResult;
    const impact =
      quote?.['priceImpact'] ??
      quote?.['priceImpactPercent'] ??
      quote?.['price_impact'];

    if (typeof impact === 'number' && Number.isFinite(impact)) {
      return `${impact.toFixed(2)}%`;
    }

    if (typeof impact === 'string' && impact.trim()) {
      return impact.includes('%') ? impact : `${impact}%`;
    }

    return '—';
  }

  public slippageLabel(): string {
    return formatSlippagePercentLabel(this.slippageToleranceBps);
  }

  /** True when the active amount field has a positive numeric value. */
  public hasSwapAmountEntered(): boolean {
    const raw =
      this.swapType === 'EXACT_OUTPUT' ? this.receiveAmount : this.amount;
    const parsed = this.parseAmount(raw);
    return Number.isFinite(parsed) && parsed > 0;
  }

  public minimumReceivedLabel(): string {
    const atomic = this.quotePreview?.amountOutAtomic;
    const minimum = atomic
      ? minimumReceivedAtomic(atomic, this.slippageToleranceBps)
      : null;
    if (!minimum) {
      return '—';
    }

    const formatted = this.formatSwapAmount(
      this.fromBaseUnits(minimum, this.tokenDecimals(this.toToken.decimals)),
      this.receiveDisplayFractionDigits()
    );
    return `${formatted} ${this.tokenSymbolLabel(this.toToken)}`;
  }

  public slippageGuidancePercent(bps: number | undefined): string {
    return bps === undefined ? '' : formatSlippagePercentLabel(bps);
  }

  public canApplySuggestedSlippage(): boolean {
    const guidance = this.slippageGuidance;
    return (
      guidance?.suggestedBps !== undefined &&
      guidance.maximumBps !== undefined &&
      guidance.suggestedBps <= guidance.maximumBps
    );
  }

  /** Primary guidance action; high suggestions need a second, explicit confirm. */
  public onSuggestedSlippageClick(): void {
    const guidance = this.slippageGuidance;
    if (
      guidance?.suggestedBps === undefined ||
      !this.canApplySuggestedSlippage()
    )
      return;
    if (guidance.suggestedBps >= HIGH_SLIPPAGE_WARNING_BPS) {
      this.slippageGuidance = { ...guidance, confirmHigh: true };
      this.changeDetector.detectChanges();
      this.slippageConfirmButton?.nativeElement.focus();
      return;
    }
    this.applySuggestedSlippage();
  }

  public cancelHighSlippageConfirm(): void {
    if (!this.slippageGuidance) return;
    this.slippageGuidance = { ...this.slippageGuidance, confirmHigh: false };
    this.changeDetector.detectChanges();
    this.slippageApplyButton?.nativeElement.focus();
  }

  public applySuggestedSlippage(): void {
    const guidance = this.slippageGuidance;
    const suggested = guidance?.suggestedBps;
    if (
      suggested === undefined ||
      !this.canApplySuggestedSlippage() ||
      (suggested >= HIGH_SLIPPAGE_WARNING_BPS && !guidance?.confirmHigh)
    ) {
      return;
    }
    // Re-quotes via refreshSwapQuotePreview, which also clears the guidance.
    this.saveSlippageSettings(suggested);
    this.slippageUpdatedNotice = `Slippage updated to ${formatSlippagePercentLabel(suggested)}. Review to continue.`;
    this.changeDetector.markForCheck();
  }

  public slippageReceiveAtLeastLabel(): string {
    const preview = this.quotePreview;
    if (!preview?.amountOutAtomic || preview.indicative) {
      return '';
    }

    const minimumAtomic = minimumReceivedAtomic(
      preview.amountOutAtomic,
      this.slippageDraftBps
    );
    if (!minimumAtomic) {
      return '';
    }

    const formatted = this.formatSwapAmount(
      this.fromBaseUnits(
        minimumAtomic,
        this.tokenDecimals(this.toToken.decimals)
      ),
      this.receiveDisplayFractionDigits()
    );
    return `${formatted} ${this.tokenSymbolLabel(this.toToken)}`;
  }

  public toggleMobileMarketFace(): void {
    this.showMobileMarketFace = !this.showMobileMarketFace;
    this.changeDetector.detectChanges();
    const activeFace = this.showMobileMarketFace
      ? this.swapMarketFlipBack?.nativeElement
      : this.swapMarketFlipFront?.nativeElement;
    activeFace
      ?.querySelector<HTMLButtonElement>('.swap-market-toggle')
      ?.focus({ preventScroll: true });
    // Size to the destination face immediately so the height transition
    // tracks the 3D flip instead of jumping after it.
    this.syncMobileSwapMarketCardHeight();
    this.queueMobileSwapMarketHeightSync();
  }

  private bindMobileSwapMarketResizeObserver(): void {
    if (
      typeof ResizeObserver === 'undefined' ||
      this.mobileSwapMarketResizeObserver
    ) {
      return;
    }

    this.mobileSwapMarketResizeObserver = new ResizeObserver(() => {
      this.ngZone.run(() => this.queueMobileSwapMarketHeightSync());
    });
    const front = this.swapMarketFlipFront?.nativeElement;
    const back = this.swapMarketFlipBack?.nativeElement;
    if (front) {
      this.mobileSwapMarketResizeObserver.observe(front);
    }
    if (back) {
      this.mobileSwapMarketResizeObserver.observe(back);
    }
  }

  private queueMobileSwapMarketHeightSync(): void {
    if (typeof window === 'undefined') {
      return;
    }
    if (this.mobileSwapMarketHeightFrame) {
      window.cancelAnimationFrame(this.mobileSwapMarketHeightFrame);
    }
    // Two frames: wait for Angular to paint the target face before measuring.
    this.mobileSwapMarketHeightFrame = window.requestAnimationFrame(() => {
      this.mobileSwapMarketHeightFrame = window.requestAnimationFrame(() => {
        this.mobileSwapMarketHeightFrame = 0;
        this.ngZone.run(() => this.syncMobileSwapMarketCardHeight());
      });
    });
  }

  private syncMobileSwapMarketCardHeight(): void {
    const card = this.swapMarketFlipCard?.nativeElement;
    const mobileLayout = this.isMobileSwapMarketLayoutActive();
    if (!mobileLayout) {
      if (this.mobileSwapMarketCardHeight || card?.style.height) {
        this.mobileSwapMarketCardHeight = '';
        if (card) {
          card.style.height = '';
        }
        this.changeDetector.markForCheck();
      }
      return;
    }
    if (!this.isMobileSwapMarketLayout) {
      this.isMobileSwapMarketLayout = true;
    }
    const activeFace = this.showMobileMarketFace
      ? this.swapMarketFlipBack?.nativeElement
      : this.swapMarketFlipFront?.nativeElement;
    if (!activeFace) {
      return;
    }
    // Prefer scrollHeight — transform on the face must not shrink the measure.
    const measured = Math.ceil(
      Math.max(activeFace.scrollHeight, activeFace.offsetHeight)
    );
    if (!Number.isFinite(measured) || measured <= 0) {
      return;
    }
    const nextHeight = `${measured}px`;
    if (this.mobileSwapMarketCardHeight !== nextHeight) {
      this.mobileSwapMarketCardHeight = nextHeight;
      this.changeDetector.detectChanges();
    }
    if (card && card.style.height !== nextHeight) {
      card.style.height = nextHeight;
    }
  }

  private isMobileSwapMarketLayoutActive(): boolean {
    if (this.isMobileSwapMarketLayout) {
      return true;
    }
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return false;
    }
    return window.matchMedia('(max-width: 1100px)').matches;
  }

  public openSlippageSettings(): void {
    this.executableQuotes
      .getPolicy()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: maximum => {
          this.maxSlippageBps = maximum;
        },
        error: () => {
          this.quoteError =
            'Could not refresh slippage limits. The server will validate your setting.';
        },
      });
    this.slippageDraftBps = this.slippageToleranceBps;
    this.isSlippageSettingsOpen = true;
  }

  public setConfidentialSwap(enabled: boolean): void {
    if (this.confidentialSwap === enabled) return;
    this.confidentialSwap = enabled;
    this.refreshSwapQuotePreview();
  }

  public closeSlippageSettings(): void {
    this.isSlippageSettingsOpen = false;
    this.slippageDraftBps = this.slippageToleranceBps;
  }

  public onSlippageDraftChanged(bps: number): void {
    this.slippageDraftBps = bps;
  }

  public saveSlippageSettings(bps: number): void {
    this.saveSwapSettings({
      slippageToleranceBps: bps,
      route: this.routeMode(),
      privacy: this.confidentialSwap ? 'confidential' : 'public',
    });
  }

  public saveSwapSettings(selection: SwapSettingsSelection): void {
    this.slippageToleranceBps = selection.slippageToleranceBps;
    this.slippageDraftBps = selection.slippageToleranceBps;
    this.confidentialSwap = selection.privacy === 'confidential';
    this.applySwapRoute(selection.route);
    this.isSlippageSettingsOpen = false;
    this.refreshSwapQuotePreview();
  }

  public routeMode(): SwapRouteMode {
    return this.tokensOnDifferentNetworks(this.fromToken, this.toToken)
      ? 'cross-chain'
      : 'direct';
  }

  public canSelectRoute(route: SwapRouteMode): boolean {
    return (
      route === this.routeMode() ||
      this.destinationForRoute(route) !== undefined
    );
  }

  public networkFeeLabel(): string {
    const quote = this.quoteResult;
    const fee =
      quote?.['networkFee'] ?? quote?.['estimatedFee'] ?? quote?.['fee'];

    if (typeof fee === 'number' && Number.isFinite(fee)) {
      return fee < 0.01 ? '< $0.01' : `$${fee.toFixed(2)}`;
    }

    if (typeof fee === 'string' && fee.trim()) {
      return fee;
    }

    return 'Shown in wallet';
  }

  public onAmountKeydown(event: KeyboardEvent): void {
    const action = resolveAmountKeydownAction(event);

    if (action === 'allow') {
      return;
    }

    if (action === 'decimal-separator') {
      event.preventDefault();
      this.insertDecimalSeparator(event.target as HTMLInputElement);
      return;
    }

    event.preventDefault();
  }

  public onAmountInput(event: Event): void {
    this.applySanitizedAmount(
      (event.target as HTMLInputElement).value,
      event.target as HTMLInputElement
    );
  }

  public onAmountPaste(event: ClipboardEvent): void {
    const input = event.target as HTMLInputElement;
    const pasted = this.readPastedText(event);
    if (!pasted) {
      return;
    }

    event.preventDefault();
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    const nextValue =
      input.value.slice(0, start) + pasted + input.value.slice(end);

    this.applySanitizedAmount(nextValue, input);
  }

  public onAmountFocus(event: FocusEvent): void {
    const input = event.target as HTMLInputElement;
    input.value = this.fromAmountDisplay();
    this.scrollAmountToEnd(input);
  }

  public onAmountBlur(event: FocusEvent): void {
    if (!this.amount.trim() || this.isZeroAmountValue(this.amount)) {
      this.amount = '';
    }

    this.refreshSwapQuotePreview();

    const input = event.target as HTMLInputElement;
    input.value = this.fromAmountDisplay();
    this.scrollAmountToEnd(input);
  }

  public isAmountMuted(): boolean {
    const normalized = this.amount.trim();
    if (!normalized) {
      return true;
    }

    return this.isZeroAmountValue(normalized);
  }

  public isToAmountMuted(): boolean {
    const normalized = (
      this.swapType === 'EXACT_OUTPUT' ? this.receiveAmount : this.toAmountUi()
    ).trim();
    if (!normalized) {
      return true;
    }

    return this.isZeroAmountValue(normalized);
  }

  private insertDecimalSeparator(input: HTMLInputElement): void {
    if (displayHasDecimalSeparator(input.value, this.maxAmountFractionDigits)) {
      return;
    }

    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    const nextValue =
      input.value.slice(0, start) +
      AMOUNT_DECIMAL_SEPARATOR +
      input.value.slice(end);

    this.applySanitizedAmount(nextValue, input);
  }

  private applySanitizedAmount(value: string, input?: HTMLInputElement): void {
    const caret = input?.selectionStart ?? null;
    const previousValue = input?.value ?? value;
    const sanitized = this.sanitizeAmountInput(value);
    const previousAmount = this.amount;
    const switched = this.swapType === 'EXACT_OUTPUT';
    if (switched) {
      this.swapType = 'EXACT_INPUT';
      this.receiveAmount = '';
    }
    this.amountFieldTouched = true;
    this.amount = sanitized;

    if (input) {
      const display = this.formatSwapAmount(
        sanitized,
        this.maxAmountFractionDigits,
        true
      );

      input.value = display;

      if (sanitized.endsWith('.')) {
        const commaIndex = display.lastIndexOf(AMOUNT_DECIMAL_SEPARATOR);
        if (commaIndex !== -1) {
          input.setSelectionRange(commaIndex + 1, commaIndex + 1);
        }
      } else if (previousValue !== display) {
        this.restoreCaretAfterDigits(input, previousValue, caret, display);
      }

      if (display.length > previousValue.length) {
        this.scrollAmountToEnd(input);
      }
    }

    if (sanitized !== previousAmount || switched) {
      this.toAmountManual = '';
      this.refreshSwapQuotePreview();
      this.queueMobileSwapMarketHeightSync();
    }
  }

  public onReceiveAmountKeydown(event: KeyboardEvent): void {
    const action = resolveAmountKeydownAction(event);
    if (action === 'allow') return;
    if (action === 'decimal-separator') {
      event.preventDefault();
      const input = event.target;
      if (input instanceof HTMLInputElement) {
        this.insertReceiveDecimalSeparator(input);
      }
      return;
    }
    event.preventDefault();
  }

  public onReceiveAmountInput(event: Event): void {
    if (!(event.target instanceof HTMLInputElement)) return;
    this.applySanitizedReceiveAmount(event.target.value, event.target);
  }

  public onReceiveAmountPaste(event: ClipboardEvent): void {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    const pasted = this.readPastedText(event);
    if (!pasted) return;
    event.preventDefault();
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    this.applySanitizedReceiveAmount(
      input.value.slice(0, start) + pasted + input.value.slice(end),
      input
    );
  }

  public onReceiveAmountFocus(event: FocusEvent): void {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    const raw =
      this.swapType === 'EXACT_OUTPUT'
        ? this.receiveAmount
        : this.canonicalAmountStorage(this.toAmountDisplay());
    input.value = raw
      ? this.formatSwapAmount(raw, this.receiveFractionDigits(), true)
      : '';
    this.scrollAmountToEnd(input);
  }

  public onReceiveAmountBlur(event: FocusEvent): void {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    if (
      this.swapType === 'EXACT_OUTPUT' &&
      (!this.receiveAmount.trim() || this.isZeroAmountValue(this.receiveAmount))
    ) {
      this.receiveAmount = '';
      this.swapType = 'EXACT_INPUT';
      this.refreshSwapQuotePreview();
    }
    this.syncAmountFieldsFromQuote();
  }

  private applySanitizedReceiveAmount(
    value: string,
    input?: HTMLInputElement
  ): void {
    const caret = input?.selectionStart ?? null;
    const previousValue = input?.value ?? value;
    const decimals = this.receiveFractionDigits();
    const sanitized = normalizeSwapAmountStorage(
      normalizeAmountInputChars(value),
      decimals
    );
    const previousAmount = this.receiveAmount;
    const switched = this.swapType !== 'EXACT_OUTPUT';
    this.swapType = 'EXACT_OUTPUT';
    this.toAmountManual = '';
    this.receiveAmount = sanitized;

    if (input) {
      const display = this.formatSwapAmount(sanitized, decimals, true);
      input.value = display;
      if (sanitized.endsWith('.')) {
        const commaIndex = display.lastIndexOf(AMOUNT_DECIMAL_SEPARATOR);
        if (commaIndex !== -1) {
          input.setSelectionRange(commaIndex + 1, commaIndex + 1);
        }
      } else if (previousValue !== display) {
        this.restoreCaretAfterDigits(input, previousValue, caret, display);
      }
      if (display.length > previousValue.length) {
        this.scrollAmountToEnd(input);
      }
    }

    if (sanitized !== previousAmount || switched) {
      this.refreshSwapQuotePreview();
      this.queueMobileSwapMarketHeightSync();
    }
  }

  private insertReceiveDecimalSeparator(input: HTMLInputElement): void {
    if (displayHasDecimalSeparator(input.value, this.receiveFractionDigits())) {
      return;
    }
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    this.applySanitizedReceiveAmount(
      input.value.slice(0, start) +
        AMOUNT_DECIMAL_SEPARATOR +
        input.value.slice(end),
      input
    );
  }

  /** Token precision for exact-output input, storage, and quote requests. */
  private receiveFractionDigits(): number {
    return Math.min(
      this.tokenDecimals(this.toToken.decimals),
      this.maxAmountFractionDigits
    );
  }

  /** Shorter formatting for read-only receive surfaces (labels / confirm). */
  private receiveDisplayFractionDigits(): number {
    return Math.min(
      this.swapAmountFractionDigits(this.tokenSymbolLabel(this.toToken)),
      this.receiveFractionDigits()
    );
  }

  private syncAmountFieldsFromQuote(): void {
    if (typeof document === 'undefined') return;
    const from = this.fromAmountInput?.nativeElement;
    if (
      from &&
      document.activeElement !== from &&
      this.swapType === 'EXACT_OUTPUT'
    ) {
      from.value = this.amount
        ? this.formatSwapAmount(this.amount, this.maxAmountFractionDigits, true)
        : '';
    }
    const to = this.toAmountInput?.nativeElement;
    if (!to || document.activeElement === to) return;
    if (this.swapType === 'EXACT_OUTPUT') {
      to.value = this.receiveAmount
        ? this.formatSwapAmount(
            this.receiveAmount,
            this.receiveFractionDigits(),
            true
          )
        : '';
      return;
    }
    const quoted = this.quotedToAmountDisplay();
    to.value = quoted ? this.toAmountFormatted() : '';
  }

  private refreshSwapQuotePreview(force = false): void {
    this.maxRequestVersion++;
    this.cancelPendingReview();
    const input = this.buildQuotePreviewInput();

    if (!input) {
      this.swapFlowFacade.watchQuotePreview(undefined);
      this.quotePreview = undefined;
      this.quoteResult = undefined;
      this.quoteError = '';
      this.intentHash = '';
      return;
    }

    if (force) {
      this.swapFlowFacade.refreshQuotePreview(input);
    } else {
      this.swapFlowFacade.watchQuotePreview(input);
    }
  }

  private buildQuotePreviewInput(): SwapFormInput | undefined {
    if (
      this.removedCatalogAssets.has(this.fromToken.assetId) ||
      this.removedCatalogAssets.has(this.toToken.assetId)
    )
      return undefined;
    if (
      this.activeWallet.wallet &&
      (!this.activeWallet.canRequestSwap || !this.walletAddress)
    )
      return undefined;

    if (
      this.activeWallet.wallet &&
      !this.needsCrossNetworkRecipientStep() &&
      this.recipientValidationError()
    )
      return undefined;

    const amount = this.requestedAmount();

    if (!amount || /^0+$/.test(amount)) {
      return undefined;
    }

    return this.buildSwapInput(amount);
  }

  private readPastedText(event: ClipboardEvent): string {
    const data = event.clipboardData;
    if (!data) {
      return '';
    }

    return data.getData('text/plain') || data.getData('text') || '';
  }

  private scrollAmountToEnd(input: HTMLInputElement): void {
    requestAnimationFrame(() => {
      input.scrollLeft = input.scrollWidth;
    });
  }

  private sanitizeAmountInput(value: string): string {
    const cleaned = normalizeAmountInputChars(value);
    return this.normalizeAmountStorage(cleaned);
  }

  private normalizeAmountStorage(value: string): string {
    return normalizeSwapAmountStorage(value, this.maxAmountFractionDigits);
  }

  private parseAmount(value: string): number {
    const normalized = this.canonicalAmountStorage(value);
    if (!isCanonicalDecimalAmount(normalized)) {
      return Number.NaN;
    }

    return Number.parseFloat(normalized);
  }

  private parseQuoteAmount(value: string): number {
    const normalized = value.trim().replace(',', '.');
    if (!normalized) {
      return Number.NaN;
    }

    return Number.parseFloat(normalized);
  }

  private formatSwapAmount(
    value: string,
    maxFractionDigits: number,
    allowEmpty = false
  ): string {
    return formatSwapAmountDisplay(value, maxFractionDigits, allowEmpty);
  }

  private formatSwapRate(rate: number): string {
    return this.formatSwapAmount(rate.toFixed(4), 4);
  }

  private swapAmountFractionDigits(symbol: string): number {
    if (symbol === 'USDC' || symbol === 'USDT') {
      return 2;
    }

    if (symbol === 'NEAR' || symbol === 'ETH' || symbol === 'BTC') {
      return 4;
    }

    // Quoted/received amounts stay readable (~4 decimals) like Confirm swap.
    return 4;
  }

  private restoreCaretAfterDigits(
    input: HTMLInputElement,
    previousValue: string,
    caret: number | null,
    nextValue: string
  ): void {
    if (caret === null) {
      return;
    }

    const digitsBeforeCaret = previousValue
      .slice(0, caret)
      .replace(/[^\d]/g, '').length;

    if (digitsBeforeCaret <= 0) {
      input.setSelectionRange(0, 0);
      return;
    }

    let seen = 0;
    let newCaret = nextValue.length;

    for (let index = 0; index < nextValue.length; index += 1) {
      if (/\d/.test(nextValue[index])) {
        seen += 1;
      }

      if (seen >= digitsBeforeCaret) {
        newCaret = index + 1;
        break;
      }
    }

    input.setSelectionRange(newCaret, newCaret);
  }

  private isZeroAmountValue(value: string): boolean {
    const trimmed = value.trim();
    if (!trimmed || trimmed === '.') {
      return true;
    }

    if (isCanonicalDecimalAmount(trimmed)) {
      const [whole, fraction = ''] = trimmed.split('.');
      return /^0*$/.test(whole) && /^0*$/.test(fraction);
    }

    const normalized = this.normalizeAmountStorage(value);
    if (!normalized || normalized === '.') {
      return true;
    }

    if (isCanonicalDecimalAmount(normalized)) {
      const [whole, fraction = ''] = normalized.split('.');
      return /^0*$/.test(whole) && /^0*$/.test(fraction);
    }

    const parsed = Number.parseFloat(normalized);
    return !Number.isNaN(parsed) && parsed === 0;
  }

  private canonicalAmountStorage(value: string): string {
    const trimmed = value.trim();
    if (isCanonicalDecimalAmount(trimmed)) {
      return trimmed;
    }

    return this.normalizeAmountStorage(trimmed);
  }

  public openTokenSelector(side: TokenSelectorSide): void {
    this.tokenSelectorSide = side;
    this.isTokenSelectorOpen = true;
    this.tokenSelectionError = '';
    this.refreshSelectorBalances();
  }

  public closeTokenSelector(): void {
    this.isTokenSelectorOpen = false;
    this.tokenSelectorSide = null;
    this.tokenSelectionVersion++;
    this.activeWalletFacade.cancelFundingSelection();
    this.tokenSelectionBusy = false;
    this.tokenSelectionError = '';
    this.linkedBalancesFacade.close();
  }

  public refreshSelectorBalances(): void {
    this.linkedBalancesFacade.refresh(this.exchangeTokens);
  }

  public async handleFundingSelected(
    holding: LinkedTokenHolding
  ): Promise<void> {
    if (this.tokenSelectionBusy || this.tokenSelectorSide !== 'from') return;
    const version = ++this.tokenSelectionVersion;
    this.tokenSelectionBusy = true;
    this.tokenSelectionError = '';
    this.cancelPendingReview();
    try {
      await this.activeWalletFacade.selectFundingWallet(
        holding.wallet.id,
        holding.network
      );
      if (version !== this.tokenSelectionVersion) return;
      const token = this.exchangeTokens.find(
        item =>
          item.assetId === holding.token.assetId &&
          item.sourceNetwork === holding.network
      );
      if (!token) throw new Error('Selected asset is no longer available.');
      this.handleTokenSelected(token);
    } catch {
      if (version === this.tokenSelectionVersion)
        this.tokenSelectionError =
          'Could not switch the active wallet. Select the wallet again to retry.';
    } finally {
      if (version === this.tokenSelectionVersion)
        this.tokenSelectionBusy = false;
    }
  }

  public handleTokenSelected(token: ExchangeToken): void {
    const selected = this.enrichToken(token);

    if (this.tokenSelectorSide === 'from') {
      this.fromToken = selected;
    } else if (this.tokenSelectorSide === 'to') {
      this.toToken = selected;
      this.toAmountManual = '';
      this.recipientAddress = '';
      this.destinationMemo = '';
    }

    this.closeRecipientPanel();
    this.refreshSwapQuotePreview();
    this.closeTokenSelector();
    this.loadMarketComparison();
    this.loadWalletBalances();
  }

  public tokenSelectorTitle(): string {
    return this.tokenSelectorSide === 'from'
      ? 'Select source token'
      : 'Select destination token';
  }

  public tokenSelectorSelectedAssetId(): string {
    if (this.tokenSelectorSide === 'from') {
      return this.fromToken.assetId;
    }

    if (this.tokenSelectorSide === 'to') {
      return this.toToken.assetId;
    }

    return '';
  }

  public tokenSelectorExcludedAssetId(): string {
    return this.tokenSelectorSide === 'to' ? this.fromToken.assetId : '';
  }

  public tokenSelectorTokens(): ExchangeToken[] {
    return this.exchangeTokens;
  }

  public connectedWalletBlockchain(): string | undefined {
    if (this.walletChainType === 'near') return 'near';
    if (this.walletChainType === 'ethereum') {
      return (
        this.exchangeTokens.find(
          token => token.sourceNetwork === this.balanceNetwork()
        )?.blockchain ??
        walletBlockchain(this.walletAddress, this.walletChainId)
      );
    }
    if (this.walletChainType === 'ton') return 'ton';
    if (this.walletChainType === 'solana') return 'sol';
    if (this.walletChainType === 'bitcoin') return 'btc';
    return walletBlockchain(this.walletAddress, this.walletChainId);
  }

  public tokenNetworkLabel(token: ExchangeToken): string {
    return networkLabel(token.blockchain);
  }

  public tokenOverviewHasPrice(token: ExchangeToken): boolean {
    return this.tokenOverviewPrice(token) !== undefined;
  }

  public tokenOverviewPriceLabel(token: ExchangeToken): string {
    const price = this.tokenOverviewPrice(token);
    if (price === undefined) {
      return '';
    }
    return formatCurrencyPrice(price);
  }

  public tokenOverviewHasMarketCap(token: ExchangeToken): boolean {
    // Only show snapshot-backed caps. Mock figures must not look like live data.
    return (this.marketSnapshotFor(token)?.marketCapUsd ?? 0) > 0;
  }

  public tokenOverviewMarketCapLabel(token: ExchangeToken): string {
    const marketCapUsd = this.marketSnapshotFor(token)?.marketCapUsd ?? 0;
    return marketCapUsd > 0 ? formatCompactUsd(marketCapUsd) : '';
  }

  public tokenOverviewHasVolume(token: ExchangeToken): boolean {
    return this.tokenOverviewVolumeValue(token) > 0;
  }

  public tokenOverviewVolumeLabel(token: ExchangeToken): string {
    return formatCompactUsd(this.tokenOverviewVolumeValue(token));
  }

  public tokenOverviewWebsiteUrl(token: ExchangeToken): string | null {
    return (
      this.marketSnapshotFor(token)?.websiteUrl?.trim() ||
      this.tokenProjectMock(token)?.websiteUrl ||
      null
    );
  }

  public tokenOverviewWhitepaperUrl(token: ExchangeToken): string | null {
    return (
      this.marketSnapshotFor(token)?.whitepaperUrl?.trim() ||
      this.tokenProjectMock(token)?.whitepaperUrl ||
      null
    );
  }

  public tokenOverviewExplorerUrl(token: ExchangeToken): string | null {
    // Prefer network + contract from the selected token. Symbol mocks (and
    // symbol-keyed snapshots) can point at the wrong chain for bridged assets.
    return (
      explorerUrlForToken(token) ||
      this.marketSnapshotFor(token)?.explorerUrl?.trim() ||
      this.tokenProjectMock(token)?.explorerUrl ||
      null
    );
  }

  public tokenOverviewExplorerLabel(token: ExchangeToken): string {
    const explorer = this.tokenOverviewExplorerUrl(token);
    return explorer ? hostnameLabel(explorer, 'Explorer') : 'Explorer';
  }

  public tokenOverviewSocialLinks(
    token: ExchangeToken
  ): WalletMarketSocialLink[] {
    const fromSnapshot = this.marketSnapshotFor(token)?.socialLinks;
    if (fromSnapshot && fromSnapshot.length > 0) {
      return fromSnapshot;
    }
    return this.tokenProjectMock(token)?.socialLinks ?? [];
  }

  private tokenOverviewVolumeValue(token: ExchangeToken): number {
    const snapshotValue = this.marketSnapshotFor(token)?.volume24hUsd ?? 0;
    if (snapshotValue > 0) {
      return snapshotValue;
    }
    return this.tokenProjectMock(token)?.volume24hUsd ?? 0;
  }

  private tokenProjectMock(token: ExchangeToken): TokenProjectMock | undefined {
    return (
      TOKEN_PROJECT_MOCKS[this.marketSymbolFor(token)] ??
      TOKEN_PROJECT_MOCKS[this.normalizeMarketSymbol(token.symbol)]
    );
  }

  private applySwapRoute(route: SwapRouteMode): void {
    if (route === this.routeMode()) return;
    const next = this.destinationForRoute(route);
    if (!next) return;
    this.closeRecipientPanel();
    this.toToken = this.enrichToken(next);
    this.toAmountManual = '';
    this.receiveAmount = '';
    this.swapType = 'EXACT_INPUT';
    this.recipientAddress = '';
    this.destinationMemo = '';
    this.loadMarketComparison();
    this.loadWalletBalances();
  }

  private destinationForRoute(route: SwapRouteMode): ExchangeToken | undefined {
    const candidates = this.exchangeTokens.filter(
      token =>
        token.assetId !== this.fromToken.assetId &&
        (route === 'direct'
          ? !this.tokensOnDifferentNetworks(this.fromToken, token)
          : this.tokensOnDifferentNetworks(this.fromToken, token))
    );
    const symbol = this.toToken.displaySymbol || this.toToken.symbol;
    return (
      candidates.find(
        token => (token.displaySymbol || token.symbol) === symbol
      ) ?? candidates[0]
    );
  }

  private tokensOnDifferentNetworks(
    left: ExchangeToken,
    right: ExchangeToken
  ): boolean {
    if (left.sourceNetwork && right.sourceNetwork) {
      return left.sourceNetwork !== right.sourceNetwork;
    }
    return left.blockchain !== right.blockchain;
  }

  public isForeignDestination(): boolean {
    const network = this.balanceNetwork();
    if (this.toToken.sourceNetwork && network)
      return this.toToken.sourceNetwork !== network;
    const walletNetwork = this.connectedWalletBlockchain();
    return Boolean(walletNetwork && this.toToken.blockchain !== walletNetwork);
  }

  /** Cross-network swap with no recipient yet — Select recipient is required. */
  public needsCrossNetworkRecipientStep(): boolean {
    return (
      this.isForeignDestination() &&
      this.crossNetworkRecipientIntentSignEnabled &&
      !this.recipientAddress.trim()
    );
  }

  public openRecipientPanel(): void {
    this.isRecipientPanelOpen = true;
  }

  public closeRecipientPanel(): void {
    this.isRecipientPanelOpen = false;
    this.advanceToReviewAfterRecipient = false;
  }

  protected get recipientQuoteError(): string {
    return this.advanceToReviewAfterRecipient ? this.quoteError : '';
  }

  public saveRecipientAddress(address: string): void {
    const retry = address === this.recipientAddress;
    this.recipientAddress = address;
    this.quoteError = '';
    // Keep the dialog open and advance to confirm once the quote is ready.
    this.advanceToReviewAfterRecipient = true;
    this.refreshSwapQuotePreview(retry);
    this.maybeAdvanceFromRecipientToReview();
  }

  /** Back from confirm (cross-network) → edit recipient in the same flow. */
  public returnToRecipientFromReview(): void {
    this.cancelPendingReview();
    this.walletsService.requestClose();
    this.advanceToReviewAfterRecipient = false;
    this.openRecipientPanel();
  }

  private maybeAdvanceFromRecipientToReview(): void {
    if (!this.advanceToReviewAfterRecipient) return;
    if (this.recipientValidationError()) {
      this.advanceToReviewAfterRecipient = false;
      return;
    }
    const amount = this.requestedAmount();
    if (!amount || /^0+$/.test(amount)) return;
    if (!this.canReviewSwap()) return;

    this.advanceToReviewAfterRecipient = false;
    this.isRecipientPanelOpen = false;
    this.beginSwapReview(amount);
  }

  public recipientAddressLabel(): string {
    if (!this.recipientAddress)
      return `Add ${this.tokenNetworkLabel(this.toToken)} address`;
    if (this.recipientAddress.length <= 18) return this.recipientAddress;
    return `${this.recipientAddress.slice(0, 8)}…${this.recipientAddress.slice(-6)}`;
  }

  public tokenColor(symbol: string): string {
    const token = this.exchangeTokens.find(
      item => item.symbol === symbol || this.marketSymbolFor(item) === symbol
    );
    return token?.color || '#fe6c00';
  }

  public formatPrice(value: number | undefined): string {
    return formatCurrencyPrice(value);
  }

  public formatPercent(value: number | undefined): string {
    return formatPricePercent(value);
  }

  public changeClass(value: number | undefined): string {
    return changePriceClass(value);
  }

  public relativeStrengthText(): string {
    const comparison = this.comparison;
    const relative = comparison?.relativeStrength;

    if (!comparison || relative === undefined) {
      return 'Relative strength unavailable';
    }

    if (relative === 0) {
      return `${comparison.base} and ${comparison.quote} moved about the same over ${this.timeframeLabel(comparison.timeframe)}`;
    }

    const stronger = relative > 0 ? comparison.base : comparison.quote;
    const weaker = relative > 0 ? comparison.quote : comparison.base;
    return `${stronger} moved more than ${weaker} by ${Math.abs(relative).toFixed(2)}% over ${this.timeframeLabel(comparison.timeframe)}`;
  }

  public swapInsightText(): string {
    const comparison = this.comparison;
    if (!comparison) {
      return '';
    }

    const from = comparison.baseToken;
    const to = comparison.quoteToken;
    const window = this.timeframeLabel(comparison.timeframe);
    const fromChange = from.changePercent;
    const toChange = to.changePercent;

    if (fromChange === undefined || toChange === undefined) {
      return `Compare ${from.symbol} and ${to.symbol} price moves over ${window} before swapping.`;
    }

    const fromLabel = `${from.symbol} ${this.formatPercent(fromChange)}`;
    const toLabel = `${to.symbol} ${this.formatPercent(toChange)}`;

    if (Math.abs(fromChange) < 0.05 && Math.abs(toChange) < 0.05) {
      return `Both assets were flat over ${window}.`;
    }

    if (Math.abs(fromChange) < 0.05) {
      return `${from.symbol} held steady while ${to.symbol} moved ${this.formatPercent(toChange)} over ${window}.`;
    }

    if (Math.abs(toChange) < 0.05) {
      return `${to.symbol} held steady while ${from.symbol} moved ${this.formatPercent(fromChange)} over ${window}.`;
    }

    if (toChange > fromChange) {
      return `Swapping ${from.symbol} → ${to.symbol}: ${toLabel} vs ${fromLabel} over ${window}.`;
    }

    if (fromChange > toChange) {
      return `Swapping ${from.symbol} → ${to.symbol}: ${fromLabel} vs ${toLabel} over ${window}.`;
    }

    return `${fromLabel} and ${toLabel} over ${window}.`;
  }

  private loadExchangeAssets(): void {
    this.exchangeAssetsLoading = true;
    this.exchangeAssetsError = '';

    this.exchangeAssetsService.loadAssets().subscribe({
      next: tokens => {
        this.exchangeTokens = tokens.map(token => this.enrichToken(token));
        if (this.isTokenSelectorOpen) this.refreshSelectorBalances();
        this.exchangeAssetsLoading = false;

        if (tokens.length === 0) {
          this.exchangeAssetsError = 'No tradable assets available.';
          return;
        }

        const previousFrom = this.fromToken;
        const previousTo = this.toToken;
        this.fromToken = this.enrichToken(
          this.resolveSelectedToken(
            previousFrom,
            this.pickDefaultFromToken()
          ) ?? tokens[0]
        );
        const nextToToken = this.enrichToken(
          this.resolveSelectedToken(previousTo, this.pickDefaultToToken()) ??
            tokens[Math.min(1, tokens.length - 1)]
        );
        if (nextToToken.assetId !== this.toToken.assetId) {
          this.toAmountManual = '';
        }
        this.toToken = nextToToken;

        this.alignSelectionsToWallet();

        if (this.fromToken.assetId === this.toToken.assetId) {
          const fallbackTo =
            tokens.find(token => token.assetId !== this.fromToken.assetId) ??
            this.toToken;
          if (fallbackTo.assetId !== this.toToken.assetId) {
            this.toAmountManual = '';
          }
          this.toToken = fallbackTo;
        }

        this.loadMarketComparison();
        this.refreshSwapQuotePreview();
      },
      error: () => {
        this.exchangeTokens = [];
        if (this.isTokenSelectorOpen) this.refreshSelectorBalances();
        this.exchangeAssetsLoading = false;
        this.exchangeAssetsError = 'Failed to load assets. Try again later.';
      },
    });
  }

  private loadWalletBalances(): void {
    this.activeWalletFacade.refreshBalances();
  }

  public reviewBlockingReason(): string {
    if (
      this.removedCatalogAssets.has(this.fromToken.assetId) ||
      this.removedCatalogAssets.has(this.toToken.assetId)
    )
      return 'This asset is no longer available. Select another token.';
    if (this.activeWallet.reason)
      return this.quoteError || this.activeWallet.reason;
    if (this.recipientValidationError()) return this.recipientValidationError();
    const amount = this.requestedAmount();
    if (!amount || /^0+$/.test(amount)) return 'Enter a valid amount.';
    if (!this.canFetchBalance(this.fromToken))
      return 'Select a token on the active wallet network.';
    if (this.fundingSourceError()) return this.fundingSourceError();
    if (this.isQuoteLoading()) return 'Getting a quote…';
    if (this.quoteError) return this.quoteError;
    if (!this.quotePreview) return 'Waiting for a quote.';
    if (!(Date.parse(this.quotePreview.expiresAt) > Date.now()))
      return 'Quote expired. Request a new quote.';
    if (
      !/^\d+$/.test(this.quotePreview.amountOutAtomic) ||
      /^0+$/.test(this.quotePreview.amountOutAtomic)
    )
      return 'Quote output is invalid. Request a new quote.';
    if (!this.destinationTargetMatchesQuote())
      return 'The receive amount does not match this quote.';
    return '';
  }

  public fundingSourceError(): string {
    const action = this.quotePreview?.action;
    return action && !action.supported ? action.description : '';
  }

  private beginSwapReview(amount: string): void {
    const preview = this.quotePreview;
    const network = this.balanceNetwork();
    if (!preview || !network || this.fundingSourceError()) {
      return;
    }

    this.reviewBalanceSub?.unsubscribe();
    this.reviewQuote?.cancel();
    const generation = ++this.reviewGeneration;
    this.reviewActionError = '';
    this.reviewBusy = true;
    const chainType = this.walletChainType;
    this.reviewQuote = this.executableQuotes.start({
      traceId: preview.traceId ?? createTraceId(),
      swapType: this.swapType,
      providerId: 'one-click',
      sourceAssetId: this.fromToken.assetId,
      network,
      originAsset: this.executionAssetId(this.fromToken),
      destinationAsset: this.executionAssetId(this.toToken),
      amount,
      signerId: this.walletAddress,
      recipient: this.effectiveRecipient(),
      ...(this.destinationMemo
        ? { destinationMemo: this.destinationMemo }
        : {}),
      recipientType: 'DESTINATION_CHAIN',
      depositType: 'ORIGIN_CHAIN',
      refundType: 'ORIGIN_CHAIN',
      authMethod: chainType === 'ethereum' ? 'evm' : (chainType ?? 'near'),
      slippageTolerance: this.slippageToleranceBps,
      deadline: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    });

    this.reviewBalanceSub = this.confirmSourceBalance(
      this.swapType === 'EXACT_OUTPUT'
        ? (preview.amountInAtomic ?? '0')
        : amount
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(error => {
        if (generation !== this.reviewGeneration) {
          return;
        }
        this.reviewBalanceSub = undefined;
        this.reviewBusy = false;
        if (error) {
          this.reviewQuote?.cancel();
          this.reviewQuote = undefined;
          this.reviewActionError = error;
          return;
        }
        this.reviewQuote = undefined;
        this.openSwapReview(amount);
      });
  }

  private cancelPendingReview(): void {
    this.reviewGeneration += 1;
    this.slippageGuidance = undefined;
    this.slippageUpdatedNotice = '';
    this.reviewBalanceSub?.unsubscribe();
    this.reviewBalanceSub = undefined;
    this.reviewQuote?.cancel();
    this.reviewQuote = undefined;
    this.reviewBusy = false;
    this.reviewActionError = '';
  }

  private confirmSourceBalance(amountRaw: string) {
    const symbol = this.tokenSymbolLabel(this.fromToken);
    const unavailable = `Could not confirm ${symbol} balance`;
    const network = this.balanceNetwork();
    const account = this.walletAddress;
    if (!account || !network || !this.canFetchBalance(this.fromToken)) {
      return of(unavailable);
    }

    const token = this.fromToken;
    return this.walletBalancesService
      .loadBalancesWithMeta({
        walletAddress: account,
        network,
        assetIds: [token.assetId],
      })
      .pipe(
        map(result => {
          if (result.partial) {
            return unavailable;
          }
          const balance = tokenBalance(
            result.balances.filter(row =>
              this.balanceMatchesAccount(row, account, network)
            ),
            token,
            network
          );
          if (!balance || !this.isBalanceUsable(balance)) {
            return unavailable;
          }
          this.rememberConfirmedBalance(balance);
          try {
            if (BigInt(amountRaw) > BigInt(balance.balanceRaw)) {
              return `Insufficient ${symbol} balance`;
            }
          } catch {
            return unavailable;
          }
          return '';
        }),
        catchError(() => of(unavailable))
      );
  }

  private balanceMatchesAccount(
    balance: WalletBalance,
    account: string,
    network: string
  ): boolean {
    if (balance.network !== network) {
      return false;
    }
    if (network.startsWith('eip155:')) {
      return balance.walletAddress.toLowerCase() === account.toLowerCase();
    }
    return balance.walletAddress === account;
  }

  private rememberConfirmedBalance(balance: WalletBalance): void {
    const existing = this.walletBalances.findIndex(
      row => row.network === balance.network && row.assetId === balance.assetId
    );
    if (existing === -1) {
      this.walletBalances = [...this.walletBalances, balance];
      return;
    }
    this.walletBalances = this.walletBalances.map((row, index) =>
      index === existing ? balance : row
    );
  }

  private balanceForToken(token: ExchangeToken): WalletBalance | undefined {
    return tokenBalance(this.walletBalances, token, this.balanceNetwork());
  }

  private canUseBalanceAsMax(
    balance: WalletBalance | undefined
  ): balance is WalletBalance {
    if (!balance || !this.isBalanceUsable(balance)) {
      return false;
    }

    try {
      return BigInt(balance.balanceRaw) > 0n;
    } catch {
      return false;
    }
  }

  private destinationTargetMatchesQuote(): boolean {
    if (this.swapType === 'EXACT_OUTPUT')
      return (
        this.toBaseUnits(this.receiveAmount, this.toToken.decimals) ===
        this.quotePreview?.amountOutAtomic
      );
    const target = this.toAmountManual.trim();
    if (!target) {
      return true;
    }

    const quoted = this.quotedToAmountDisplay().trim();
    if (!quoted) {
      return false;
    }

    const targetAtomic = this.toBaseUnits(target, this.toToken.decimals);
    const quotedAtomic = this.toBaseUnits(quoted, this.toToken.decimals);

    return Boolean(
      targetAtomic &&
      quotedAtomic &&
      !/^0+$/.test(targetAtomic) &&
      targetAtomic === quotedAtomic
    );
  }

  private balanceCanonicalDecimal(
    balance: WalletBalance | undefined
  ): string | undefined {
    if (!balance) {
      return undefined;
    }

    const decimals = this.tokenDecimals(balance.decimals);
    const raw = balance.balanceRaw?.trim();
    if (raw && /^\d+$/.test(raw)) {
      try {
        return atomicToDecimal(raw, decimals);
      } catch {
        return undefined;
      }
    }

    const decimal = balance.balanceDecimal?.trim();
    if (!decimal) {
      return undefined;
    }

    try {
      return atomicToDecimal(decimalToAtomic(decimal, decimals), decimals);
    } catch {
      return undefined;
    }
  }

  private fillAmountFromTokenBalance(token: ExchangeToken): void {
    const balance = this.balanceForToken(token);
    if (!this.canUseBalanceAsMax(balance)) {
      return;
    }

    const canonical = this.balanceCanonicalDecimal(balance);
    if (!canonical) {
      return;
    }

    this.fillAmountValue(canonical);
  }

  private fillAmountValue(value: string): void {
    const previousAmount = this.amount;
    const switched = this.swapType === 'EXACT_OUTPUT';
    if (switched) {
      this.swapType = 'EXACT_INPUT';
      this.receiveAmount = '';
    }
    this.amount = value;

    const input = this.fromAmountInput?.nativeElement;
    if (input) {
      input.value = this.formatSwapAmount(
        value,
        this.maxAmountFractionDigits,
        true
      );
      this.scrollAmountToEnd(input);
    }

    if (value !== previousAmount || switched) {
      this.toAmountManual = '';
      this.refreshSwapQuotePreview();
    }
  }

  private formatBalance(balance: WalletBalance): string {
    const decimal =
      this.balanceCanonicalDecimal(balance) ?? balance.balanceDecimal ?? '0';

    return this.formatSwapAmount(
      decimal,
      this.swapAmountFractionDigits(balance.symbol)
    );
  }

  private isBalanceExpired(balance: WalletBalance): boolean {
    const expiresAt = Date.parse(balance.expiresAt);
    return !Number.isFinite(expiresAt) || expiresAt <= Date.now();
  }

  private isBalanceUsable(balance: WalletBalance): boolean {
    return !balance.stale && !this.isBalanceExpired(balance);
  }

  private balanceNetwork(): string | undefined {
    return this.activeWallet.network;
  }

  private canFetchBalance(token: ExchangeToken): boolean {
    const blockchain = this.connectedWalletBlockchain();
    return Boolean(
      this.balanceNetwork() &&
      (token.sourceNetwork
        ? token.sourceNetwork === this.balanceNetwork()
        : blockchain && token.blockchain === blockchain)
    );
  }

  private pickDefaultFromToken(): ExchangeToken | undefined {
    const candidates = this.walletAddress
      ? this.exchangeTokens.filter(token => this.canFetchBalance(token))
      : this.exchangeTokens;
    return candidates.find(token => token.symbol === 'USDC') ?? candidates[0];
  }

  private pickDefaultToToken(): ExchangeToken | undefined {
    const blockchain = this.connectedWalletBlockchain();
    return (
      this.exchangeTokens.find(
        token =>
          token.assetId === 'near:native' &&
          (!blockchain || token.blockchain === blockchain)
      ) ??
      this.exchangeTokens.find(
        token =>
          (token.symbol === 'wNEAR' || token.symbol === 'NEAR') &&
          (!blockchain || token.blockchain === blockchain)
      ) ??
      this.exchangeTokens.find(
        token =>
          token.assetId !== this.fromToken.assetId &&
          (!blockchain || token.blockchain === blockchain)
      )
    );
  }

  private alignSelectionsToWallet(): void {
    const blockchain = this.connectedWalletBlockchain();
    if (!this.walletAddress || this.exchangeTokens.length === 0) return;
    if (!this.canFetchBalance(this.fromToken)) {
      this.fromToken =
        this.exchangeTokens.find(
          token =>
            this.canFetchBalance(token) &&
            token.symbol === this.fromToken.symbol
        ) ??
        this.pickDefaultFromToken() ??
        this.fromToken;
    }
    if (
      this.toToken.blockchain !== blockchain ||
      this.toToken.assetId === this.fromToken.assetId
    ) {
      const nextToToken =
        this.exchangeTokens.find(
          token =>
            token.blockchain === blockchain &&
            token.assetId !== this.fromToken.assetId &&
            (token.displaySymbol || token.symbol) ===
              (this.toToken.displaySymbol || this.toToken.symbol)
        ) ??
        this.exchangeTokens.find(
          token =>
            token.blockchain === blockchain &&
            token.assetId !== this.fromToken.assetId
        ) ??
        this.toToken;
      if (nextToToken.assetId !== this.toToken.assetId) {
        this.toAmountManual = '';
      }
      this.toToken = nextToToken;
    }
  }

  private effectiveRecipient(): string {
    return (
      this.isForeignDestination() ? this.recipientAddress : this.walletAddress
    ).trim();
  }

  private recipientValidationError(): string {
    const memoError = destinationMemoError(
      this.toToken.blockchain,
      this.destinationMemo,
      this.effectiveRecipient()
    );
    if (memoError) return memoError;
    if (!this.isForeignDestination()) return '';
    if (!this.crossNetworkRecipientIntentSignEnabled) {
      return 'Cross-network recipients are not available until the backend and wallet execution contracts are enabled.';
    }
    return recipientAddressError(
      this.toToken.blockchain,
      this.recipientAddress
    );
  }

  private enrichToken(token: ExchangeToken): ExchangeToken {
    const enriched = enrichExchangeToken(token);

    return {
      ...enriched,
      displaySymbol: enriched.symbol,
    };
  }

  private resolveSelectedToken(
    current: ExchangeToken,
    fallback?: ExchangeToken
  ): ExchangeToken | undefined {
    if (current.assetId) {
      const byAssetId = this.exchangeTokens.find(
        token => token.assetId === current.assetId
      );
      if (byAssetId) {
        return byAssetId;
      }
    }

    const bySymbol = this.exchangeTokens.find(
      token => token.symbol === current.symbol
    );
    if (bySymbol) {
      return bySymbol;
    }

    if (!fallback) {
      return undefined;
    }

    if (fallback.assetId) {
      const byFallbackAssetId = this.exchangeTokens.find(
        token => token.assetId === fallback.assetId
      );
      if (byFallbackAssetId) {
        return byFallbackAssetId;
      }
    }

    return this.exchangeTokens.find(token => token.symbol === fallback.symbol);
  }

  private loadMarketComparison(): void {
    const base = this.marketSymbolFor(this.fromToken);
    const quote = this.marketSymbolFor(this.toToken);
    const timeframe = this.selectedComparisonTimeframe;
    const requestKey = `${this.fromToken.assetId}|${this.toToken.assetId}|${base}|${quote}|${timeframe}`;
    this.comparisonRequestKey = requestKey;
    this.comparisonLoading = true;
    this.comparisonError = '';
    this.loadTokenMarketingSnapshots();

    this.httpClient
      .get<MarketComparisonResponse>(
        `${environment.apiUrl}/api/v1/markets/comparison`,
        {
          params: {
            base,
            quote,
            timeframe,
          },
        }
      )
      .subscribe({
        next: response => {
          if (this.comparisonRequestKey !== requestKey) {
            return;
          }

          this.comparison = response;
          this.buildComparisonChart(response);
          this.comparisonError =
            response.status === 'unavailable' ||
            this.comparisonChartSeries.length === 0
              ? 'Comparison data unavailable'
              : '';
          this.comparisonLoading = false;
          this.changeDetector.markForCheck();
        },
        error: () => {
          if (this.comparisonRequestKey !== requestKey) {
            return;
          }

          this.comparison = undefined;
          this.clearComparisonChart();
          this.comparisonError = 'Comparison data unavailable';
          this.comparisonLoading = false;
          this.changeDetector.markForCheck();
        },
      });
  }

  private loadTokenMarketingSnapshots(): void {
    const symbols = [
      this.marketSymbolFor(this.fromToken),
      this.marketSymbolFor(this.toToken),
    ];
    const requestKey = symbols.join('|');

    this.marketSnapshots.load(symbols).subscribe({
      next: snapshots => {
        if (
          [
            this.marketSymbolFor(this.fromToken),
            this.marketSymbolFor(this.toToken),
          ].join('|') !== requestKey
        ) {
          return;
        }

        this.tokenMarkets = new Map(
          snapshots.map(snapshot => [snapshot.symbol, snapshot])
        );
        this.changeDetector.markForCheck();
      },
      error: () => {
        if (
          [
            this.marketSymbolFor(this.fromToken),
            this.marketSymbolFor(this.toToken),
          ].join('|') !== requestKey
        ) {
          return;
        }

        this.tokenMarkets = new Map();
        this.changeDetector.markForCheck();
      },
    });
  }

  private marketSnapshotFor(
    token: ExchangeToken
  ): WalletMarketSnapshot | undefined {
    return (
      this.tokenMarkets.get(this.marketSymbolFor(token)) ??
      this.tokenMarkets.get(this.normalizeMarketSymbol(token.symbol))
    );
  }

  private tokenOverviewPrice(token: ExchangeToken): number | undefined {
    const snapshotPrice = this.marketSnapshotFor(token)?.priceUsd ?? 0;
    if (snapshotPrice > 0) {
      return snapshotPrice;
    }

    const comparison = this.comparison;
    if (!comparison) {
      return undefined;
    }

    // Comparison is always requested as from=base / to=quote.
    if (token.assetId === this.fromToken.assetId) {
      return comparison.baseToken.currentPrice;
    }
    if (token.assetId === this.toToken.assetId) {
      return comparison.quoteToken.currentPrice;
    }

    return (
      this.tokenPrice(this.marketSymbolFor(token)) ??
      this.tokenPrice(token.symbol)
    );
  }

  private buildComparisonChart(response: MarketComparisonResponse): void {
    // Prefer the tokens currently selected in the UI — request is always
    // from=base / to=quote — so legend labels stay correct even when the API
    // echoes ambiguous series symbols.
    const fromSymbol = this.marketSymbolFor(this.fromToken);
    const toSymbol = this.marketSymbolFor(this.toToken);
    const baseSymbol = this.normalizeMarketSymbol(response.base) || fromSymbol;
    const quoteSymbol = this.normalizeMarketSymbol(response.quote) || toSymbol;
    const series = Array.isArray(response.series) ? response.series : [];
    const baseSeries = this.findComparisonSeries(
      series,
      [baseSymbol, fromSymbol],
      undefined
    );
    const quoteSeries = this.findComparisonSeries(
      series,
      [quoteSymbol, toSymbol],
      baseSeries
    );

    if (!baseSeries || !quoteSeries) {
      this.clearComparisonChart();
      return;
    }

    // Align both tokens to a shared start so % lines share one baseline.
    const aligned = this.alignComparisonSeriesStarts(
      baseSeries.points,
      quoteSeries.points
    );
    const chartSeries = (
      this.selectedMarketChartMode === 'relative'
        ? [
            {
              symbol: `${toSymbol}-${fromSymbol}`,
              points: this.buildComparisonDifferencePoints(
                aligned.base,
                aligned.quote
              ),
              color: this.tokenColor(toSymbol),
            },
          ]
        : [
            {
              symbol: fromSymbol,
              points: this.buildIndexedPriceChangePoints(aligned.base),
              color: this.tokenColor(fromSymbol),
            },
            {
              symbol: toSymbol,
              points: this.buildIndexedPriceChangePoints(aligned.quote),
              color: this.tokenColor(toSymbol),
            },
          ]
    ).filter(seriesItem => seriesItem.points.length >= 2);

    if (chartSeries.length === 0) {
      this.clearComparisonChart();
      return;
    }

    this.comparisonChartSeries = chartSeries.map(seriesItem =>
      this.toMarketOverviewChartSeries(seriesItem)
    );
  }

  private findComparisonSeries(
    series: MarketComparisonSeries[],
    symbols: string[],
    exclude: MarketComparisonSeries | undefined
  ): MarketComparisonSeries | undefined {
    const normalizedTargets = symbols
      .map(symbol => this.normalizeMarketSymbol(symbol))
      .filter(Boolean);
    const excludeSymbol = exclude
      ? this.normalizeMarketSymbol(exclude.symbol)
      : '';

    const matched = series.find(item => {
      if (!Array.isArray(item.points) || item.points.length === 0) {
        return false;
      }
      const itemSymbol = this.normalizeMarketSymbol(item.symbol);
      if (exclude && (item === exclude || itemSymbol === excludeSymbol)) {
        return false;
      }
      return normalizedTargets.includes(itemSymbol);
    });
    if (matched) {
      return matched;
    }

    return series.find(item => {
      if (!Array.isArray(item.points) || item.points.length === 0) {
        return false;
      }
      if (!exclude) {
        return true;
      }
      const itemSymbol = this.normalizeMarketSymbol(item.symbol);
      return item !== exclude && itemSymbol !== excludeSymbol;
    });
  }

  private clearComparisonChart(): void {
    this.comparisonChartSeries = [];
  }

  /**
   * Truncate both series to the later start time so relative % moves share a
   * baseline. Returns empty arrays when either series has no overlap.
   */
  private alignComparisonSeriesStarts(
    basePoints: MarketComparisonPoint[],
    quotePoints: MarketComparisonPoint[]
  ): { base: MarketComparisonPoint[]; quote: MarketComparisonPoint[] } {
    const baseSorted = this.sortedFiniteComparisonPoints(basePoints);
    const quoteSorted = this.sortedFiniteComparisonPoints(quotePoints);
    if (baseSorted.length === 0 || quoteSorted.length === 0) {
      return { base: [], quote: [] };
    }
    const commonStart = Math.max(baseSorted[0].time, quoteSorted[0].time);
    return {
      base: baseSorted.filter(point => point.time >= commonStart),
      quote: quoteSorted.filter(point => point.time >= commonStart),
    };
  }

  private buildComparisonDifferencePoints(
    basePoints: MarketComparisonPoint[],
    quotePoints: MarketComparisonPoint[]
  ): MarketComparisonPoint[] {
    const sortedBasePoints = this.buildIndexedPriceChangePoints(basePoints);
    const sortedQuotePoints = this.buildIndexedPriceChangePoints(quotePoints);
    if (sortedBasePoints.length === 0 || sortedQuotePoints.length === 0) {
      return [];
    }

    return sortedBasePoints
      .map(basePoint => {
        const quoteValue = this.interpolateComparisonValue(
          sortedQuotePoints,
          basePoint.time
        );
        if (quoteValue === undefined) {
          return undefined;
        }

        return {
          time: basePoint.time,
          value: quoteValue - basePoint.value,
        };
      })
      .filter((point): point is MarketComparisonPoint => point !== undefined);
  }

  private buildIndexedPriceChangePoints(
    points: MarketComparisonPoint[]
  ): MarketComparisonPoint[] {
    const sortedPoints = this.sortedFiniteComparisonPoints(points);
    const firstPoint = sortedPoints[0];
    if (!firstPoint || firstPoint.value <= 0) {
      return [];
    }

    return sortedPoints.map(point => ({
      time: point.time,
      value: (point.value / firstPoint.value - 1) * 100,
    }));
  }

  private toMarketOverviewChartSeries(
    seriesItem: ComparisonChartSeries
  ): MarketOverviewChartSeries {
    return {
      id: seriesItem.symbol,
      label: seriesItem.symbol,
      points: seriesItem.points,
      color: seriesItem.color || this.tokenColor(seriesItem.symbol),
    };
  }

  private sortedFiniteComparisonPoints(
    points: MarketComparisonPoint[]
  ): MarketComparisonPoint[] {
    const uniqueByTime = new Map<number, MarketComparisonPoint>();

    for (const point of points) {
      if (
        Number.isFinite(point.time) &&
        Number.isFinite(point.value) &&
        point.value > 0
      ) {
        uniqueByTime.set(point.time, point);
      }
    }

    return Array.from(uniqueByTime.values()).sort(
      (left, right) => left.time - right.time
    );
  }

  private normalizeMarketSymbol(symbol: string): string {
    return symbol.trim().toUpperCase();
  }

  private interpolateComparisonValue(
    points: MarketComparisonPoint[],
    time: number
  ): number | undefined {
    if (points.length === 0) {
      return undefined;
    }

    if (time < points[0].time || time > points[points.length - 1].time) {
      return undefined;
    }

    const exactPoint = points.find(point => point.time === time);
    if (exactPoint) {
      return exactPoint.value;
    }

    for (let index = 1; index < points.length; index += 1) {
      const previous = points[index - 1];
      const next = points[index];
      if (time < previous.time || time > next.time) {
        continue;
      }

      const range = next.time - previous.time;
      if (range <= 0) {
        return previous.value;
      }

      return (
        previous.value +
        ((time - previous.time) / range) * (next.value - previous.value)
      );
    }

    return undefined;
  }

  private timeframeLabel(timeframe: ComparisonTimeframe): string {
    switch (timeframe) {
      case '1H':
        return 'the last hour';
      case '1D':
        return 'the last 24 hours';
      case '1W':
        return 'the last 7 days';
      case '1M':
        return 'the last month';
      case '1Y':
        return 'the last year';
    }
  }

  private formatComparisonTime(
    time: number,
    timeframe: ComparisonTimeframe
  ): string {
    if (timeframe === '1M' || timeframe === '1Y') {
      return new Date(time * 1000).toLocaleDateString([], {
        month: 'short',
        day: 'numeric',
        ...(timeframe === '1Y' ? { year: '2-digit' as const } : {}),
      });
    }

    if (timeframe === '1W') {
      return new Date(time * 1000).toLocaleDateString([], {
        month: 'short',
        day: 'numeric',
      });
    }

    return new Date(time * 1000).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  private fiatEstimate(token: ExchangeToken, amountValue: string): string {
    return formatSwapFiatEstimate(
      isFreshAssetPrice(token.priceUpdatedAt) ? token.priceUsd : undefined,
      this.canonicalAmountStorage(amountValue)
    );
  }

  private tokenPrice(symbol: string): number | undefined {
    const comparison = this.comparison;
    if (!comparison) {
      return undefined;
    }

    const normalized = this.normalizeMarketSymbol(symbol);
    const matches = (tokenSymbol: string): boolean => {
      const candidate = this.normalizeMarketSymbol(tokenSymbol);
      if (!candidate || !normalized) {
        return false;
      }
      if (candidate === normalized) {
        return true;
      }
      const unwrap = (value: string): string => value.replace(/^W/, '');
      return unwrap(candidate) === unwrap(normalized);
    };

    if (matches(comparison.baseToken.symbol)) {
      return comparison.baseToken.currentPrice;
    }

    if (matches(comparison.quoteToken.symbol)) {
      return comparison.quoteToken.currentPrice;
    }

    return undefined;
  }

  public comparisonChartAriaLabel(): string {
    if (this.selectedMarketChartMode === 'relative') {
      return (
        this.tokenSymbolLabel(this.toToken) +
        ' minus ' +
        this.tokenSymbolLabel(this.fromToken) +
        ' relative price change'
      );
    }

    return `${this.tokenSymbolLabel(this.fromToken)} and ${this.tokenSymbolLabel(this.toToken)} price change over time`;
  }

  public comparisonNoteText(): string {
    if (this.selectedMarketChartMode === 'relative') {
      return `Line shows ${this.tokenSymbolLabel(this.toToken)} percentage move minus ${this.tokenSymbolLabel(this.fromToken)} percentage move`;
    }

    return `${this.tokenSymbolLabel(this.fromToken)} and ${this.tokenSymbolLabel(this.toToken)} are normalized to 0% at the start of the selected timeframe`;
  }

  /** Shown when either token covers much less than the selected window. */
  public comparisonHistoryLimitedNote(): string | null {
    if (this.comparisonLoading || this.comparisonError || !this.comparison) {
      return null;
    }

    const missingHistory =
      !this.comparison.baseToken.historyAvailable ||
      !this.comparison.quoteToken.historyAvailable;
    const expected = COMPARISON_LOOKBACK_SECS[this.selectedComparisonTimeframe];
    const series = Array.isArray(this.comparison.series)
      ? this.comparison.series
      : [];
    const coverage = series
      .map(item => this.sortedFiniteComparisonPoints(item.points ?? []))
      .filter(points => points.length > 0);

    if (coverage.length < 2) {
      return missingHistory || coverage.length > 0
        ? 'Limited history for this range — showing available data.'
        : null;
    }

    const starts = coverage.map(points => points[0].time);
    const spans = coverage.map(
      points => points[points.length - 1].time - points[0].time
    );
    const startSkewSecs = Math.max(...starts) - Math.min(...starts);
    const shortSeries = spans.some(span => span < expected * 0.7);
    // Different start dates would otherwise hide a partial series in a combined span.
    const misalignedStarts = startSkewSecs > expected * 0.05;

    if (missingHistory || shortSeries || misalignedStarts) {
      return 'Limited history for this range — showing available data.';
    }

    return null;
  }

  private isQuoteRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  private rawQuoteAmount(): { value: string; formatted: boolean } | undefined {
    const quote = this.quoteResult;
    const nested = quote?.['quote'];
    const quoteBody = this.isQuoteRecord(nested) ? nested : quote;
    const formatted =
      quoteBody?.['amountOutFormatted'] ??
      quoteBody?.['destinationAmountFormatted'] ??
      quoteBody?.['toAmountFormatted'];
    const amount =
      formatted ??
      quoteBody?.['amountOut'] ??
      quoteBody?.['destinationAmount'] ??
      quoteBody?.['toAmount'] ??
      this.quotePreview?.amountOutAtomic;
    const value = typeof amount === 'string' ? amount.trim() : undefined;
    return value ? { value, formatted: formatted !== undefined } : undefined;
  }

  private normalizeQuoteAmount(rawAmount: string, decimals?: number): string {
    const trimmed = rawAmount.trim();
    if (!trimmed) {
      return '';
    }

    // Quote payloads often send atomic integers without a decimal point.
    if (/^\d+$/.test(trimmed)) {
      try {
        return atomicToDecimal(trimmed, this.tokenDecimals(decimals));
      } catch {
        return '';
      }
    }

    if (isCanonicalDecimalAmount(trimmed)) {
      return trimmed;
    }

    const normalized = this.normalizeAmountStorage(trimmed);
    if (!normalized) {
      return '';
    }

    if (normalized.includes('.')) {
      return normalized;
    }

    try {
      return atomicToDecimal(normalized, this.tokenDecimals(decimals));
    } catch {
      return '';
    }
  }

  private toBaseUnits(value: string, decimals?: number): string {
    const precision = this.tokenDecimals(decimals);
    const canonical = this.canonicalAmountStorage(value);
    if (!canonical || canonical === '.') {
      return '';
    }

    try {
      return decimalToAtomic(canonical, precision);
    } catch {
      return '';
    }
  }

  private fromBaseUnits(value: string, decimals: number): string {
    try {
      return atomicToDecimal(value, decimals);
    } catch {
      return '0';
    }
  }

  private tokenDecimals(value?: number): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      return this.maxAmountFractionDigits;
    }

    return Math.min(value, 30);
  }
}
