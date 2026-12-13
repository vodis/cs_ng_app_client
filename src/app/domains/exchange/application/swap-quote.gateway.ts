import { SwapApiClient } from '../data-access/swap-api.client';
import { Injectable } from '@angular/core';
import { Observable, firstValueFrom, map } from 'rxjs';
import { createTraceId } from '@core/trace/create-trace-id';
import type { WalletSwapInput } from '@mfe-contracts/swap-review.types';
import { WalletGatewayBridgeService } from '@shared/mfe/wallets/wallet-gateway.bridge.service';
import type { SwapQuotePreview } from '../models/swap.models';

/** Host owns refresh/cancellation; the MFE owns quote preparation and execution. */
@Injectable({ providedIn: 'root' })
export class SwapQuoteGateway {
  constructor(
    private readonly walletGateway: WalletGatewayBridgeService,
    private readonly swapApi: SwapApiClient
  ) {}

  requestQuotePreview(input: WalletSwapInput, traceId = createTraceId()) {
    return firstValueFrom(this.requestQuotePreviewStream(input, traceId));
  }

  requestQuotePreviewStream(
    input: WalletSwapInput,
    traceId = createTraceId()
  ): Observable<{ traceId: string; preview: SwapQuotePreview }> {
    if (!input.account || !input.recipient.trim())
      return this.swapApi.requestIndicativePreview(input).pipe(
        map(preview => ({
          traceId,
          preview: { ...preview, indicative: true as const },
        }))
      );
    return new Observable(subscriber => {
      const controller = new AbortController();
      this.walletGateway
        .requestSwapQuote(input, { traceId, signal: controller.signal })
        .then(preview => {
          subscriber.next({ traceId, preview });
          subscriber.complete();
        })
        .catch(error => subscriber.error(error));
      return () => controller.abort();
    });
  }
}
