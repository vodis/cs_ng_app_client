import type { ApiErrorEnvelope } from '@mfe-contracts/api-envelope';
import { formatSlippagePercentLabel } from '@shared/components/slippage-settings-panel/slippage-settings.utils';
import type { SwapFlowError, SwapFlowState } from './swap.models';

type BaseSwapErrorInput = {
  code: string;
  message: string;
  retryable: boolean;
  details?: unknown;
};

const swapFlowStates = [
  'idle',
  'validating',
  'requestingQuote',
  'awaitingUserSignature',
  'submittingTransaction',
  'confirming',
  'completed',
  'failed',
] satisfies readonly SwapFlowState[];

export class BaseSwapError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly details?: unknown;

  constructor({ code, message, retryable, details }: BaseSwapErrorInput) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.retryable = retryable;
    this.details = details;
  }

  toApiErrorEnvelope(): ApiErrorEnvelope {
    const envelope: ApiErrorEnvelope = {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
    };

    if (this.details !== undefined) {
      envelope.details = this.details;
    }

    return envelope;
  }
}

export class SwapFlowException extends BaseSwapError {
  readonly step: SwapFlowState;

  constructor(step: SwapFlowState, input: BaseSwapErrorInput) {
    super(input);
    this.step = step;
  }

  toSwapFlowError(): SwapFlowError {
    return {
      ...this.toApiErrorEnvelope(),
      step: this.step,
    };
  }
}

export function toSwapFlowError(
  step: SwapFlowState,
  error: unknown,
  fallbackMessage: string
): SwapFlowError {
  if (error instanceof SwapFlowException) {
    return error.toSwapFlowError();
  }

  if (error instanceof BaseSwapError) {
    return {
      ...error.toApiErrorEnvelope(),
      step,
    };
  }

  const flowError = parseSwapFlowError(error);
  if (flowError) {
    return flowError;
  }

  const apiError = parseApiErrorEnvelope(error);
  if (apiError) {
    return {
      ...apiError,
      step,
    };
  }

  const httpError = parseHttpErrorResponse(error);
  if (httpError) {
    return {
      ...httpError,
      step,
    };
  }

  return {
    code: 'SWAP_FAILED',
    message: error instanceof Error ? error.message : fallbackMessage,
    retryable: true,
    step,
  };
}

export function parseSwapFlowError(error: unknown): SwapFlowError | undefined {
  if (!isRecord(error)) {
    return undefined;
  }

  const step = error['step'];
  if (!isSwapFlowState(step)) {
    return undefined;
  }

  const apiError = parseApiErrorEnvelope(error);
  if (!apiError) {
    return undefined;
  }

  return {
    ...apiError,
    step,
  };
}

export function parseApiErrorEnvelope(
  error: unknown
): ApiErrorEnvelope | undefined {
  if (!isRecord(error)) {
    return undefined;
  }

  const code = error['code'];
  const message = error['message'];
  const retryable = error['retryable'];

  if (
    typeof code !== 'string' ||
    typeof message !== 'string' ||
    typeof retryable !== 'boolean'
  ) {
    return undefined;
  }

  const envelope: ApiErrorEnvelope = {
    code,
    message,
    retryable,
  };

  if (error['details'] !== undefined) {
    envelope.details = error['details'];
  }

  return envelope;
}

function parseHttpErrorResponse(error: unknown): ApiErrorEnvelope | undefined {
  if (!isRecord(error) || !('error' in error)) {
    return undefined;
  }

  const body = error['error'];
  const typedBody = parseApiErrorEnvelope(body);
  if (typedBody) {
    return typedBody;
  }

  const status =
    typeof error['status'] === 'number' ? error['status'] : undefined;
  const bodyRecord = isRecord(body) ? body : undefined;
  const message = bodyRecord
    ? (readErrorMessage(bodyRecord['message']) ??
      readErrorMessage(bodyRecord['error']))
    : readErrorMessage(body);

  if (!message) {
    return undefined;
  }

  const code =
    bodyRecord && typeof bodyRecord['code'] === 'string'
      ? bodyRecord['code']
      : status
        ? `HTTP_${status}`
        : 'HTTP_ERROR';
  const retryable =
    bodyRecord && typeof bodyRecord['retryable'] === 'boolean'
      ? bodyRecord['retryable']
      : status === undefined || status === 0 || status === 408 || status === 429
        ? true
        : status >= 500;

  return {
    code,
    message,
    retryable,
    ...(bodyRecord?.['details'] !== undefined
      ? { details: bodyRecord['details'] }
      : {}),
  };
}

function readErrorMessage(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }

  if (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(item => typeof item === 'string')
  ) {
    return value.join(' ');
  }

  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isSwapFlowState(value: unknown): value is SwapFlowState {
  return swapFlowStates.some(state => state === value);
}

/** Slippage at or above this (3%) needs an explicit confirmation, matching the settings warning. */
export const HIGH_SLIPPAGE_WARNING_BPS = 300;

const BPS_DENOMINATOR = 10_000n;
const SLIPPAGE_STEP_BPS = 10;

export interface SlippageExceededDetails {
  amountOut: bigint;
  minAcceptableOut: bigint;
  slippageToleranceBps: number;
}

function parsePositiveInteger(value: unknown): bigint | undefined {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? BigInt(value) : undefined;
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const parsed = BigInt(value.trim());
    return parsed > 0n ? parsed : undefined;
  }
  return undefined;
}

/** Reads `SLIPPAGE_EXCEEDED` details; returns undefined for any other or malformed error. */
export function parseSlippageExceeded(
  error: SwapFlowError | ApiErrorEnvelope | undefined
): SlippageExceededDetails | undefined {
  if (error?.code !== 'SLIPPAGE_EXCEEDED' || !isRecord(error.details)) {
    return undefined;
  }

  const amountOut = parsePositiveInteger(error.details['amountOut']);
  const minAcceptableOut = parsePositiveInteger(
    error.details['minAcceptableOut']
  );
  const tolerance = parsePositiveInteger(error.details['slippageTolerance']);
  if (
    amountOut === undefined ||
    minAcceptableOut === undefined ||
    tolerance === undefined ||
    tolerance >= BPS_DENOMINATOR
  ) {
    return undefined;
  }

  return {
    amountOut,
    minAcceptableOut,
    slippageToleranceBps: Number(tolerance),
  };
}

function roundUpToStep(bps: bigint): number {
  const step = BigInt(SLIPPAGE_STEP_BPS);
  return Number(((bps + step - 1n) / step) * step);
}

/**
 * Suggests a slippage (bps, 0.1% steps) that would have accepted the failed
 * quote: required shortfall + 5% buffer (min 5 bps), rounded up, always above
 * the current tolerance.
 */
export function suggestSlippageBps(
  details: SlippageExceededDetails | undefined
): number | undefined {
  if (!details) {
    return undefined;
  }
  const { amountOut, minAcceptableOut, slippageToleranceBps } = details;
  if (
    amountOut <= 0n ||
    minAcceptableOut <= 0n ||
    !Number.isInteger(slippageToleranceBps) ||
    slippageToleranceBps < 0 ||
    slippageToleranceBps >= Number(BPS_DENOMINATOR)
  ) {
    return undefined;
  }

  const tolerance = BigInt(slippageToleranceBps);
  const retained =
    (amountOut * (BPS_DENOMINATOR - tolerance)) / minAcceptableOut;
  const required = BPS_DENOMINATOR - retained;
  const withMinimum = required + 5n;
  const withRelative = (required * 105n + 99n) / 100n;
  const buffered = withMinimum > withRelative ? withMinimum : withRelative;

  const rounded = Math.min(roundUpToStep(buffered), Number(BPS_DENOMINATOR));
  return rounded > slippageToleranceBps
    ? rounded
    : roundUpToStep(tolerance + 1n);
}

function slippageExceededMessage(error: SwapFlowError): string {
  const details = parseSlippageExceeded(error);
  const suggested = suggestSlippageBps(details);
  if (details && suggested !== undefined) {
    return `Price moved more than your ${formatSlippagePercentLabel(details.slippageToleranceBps)} slippage. This swap needs about ${formatSlippagePercentLabel(suggested)}.`;
  }
  return 'Price moved more than your slippage allows. Increase slippage and try again.';
}

function knownRecoveryMessage(error: SwapFlowError): string | undefined {
  switch (error.code) {
    case 'INSUFFICIENT_LIQUIDITY':
    case 'NO_QUOTE_AVAILABLE':
      return 'No liquidity for this amount. Reduce the amount or choose another token or network.';
    case 'AMOUNT_TOO_LOW':
      return 'This amount is below the route minimum. Increase the amount or choose another token.';
    case 'ROUTE_UNAVAILABLE':
      return "This pair isn't available right now. Choose another token or network, or try again later.";
    case 'UNSUPPORTED_ASSET':
    case 'UNSUPPORTED_PAIR':
      return 'This route is unavailable. Choose another token or network.';
    case 'UNSUPPORTED_AUTH_METHOD':
      return 'This sign-in method cannot authorize this swap. Switch wallet and try again.';
    case 'SWAP_WALLET_NOT_AUTHORIZED':
      return 'This wallet is not authorized for the swap. Switch to the wallet you signed in with and try again.';
    case 'INVALID_SIGNER':
      return 'The signing wallet could not be verified. Reconnect or switch wallet and try again.';
    case 'INVALID_REFUND_ADDRESS':
      return 'The refund address is not valid for this network. Switch wallet or network and try again.';
    case 'INVALID_RECIPIENT':
      return 'The recipient address is not valid. Check the address and try again.';
    case 'UNSUPPORTED_RECIPIENT_NETWORK':
      return 'Receiving on this network is not available for this swap. Choose another destination network.';
    case 'INVALID_DEADLINE':
    case 'INVALID_SWAP_QUOTE_EXPIRATION':
      return 'This quote expired or has an invalid deadline. Request a new quote and try again.';
    case 'SLIPPAGE_OUT_OF_RANGE':
      return 'Your slippage setting is outside the allowed range. Adjust slippage in swap settings and try again.';
    case 'SLIPPAGE_EXCEEDED':
      return slippageExceededMessage(error);
    case 'ONE_CLICK_UPSTREAM_ERROR':
    case 'HTTP_502':
    case 'HTTP_503':
    case 'HTTP_504':
      return 'Quotes are temporarily unavailable. Retry in a moment.';
    case 'HTTP_429':
      return 'Too many requests. Wait a moment and try again.';
    case 'HTTP_500':
      return 'Something went wrong on our side. Retry in a moment.';
    default:
      return undefined;
  }
}

/** Recovery copy is keyed by the backend code, never inferred from provider prose. */
export function swapRecoveryMessage(error: SwapFlowError): string {
  return knownRecoveryMessage(error) ?? error.message;
}

/** Prepare failures never surface raw provider prose for unknown codes. */
export function swapPrepareRecoveryMessage(error: SwapFlowError): string {
  return (
    knownRecoveryMessage(error) ??
    "We couldn't prepare this swap. Request a new quote and try again."
  );
}
