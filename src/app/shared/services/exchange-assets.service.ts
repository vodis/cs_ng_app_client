import { canonicalBalanceAssetId } from '@shared/utils/balance-asset.utils';
import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { EMPTY, Observable, catchError, exhaustMap, map, timer } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AssetDto, AssetsApiResponse } from '@shared/models/asset.model';
import { ExchangeToken } from '@shared/models/exchange-token.model';

const TOKEN_COLORS: Record<string, string> = {
  USDC: '#2f8cff',
  USDT: '#26a17b',
  ETH: '#627eea',
  NEAR: '#2fd17c',
  wNEAR: '#2fd17c',
  BTC: '#f7931a',
  wBTC: '#f7931a',
  SOL: '#9945ff',
  FRAX: '#000000',
  AURORA: '#70d44b',
};

export const NEAR_NATIVE_ASSET_ID = 'near:native';
export const WRAPPED_NEAR_ASSET_ID = 'nep141:wrap.near';

@Injectable({
  providedIn: 'root',
})
export class ExchangeAssetsService {
  constructor(private readonly httpClient: HttpClient) {}

  public loadAssets(): Observable<ExchangeToken[]> {
    return this.httpClient
      .get<AssetsApiResponse>(`${environment.apiUrl}/api/v1/assets`)
      .pipe(
        map(response => {
          const assets = response.data ?? [];
          const hasCanonicalNativeNear = assets.some(
            asset => asset.assetId === NEAR_NATIVE_ASSET_ID
          );
          return assets
            .flatMap(asset =>
              this.mapAssetToExchangeTokens(asset, hasCanonicalNativeNear)
            )
            .sort(
              (left, right) =>
                left.symbol.localeCompare(right.symbol) ||
                left.blockchain.localeCompare(right.blockchain)
            );
        })
      );
  }

  /** Refresh prices without replacing the user's token selection or active quote. */
  public watchPrices(): Observable<ExchangeToken[]> {
    return timer(60_000, 60_000).pipe(
      exhaustMap(() => this.loadAssets().pipe(catchError(() => EMPTY)))
    );
  }

  private mapAssetToExchangeTokens(
    asset: AssetDto,
    hasCanonicalNativeNear: boolean
  ): ExchangeToken[] {
    const executionAssetId = asset.defuseAssetId ?? asset.assetId;
    // The BFF advertises HyperCore at network level, but its spot reader requires a HIP-1 route.
    const balanceNetwork =
      asset.balanceNetwork === 'oneclick:hypercore' &&
      !executionAssetId.startsWith('1cs_v1:hypercore:hip1:')
        ? undefined
        : asset.balanceNetwork;
    const token: ExchangeToken = {
      assetId: asset.assetId,
      ...(balanceNetwork ? { balanceNetwork } : {}),
      ...(asset.sourceNetwork ? { sourceNetwork: asset.sourceNetwork } : {}),
      ...(asset.balanceAssetId ? { balanceAssetId: asset.balanceAssetId } : {}),
      executionAssetId,
      symbol: asset.symbol,
      displaySymbol: asset.symbol,
      name:
        asset.symbol === 'wNEAR'
          ? 'Wrapped NEAR'
          : asset.name?.trim() || asset.symbol,
      icon: asset.icon,
      decimals: asset.decimals,
      blockchain: asset.blockchain?.trim().toLowerCase() || 'unknown',
      ...(asset.contractAddress?.trim()
        ? { contractAddress: asset.contractAddress.trim() }
        : {}),
      ...(asset.price !== undefined &&
      /^(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(String(asset.price)) &&
      Number.isFinite(Number(asset.price)) &&
      Number(asset.price) >= 0
        ? { priceUsd: asset.price }
        : {}),
      ...(asset.priceUpdatedAt ? { priceUpdatedAt: asset.priceUpdatedAt } : {}),
      color: this.colorForSymbol(asset.symbol),
    };

    if (
      token.blockchain !== 'near' ||
      canonicalBalanceAssetId(asset.assetId, 'near:mainnet') !==
        WRAPPED_NEAR_ASSET_ID
    ) {
      return [token];
    }

    const wrappedNear: ExchangeToken = {
      ...token,
      symbol: 'wNEAR',
      displaySymbol: 'wNEAR',
      name: 'Wrapped NEAR',
    };

    if (hasCanonicalNativeNear) {
      return [wrappedNear];
    }

    return [
      {
        ...token,
        assetId: NEAR_NATIVE_ASSET_ID,
        symbol: 'NEAR',
        displaySymbol: 'NEAR',
        name: 'NEAR Protocol',
        contractAddress: undefined,
      },
      wrappedNear,
    ];
  }

  private colorForSymbol(symbol: string): string {
    const knownColor = TOKEN_COLORS[symbol];
    if (knownColor) {
      return knownColor;
    }

    let hash = 0;
    for (let index = 0; index < symbol.length; index += 1) {
      hash = symbol.charCodeAt(index) + ((hash << 5) - hash);
    }

    const hue = Math.abs(hash) % 360;
    return `hsl(${hue} 58% 46%)`;
  }
}
