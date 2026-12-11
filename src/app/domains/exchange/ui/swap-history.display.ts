import type { SwapHistoryItem } from '../application/swap-history.facade';
import {
  AMOUNT_DECIMAL_SEPARATOR,
  atomicToDecimal,
  formatSwapAmountDisplay,
} from '@shared/utils/amount-format.utils';

/** Readable table/card precision; full atomic precision stays in tooltips/copy. */
export const SWAP_HISTORY_DISPLAY_FRACTION_DIGITS = 6;

export type SwapHistoryStatusChip =
  | 'Quoted'
  | 'Processing'
  | 'Completed'
  | 'Refunded'
  | 'Failed';

export function formatHistoryAmount(
  atomic: string,
  decimals: number,
  maxFractionDigits = SWAP_HISTORY_DISPLAY_FRACTION_DIGITS
): string {
  const decimal = atomicToDecimal(atomic, decimals);
  const digits = Math.min(maxFractionDigits, decimals);
  const display = formatSwapAmountDisplay(decimal, digits);
  const isNonZero = decimal !== '0' && !/^0(?:\.0+)?$/.test(decimal);
  const roundsToZero = /^0(?:\.0+)?$/.test(display.replace(/,/g, ''));
  if (isNonZero && roundsToZero) {
    return `<0${AMOUNT_DECIMAL_SEPARATOR}${'0'.repeat(Math.max(digits - 1, 0))}1`;
  }
  return display;
}

export function formatHistoryAmountFull(
  atomic: string,
  decimals: number
): string {
  return formatSwapAmountDisplay(atomicToDecimal(atomic, decimals), decimals);
}

export function historyStatusChip(
  item: SwapHistoryItem
): SwapHistoryStatusChip {
  switch (item.status) {
    case 'SUCCESS':
      return 'Completed';
    case 'REFUNDED':
      return 'Refunded';
    case 'FAILED':
    case 'INCOMPLETE_DEPOSIT':
    case 'CANCELLED':
    case 'UNKNOWN':
      return 'Failed';
    case 'AWAITING_APPROVAL':
      return 'Quoted';
    case 'SUBMITTED':
    case 'PENDING_DEPOSIT':
    case 'KNOWN_DEPOSIT_TX':
    case 'PROCESSING':
      return 'Processing';
    default:
      return 'Processing';
  }
}

export function historyStatusTone(
  chip: SwapHistoryStatusChip
): 'success' | 'attention' | 'neutral' | 'live' {
  switch (chip) {
    case 'Completed':
      return 'success';
    case 'Failed':
      return 'attention';
    case 'Processing':
      return 'live';
    default:
      return 'neutral';
  }
}

export function relativeTimeLabel(iso: string, nowMs = Date.now()): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) {
    return iso;
  }
  const deltaSec = Math.max(0, Math.floor((nowMs - then) / 1000));
  if (deltaSec < 60) {
    return 'Just now';
  }
  if (deltaSec < 3600) {
    const minutes = Math.floor(deltaSec / 60);
    return minutes === 1 ? '1 min ago' : `${minutes} min ago`;
  }
  if (deltaSec < 86_400) {
    const hours = Math.floor(deltaSec / 3600);
    return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  }
  const days = Math.floor(deltaSec / 86_400);
  if (days < 30) {
    return days === 1 ? '1 day ago' : `${days} days ago`;
  }
  return new Date(then).toLocaleString();
}

export function hasTransferEvidence(item: SwapHistoryItem): boolean {
  if ((item.receipt?.transactions?.length ?? 0) > 0) {
    return true;
  }
  switch (item.status) {
    case 'KNOWN_DEPOSIT_TX':
    case 'PROCESSING':
    case 'INCOMPLETE_DEPOSIT':
      return true;
    default:
      return false;
  }
}

/** UI helper: prefers settled receipt, else quote (labeled separately in the UI). */
export function historyPaidAtomic(item: SwapHistoryItem): string {
  return item.receipt?.amountIn ?? item.amountIn;
}

/** UI helper: prefers settled receipt on success, else quote. */
export function historyReceivedAtomic(item: SwapHistoryItem): string {
  if (item.status === 'SUCCESS' && item.receipt?.amountOut) {
    return item.receipt.amountOut;
  }
  return item.amountOut;
}

/** Settled paid amount from receipt only — empty when unsupported. */
export function settledPaidAtomic(item: SwapHistoryItem): string | null {
  const atomic = item.receipt?.amountIn?.trim();
  return atomic ? atomic : null;
}

/** Settled received amount from receipt only — empty when unsupported. */
export function settledReceivedAtomic(item: SwapHistoryItem): string | null {
  if (item.status !== 'SUCCESS') {
    return null;
  }
  const atomic = item.receipt?.amountOut?.trim();
  return atomic ? atomic : null;
}

export function quotedPaidAtomic(item: SwapHistoryItem): string {
  return item.amountIn;
}

export function quotedReceivedAtomic(item: SwapHistoryItem): string {
  return item.amountOut;
}

export function refundedAtomic(item: SwapHistoryItem): string | null {
  const atomic = item.receipt?.refundedAmount?.trim();
  return atomic ? atomic : null;
}

function csvAmount(
  atomic: string | null,
  decimals: number,
  symbol: string
): string {
  if (!atomic) {
    return '';
  }
  return `${formatHistoryAmountFull(atomic, decimals)} ${symbol}`;
}

export function toCsvRow(values: string[]): string {
  return values
    .map(value => {
      const escaped = value.replace(/"/g, '""');
      return /[",\n]/.test(escaped) ? `"${escaped}"` : escaped;
    })
    .join(',');
}

export function buildHistoryCsv(items: readonly SwapHistoryItem[]): string {
  const header = toCsvRow([
    'Time',
    'Pair',
    'Paid',
    'Received',
    'Quoted paid',
    'Quoted received',
    'Refunded',
    'Status',
    'Reference',
    'Recipient',
    'Network',
  ]);
  const rows = items.map(item =>
    toCsvRow([
      item.createdAt,
      `${item.sourceSymbol} → ${item.destinationSymbol}`,
      csvAmount(
        settledPaidAtomic(item),
        item.sourceDecimals,
        item.sourceSymbol
      ),
      csvAmount(
        settledReceivedAtomic(item),
        item.destinationDecimals,
        item.destinationSymbol
      ),
      csvAmount(
        quotedPaidAtomic(item),
        item.sourceDecimals,
        item.sourceSymbol
      ),
      csvAmount(
        quotedReceivedAtomic(item),
        item.destinationDecimals,
        item.destinationSymbol
      ),
      csvAmount(refundedAtomic(item), item.sourceDecimals, item.sourceSymbol),
      historyStatusChip(item),
      item.preparationId,
      item.recipient,
      `${item.network} → ${item.destinationNetwork}`,
    ])
  );
  return [header, ...rows].join('\n');
}
