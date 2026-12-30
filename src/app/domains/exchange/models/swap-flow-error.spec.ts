import type { SwapFlowError } from './swap.models';
import {
  BaseSwapError,
  HIGH_SLIPPAGE_WARNING_BPS,
  SwapFlowException,
  parseApiErrorEnvelope,
  parseSlippageExceeded,
  parseSwapFlowError,
  suggestSlippageBps,
  swapPrepareRecoveryMessage,
  swapRecoveryMessage,
  toSwapFlowError,
} from './swap-flow-error';

describe('swap flow error utilities', () => {
  it('preserves SwapFlowException fields', () => {
    const error = new SwapFlowException('awaitingUserSignature', {
      code: 'WALLET_REJECTED',
      message: 'User rejected signature',
      retryable: true,
      details: { source: 'wallet' },
    });

    expect(toSwapFlowError('validating', error, 'fallback')).toEqual({
      code: 'WALLET_REJECTED',
      message: 'User rejected signature',
      retryable: true,
      details: { source: 'wallet' },
      step: 'awaitingUserSignature',
    });
  });

  it('applies the current step to base swap errors', () => {
    const error = new BaseSwapError({
      code: 'QUOTE_FAILED',
      message: 'Quote unavailable',
      retryable: true,
    });

    expect(toSwapFlowError('requestingQuote', error, 'fallback')).toEqual({
      code: 'QUOTE_FAILED',
      message: 'Quote unavailable',
      retryable: true,
      step: 'requestingQuote',
    });
  });

  it('parses serialized swap flow errors', () => {
    const error: SwapFlowError = {
      code: 'INTENT_FAILED',
      message: 'Intent relay failed',
      retryable: false,
      step: 'submittingTransaction',
    };

    expect(parseSwapFlowError(error)).toEqual(error);
    expect(toSwapFlowError('validating', error, 'fallback')).toEqual(error);
  });

  it('parses api error envelopes without trusting arbitrary objects', () => {
    expect(
      parseApiErrorEnvelope({
        code: 'API_FAILED',
        message: 'Backend rejected request',
        retryable: false,
        details: { status: 400 },
      })
    ).toEqual({
      code: 'API_FAILED',
      message: 'Backend rejected request',
      retryable: false,
      details: { status: 400 },
    });

    expect(
      parseApiErrorEnvelope({
        code: 'API_FAILED',
        message: 'Backend rejected request',
        retryable: 'false',
      })
    ).toBeUndefined();
  });

  it('unwraps the current backend HTTP quote error body for the UI', () => {
    expect(
      toSwapFlowError(
        'requestingQuote',
        {
          status: 400,
          error: {
            code: 'NO_QUOTE_AVAILABLE',
            message: 'No quote is available for this pair.',
          },
        },
        'Quote request failed'
      )
    ).toEqual({
      code: 'NO_QUOTE_AVAILABLE',
      message: 'No quote is available for this pair.',
      retryable: false,
      step: 'requestingQuote',
    });
  });

  it('keeps the ROUTE_UNAVAILABLE code from a 1Click no-route quote error and shows a clear message', () => {
    const flowError = toSwapFlowError(
      'requestingQuote',
      {
        status: 400,
        error: {
          code: 'ROUTE_UNAVAILABLE',
          message: 'Quoting for this pair is not available',
          correlationId: '3ade8f06-37ae-47be-9fe0-6c0f865fa0fa',
          path: '/v0/quote',
        },
      },
      'Quote request failed'
    );

    expect(flowError).toEqual({
      code: 'ROUTE_UNAVAILABLE',
      message: 'Quoting for this pair is not available',
      retryable: false,
      step: 'requestingQuote',
    });
    expect(swapRecoveryMessage(flowError)).toBe(
      "This pair isn't available right now. Choose another token or network, or try again later."
    );
  });

  it('preserves retryability from a typed nested backend error', () => {
    expect(
      toSwapFlowError(
        'requestingQuote',
        {
          status: 503,
          error: {
            code: 'QUOTE_PROVIDER_UNAVAILABLE',
            message: 'Quote provider is temporarily unavailable.',
            retryable: true,
          },
        },
        'Quote request failed'
      )
    ).toEqual({
      code: 'QUOTE_PROVIDER_UNAVAILABLE',
      message: 'Quote provider is temporarily unavailable.',
      retryable: true,
      step: 'requestingQuote',
    });
  });

  it('normalizes unknown errors with the fallback message', () => {
    expect(toSwapFlowError('validating', null, 'Swap failed')).toEqual({
      code: 'SWAP_FAILED',
      message: 'Swap failed',
      retryable: true,
      step: 'validating',
    });
  });
});

describe('slippage exceeded guidance', () => {
  const slippageError = (details: unknown): SwapFlowError => ({
    code: 'SLIPPAGE_EXCEEDED',
    message: 'Best quote exceeds the requested slippage tolerance',
    retryable: false,
    step: 'requestingQuote',
    details,
  });
  const bugDetails = {
    providerId: 'one-click',
    amountOut: '144496',
    minAcceptableOut: '146624',
    slippageTolerance: 50,
  };

  it('parses valid details from a backend HTTP error body', () => {
    const flowError = toSwapFlowError(
      'requestingQuote',
      {
        status: 400,
        error: {
          code: 'SLIPPAGE_EXCEEDED',
          message: 'Best quote exceeds the requested slippage tolerance',
          details: bugDetails,
        },
      },
      'fallback'
    );

    expect(parseSlippageExceeded(flowError)).toEqual({
      amountOut: 144496n,
      minAcceptableOut: 146624n,
      slippageToleranceBps: 50,
    });
  });

  it('rejects other codes and invalid details', () => {
    expect(
      parseSlippageExceeded({ ...slippageError(bugDetails), code: 'OTHER' })
    ).toBeUndefined();
    expect(parseSlippageExceeded(undefined)).toBeUndefined();
    expect(parseSlippageExceeded(slippageError(undefined))).toBeUndefined();
    expect(
      parseSlippageExceeded(slippageError({ ...bugDetails, amountOut: '0' }))
    ).toBeUndefined();
    expect(
      parseSlippageExceeded(slippageError({ ...bugDetails, amountOut: '1.5' }))
    ).toBeUndefined();
    expect(
      parseSlippageExceeded(
        slippageError({ ...bugDetails, minAcceptableOut: 'abc' })
      )
    ).toBeUndefined();
    expect(
      parseSlippageExceeded(
        slippageError({ ...bugDetails, amountOut: bugDetails.minAcceptableOut })
      )
    ).toBeUndefined();
    expect(
      parseSlippageExceeded(
        slippageError({ ...bugDetails, slippageTolerance: 10000 })
      )
    ).toBeUndefined();
  });

  it('suggests 210 bps for the reported case', () => {
    expect(
      suggestSlippageBps(parseSlippageExceeded(slippageError(bugDetails)))
    ).toBe(210);
  });

  it('accepts zero tolerance from the backend', () => {
    expect(
      suggestSlippageBps(
        parseSlippageExceeded(
          slippageError({ ...bugDetails, slippageTolerance: 0 })
        )
      )
    ).toBe(160);
  });

  it('returns undefined without details', () => {
    expect(suggestSlippageBps(undefined)).toBeUndefined();
  });

  it('handles a huge shortfall', () => {
    expect(
      suggestSlippageBps({
        amountOut: 1n,
        minAcceptableOut: 1_000_000n,
        slippageToleranceBps: 50,
      })
    ).toBe(10_000);
  });

  it('offers no increase when the quoted output meets the minimum', () => {
    expect(
      suggestSlippageBps({
        amountOut: 200n,
        minAcceptableOut: 100n,
        slippageToleranceBps: 50,
      })
    ).toBeUndefined();
    expect(
      suggestSlippageBps({
        amountOut: 100n,
        minAcceptableOut: 100n,
        slippageToleranceBps: 55,
      })
    ).toBeUndefined();
  });

  it('exposes the high-slippage threshold', () => {
    expect(HIGH_SLIPPAGE_WARNING_BPS).toBe(300);
  });

  it('gives a neutral recovery action for rejected quotes', () => {
    expect(swapRecoveryMessage(slippageError(bugDetails))).toBe(
      'The quote exceeds your slippage setting. Refresh the quote or open swap settings.'
    );
  });

  it('maps backend prepare codes to friendly messages', () => {
    const codes = [
      'UNSUPPORTED_AUTH_METHOD',
      'INVALID_SIGNER',
      'INVALID_REFUND_ADDRESS',
      'INVALID_RECIPIENT',
      'UNSUPPORTED_RECIPIENT_NETWORK',
      'INVALID_DEADLINE',
      'INVALID_SWAP_QUOTE_EXPIRATION',
      'SLIPPAGE_OUT_OF_RANGE',
      'SWAP_WALLET_NOT_AUTHORIZED',
      'HTTP_429',
      'HTTP_500',
      'HTTP_502',
      'HTTP_504',
    ];
    for (const code of codes) {
      const message = swapPrepareRecoveryMessage({
        code,
        message: 'raw provider prose',
        retryable: false,
        step: 'requestingQuote',
      });
      expect(message).not.toContain('raw provider prose');
      expect(message).not.toMatch(/does not support/i);
    }
  });

  it('keeps raw messages for quotes but not for prepare on unknown codes', () => {
    const unknown: SwapFlowError = {
      code: 'WEIRD',
      message: 'raw provider prose',
      retryable: false,
      step: 'requestingQuote',
    };
    expect(swapRecoveryMessage(unknown)).toBe('raw provider prose');
    expect(swapPrepareRecoveryMessage(unknown)).toBe(
      "We couldn't prepare this swap. Request a new quote and try again."
    );
  });
});
