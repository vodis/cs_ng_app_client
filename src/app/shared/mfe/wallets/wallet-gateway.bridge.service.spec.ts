import { AppLoggerService } from '@core/logging/app-logger.service';
import { fakeAsync, flushMicrotasks } from '@angular/core/testing';
import { IDLE_WALLET_BALANCES_SNAPSHOT } from '@mfe-contracts/wallet-balances.types';
import type { WalletSwapReview } from '@mfe-contracts/swap-review.types';
import {
  WalletConnectionSnapshot,
  WalletsMfeMountApi,
} from '@mfe-contracts/wallet-mfe.types';
import { WalletGatewayBridgeService } from './wallet-gateway.bridge.service';

describe('WalletGatewayBridgeService', () => {
  let service: WalletGatewayBridgeService;
  let mountApi: WalletsMfeMountApi;

  const account = '0x1111111111111111111111111111111111111111';
  const connectedSnapshot: WalletConnectionSnapshot = {
    status: 'connected',
    account,
    chainId: 1,
    identity: {
      connectorId: 'metamask',
      address: account,
      chainType: 'ethereum',
      walletType: 'external',
    },
    isVerified: true,
    safetyStatus: 'safe',
    isBypassed: false,
    executionState: 'operating.idle',
  };

  beforeEach(() => {
    service = new WalletGatewayBridgeService(
      jasmine.createSpyObj<AppLoggerService>('AppLoggerService', ['log'])
    );
    mountApi = {
      unmount: jasmine.createSpy('unmount'),
      subscribe: jasmine
        .createSpy('subscribe')
        .and.returnValue(jasmine.createSpy('unsubscribe')),
      getSnapshot: jasmine
        .createSpy('getSnapshot')
        .and.returnValue(connectedSnapshot),
      sendGatewayEvent: jasmine.createSpy('sendGatewayEvent'),
    };
  });

  afterEach(() => {
    window.localStorage.removeItem('mfe-wallets.session.v1');
  });

  it('requests verification without preparing or signing a transaction', () => {
    service.registerMountApi(mountApi);
    service.requestVerification();
    expect(mountApi.sendGatewayEvent).toHaveBeenCalledOnceWith({
      type: 'VERIFY_REQUESTED',
    });
  });

  it('reports whether the mounted wallet remote supplies connection snapshots', () => {
    expect(service.supportsConnectionSnapshots()).toBeFalse();
    service.registerMountApi(mountApi);
    expect(service.supportsConnectionSnapshots()).toBeTrue();
    service.clearMountApi();
    expect(service.supportsConnectionSnapshots()).toBeFalse();
  });

  it('delegates embedded wallet creation to the mounted wallet MFE', async () => {
    const createEmbeddedWallet = jasmine
      .createSpy('createEmbeddedWallet')
      .and.resolveTo({
        account,
        chainId: connectedSnapshot.chainId,
        walletType: 'embedded',
        source: 'provider',
      });
    mountApi.createEmbeddedWallet = createEmbeddedWallet;
    service.registerMountApi(mountApi);

    await expectAsync(service.createEmbeddedWallet()).toBeResolvedTo({
      account,
      chainId: connectedSnapshot.chainId,
      walletType: 'embedded',
      source: 'provider',
    });
    expect(createEmbeddedWallet).toHaveBeenCalledTimes(1);
  });

  it('fails with a retryable gateway error when embedded wallet creation is unavailable', async () => {
    service.registerMountApi(mountApi);

    await expectAsync(service.createEmbeddedWallet()).toBeRejectedWith(
      jasmine.objectContaining({
        code: 'GATEWAY_UNAVAILABLE',
        retryable: true,
      })
    );
  });

  it('delegates wallet disconnect and publishes a disconnected snapshot', () => {
    mountApi.disconnectWallet = jasmine.createSpy('disconnectWallet');
    service.registerMountApi(mountApi);
    let latestSnapshot: WalletConnectionSnapshot | undefined;
    const subscription = service.snapshot$.subscribe(snapshot => {
      latestSnapshot = snapshot;
    });

    service.disconnectWallet();

    expect(mountApi.disconnectWallet).toHaveBeenCalledTimes(1);
    expect(latestSnapshot).toEqual(
      jasmine.objectContaining({
        status: 'disconnected',
        account: null,
        chainId: null,
      })
    );
    subscription.unsubscribe();
  });

  it('clears the legacy wallet session fallback when disconnect is unavailable', () => {
    window.localStorage.setItem('mfe-wallets.session.v1', 'cached');
    service.registerMountApi(mountApi);

    service.disconnectWallet();

    expect(window.localStorage.getItem('mfe-wallets.session.v1')).toBeNull();
  });

  it('returns the current snapshot when a wallet is already connected', async () => {
    service.registerMountApi(mountApi);

    await expectAsync(service.syncConnectedWallet()).toBeResolvedTo(
      connectedSnapshot
    );
  });

  it('asks the MFE to match the selected wallet even when another account is connected', async () => {
    const selected = { ...connectedSnapshot, account: 'selected.near' };
    const sync = jasmine
      .createSpy('syncConnectedWallet')
      .and.resolveTo(selected);
    mountApi.syncConnectedWallet = sync;
    service.registerMountApi(mountApi);
    await expectAsync(service.syncConnectedWallet()).toBeResolvedTo(selected);
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('clears the live connection when the MFE unmounts', () => {
    service.registerMountApi(mountApi);
    let snapshot: WalletConnectionSnapshot | undefined;
    const subscription = service.snapshot$.subscribe(
      value => (snapshot = value)
    );
    service.clearMountApi();
    expect(snapshot).toBeUndefined();
    subscription.unsubscribe();
  });

  it('resets the gateway when a connection is dismissed', () => {
    service.registerMountApi(mountApi);

    service.resetConnection();

    expect(mountApi.sendGatewayEvent).toHaveBeenCalledOnceWith({
      type: 'RESET',
    });
  });

  it('ignores connection reset when the wallet MFE is not mounted', () => {
    expect(() => service.resetConnection()).not.toThrow();
  });

  it('opens and closes swap review through the mounted wallet MFE', () => {
    mountApi.swapContractVersion = '2.0.0';
    mountApi.executionReadinessVersion = '1.0.0';
    mountApi.openWalletSwapReview = jasmine.createSpy('openWalletSwapReview');
    mountApi.closeSwapReview = jasmine.createSpy('closeSwapReview');
    service.registerMountApi(mountApi);
    const intent = swapReviewIntent();

    service.openSwapReview(intent);
    service.closeSwapReview();

    expect(mountApi.openWalletSwapReview).toHaveBeenCalledOnceWith(intent);
    expect(mountApi.closeSwapReview).toHaveBeenCalledTimes(1);
  });

  it('delegates product choices and cancellation to the v2 remote', async () => {
    mountApi.swapContractVersion = '2.0.0';
    mountApi.executionReadinessVersion = '1.0.0';
    mountApi.requestSwapQuote = jasmine
      .createSpy('requestSwapQuote')
      .and.resolveTo({ amountOut: '1' });
    service.registerMountApi(mountApi);
    const input = swapReviewIntent().input;
    const options = { traceId: 'quote', signal: new AbortController().signal };
    await service.requestSwapQuote(input, options);
    expect(mountApi.requestSwapQuote).toHaveBeenCalledOnceWith(input, options);
  });

  it('rejects a v2 remote without execution readiness support', async () => {
    mountApi.swapContractVersion = '2.0.0';
    mountApi.requestSwapQuote = jasmine.createSpy('requestSwapQuote');
    mountApi.openWalletSwapReview = jasmine.createSpy('openWalletSwapReview');
    service.registerMountApi(mountApi);
    await expectAsync(
      service.requestSwapQuote(swapReviewIntent().input, {
        traceId: 'quote',
        signal: new AbortController().signal,
      })
    ).toBeRejectedWith(
      jasmine.objectContaining({ code: 'GATEWAY_UNAVAILABLE' })
    );
    expect(() => service.openSwapReview(swapReviewIntent())).toThrow(
      jasmine.objectContaining({ code: 'GATEWAY_UNAVAILABLE' })
    );
    expect(mountApi.requestSwapQuote).not.toHaveBeenCalled();
    expect(mountApi.openWalletSwapReview).not.toHaveBeenCalled();
  });

  it('reports the wallet MFE busy state as execution in progress', () => {
    mountApi.isSwapReviewBusy = jasmine
      .createSpy('isSwapReviewBusy')
      .and.returnValue(true);
    service.registerMountApi(mountApi);

    expect(service.isExecutionInProgress()).toBeTrue();

    mountApi.isSwapReviewBusy = jasmine
      .createSpy('isSwapReviewBusy')
      .and.returnValue(false);
    expect(service.isExecutionInProgress()).toBeFalse();
  });

  it('fails closed when the mounted wallet MFE cannot open swap review', () => {
    service.registerMountApi(mountApi);
    let thrown: unknown;

    try {
      service.openSwapReview(swapReviewIntent());
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toEqual(
      jasmine.objectContaining({
        code: 'GATEWAY_UNAVAILABLE',
        message: 'Update the wallet remote to review this swap.',
        retryable: true,
      })
    );
  });

  it('delegates connected-wallet sync to the mounted wallet MFE', async () => {
    const idleSnapshot: WalletConnectionSnapshot = {
      ...connectedSnapshot,
      status: 'idle',
      account: null,
      chainId: null,
      isVerified: false,
    };
    mountApi.getSnapshot = jasmine
      .createSpy('getSnapshot')
      .and.returnValue(idleSnapshot);
    const syncConnectedWallet = jasmine
      .createSpy('syncConnectedWallet')
      .and.resolveTo(connectedSnapshot);
    mountApi.syncConnectedWallet = syncConnectedWallet;
    service.registerMountApi(mountApi);

    await expectAsync(service.syncConnectedWallet()).toBeResolvedTo(
      connectedSnapshot
    );
    expect(syncConnectedWallet).toHaveBeenCalledTimes(1);
  });

  it('keeps gateway-sourced EVM rows only while the snapshot is connected', () => {
    mountApi.disconnectWallet = jasmine.createSpy('disconnectWallet');
    service.registerMountApi(mountApi);
    service.updateSnapshot(connectedSnapshot);
    service.updateBalances({
      status: 'ready',
      account,
      chainId: 1,
      rows: [
        {
          walletAddress: account,
          chainType: 'ethereum',
          network: 'eip155:1',
          chainId: 1,
          assetId: 'eth',
          symbol: 'ETH',
          decimals: 18,
          balanceRaw: '1',
          balanceDecimal: '1',
          fetchedAt: '2026-01-01T00:00:00Z',
          expiresAt: '2026-01-01T00:01:00Z',
          stale: false,
        },
      ],
    });

    let latest = IDLE_WALLET_BALANCES_SNAPSHOT;
    const subscription = service.balances$.subscribe(snapshot => {
      latest = snapshot;
    });
    expect(latest.rows.length).toBe(1);

    service.disconnectWallet();
    expect(latest).toEqual(IDLE_WALLET_BALANCES_SNAPSHOT);
    subscription.unsubscribe();
  });

  it('asks the gateway to sync balances for a selected EVM chain', () => {
    service.registerMountApi(mountApi);
    service.requestBalancesSync(42161);
    expect(mountApi.sendGatewayEvent).toHaveBeenCalledOnceWith({
      type: 'BALANCES_SYNC_REQUESTED',
      chainId: 42161,
    });
  });

  it('clears gateway-sourced balances when the wallet MFE unmounts', () => {
    service.registerMountApi(mountApi);
    service.updateSnapshot(connectedSnapshot);
    service.updateBalances({
      status: 'ready',
      account,
      chainId: 1,
      rows: [
        {
          walletAddress: account,
          chainType: 'ethereum',
          network: 'eip155:1',
          chainId: 1,
          assetId: 'eth',
          symbol: 'ETH',
          decimals: 18,
          balanceRaw: '1',
          balanceDecimal: '1',
          fetchedAt: '2026-01-01T00:00:00Z',
          expiresAt: '2026-01-01T00:01:00Z',
          stale: false,
        },
      ],
    });

    let latest = IDLE_WALLET_BALANCES_SNAPSHOT;
    const subscription = service.balances$.subscribe(snapshot => {
      latest = snapshot;
    });

    service.clearMountApi();
    expect(latest).toEqual(IDLE_WALLET_BALANCES_SNAPSHOT);
    subscription.unsubscribe();
  });

  it('ignores balance updates while the gateway snapshot is not connected', () => {
    service.updateBalances({
      status: 'ready',
      account,
      chainId: 1,
      rows: [
        {
          walletAddress: account,
          chainType: 'ethereum',
          network: 'eip155:1',
          chainId: 1,
          assetId: 'eth',
          symbol: 'ETH',
          decimals: 18,
          balanceRaw: '1',
          balanceDecimal: '1',
          fetchedAt: '2026-01-01T00:00:00Z',
          expiresAt: '2026-01-01T00:01:00Z',
          stale: false,
        },
      ],
    });

    let latest = IDLE_WALLET_BALANCES_SNAPSHOT;
    const subscription = service.balances$.subscribe(snapshot => {
      latest = snapshot;
    });
    expect(latest).toEqual(IDLE_WALLET_BALANCES_SNAPSHOT);
    subscription.unsubscribe();
  });

  it('submits a prepared native NEAR deposit through the wallet gateway', fakeAsync(() => {
    const snapshot = nearSnapshot();
    mountApi.getSnapshot = jasmine
      .createSpy('getSnapshot')
      .and.returnValue(snapshot);
    service.registerMountApi(mountApi);

    let result: { transactionHash: string } | undefined;
    void service.runWalletDepositFlow(nearDepositRequest()).then(submission => {
      result = submission;
    });
    expect(mountApi.sendGatewayEvent).toHaveBeenCalledWith({
      type: 'PREPARE_REQUESTED',
      payload: {
        from: 'alice.near',
        to: 'deposit.near',
        value: '1000000000000000000000000',
      },
    });

    service.updateSnapshot({
      ...snapshot,
      executionState: 'operating.awaitingSign',
    });
    flushMicrotasks();

    expect(service.isExecutionInProgress()).toBeTrue();
    expect(mountApi.sendGatewayEvent).toHaveBeenCalledWith({
      type: 'SIGN_REQUESTED',
    });

    service.handleTransactionSubmitted({ hash: 'near-transaction-hash' });
    flushMicrotasks();
    expect(result).toEqual({
      transactionHash: 'near-transaction-hash',
    });
  }));

  for (const [errorCode, expectedCode] of [
    ['PREPARE_FAILED', 'PREPARE_FAILED'],
    ['SUBMIT_FAILED', 'SIGN_FAILED'],
  ] as const) {
    it(`reports wallet transaction error ${errorCode} as ${expectedCode}`, fakeAsync(() => {
      const snapshot = nearSnapshot();
      mountApi.getSnapshot = jasmine
        .createSpy('getSnapshot')
        .and.returnValue(snapshot);
      service.registerMountApi(mountApi);

      let failure: unknown;
      void service.runWalletDepositFlow(nearDepositRequest()).catch(error => {
        failure = error;
      });
      service.updateSnapshot({
        ...snapshot,
        executionState: 'operating.awaitingSign',
      });
      flushMicrotasks();

      service.handleExecutionStateChanged({
        state: 'operating.signFailed',
        reason: 'Wallet account changed',
        errorCode,
      });
      flushMicrotasks();

      expect(failure).toEqual(jasmine.objectContaining({ code: expectedCode }));
    }));
  }
});

function nearSnapshot(): WalletConnectionSnapshot {
  return {
    status: 'connected',
    account: 'alice.near',
    chainId: null,
    identity: {
      connectorId: 'near',
      address: 'alice.near',
      chainType: 'near',
      walletType: 'external',
    },
    isVerified: true,
    safetyStatus: 'safe',
    isBypassed: false,
    executionState: 'operating.idle',
  };
}

function nearDepositRequest() {
  return {
    traceId: 'trace-deposit',
    sourceAssetId: 'near:native',
    senderAccount: 'alice.near',
    depositAddress: 'deposit.near',
    amount: '1000000000000000000000000',
  };
}

function swapReviewIntent(): WalletSwapReview {
  return {
    contractVersion: '2.0.0',
    traceId: 'trace-review',
    input: {
      source: {
        assetId: 'near:native',
        executionAssetId: 'nep141:wrap.near',
        symbol: 'NEAR',
        name: 'NEAR',
        decimals: 24,
      },
      destination: {
        assetId: 'nep141:usdc.near',
        executionAssetId: 'nep141:usdc.near',
        symbol: 'USDC',
        name: 'USDC',
        decimals: 6,
      },
      amount: '1000000000000000000000000',
      account: 'alice.near',
      recipient: 'alice.near',
      network: { id: 'near:mainnet', label: 'NEAR' },
      slippageToleranceBps: 35,
      confidential: false,
    },
    sourceDisplay: { amountDisplay: '1' },
    preview: {
      amountOutAtomic: '1000000',
      amountOutDisplay: '1',
      expiresAt: '2099-01-01T00:00:00.000Z',
    },
  };
}
