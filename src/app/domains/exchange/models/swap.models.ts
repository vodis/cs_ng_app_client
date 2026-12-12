import type { WalletSwapQuote } from '@mfe-contracts/swap-review.types';
import type { NearIntentsSwapPrepareRequest } from '@mfe-contracts/intent-prepare.contract';
import type { ApiErrorEnvelope } from '@mfe-contracts/api-envelope';

export type SwapFlowState =
  | 'idle'
  | 'validating'
  | 'requestingQuote'
  | 'awaitingUserSignature'
  | 'submittingTransaction'
  | 'confirming'
  | 'completed'
  | 'failed';

export type SwapQuotePreview = WalletSwapQuote;

export type SwapQuoteRequest = {
  swapType?: 'EXACT_INPUT' | 'EXACT_OUTPUT';
  traceId: string;
  sourceAssetId?: string;
  originAsset: string;
  destinationAsset: string;
  amount: string;
  signerId: string;
  recipient: string;
  destinationMemo?: string;
  recipientType: 'DESTINATION_CHAIN' | 'INTENTS' | 'CONFIDENTIAL_INTENTS';
  depositType: 'ORIGIN_CHAIN' | 'INTENTS' | 'CONFIDENTIAL_INTENTS';
  refundType: 'ORIGIN_CHAIN' | 'INTENTS' | 'CONFIDENTIAL_INTENTS';
  slippageTolerance: number;
  deadline: string;
  authMethod: 'evm' | 'near' | 'ton' | 'solana' | 'bitcoin';
  network?: string;
  dry: boolean;
};

export type SwapPrepareRequest = Omit<SwapQuoteRequest, 'dry'> & {
  providerId?: 'one-click' | 'solver-relay';
  intentsFundingVersion?: '1.0.0';
  nearSignerPublicKey?: string;
};

type IntentSignExecutionPackage = {
  providerId: string;
  mode: 'intent_sign';
  protocol: 'near-intents';
  requiredAction: 'sign';
  payload: Record<string, unknown>;
};

type DepositAddressExecutionPackage = {
  providerId: string;
  mode: 'deposit_address';
  protocol: string;
  requiredAction: 'deposit';
  payload: Record<string, unknown>;
};

type EvmTransactionExecutionPackage = {
  providerId: string;
  mode: 'evm_transaction';
  protocol: string;
  requiredAction: 'submit_transaction';
  payload: Record<string, unknown>;
};

type ExternalRedirectExecutionPackage = {
  providerId: string;
  mode: 'external_redirect';
  protocol: string;
  requiredAction: 'redirect';
  payload: Record<string, unknown>;
};

export type ApprovedSwapExecutionPackage =
  | IntentSignExecutionPackage
  | DepositAddressExecutionPackage
  | EvmTransactionExecutionPackage
  | ExternalRedirectExecutionPackage;

export type ApprovedSwapPreparePackage = Omit<
  NearIntentsSwapPrepareRequest,
  'executionPackage' | 'authMethod'
> & {
  authMethod: NearIntentsSwapPrepareRequest['authMethod'] | 'bitcoin';
  executionPackage: ApprovedSwapExecutionPackage;
  amountIn: string;
  amountOut: string;
  quoteExpiration: string;
  slippageTolerance: number;
};

export type SwapExecutionOutcome = {
  intentHash: string;
};

export type SwapFlowError = ApiErrorEnvelope & {
  step: SwapFlowState;
};
