import type {
  ApprovedIntentPrepareRequest,
  NearIntentsSwapPrepareRequest,
} from './intent-prepare.contract';

export type SwapReviewToken = {
  assetId: string;
  executionAssetId: string;
  symbol: string;
  name: string;
  icon?: string;
  decimals: number;
};

export type SwapReviewIntent = {
  swapType?: 'EXACT_INPUT' | 'EXACT_OUTPUT';
  contractVersion: '1.0.0';
  traceId: string;
  source: SwapReviewToken & {
    amountAtomic: string;
    amountDisplay: string;
    fiatValue?: string;
  };
  destination: SwapReviewToken;
  preview: {
    amountInAtomic?: string;
    amountOutAtomic: string;
    amountOutDisplay: string;
    fiatValue?: string;
    expiresAt: string;
    rate?: string;
    minimumReceived?: string;
    priceImpact?: string;
    networkFee?: string;
    route?: string;
    quoteReference?: string;
  };
  signer: {
    account: string;
    chainType: 'ethereum' | 'near' | 'ton' | 'solana' | 'bitcoin';
  };
  network: { id: string; label: string };
  /** Where the received funds arrive. Absent until the host supplies it. */
  destinationNetwork?: { label: string };
  recipient: string;
  destinationMemo?: string;
  recipientType: 'DESTINATION_CHAIN' | 'INTENTS' | 'CONFIDENTIAL_INTENTS';
  depositType: 'ORIGIN_CHAIN' | 'INTENTS' | 'CONFIDENTIAL_INTENTS';
  refundType: 'ORIGIN_CHAIN' | 'INTENTS' | 'CONFIDENTIAL_INTENTS';
  authMethod: 'evm' | 'near' | 'ton' | 'solana' | 'bitcoin';
  slippageToleranceBps: number;
};

export type SwapReviewPrepareRequest = {
  swapType?: 'EXACT_INPUT' | 'EXACT_OUTPUT';
  providerId: 'one-click';
  dry: false;
  intentsFundingVersion?: '1.0.0';
  nearSignerPublicKey?: string;
  traceId: string;
  sourceAssetId?: string;
  network?: string;
  originAsset: string;
  destinationAsset: string;
  amount: string;
  signerId: string;
  recipient: string;
  destinationMemo?: string;
  recipientType: 'DESTINATION_CHAIN' | 'INTENTS' | 'CONFIDENTIAL_INTENTS';
  depositType: 'ORIGIN_CHAIN' | 'INTENTS' | 'CONFIDENTIAL_INTENTS';
  refundType: 'ORIGIN_CHAIN' | 'INTENTS' | 'CONFIDENTIAL_INTENTS';
  authMethod: 'evm' | 'near' | 'ton' | 'solana' | 'bitcoin';
  slippageTolerance: number;
  deadline: string;
};

export type WalletPreparedSwap =
  | ApprovedIntentPrepareRequest
  | (Omit<NearIntentsSwapPrepareRequest, 'authMethod'> & {
      authMethod: 'bitcoin';
    });

export type SwapReviewPrepareResult = {
  prepareRequest: WalletPreparedSwap;
  providerId: string;
  executionMode: string;
  amountIn: string;
  amountOut: string;
  quoteExpiration: string;
  route?: string;
  priceImpact?: string;
  networkFee?: string;
};

export type SwapReviewSubmitRequest = {
  traceId: string;
  providerId: string;
  executionMode?: string;
  executionPayload?: Record<string, unknown>;
  quoteHashes: string[];
  signature: Record<string, unknown>;
  userAddress: string;
  userChainType: 'evm' | 'near';
};

export type SwapReviewDepositRequest = {
  transaction?: import('./wallet-funding.contract').WalletDepositTransaction;
  traceId: string;
  sourceAssetId: string;
  senderAccount: string;
  depositAddress: string;
  amount: string;
};

export type SwapStatus =
  | 'KNOWN_DEPOSIT_TX'
  | 'PENDING_DEPOSIT'
  | 'INCOMPLETE_DEPOSIT'
  | 'PROCESSING'
  | 'SUCCESS'
  | 'REFUNDED'
  | 'FAILED';

export type IntentsTopUpStatus =
  | 'PENDING'
  | 'CREDITED'
  | 'FINAL_WITHOUT_CREDIT';

export type SwapReviewServices = {
  recordSwapOutcome?: (
    preparationId: string,
    state: 'SUBMITTED' | 'CANCELLED'
  ) => Promise<void>;
  startSwapAttempt?: (preparationId: string) => Promise<void>;
  walletFundingVersion?: '1.0.0';
  getIntentsFundingVersion?: (options: {
    signal: AbortSignal;
  }) => Promise<'1.0.0' | undefined>;
  checkIntentsFundingEligibility?: (
    input: { account: string; nearSignerPublicKey: string },
    options: { signal: AbortSignal }
  ) => Promise<boolean>;
  checkIntentsTopUp?: (
    input: { preparationId: string; transactionHash: string },
    options: { signal: AbortSignal }
  ) => Promise<IntentsTopUpStatus>;
  quoteSwap?: (
    request: SwapReviewQuoteRequest,
    options: { signal: AbortSignal }
  ) => Promise<WalletSwapQuote>;
  prepareSwap: (
    request: SwapReviewPrepareRequest,
    options: { signal: AbortSignal }
  ) => Promise<SwapReviewPrepareResult>;
  signSwap: (input: {
    traceId: string;
    prepareRequest: ApprovedIntentPrepareRequest;
  }) => Promise<Record<string, unknown>>;
  depositSwap: (
    request: SwapReviewDepositRequest
  ) => Promise<{ transactionHash: string }>;
  submitSwap: (
    request: SwapReviewSubmitRequest
  ) => Promise<{ intentHash: string }>;
  checkSwapStatus?: (preparationId: string) => Promise<SwapStatus>;
};

/** Product choices only. Provider routing and signing parameters belong to the MFE. */
export type WalletSwapInput = {
  swapType?: 'EXACT_INPUT' | 'EXACT_OUTPUT';
  source: SwapReviewToken;
  destination: SwapReviewToken;
  amount: string;
  account: string;
  recipient: string;
  destinationMemo?: string;
  network: { id: string; label: string };
  /** Where the received funds arrive. The funding `network` must not be reused. */
  destinationNetwork?: { label: string };
  slippageToleranceBps: number;
  confidential: boolean;
};

export type WalletSwapQuote = {
  amountInAtomic?: string;
  amountOut: string;
  amountOutAtomic: string;
  expiresAt: string;
  traceId?: string;
  quoteReference?: string;
  raw: Record<string, unknown>;
  action?: { supported: boolean; label: string; description: string };
};

export type WalletSwapReview = {
  contractVersion: '2.0.0';
  traceId: string;
  input: WalletSwapInput;
  sourceDisplay: { amountDisplay: string; fiatValue?: string };
  preview: SwapReviewIntent['preview'];
  /**
   * When true, Confirm shows a Back control that returns to the host
   * Select recipient step (cross-network only). Additive; older remotes ignore it.
   */
  showRecipientBack?: boolean;
};

export type WalletSwapQuoteOptions = { traceId: string; signal: AbortSignal };
export type SwapReviewQuoteRequest = Omit<
  SwapReviewPrepareRequest,
  'dry' | 'intentsFundingVersion' | 'nearSignerPublicKey'
> & {
  dry: true;
};

export type SwapSettlementResult = {
  traceId: string;
  status: 'SUCCESS' | 'REFUNDED' | 'FAILED' | 'INCOMPLETE_DEPOSIT';
};
