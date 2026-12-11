import type { SwapHistoryItem } from '../application/swap-history.facade';
import {
  buildHistoryCsv,
  formatHistoryAmount,
  historyStatusChip,
  relativeTimeLabel,
  settledPaidAtomic,
  settledReceivedAtomic,
} from './swap-history.display';

describe('swap-history.display', () => {
  const base: SwapHistoryItem = {
    preparationId: 'ref-1',
    createdAt: '2026-10-10T00:00:00Z',
    status: 'PROCESSING',
    sourceSymbol: 'NEAR',
    destinationSymbol: 'USDC',
    sourceDecimals: 24,
    destinationDecimals: 6,
    amountIn: '1000000000000000000000000',
    amountOut: '1000000',
    network: 'near:mainnet',
    destinationNetwork: 'near',
    recipient: 'alice.near',
  };

  it('caps display precision while status chips stay coarse', () => {
    expect(formatHistoryAmount('1', 24)).toBe('<0.000001');
    expect(historyStatusChip({ ...base, status: 'SUCCESS' })).toBe('Completed');
    expect(historyStatusChip({ ...base, status: 'INCOMPLETE_DEPOSIT' })).toBe(
      'Failed'
    );
    expect(historyStatusChip({ ...base, status: 'AWAITING_APPROVAL' })).toBe(
      'Quoted'
    );
  });

  it('formats relative time labels', () => {
    const now = Date.parse('2026-10-10T01:00:00Z');
    expect(relativeTimeLabel('2026-10-10T00:59:30Z', now)).toBe('Just now');
    expect(relativeTimeLabel('2026-10-10T00:30:00Z', now)).toBe('30 min ago');
    expect(relativeTimeLabel('2026-10-10T00:00:00Z', now)).toBe('1 hour ago');
  });

  it('keeps CSV Paid/Received settled-only and exports quote/refund separately', () => {
    const pending = buildHistoryCsv([base]);
    const pendingHeader = pending.split('\n')[0];
    expect(pendingHeader).toContain('Quoted paid');
    expect(pendingHeader).toContain('Quoted received');
    expect(pendingHeader).toContain('Refunded');
    expect(settledPaidAtomic(base)).toBeNull();
    expect(settledReceivedAtomic(base)).toBeNull();
    // Pending row: empty settled Paid/Received, quote fields filled.
    expect(pending).toContain('NEAR → USDC');
    expect(pending).toContain('1 NEAR');
    expect(pending).toContain('1 USDC');
    expect(pending).toContain('Processing');

    const settled: SwapHistoryItem = {
      ...base,
      status: 'SUCCESS',
      receipt: {
        amountIn: '900000000000000000000000',
        amountOut: '950000',
        transactions: [],
      },
    };
    const settledCsv = buildHistoryCsv([settled]);
    expect(settledPaidAtomic(settled)).toBe('900000000000000000000000');
    expect(settledReceivedAtomic(settled)).toBe('950000');
    expect(settledCsv).toContain('0.9 NEAR');
    expect(settledCsv).toContain('0.95 USDC');
    expect(settledCsv).toContain('Completed');

    const refunded: SwapHistoryItem = {
      ...base,
      status: 'REFUNDED',
      receipt: {
        amountIn: '1000000000000000000000000',
        refundedAmount: '250000000000000000000000',
        transactions: [],
      },
    };
    const refundedCsv = buildHistoryCsv([refunded]);
    expect(settledReceivedAtomic(refunded)).toBeNull();
    expect(refundedCsv).toContain('0.25 NEAR');
    expect(refundedCsv).toContain('Refunded');
  });
});
