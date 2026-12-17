import { NgZone } from '@angular/core';
import type { SwapExecutableQuoteCoordinator } from '@domains/exchange/application/swap-executable-quote.coordinator';
import type { SwapFlowError } from '@domains/exchange/models/swap.models';
import type { SwapReviewPrepareRequest } from '@mfe-contracts/swap-review.types';
import { WalletsComponent } from './wallets.component';
import type { WalletsService } from './wallets.service';

describe('WalletsComponent prepareSwap', () => {
  const request = { traceId: 'trace-1' } as SwapReviewPrepareRequest;
  let prepare: jasmine.Spy;
  let publishSwapPrepareFailed: jasmine.Spy;
  let requestClose: jasmine.Spy;
  let component: WalletsComponent;

  beforeEach(() => {
    prepare = jasmine.createSpy('prepare');
    publishSwapPrepareFailed = jasmine.createSpy('publishSwapPrepareFailed');
    requestClose = jasmine.createSpy('requestClose');
    const ngZone = { run: <T>(fn: () => T): T => fn() } as NgZone;
    const nothing = {} as never;
    component = new WalletsComponent(
      { publishSwapPrepareFailed, requestClose } as unknown as WalletsService,
      nothing,
      nothing,
      nothing,
      { prepare } as unknown as SwapExecutableQuoteCoordinator,
      nothing,
      nothing,
      ngZone,
      nothing
    );
  });

  it('publishes a slippage failure for the owning page and preserves the HTTP details', async () => {
    const body = {
      code: 'SLIPPAGE_EXCEEDED',
      message: 'Best quote exceeds the requested slippage tolerance',
      details: {
        amountOut: '144496',
        minAcceptableOut: '146624',
        slippageTolerance: 50,
      },
    };
    prepare.and.rejectWith({ status: 400, error: body });

    const error = await component
      .prepareSwap(request, new AbortController().signal)
      .then(
        () => undefined,
        (caught: unknown) => caught
      );

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      'The quote exceeds your slippage setting. Refresh the quote or open swap settings.'
    );
    expect(error).toEqual(
      jasmine.objectContaining({ status: 400, error: body })
    );
    expect('code' in (error as object)).toBeFalse();
    expect(publishSwapPrepareFailed).toHaveBeenCalledTimes(1);
    const payload = publishSwapPrepareFailed.calls.mostRecent().args[0] as {
      traceId: string;
      error: SwapFlowError;
    };
    expect(payload.traceId).toBe('trace-1');
    expect(payload.error.code).toBe('SLIPPAGE_EXCEEDED');
    expect(requestClose).not.toHaveBeenCalled();
  });

  it('gives other errors friendly copy and keeps them within the review', async () => {
    const body = {
      code: 'SWAP_WALLET_NOT_AUTHORIZED',
      message: 'raw provider text',
      retryable: false,
    };
    prepare.and.rejectWith({ status: 403, error: body });

    const error = await component
      .prepareSwap(request, new AbortController().signal)
      .then(
        () => undefined,
        (caught: unknown) => caught
      );

    expect((error as Error).message).not.toContain('raw provider text');
    expect(error).toEqual(
      jasmine.objectContaining({ status: 403, error: body })
    );
    expect(publishSwapPrepareFailed).not.toHaveBeenCalled();
    expect(requestClose).not.toHaveBeenCalled();
  });

  it('passes aborts through unchanged', async () => {
    const abort = new DOMException('aborted', 'AbortError');
    prepare.and.rejectWith(abort);

    const error = await component
      .prepareSwap(request, new AbortController().signal)
      .then(
        () => undefined,
        (caught: unknown) => caught
      );

    expect(error).toBe(abort);
    expect(publishSwapPrepareFailed).not.toHaveBeenCalled();
    expect(requestClose).not.toHaveBeenCalled();
  });

  it('ignores a slippage rejection after the review was aborted', async () => {
    const controller = new AbortController();
    const failure = {
      status: 400,
      error: {
        code: 'SLIPPAGE_EXCEEDED',
        message: 'Best quote exceeds the requested slippage tolerance',
      },
    };
    prepare.and.rejectWith(failure);

    const result = component.prepareSwap(request, controller.signal);
    controller.abort();

    await expectAsync(result).toBeRejectedWith(failure);
    expect(publishSwapPrepareFailed).not.toHaveBeenCalled();
    expect(requestClose).not.toHaveBeenCalled();
  });
});
