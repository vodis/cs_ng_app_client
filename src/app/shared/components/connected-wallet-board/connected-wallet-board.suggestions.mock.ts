/**
 * Placeholder cross-token swap suggestions for markup only.
 * Replace with agent backend in a follow-up task — do not treat as advice.
 */
export type WalletSwapSuggestionRisk = 'lower' | 'moderate' | 'higher';

export type WalletSwapSuggestionMock = {
  id: string;
  fromSymbol: string;
  toSymbol: string;
  /** Display amount or percent, e.g. "25%" or "12.5 NEAR" */
  suggestedSize: string;
  rationale: string;
  expectedBenefit?: string;
  risk: WalletSwapSuggestionRisk;
};

export const WALLET_SWAP_SUGGESTIONS_PLACEHOLDER: WalletSwapSuggestionMock[] = [
  {
    id: 'mock-near-usdc',
    fromSymbol: 'NEAR',
    toSymbol: 'USDC',
    suggestedSize: '20%',
    rationale: 'Momentum / market-data signal on NEAR vs stable liquidity.',
    expectedBenefit: 'Stabilize ~20% of NEAR exposure',
    risk: 'lower',
  },
  {
    id: 'mock-eth-near',
    fromSymbol: 'ETH',
    toSymbol: 'NEAR',
    suggestedSize: '0.01 ETH',
    rationale: 'Relative strength vs ETH on the 7d window (placeholder).',
    expectedBenefit: '+rotation into NEAR liquidity',
    risk: 'moderate',
  },
  {
    id: 'mock-zec-near',
    fromSymbol: 'ZEC',
    toSymbol: 'NEAR',
    suggestedSize: '15%',
    rationale: 'Thin book + volatility cluster — sample agent rationale only.',
    expectedBenefit: undefined,
    risk: 'higher',
  },
];

export function swapSuggestionRiskLabel(
  risk: WalletSwapSuggestionRisk
): string {
  switch (risk) {
    case 'lower':
      return 'Lower risk';
    case 'moderate':
      return 'Moderate risk';
    case 'higher':
      return 'Higher risk';
  }
}
