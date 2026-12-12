import { Injectable } from '@angular/core';
import { firstValueFrom, fromEvent, takeUntil } from 'rxjs';
import type {
  SwapReviewPrepareRequest,
  SwapReviewPrepareResult,
} from '@mfe-contracts/swap-review.types';
import { SwapApiClient } from '@domains/exchange/data-access/swap-api.client';

/** Transports the wallet review's executable preparation and validates its funding mode. */
@Injectable({
  providedIn: 'root',
})
export class SwapExecutableQuoteCoordinator {
  constructor(private readonly swapApi: SwapApiClient) {}

  getSpendable(input: Parameters<SwapApiClient['getSpendable']>[0]) {
    return this.swapApi.getSpendable(input);
  }

  getPolicy() {
    return this.swapApi.getPolicy();
  }

  async prepare(
    request: SwapReviewPrepareRequest,
    signal: AbortSignal
  ): Promise<SwapReviewPrepareResult> {
    signal.throwIfAborted();
    const result = await firstValueFrom(
      this.swapApi
        .requestApprovedPreparePackage(request)
        .pipe(takeUntil(fromEvent(signal, 'abort'))),
      { defaultValue: undefined }
    );
    signal.throwIfAborted();
    if (!result) throw new Error('Swap preparation response is missing');

    const expectedMode =
      request.depositType === 'ORIGIN_CHAIN'
        ? 'deposit_address'
        : 'intent_sign';
    if (result.executionPackage.mode !== expectedMode)
      throw new Error(
        `Execution mode ${result.executionPackage.mode} does not match the requested funding source.`
      );

    return {
      prepareRequest: result,
      providerId: result.providerId,
      executionMode: result.executionPackage.mode,
      amountIn: result.amountIn,
      amountOut: result.amountOut,
      quoteExpiration: result.quoteExpiration,
    };
  }
}
