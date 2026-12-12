import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { LocalizedRoutingService } from '@core/routing/localized-routing.service';
import {
  SwapHistoryFacade,
  SwapHistoryState,
} from '../application/swap-history.facade';
import { SwapHistoryComponent } from './swap-history.component';

describe('SwapHistoryComponent recovery during outages', () => {
  const loaded: SwapHistoryState = {
    items: [
      {
        preparationId: 'pending-reference',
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
      },
    ],
    nextCursor: 'older-page',
    error: '',
    signedIn: true,
    presence: 'authenticated',
    loading: false,
  };

  async function setup(state: SwapHistoryState, compact = false) {
    const state$ = new BehaviorSubject(state);
    const history = {
      state$,
      retry: jasmine.createSpy('retry'),
      check: jasmine.createSpy('check'),
      page: jasmine.createSpy('page'),
    };
    await TestBed.configureTestingModule({
      imports: [SwapHistoryComponent],
      providers: [
        provideRouter([]),
        {
          provide: LocalizedRoutingService,
          useValue: {
            path: (url: string) => url,
            currentLocale: () => 'en',
            navigateByUrl: jasmine.createSpy('navigateByUrl'),
          },
        },
      ],
    })
      .overrideComponent(SwapHistoryComponent, {
        set: { providers: [{ provide: SwapHistoryFacade, useValue: history }] },
      })
      .compileComponents();
    const fixture = TestBed.createComponent(SwapHistoryComponent);
    fixture.componentInstance.compact = compact;
    fixture.detectChanges();
    const element: unknown = fixture.nativeElement;
    if (!(element instanceof HTMLElement))
      throw new Error('Missing history element');
    return { fixture, element, history, state$ };
  }

  function openDetail(element: HTMLElement): void {
    element.querySelector<HTMLElement>('.swap-history__row')?.click();
  }

  it('keeps references and status checks visible beside the stale warning', async () => {
    const { fixture, element, history, state$ } = await setup(loaded);
    state$.next({ ...loaded, error: 'Could not load swap history.' });
    fixture.detectChanges();
    expect(element.querySelector('tbody')?.textContent).toContain('NEAR');
    expect(element.querySelector('tbody')?.textContent).toContain('Processing');
    expect(element.querySelector('[role="alert"]')?.textContent).toContain(
      'out of date'
    );
    openDetail(element);
    fixture.detectChanges();
    expect(document.body.textContent).toContain('pending-reference');
    const buttons = Array.from(
      document.body.querySelectorAll('button')
    ) as HTMLButtonElement[];
    buttons
      .find(button => button.textContent?.trim() === 'Check status')
      ?.click();
    expect(history.check).toHaveBeenCalledWith('pending-reference');
    buttons.find(button => button.textContent?.trim() === 'Retry')?.click();
    expect(history.retry).toHaveBeenCalled();
    expect(element.textContent).toContain('Older swaps');
    state$.next({ ...loaded, items: [], nextCursor: null });
    fixture.detectChanges();
    expect(element.querySelector('[role="alert"]')).toBeNull();
    expect(element.textContent).not.toContain('pending-reference');
    expect(element.textContent).toContain('No swaps yet');
    expect(element.textContent).toContain(
      'Your swap history will appear here.'
    );
    expect(element.textContent).not.toContain('after you confirm');
  });

  it('does not claim an empty history when the first load fails', async () => {
    const { element } = await setup({
      ...loaded,
      items: [],
      nextCursor: null,
      error: 'Could not load swap history.',
    });
    expect(element.querySelector('[role="alert"]')?.textContent).toContain(
      'Could not load'
    );
    expect(element.textContent).not.toContain('No swaps yet');
    expect(element.textContent).not.toContain('previously loaded');
  });

  it('keeps rows visible and disables refresh while loading', async () => {
    const { fixture, element, history, state$ } = await setup(loaded);
    state$.next({ ...loaded, loading: true });
    fixture.detectChanges();
    expect(element.querySelector('tbody')?.textContent).toContain('NEAR');
    expect(element.querySelector('tbody')?.textContent).toContain('Processing');
    const refresh = element.querySelector<HTMLButtonElement>(
      '.swap-history__refresh'
    );
    expect(refresh?.disabled).toBeTrue();
    refresh?.click();
    expect(history.retry).not.toHaveBeenCalled();
  });

  it('renders distinct status labels and settled vs quoted amounts', async () => {
    const { element } = await setup({
      ...loaded,
      items: [
        {
          ...loaded.items[0],
          preparationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          status: 'SUCCESS',
          sourceSymbol: 'WETH.e',
          destinationSymbol: 'USDC.e',
          amountIn: '1000000000000000000',
          amountOut: '2000000',
          sourceDecimals: 18,
          destinationDecimals: 6,
          receipt: {
            amountIn: '1000000000000000000',
            amountOut: '1999999',
            transactions: [
              {
                hash: '0xabc',
                explorerUrl: 'https://etherscan.io/tx/0xabc',
              },
            ],
          },
        },
        {
          ...loaded.items[0],
          preparationId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          status: 'FAILED',
          amountIn: '1',
          amountOut: '1',
          sourceDecimals: 24,
          destinationDecimals: 6,
        },
        {
          ...loaded.items[0],
          preparationId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          status: 'INCOMPLETE_DEPOSIT',
          amountIn: '1',
          amountOut: '1',
          sourceDecimals: 24,
          destinationDecimals: 6,
        },
      ],
    });
    expect(element.textContent).toContain('Completed');
    expect(element.textContent).toContain('Failed');
    expect(element.textContent).toContain('Settled');
    expect(element.textContent).toContain('Quoted');
    expect(element.textContent).toContain('WETH.e');
    expect(element.textContent).toContain('1.999999');
    expect(element.textContent).toContain('<0.000001');
    expect(element.querySelector('.swap-history__view-all')).toBeNull();
  });

  it('keeps paid and received amounts in separate table columns', async () => {
    const { element } = await setup(loaded);
    const cells = element.querySelectorAll('tbody tr:first-child td');
    expect(cells.length).toBe(6);
    for (const index of [2, 3]) {
      expect(getComputedStyle(cells[index]).display).toBe('table-cell');
    }
  });

  it('shows the compact view-all link on the home panel', async () => {
    const { element } = await setup(loaded, true);
    expect(
      element.querySelector('.swap-history__title')?.textContent
    ).toContain('Recent activity');
    expect(
      element.querySelector('.swap-history__view-all')?.getAttribute('href')
    ).toBe('/transactions');
  });

  it('renders a dense mobile list row in compact mode', async () => {
    const { element } = await setup(loaded, true);
    const denseSwap = element.querySelector(
      '.swap-history__list--dense .swap-history__dense-swap'
    );
    expect(element.querySelector('.swap-history__list--dense')).toBeTruthy();
    expect(denseSwap?.textContent).toMatch(/USDC/);
    expect(denseSwap?.querySelector('.swap-history__amount-meta')).toBeNull();
    expect(denseSwap?.textContent).not.toContain('Settled');
    expect(denseSwap?.textContent).not.toContain('Quoted');
    expect(denseSwap?.textContent).not.toContain('Refunded');
  });

  it('renders a dense mobile list row on the full Transactions page', async () => {
    const { element } = await setup(loaded, false);
    expect(element.querySelector('.swap-history__list--dense')).toBeTruthy();
    expect(
      element.querySelector(
        '.swap-history__list--dense .swap-history__dense-swap .swap-history__amount-meta'
      )
    ).toBeNull();
    expect(
      element.querySelector('.swap-history__status-pill--chip')
    ).toBeTruthy();
  });

  it('shortens long dense amount strings for mobile rows', async () => {
    const { fixture } = await setup(loaded, true);
    expect(
      fixture.componentInstance.denseAmount('0.002130874410066736', 12)
    ).toBe('0.002130874…');
    expect(fixture.componentInstance.denseAmount('1.05449', 12)).toBe(
      '1.05449'
    );
  });

  it('puts Sent/Expected labels in the detail drawer for PROCESSING rows', async () => {
    const { element, fixture } = await setup(loaded, true);
    expect(fixture.componentInstance.paidLabel(loaded.items[0])).toBe('Sent');
    expect(fixture.componentInstance.receivedLabel(loaded.items[0])).toBe(
      'Expected'
    );
    element
      .querySelector<HTMLButtonElement>('.swap-history__card-btn')
      ?.click();
    fixture.detectChanges();
    const detail = document.body.querySelector('.swap-history-detail');
    expect(detail?.textContent).toMatch(/Paid[\s\S]*Sent/);
    expect(detail?.textContent).toMatch(/Received[\s\S]*Expected/);
    expect(detail?.textContent).not.toContain('Settled');
  });

  it('keeps Quoted labels while awaiting approval before any transfer', async () => {
    const item = {
      ...loaded.items[0],
      preparationId: 'awaiting-approval-reference',
      status: 'AWAITING_APPROVAL' as const,
    };
    const { fixture } = await setup({ ...loaded, items: [item] }, true);
    expect(fixture.componentInstance.paidLabel(item)).toBe('Quoted');
    expect(fixture.componentInstance.receivedLabel(item)).toBe('Quoted');
    expect(fixture.componentInstance.statusChip(item)).toBe('Quoted');
  });

  it('keeps Quoted labels while pending deposit before transfer evidence', async () => {
    const item = {
      ...loaded.items[0],
      preparationId: 'pending-deposit-reference',
      status: 'PENDING_DEPOSIT' as const,
    };
    const { fixture } = await setup({ ...loaded, items: [item] }, true);
    expect(fixture.componentInstance.paidLabel(item)).toBe('Quoted');
    expect(fixture.componentInstance.receivedLabel(item)).toBe('Quoted');
  });

  it('puts refunded amount in the detail drawer for refunded rows', async () => {
    const { element, fixture } = await setup(
      {
        ...loaded,
        items: [
          {
            ...loaded.items[0],
            preparationId: 'refunded-reference',
            status: 'REFUNDED',
            amountIn: '1000000000000000000000000',
            amountOut: '1000000',
            receipt: {
              amountIn: '1000000000000000000000000',
              refundedAmount: '250000000000000000000000',
              transactions: [],
            },
          },
        ],
      },
      true
    );
    element
      .querySelector<HTMLButtonElement>('.swap-history__card-btn')
      ?.click();
    fixture.detectChanges();
    const detail = document.body.querySelector('.swap-history-detail');
    const denseSwap = element.querySelector(
      '.swap-history__list--dense .swap-history__dense-swap'
    );
    expect(detail?.textContent).toMatch(/Refunded\s+0\.25/);
    expect(detail?.textContent).toMatch(/Paid[\s\S]*Settled/);
    expect(detail?.textContent).toMatch(/Received[\s\S]*Quoted/);
    expect(denseSwap?.textContent).not.toMatch(/Refunded/);
    expect(denseSwap?.textContent).not.toContain('0.25');
  });

  it('shows filters and export on the full history page', async () => {
    const { element } = await setup(loaded, false);
    expect(element.querySelector('.swap-history__filters')).toBeTruthy();
    expect(element.textContent).toContain('Export CSV');
    expect(element.textContent).toContain(
      'Filters and CSV export apply to the currently loaded page.'
    );
    expect(
      element.querySelector('.swap-history__title')?.textContent
    ).toContain('Exchange history');
    expect(
      element.querySelector('.swap-history__back')?.getAttribute('href')
    ).toBe('/');
  });

  it('pages through loaded rows before advancing the backend cursor', async () => {
    const items = Array.from({ length: 40 }, (_, index) => ({
      ...loaded.items[0],
      preparationId: `ref-${index}`,
      sourceSymbol: index < 25 ? 'NEAR' : 'ETH',
    }));
    const { fixture, element, history } = await setup(
      { ...loaded, items, nextCursor: 'older-page' },
      false
    );
    const component = fixture.componentInstance;
    component.rowsPerPage = 25;
    component.localPageIndex = 0;
    fixture.detectChanges();
    expect(component.visibleItems(items).map(item => item.preparationId)).toEqual(
      items.slice(0, 25).map(item => item.preparationId)
    );

    component.showOlder(items, 'older-page');
    fixture.detectChanges();
    expect(component.localPageIndex).toBe(1);
    expect(history.page).not.toHaveBeenCalled();
    expect(component.visibleItems(items).map(item => item.preparationId)).toEqual(
      items.slice(25, 40).map(item => item.preparationId)
    );
    expect(element.textContent).toContain('Older swaps');

    component.showOlder(items, 'older-page');
    expect(component.localPageIndex).toBe(0);
    expect(history.page).toHaveBeenCalledWith('older-page');
  });

  it('refreshes open drawer details from the latest matching row', async () => {
    const { fixture, element, state$ } = await setup(loaded, false);
    openDetail(element);
    fixture.detectChanges();
    expect(document.body.textContent).toContain('pending-reference');
    expect(document.body.textContent).toContain('Processing');

    state$.next({
      ...loaded,
      items: [
        {
          ...loaded.items[0],
          status: 'SUCCESS',
          receipt: {
            amountIn: '1000000000000000000000000',
            amountOut: '1000000',
            transactions: [],
          },
        },
      ],
    });
    fixture.detectChanges();
    expect(document.body.textContent).toContain('Completed');
    expect(document.body.textContent).toContain('pending-reference');

    state$.next({ ...loaded, items: [], nextCursor: null, signedIn: false });
    fixture.detectChanges();
    expect(fixture.componentInstance.detailOpen).toBeFalse();
    expect(fixture.componentInstance.selectedId).toBeNull();
  });
});
