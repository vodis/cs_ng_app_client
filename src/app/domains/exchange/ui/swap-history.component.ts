import { Component, Input, OnDestroy, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { Subscription } from 'rxjs';
import {
  SwapHistoryFacade,
  type SwapHistoryItem,
} from '../application/swap-history.facade';
import { inactiveAuthEmptyTitle } from '@core/auth/auth-presence';
import { LocalizedRoutingService } from '@core/routing/localized-routing.service';
import { SharedModule } from '@shared/shared.module';
import { AMOUNT_DECIMAL_SEPARATOR } from '@shared/utils/amount-format.utils';
import {
  buildHistoryCsv,
  formatHistoryAmount,
  formatHistoryAmountFull,
  hasTransferEvidence,
  historyPaidAtomic,
  historyReceivedAtomic,
  historyStatusChip,
  historyStatusTone,
  relativeTimeLabel,
  type SwapHistoryStatusChip,
} from './swap-history.display';

const PREVIEW_ROW_LIMIT = 8;
const STATUS_FILTERS = [
  'all',
  'Quoted',
  'Processing',
  'Completed',
  'Refunded',
  'Failed',
] as const;

type StatusFilter = (typeof STATUS_FILTERS)[number];

@Component({
  selector: 'app-swap-history',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, MatIconModule, SharedModule],
  providers: [SwapHistoryFacade],
  template: `
    <section
      aria-label="Swap history"
      class="swap-history"
      [class.swap-history--compact]="compact">
      @if (history.state$ | async; as state) {
        <header class="swap-history__head">
          <div class="swap-history__head-copy">
            @if (!compact) {
              <a class="swap-history__back" [routerLink]="tradePath"
                >← Back to Trade</a
              >
            }
            <h2 class="swap-history__title">
              {{ compact ? 'Recent activity' : 'Exchange history' }}
            </h2>
            @if (compact) {
              <p class="swap-history__subtitle">Latest exchanges</p>
            }
          </div>
          <div class="swap-history__head-actions">
            @if (!compact) {
              <button
                type="button"
                class="swap-history__page-btn"
                [disabled]="!filteredItems(state.items).length"
                title="Exports the currently loaded page only"
                (click)="exportCsv(state.items)">
                Export CSV
              </button>
            }
            <button
              type="button"
              class="swap-history__refresh"
              [disabled]="state.loading"
              [attr.aria-busy]="state.loading ? 'true' : null"
              [attr.aria-label]="
                state.loading
                  ? 'Refreshing swap history'
                  : 'Refresh swap history'
              "
              (click)="onRefresh($event)">
              <mat-icon
                aria-hidden="true"
                [class.swap-history__refresh-icon--spin]="state.loading"
                >refresh</mat-icon
              >
            </button>
          </div>
        </header>

        @if (!compact) {
          <div class="swap-history__filters" role="search">
            <label class="swap-history__filter">
              <span class="swap-history__filter-label">Status</span>
              <select
                class="swap-history__select"
                [ngModel]="statusFilter"
                (ngModelChange)="onStatusFilter($event)">
                @for (option of statusFilters; track option) {
                  <option [ngValue]="option">
                    {{ option === 'all' ? 'All statuses' : option }}
                  </option>
                }
              </select>
            </label>
            <label class="swap-history__filter swap-history__filter--grow">
              <span class="swap-history__filter-label">Pair</span>
              <input
                class="swap-history__input"
                type="search"
                [ngModel]="pairQuery"
                (ngModelChange)="onPairQuery($event)"
                placeholder="NEAR, USDC…"
                autocomplete="off" />
            </label>
            <label class="swap-history__filter swap-history__filter--rows">
              <span class="swap-history__filter-label">Rows</span>
              <select
                class="swap-history__select"
                [ngModel]="rowsPerPage"
                (ngModelChange)="onRowsPerPage($event)">
                @for (n of rowsPerPageOptions; track n) {
                  <option [ngValue]="n">{{ n }}</option>
                }
              </select>
            </label>
          </div>
          <p class="swap-history__scope-hint">
            Filters and CSV export apply to the currently loaded page.
          </p>
        }

        @if (state.error) {
          <div class="swap-history__banner" role="alert">
            <p class="swap-history__banner-text">
              {{ state.error }}
              @if (state.items.length) {
                Showing previously loaded exchanges; their status may be out of
                date.
              }
            </p>
            <button
              type="button"
              class="swap-history__retry"
              [disabled]="state.loading"
              (click)="history.retry()">
              Retry
            </button>
          </div>
        }

        @if (!state.signedIn) {
          <p class="swap-history__empty-title">
            {{ inactiveTitle(state.presence) }}
          </p>
        } @else if (state.loading && !state.items.length) {
          <p class="swap-history__status" role="status">
            Loading swap history…
          </p>
        } @else if (!state.items.length) {
          @if (!state.error) {
            <div class="swap-history__empty">
              <p class="swap-history__empty-title">No swaps yet</p>
              <p class="swap-history__empty-hint">
                Your swap history will appear here.
              </p>
            </div>
          }
        } @else {
          @let rows = visibleItems(state.items);

          @if (!rows.length) {
            <div class="swap-history__empty">
              <p class="swap-history__empty-title">No matching exchanges</p>
              <p class="swap-history__empty-hint">
                Try another status or pair filter.
              </p>
            </div>
          } @else {
            <div class="swap-history__body">
              <div class="swap-history__table-wrap">
                <table class="swap-history__table">
                  <thead>
                    <tr>
                      <th scope="col">Time</th>
                      <th scope="col">Pair</th>
                      <th scope="col">Paid</th>
                      <th scope="col">Received</th>
                      <th scope="col">Status</th>
                      <th scope="col"><span class="sr-only">Open</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (item of rows; track item.preparationId) {
                      <tr
                        class="swap-history__row"
                        (click)="openDetail(item)"
                        (keydown.enter)="openDetail(item)"
                        tabindex="0"
                        role="button"
                        [attr.aria-label]="
                          'Open details for ' +
                          item.sourceSymbol +
                          ' to ' +
                          item.destinationSymbol
                        ">
                        <td class="swap-history__time">
                          <time
                            [attr.datetime]="item.createdAt"
                            [attr.title]="item.createdAt | date: 'medium'"
                            >{{ relativeTime(item.createdAt) }}</time
                          >
                        </td>
                        <td class="swap-history__pair">
                          <span class="swap-history__pair-text"
                            >{{ item.sourceSymbol }}
                            <span
                              class="swap-history__pair-arrow"
                              aria-hidden="true"
                              >→</span
                            >
                            {{ item.destinationSymbol }}</span
                          >
                        </td>
                        <td>
                          <div class="swap-history__amount">
                            <span
                              class="swap-history__amount-value"
                              [attr.title]="paidFull(item)"
                              >{{ paidAmount(item) }}
                              {{ item.sourceSymbol }}</span
                            >
                            <span class="swap-history__amount-meta">{{
                              paidLabel(item)
                            }}</span>
                          </div>
                        </td>
                        <td>
                          <div class="swap-history__amount">
                            <span
                              class="swap-history__amount-value"
                              [attr.title]="receivedFull(item)"
                              >{{ receivedAmount(item) }}
                              {{ item.destinationSymbol }}</span
                            >
                            <span class="swap-history__amount-meta">{{
                              receivedLabel(item)
                            }}</span>
                          </div>
                        </td>
                        <td>
                          <span
                            class="swap-history__status-pill"
                            [attr.data-status]="statusTone(item)"
                            >{{ statusChip(item) }}</span
                          >
                        </td>
                        <td class="swap-history__details-cell">
                          @if (primaryExplorer(item); as href) {
                            <a
                              class="swap-history__tx-link"
                              [href]="href"
                              target="_blank"
                              rel="noopener noreferrer"
                              (click)="$event.stopPropagation()"
                              >Explorer</a
                            >
                          }
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>

              <ul class="swap-history__list swap-history__list--dense">
                @for (item of rows; track item.preparationId) {
                  <li class="swap-history__item">
                    <button
                      type="button"
                      class="swap-history__card-btn"
                      (click)="openDetail(item)">
                      <div class="swap-history__dense-row">
                        <div class="swap-history__dense-main">
                          <span class="swap-history__pair-text"
                            >{{ item.sourceSymbol }}
                            <span
                              class="swap-history__pair-arrow"
                              aria-hidden="true"
                              >→</span
                            >
                            {{ item.destinationSymbol }}</span
                          >
                          <span
                            class="swap-history__dense-swap"
                            [attr.title]="
                              paidFull(item) + ' → ' + receivedFull(item)
                            "
                            >{{ paidAmount(item) }}
                            <span
                              class="swap-history__pair-arrow"
                              aria-hidden="true"
                              >→</span
                            >
                            {{ denseAmount(receivedAmount(item)) }}
                            {{ item.destinationSymbol }}</span
                          >
                        </div>
                        <span
                          class="swap-history__status-pill swap-history__status-pill--chip"
                          [attr.data-status]="statusTone(item)"
                          >{{ statusChip(item) }}</span
                        >
                      </div>
                      <div class="swap-history__item-foot">
                        <time
                          class="swap-history__time"
                          [attr.datetime]="item.createdAt"
                          [attr.title]="item.createdAt | date: 'medium'"
                          >{{ relativeTime(item.createdAt) }}</time
                        >
                        @if (primaryExplorer(item); as href) {
                          <a
                            class="swap-history__tx-link"
                            [href]="href"
                            target="_blank"
                            rel="noopener noreferrer"
                            (click)="$event.stopPropagation()"
                            >Explorer</a
                          >
                        }
                      </div>
                    </button>
                  </li>
                }
              </ul>
            </div>
          }

          <footer class="swap-history__footer">
            @if (compact) {
              <a class="swap-history__view-all" [routerLink]="transactionsPath"
                >View all →</a
              >
            } @else {
              <div class="swap-history__paging">
                <button
                  type="button"
                  class="swap-history__page-btn"
                  [disabled]="state.loading"
                  (click)="showLatest()">
                  Latest
                </button>
                @if (canShowOlder(state.items, state.nextCursor)) {
                  <button
                    type="button"
                    class="swap-history__page-btn"
                    [disabled]="state.loading"
                    (click)="showOlder(state.items, state.nextCursor)">
                    Older swaps
                  </button>
                }
              </div>
            }
          </footer>
        }
      } @else {
        <header class="swap-history__head">
          <h2 class="swap-history__title">
            {{ compact ? 'Recent activity' : 'Exchange history' }}
          </h2>
        </header>
        <p class="swap-history__status" role="status">Loading swap history…</p>
      }
    </section>

    <app-side-modal
      [isOpen]="detailOpen"
      placement="right"
      size="compact"
      ariaLabelledBy="swap-history-detail-title"
      (closeRequested)="closeDetail()">
      @if (history.state$ | async; as detailState) {
        @if (selectedDetail(detailState); as item) {
          <div class="swap-history-detail">
            <header class="swap-history-detail__head">
              <div>
                <p class="swap-history-detail__eyebrow">Exchange</p>
                <h2
                  id="swap-history-detail-title"
                  class="swap-history-detail__title">
                  {{ item.sourceSymbol }} → {{ item.destinationSymbol }}
                </h2>
              </div>
              <span
                class="swap-history__status-pill"
                [attr.data-status]="statusTone(item)"
                >{{ statusChip(item) }}</span
              >
            </header>
            <dl class="swap-history-detail__rows">
              <div>
                <dt>Paid</dt>
                <dd>
                  <button
                    type="button"
                    class="swap-history-detail__copy"
                    (click)="
                      copyText(paidFull(item) + ' ' + item.sourceSymbol)
                    ">
                    {{ paidAmount(item) }} {{ item.sourceSymbol }}
                    <span>({{ paidLabel(item) }})</span>
                  </button>
                </dd>
              </div>
              <div>
                <dt>Received</dt>
                <dd>
                  <button
                    type="button"
                    class="swap-history-detail__copy"
                    (click)="
                      copyText(
                        receivedFull(item) + ' ' + item.destinationSymbol
                      )
                    ">
                    {{ receivedAmount(item) }} {{ item.destinationSymbol }}
                    <span>({{ receivedLabel(item) }})</span>
                  </button>
                </dd>
              </div>
              @if (refundedAmount(item); as refunded) {
                <div>
                  <dt>Refunded</dt>
                  <dd>
                    <button
                      type="button"
                      class="swap-history-detail__copy"
                      (click)="
                        copyText(refunded.full + ' ' + item.sourceSymbol)
                      ">
                      {{ refunded.display }} {{ item.sourceSymbol }}
                    </button>
                  </dd>
                </div>
              }
              <div>
                <dt>When</dt>
                <dd [attr.title]="item.createdAt | date: 'medium'">
                  {{ relativeTime(item.createdAt) }}
                </dd>
              </div>
              <div>
                <dt>Recipient</dt>
                <dd>
                  <button
                    type="button"
                    class="swap-history-detail__copy"
                    (click)="copyText(item.recipient)">
                    {{ item.recipient }}
                  </button>
                </dd>
              </div>
              <div>
                <dt>Reference</dt>
                <dd>
                  <button
                    type="button"
                    class="swap-history-detail__copy"
                    (click)="copyText(item.preparationId)">
                    {{ item.preparationId }}
                  </button>
                </dd>
              </div>
              <div>
                <dt>Network</dt>
                <dd>{{ item.network }} → {{ item.destinationNetwork }}</dd>
              </div>
            </dl>
            <div class="swap-history-detail__actions">
              <button
                type="button"
                class="swap-history__page-btn"
                (click)="history.check(item.preparationId)">
                Check status
              </button>
              @if (primaryExplorer(item); as href) {
                <a
                  class="swap-history__tx-link"
                  [href]="href"
                  target="_blank"
                  rel="noopener noreferrer"
                  >Open explorer</a
                >
              }
            </div>
          </div>
        }
      }
    </app-side-modal>
  `,
})
export class SwapHistoryComponent implements OnInit, OnDestroy {
  @Input() compact = false;
  readonly history = inject(SwapHistoryFacade);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly localizedRouting = inject(LocalizedRoutingService);

  readonly statusFilters = STATUS_FILTERS;
  readonly rowsPerPageOptions = [10, 25, 50] as const;
  readonly transactionsPath = this.localizedRouting.path('/transactions');
  readonly tradePath = this.localizedRouting.path('/');

  statusFilter: StatusFilter = 'all';
  pairQuery = '';
  rowsPerPage = 25;
  /** Client window within the currently loaded backend page. */
  localPageIndex = 0;
  selectedId: string | null = null;
  detailOpen = false;

  private querySub?: Subscription;
  private detailSyncSub?: Subscription;

  ngOnInit(): void {
    this.detailSyncSub = this.history.state$.subscribe(state => {
      if (!this.detailOpen || !this.selectedId) {
        return;
      }
      if (
        !state.signedIn ||
        !state.items.some(item => item.preparationId === this.selectedId)
      ) {
        this.closeDetail();
      }
    });

    if (this.compact) {
      return;
    }
    this.querySub = this.route.queryParamMap.subscribe(params => {
      const status = params.get('status');
      this.statusFilter = STATUS_FILTERS.includes(status as StatusFilter)
        ? (status as StatusFilter)
        : 'all';
      this.pairQuery = params.get('pair') ?? '';
      const rows = Number(params.get('rows') ?? '25');
      this.rowsPerPage = this.rowsPerPageOptions.includes(
        rows as (typeof this.rowsPerPageOptions)[number]
      )
        ? rows
        : 25;
      this.localPageIndex = 0;
    });
  }

  ngOnDestroy(): void {
    this.querySub?.unsubscribe();
    this.detailSyncSub?.unsubscribe();
  }

  inactiveTitle(presence: 'authenticated' | 'guest' | 'expired'): string {
    return inactiveAuthEmptyTitle(presence, 'swaps');
  }

  onRefresh(event: Event): void {
    event.preventDefault();
    if (
      event.currentTarget instanceof HTMLButtonElement &&
      event.currentTarget.disabled
    ) {
      return;
    }
    this.history.retry();
  }

  filteredItems(items: readonly SwapHistoryItem[]): SwapHistoryItem[] {
    const pair = this.pairQuery.trim().toLowerCase();
    return items.filter(item => {
      const chip = historyStatusChip(item);
      if (this.statusFilter !== 'all' && chip !== this.statusFilter) {
        return false;
      }
      if (!pair) {
        return true;
      }
      const haystack =
        `${item.sourceSymbol} ${item.destinationSymbol} ${item.preparationId}`.toLowerCase();
      return haystack.includes(pair);
    });
  }

  visibleItems(items: readonly SwapHistoryItem[]): SwapHistoryItem[] {
    const filtered = this.filteredItems(items);
    if (this.compact) {
      return filtered.slice(0, PREVIEW_ROW_LIMIT);
    }
    const start = this.localPageIndex * this.rowsPerPage;
    return filtered.slice(start, start + this.rowsPerPage);
  }

  canShowOlder(
    items: readonly SwapHistoryItem[],
    nextCursor: string | null
  ): boolean {
    if (this.compact) {
      return false;
    }
    const filtered = this.filteredItems(items);
    const nextStart = (this.localPageIndex + 1) * this.rowsPerPage;
    return nextStart < filtered.length || Boolean(nextCursor);
  }

  showLatest(): void {
    this.localPageIndex = 0;
    this.history.page('');
  }

  showOlder(
    items: readonly SwapHistoryItem[],
    nextCursor: string | null
  ): void {
    const filtered = this.filteredItems(items);
    const nextStart = (this.localPageIndex + 1) * this.rowsPerPage;
    if (nextStart < filtered.length) {
      this.localPageIndex += 1;
      return;
    }
    if (nextCursor) {
      this.localPageIndex = 0;
      this.history.page(nextCursor);
    }
  }

  onStatusFilter(value: StatusFilter): void {
    this.statusFilter = value;
    this.localPageIndex = 0;
    void this.syncQuery();
  }

  onPairQuery(value: string): void {
    this.pairQuery = value;
    this.localPageIndex = 0;
    void this.syncQuery();
  }

  onRowsPerPage(value: number): void {
    this.rowsPerPage = value;
    this.localPageIndex = 0;
    void this.syncQuery();
  }

  private async syncQuery(): Promise<void> {
    if (this.compact) {
      return;
    }
    await this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        status: this.statusFilter === 'all' ? null : this.statusFilter,
        pair: this.pairQuery.trim() || null,
        rows: this.rowsPerPage === 25 ? null : this.rowsPerPage,
      },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  openDetail(item: SwapHistoryItem): void {
    this.selectedId = item.preparationId;
    this.detailOpen = true;
  }

  closeDetail(): void {
    this.detailOpen = false;
    this.selectedId = null;
  }

  selectedDetail(state: {
    signedIn: boolean;
    items: readonly SwapHistoryItem[];
  }): SwapHistoryItem | null {
    if (!this.detailOpen || !this.selectedId || !state.signedIn) {
      return null;
    }
    return (
      state.items.find(item => item.preparationId === this.selectedId) ?? null
    );
  }

  paidAmount(item: SwapHistoryItem): string {
    return formatHistoryAmount(historyPaidAtomic(item), item.sourceDecimals);
  }

  paidFull(item: SwapHistoryItem): string {
    return formatHistoryAmountFull(
      historyPaidAtomic(item),
      item.sourceDecimals
    );
  }

  paidLabel(item: SwapHistoryItem): string {
    if (item.receipt?.amountIn) {
      return 'Settled';
    }
    return hasTransferEvidence(item) ? 'Sent' : 'Quoted';
  }

  receivedAmount(item: SwapHistoryItem): string {
    return formatHistoryAmount(
      historyReceivedAtomic(item),
      item.destinationDecimals
    );
  }

  receivedFull(item: SwapHistoryItem): string {
    return formatHistoryAmountFull(
      historyReceivedAtomic(item),
      item.destinationDecimals
    );
  }

  receivedLabel(item: SwapHistoryItem): string {
    if (item.status === 'SUCCESS' && item.receipt?.amountOut) {
      return 'Settled';
    }
    return hasTransferEvidence(item) ? 'Expected' : 'Quoted';
  }

  refundedAmount(
    item: SwapHistoryItem
  ): { display: string; full: string } | null {
    const atomic = item.receipt?.refundedAmount;
    if (!atomic) {
      return null;
    }
    return {
      display: formatHistoryAmount(atomic, item.sourceDecimals),
      full: formatHistoryAmountFull(atomic, item.sourceDecimals),
    };
  }

  statusChip(item: SwapHistoryItem): SwapHistoryStatusChip {
    return historyStatusChip(item);
  }

  statusTone(
    item: SwapHistoryItem
  ): 'success' | 'attention' | 'neutral' | 'live' {
    return historyStatusTone(historyStatusChip(item));
  }

  relativeTime(iso: string): string {
    return relativeTimeLabel(iso);
  }

  primaryExplorer(item: SwapHistoryItem): string | null {
    return item.receipt?.transactions?.[0]?.explorerUrl ?? null;
  }

  denseAmount(display: string, maxChars = 12): string {
    const trimmed = display.trim();
    if (trimmed.length <= maxChars) {
      return trimmed;
    }
    const sep = trimmed.indexOf(AMOUNT_DECIMAL_SEPARATOR);
    if (sep < 0) {
      return `${trimmed.slice(0, maxChars - 1)}…`;
    }
    const head = trimmed.slice(0, sep + 1);
    const fracBudget = Math.max(2, maxChars - head.length - 1);
    return `${head}${trimmed.slice(sep + 1, sep + 1 + fracBudget)}…`;
  }

  exportCsv(items: readonly SwapHistoryItem[]): void {
    const csv = buildHistoryCsv(this.filteredItems(items));
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `craftscript-exchange-history-${new Date()
      .toISOString()
      .slice(0, 10)}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async copyText(value: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // Clipboard may be unavailable.
    }
  }
}
