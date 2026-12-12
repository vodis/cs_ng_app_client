import {
  HttpClientTestingModule,
  HttpTestingController,
} from '@angular/common/http/testing';
import { fakeAsync, flushMicrotasks, TestBed } from '@angular/core/testing';
import { AuthProviderService } from '@core/auth/auth-provider.service';
import type { SwapPrepareRequest } from '@domains/exchange/models/swap.models';
import type { SwapReviewPrepareRequest } from '@mfe-contracts/swap-review.types';
import { environment } from '../../../../environments/environment';
import { SwapExecutableQuoteCoordinator } from './swap-executable-quote.coordinator';

describe('SwapExecutableQuoteCoordinator', () => {
  let coordinator: SwapExecutableQuoteCoordinator;
  let httpMock: HttpTestingController;

  const request: SwapPrepareRequest = {
    traceId: 'trace-1',
    originAsset: 'nep141:wrap.near',
    destinationAsset: 'nep141:usdc.near',
    amount: '1000000000000000000000000',
    signerId: 'alice.near',
    recipient: 'alice.near',
    recipientType: 'DESTINATION_CHAIN',
    depositType: 'INTENTS',
    refundType: 'INTENTS',
    slippageTolerance: 50,
    deadline: '2026-08-18T10:15:00.000Z',
    authMethod: 'near',
    providerId: 'one-click',
  };

  beforeEach(() => {
    const authProvider = jasmine.createSpyObj<AuthProviderService>(
      'AuthProviderService',
      ['whenSettled', 'getAccessToken']
    );
    authProvider.whenSettled.and.resolveTo({
      status: 'ready',
      loginMethods: ['email'],
      passkeyLoginEnabled: false,
      passkeySignupEnabled: false,
      passkeyLinkEnabled: false,
      embeddedWalletEnabled: true,
    });
    authProvider.getAccessToken.and.resolveTo('privy-access-token');

    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [{ provide: AuthProviderService, useValue: authProvider }],
    });
    coordinator = TestBed.inject(SwapExecutableQuoteCoordinator);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpMock.verify());

  it('preserves MFE-owned funding and deadline through prepare and requote', fakeAsync(() => {
    const funding = { sourceAssetId: 'near:native', network: 'near:mainnet' };
    const executableRequest = reviewRequest({
      ...funding,
      intentsFundingVersion: '1.0.0',
      nearSignerPublicKey: 'ed25519:11111111111111111111111111111111',
    });
    for (let index = 0; index < 2; index++) {
      let amountOut = '';
      coordinator
        .prepare(executableRequest, new AbortController().signal)
        .then(result => {
          amountOut = result.amountOut;
        });
      flushMicrotasks();
      const pending = httpMock.expectOne(
        `${environment.apiUrl}/api/v1/swaps/prepare`
      );
      expect(pending.request.body).toEqual(
        jasmine.objectContaining({
          ...funding,
          providerId: executableRequest.providerId,
          deadline: executableRequest.deadline,
          intentsFundingVersion: '1.0.0',
          nearSignerPublicKey: executableRequest.nearSignerPublicKey,
          depositType: 'INTENTS',
          refundType: 'INTENTS',
          originAsset: executableRequest.originAsset,
          amount: executableRequest.amount,
          signerId: executableRequest.signerId,
        })
      );
      pending.flush(prepareEnvelope('intent_sign'));
      flushMicrotasks();
      expect(amountOut).toBe('900000');
    }
  }));

  it('cancels an executable quote when the review aborts', fakeAsync(() => {
    const controller = new AbortController();
    let failure: unknown;
    coordinator.prepare(reviewRequest(), controller.signal).catch(error => {
      failure = error;
    });
    flushMicrotasks();
    const pending = httpMock.expectOne(
      `${environment.apiUrl}/api/v1/swaps/prepare`
    );

    controller.abort();
    flushMicrotasks();

    expect(pending.cancelled).toBeTrue();
    expect(failure).toBe(controller.signal.reason);
  }));

  it('rejects an executable quote whose funding mode does not match', fakeAsync(() => {
    let message = '';
    coordinator
      .prepare(
        reviewRequest({
          depositType: 'ORIGIN_CHAIN',
          refundType: 'ORIGIN_CHAIN',
        }),
        new AbortController().signal
      )
      .catch(error => {
        message = error instanceof Error ? error.message : '';
      });
    flushMicrotasks();
    httpMock
      .expectOne(`${environment.apiUrl}/api/v1/swaps/prepare`)
      .flush(prepareEnvelope('intent_sign'));
    flushMicrotasks();

    expect(message).toContain('does not match the requested funding source');
  }));

  function reviewRequest(
    overrides: Partial<SwapReviewPrepareRequest> = {}
  ): SwapReviewPrepareRequest {
    return {
      providerId: 'one-click',
      dry: false,
      traceId: request.traceId,
      originAsset: request.originAsset,
      destinationAsset: request.destinationAsset,
      amount: request.amount,
      signerId: 'Alice.near',
      recipient: request.recipient,
      recipientType: request.recipientType,
      depositType: request.depositType,
      refundType: request.refundType,
      authMethod: request.authMethod,
      slippageTolerance: request.slippageTolerance,
      deadline: request.deadline,
      ...overrides,
    };
  }

  function prepareEnvelope(mode: 'intent_sign' | 'deposit_address') {
    return {
      data: {
        protocol: 'near-intents',
        kind: 'swap',
        providerId: 'one-click',
        executionPackage: {
          providerId: 'one-click',
          mode,
          protocol: 'near-intents',
          requiredAction: mode === 'deposit_address' ? 'deposit' : 'sign',
          payload:
            mode === 'deposit_address'
              ? { depositAddress: 'deposit.near' }
              : { preparationId: '22222222-2222-4222-8222-222222222222' },
        },
        quoteHashes: ['quote-hash'],
        signerId: request.signerId,
        authMethod: 'near',
        deadlineTimestamp: 1_800_000_000,
        amountIn: request.amount,
        amountOut: '900000',
        quoteExpiration: '2099-01-01T00:00:00.000Z',
        slippageTolerance: 50,
        tokenDeltas: [
          { assetId: request.originAsset, amount: `-${request.amount}` },
        ],
      },
      error: null,
    };
  }
});
