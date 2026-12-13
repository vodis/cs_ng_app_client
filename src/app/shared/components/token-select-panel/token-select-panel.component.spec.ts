import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormsModule } from '@angular/forms';
import type { ExchangeToken } from '@shared/models/exchange-token.model';
import { TokenSelectPanelComponent } from './token-select-panel.component';

describe('TokenSelectPanelComponent', () => {
  const eth: ExchangeToken = {
    symbol: 'ETH',
    name: 'Ethereum',
    assetId: 'eth',
    color: '#627eea',
    blockchain: 'eth',
    sourceNetwork: 'eip155:1',
  };
  const nearEth = {
    ...eth,
    assetId: 'eth-near',
    blockchain: 'near',
    sourceNetwork: 'near:mainnet',
    contractAddress: 'eth.near',
  };
  let component: TokenSelectPanelComponent;
  let fixture: ComponentFixture<TokenSelectPanelComponent>;
  let element: HTMLElement;
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [FormsModule],
      declarations: [TokenSelectPanelComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
    });
    fixture = TestBed.createComponent(TokenSelectPanelComponent);
    component = fixture.componentInstance;
    element = fixture.nativeElement;
    component.tokens = [eth, nearEth];
    fixture.detectChanges();
  });
  const buttons = () =>
    element.querySelectorAll<HTMLButtonElement>('.token-select-panel__item');
  it('groups variants and emits only after selecting an exact network asset', () => {
    const emit = spyOn(component.tokenSelected, 'emit');
    expect(buttons().length).toBe(1);
    buttons()[0].click();
    fixture.detectChanges();
    expect(emit).not.toHaveBeenCalled();
    expect(buttons().length).toBe(2);
    expect(buttons()[1].textContent).toContain('NEAR');
    expect(buttons()[1].textContent).not.toContain('ETH_NEAR');
    expect(
      element.querySelector('.token-select-panel__contract')?.textContent
    ).toContain('eth.near');
    buttons()[1].click();
    expect(emit).toHaveBeenCalledOnceWith(nearEth);
  });
  it('requires the network step even for one variant', () => {
    component.tokens = [eth];
    fixture.detectChanges();
    const emit = spyOn(component.tokenSelected, 'emit');
    buttons()[0].click();
    fixture.detectChanges();
    expect(emit).not.toHaveBeenCalled();
    expect(element.textContent).toContain('Choose network');
    expect(element.textContent).toContain('Ethereum');
    buttons()[0].click();
    expect(emit).toHaveBeenCalledOnceWith(eth);
  });
  it('searches contracts without hiding sibling networks in step two', () => {
    component.filterQuery = 'eth.near';
    fixture.detectChanges();
    expect(buttons().length).toBe(1);
    buttons()[0].click();
    fixture.detectChanges();
    expect(buttons().length).toBe(2);
    component.back();
    fixture.detectChanges();
    expect(component.filterQuery).toBe('eth.near');
    expect(buttons().length).toBe(1);
  });
  it('keeps wrapped and native token groups separate and excludes exact IDs', () => {
    component.tokens = [
      eth,
      nearEth,
      { ...eth, symbol: 'WETH', assetId: 'weth' },
    ];
    component.excludedAssetId = 'eth';
    fixture.detectChanges();
    expect(component.groups.map(group => group.symbol)).toEqual([
      'ETH',
      'WETH',
    ]);
    buttons()[0].click();
    fixture.detectChanges();
    expect(buttons().length).toBe(1);
    expect(buttons()[0].textContent).toContain('NEAR');
    expect(buttons()[0].textContent).not.toContain('ETH_NEAR');
  });
  it('scopes incomplete totals and emits the explicitly chosen funding wallet', () => {
    const usdc = { ...nearEth, assetId: 'usdc.near', symbol: 'USDC' };
    const wallet = {
      id: 'wallet',
      providerWalletId: 'provider',
      address: 'alice.near',
      chainType: 'near',
      walletType: 'external',
      isPrimary: false,
    };
    const balance = {
      walletId: wallet.id,
      walletAddress: wallet.address,
      chainType: 'near',
      network: 'near:mainnet',
      assetId: nearEth.assetId,
      symbol: 'ETH',
      decimals: 18,
      balanceRaw: '1000000000000000000',
      source: 'rpc',
      fetchedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60000).toISOString(),
      stale: false,
    };
    component.tokens = [eth, nearEth, usdc];
    component.showWalletTokens = true;
    component.fundingSelection = true;
    component.balancesIncomplete = true;
    component.holdings = [
      { token: nearEth, wallet, network: balance.network, balance },
      { token: usdc, wallet, network: balance.network },
    ];
    fixture.detectChanges();
    expect(buttons()[0].textContent).toContain('1');
    expect(buttons()[0].textContent).not.toContain('Incomplete / last known');
    expect(buttons()[1].textContent).toContain('Incomplete');
    expect(buttons()[1].textContent).not.toContain('INCOMPLETE / LAST KNOWN');
    buttons()[0].click();
    fixture.detectChanges();
    expect(element.textContent).toContain('No compatible linked wallet');
    const emit = spyOn(component.fundingSelected, 'emit');
    buttons()[0].click();
    expect(emit).toHaveBeenCalledOnceWith(component.holdings[0]);
    component.selectionBusy = true;
    fixture.detectChanges();
    expect(buttons()[0].disabled).toBeTrue();
  });
  it('keeps balance-only holdings visible but blocks funding clicks and direct events', () => {
    const token = {
      ...eth,
      sourceNetwork: undefined,
      balanceNetwork: 'oneclick:hypercore',
      blockchain: 'hypercore',
    };
    const wallet = {
      id: 'evm',
      providerWalletId: 'evm',
      address: '0x' + '1'.repeat(40),
      chainType: 'ethereum',
      walletType: 'external',
      isPrimary: true,
    };
    const holding = {
      token,
      wallet,
      network: 'oneclick:hypercore',
      balance: {
        walletId: wallet.id,
        walletAddress: wallet.address,
        chainType: wallet.chainType,
        network: 'oneclick:hypercore',
        assetId: token.assetId,
        symbol: 'ETH',
        decimals: 18,
        balanceRaw: '1000000000000000000',
        source: 'public_chain_api',
        fetchedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        stale: false,
      },
    };
    component.tokens = [token];
    component.holdings = [holding];
    component.showWalletTokens = true;
    component.fundingSelection = true;
    component.groupSymbol = token.symbol;
    fixture.detectChanges();
    const emit = spyOn(component.fundingSelected, 'emit');
    expect(buttons()[0].disabled).toBeTrue();
    expect(buttons()[0].textContent).toContain('Balance only');
    expect(buttons()[0].textContent).toContain('1');
    buttons()[0].click();
    component.chooseHolding(holding);
    expect(emit).not.toHaveBeenCalled();
    component.holdings = [];
    fixture.detectChanges();
    expect(element.textContent).toContain(
      'Swap funding is unavailable on this network.'
    );
    component.fundingSelection = false;
    fixture.detectChanges();
    const select = spyOn(component.tokenSelected, 'emit');
    expect(buttons()[0].disabled).toBeFalse();
    buttons()[0].click();
    expect(select).toHaveBeenCalledOnceWith(token);
  });
  it('displays retryable balance and selection errors', () => {
    component.showWalletTokens = true;
    component.balancesIncomplete = true;
    component.selectionError = 'Could not switch the active wallet.';
    fixture.detectChanges();
    expect(element.textContent).toContain('Totals may be incomplete');
    expect(element.querySelector('[role="alert"]')?.textContent).toContain(
      'Could not switch'
    );
    const retry = spyOn(component.retryRequested, 'emit');
    Array.from(element.querySelectorAll('button'))
      .find(button => button.textContent?.trim() === 'Refresh')
      ?.click();
    expect(retry).toHaveBeenCalled();
  });

  it('shows asset header and human network names without internal ids', () => {
    buttons()[0].click();
    fixture.detectChanges();
    expect(element.textContent).toContain('Choose network');
    expect(element.textContent).toContain('Ethereum');
    expect(element.textContent).toContain('NEAR');
    expect(element.textContent).not.toContain('ETH_NEAR');
    expect(element.textContent).not.toContain('ETH_Ethereum');
    expect(
      element.querySelector('.token-select-panel__asset')?.textContent
    ).toContain('ETH');
  });

  it('resolves chain marks from the network map without reusing the asset icon', () => {
    const adiIcon = 'https://cdn.example/adi.png';
    const adi: ExchangeToken = {
      symbol: 'ADI',
      displaySymbol: 'ADI',
      name: 'ADI',
      assetId: 'adi',
      color: '#3366ff',
      blockchain: 'adi',
      sourceNetwork: 'eip155:36900',
      icon: adiIcon,
    };
    const adiOnEth: ExchangeToken = {
      ...adi,
      assetId: 'adi-eth',
      blockchain: 'eth',
      sourceNetwork: 'eip155:1',
    };
    const unknownEvm: ExchangeToken = {
      ...adi,
      assetId: 'adi-sepolia',
      blockchain: 'eip155:11155111',
      sourceNetwork: 'eip155:11155111',
    };
    component.tokens = [adi, adiOnEth, unknownEvm];
    fixture.detectChanges();
    buttons()[0].click();
    fixture.detectChanges();
    expect(component.networkIcon(adi)).toContain('38185.png');
    expect(component.networkIcon(adi)).not.toBe(adiIcon);
    expect(component.networkIcon(adiOnEth)).toContain('1027.png');
    expect(component.networkIcon(unknownEvm)).toBe('');
    expect(component.networkInitial(unknownEvm)).toBeTruthy();
  });

  it('keeps destination network rows available while wallet balances load', () => {
    component.showWalletTokens = true;
    component.fundingSelection = false;
    component.walletTokensLoading = true;
    fixture.detectChanges();
    buttons()[0].click();
    fixture.detectChanges();
    expect(element.textContent).toContain('Choose network');
    expect(element.querySelectorAll('.token-select-panel__item').length).toBe(
      2
    );
    expect(element.querySelectorAll('.token-select-panel__skeleton').length).toBe(
      0
    );
    expect(
      element.querySelectorAll('.token-select-panel__balance-loading').length
    ).toBe(2);
    expect(element.textContent).toContain('Ethereum');
    expect(element.textContent).toContain('NEAR');
  });

  it('renders destination selection, copy, and explorer as siblings', () => {
    fixture.detectChanges();
    buttons()[0].click();
    fixture.detectChanges();
    const row = Array.from(
      element.querySelectorAll('.token-select-panel__network-row')
    ).find(node =>
      node.querySelector('button[aria-label="Copy contract address"]')
    ) as HTMLElement;
    expect(row).toBeTruthy();
    const selectBtn = row.querySelector(
      '.token-select-panel__item--network'
    ) as HTMLButtonElement;
    const copyBtn = row.querySelector(
      'button[aria-label="Copy contract address"]'
    ) as HTMLButtonElement;
    const explorer = row.querySelector(
      'a[aria-label="Open in explorer"]'
    ) as HTMLAnchorElement | null;
    expect(selectBtn).toBeTruthy();
    expect(copyBtn).toBeTruthy();
    expect(selectBtn.contains(copyBtn)).toBeFalse();
    if (explorer) {
      expect(selectBtn.contains(explorer)).toBeFalse();
    }
  });

  it('resets the network step on close and reports empty search/loading/error states', () => {
    component.openGroup(component.groups[0]);
    const close = spyOn(component.closeRequested, 'emit');
    component.handleClose();
    expect(close).toHaveBeenCalled();
    expect(component.selectedGroup).toBeUndefined();
    component.filterQuery = 'missing';
    fixture.detectChanges();
    expect(element.textContent).toContain('No matching tokens.');
    component.loading = true;
    fixture.detectChanges();
    expect(element.textContent).toContain('Loading assets...');
    component.loading = false;
    component.loadError = 'Catalog unavailable';
    fixture.detectChanges();
    expect(element.textContent).toContain('Catalog unavailable');
  });
});
