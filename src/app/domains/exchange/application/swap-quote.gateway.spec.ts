import { of } from 'rxjs';
import { SwapApiClient } from '../data-access/swap-api.client';
import { SwapQuoteGateway } from './swap-quote.gateway';
import { WalletGatewayBridgeService } from '@shared/mfe/wallets/wallet-gateway.bridge.service';
import type { WalletSwapInput } from '@mfe-contracts/swap-review.types';

describe('SwapQuoteGateway', () => {
  const input: WalletSwapInput = {
    source: {
      assetId: 'near:native',
      executionAssetId: 'nep141:wrap.near',
      name: 'NEAR',
      symbol: 'NEAR',
      decimals: 24,
    },
    destination: {
      assetId: 'usdc',
      executionAssetId: 'usdc',
      name: 'USDC',
      symbol: 'USDC',
      decimals: 6,
    },
    amount: '1',
    account: 'alice.near',
    recipient: 'alice.near',
    network: { id: 'near:mainnet', label: 'NEAR' },
    slippageToleranceBps: 50,
    confidential: false,
  };

  it('uses indicative pricing without a recipient and wallet pricing once supplied', async () => {
    const bridge = jasmine.createSpyObj<WalletGatewayBridgeService>('bridge', [
      'requestSwapQuote',
    ]);
    const api = jasmine.createSpyObj<SwapApiClient>('api', [
      'requestIndicativePreview',
    ]);
    const preview = {
      amountOut: '200',
      amountOutAtomic: '200',
      expiresAt: '2099-01-01T00:00:00.000Z',
      raw: {},
    };
    api.requestIndicativePreview.and.returnValue(of(preview));
    bridge.requestSwapQuote.and.resolveTo(preview);
    const gateway = new SwapQuoteGateway(bridge, api);

    const withoutRecipient = { ...input, recipient: ' ' };
    const estimate = await gateway.requestQuotePreview(
      withoutRecipient,
      'estimate'
    );
    expect(api.requestIndicativePreview).toHaveBeenCalledOnceWith(
      withoutRecipient
    );
    expect(bridge.requestSwapQuote).not.toHaveBeenCalled();
    expect(estimate.preview.indicative).toBeTrue();

    const quote = await gateway.requestQuotePreview(input, 'wallet');
    expect(bridge.requestSwapQuote).toHaveBeenCalledOnceWith(
      input,
      jasmine.objectContaining({ traceId: 'wallet' })
    );
    expect(quote.preview.indicative).toBeUndefined();
  });

  it('cancels the remote request when a preview subscription is replaced', () => {
    const bridge = jasmine.createSpyObj<WalletGatewayBridgeService>('bridge', [
      'requestSwapQuote',
    ]);
    bridge.requestSwapQuote.and.returnValue(new Promise(() => {}));
    const gateway = new SwapQuoteGateway(
      bridge,
      jasmine.createSpyObj<SwapApiClient>('api', ['requestIndicativePreview'])
    );
    const subscription = gateway
      .requestQuotePreviewStream(input, 'trace')
      .subscribe();
    const [sent, options] = bridge.requestSwapQuote.calls.mostRecent().args;
    expect(sent).toBe(input);
    expect(options.traceId).toBe('trace');
    expect(options.signal.aborted).toBeFalse();
    subscription.unsubscribe();
    expect(options.signal.aborted).toBeTrue();
  });
});
