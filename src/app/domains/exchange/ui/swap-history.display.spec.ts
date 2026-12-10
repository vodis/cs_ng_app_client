import type { SwapHistoryItem } from '../application/swap-history.facade';
import {
  buildHistoryCsv,
  formatHistoryAmount,
  historyStatusChip,
  relativeTimeLabel,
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

  it('builds CSV with pair and status columns', () => {
    const csv = buildHistoryCsv([base]);
    expect(csv.split('\n')[0]).toContain('Pair');
    expect(csv).toContain('NEAR → USDC');
    expect(csv).toContain('Processing');
  });
});
