import {
  Component,
  EventEmitter,
  Input,
  OnChanges,
  Output,
  SimpleChanges,
  ElementRef,
  ViewChild,
} from '@angular/core';
import { ExchangeToken } from '@shared/models/exchange-token.model';
import {
  resolveExchangeTokenIconUrl,
  tokenAvatarFallback,
  tokenAvatarLabel,
} from '@shared/utils/token-avatar.utils';
import { explorerUrlForToken } from '@shared/utils/token-explorer.utils';
import { networkIconUrl } from '@shared/utils/network-icon.utils';
import {
  filterTokensByQuery,
  resolveTokenSelectPanelViewModel,
  TokenSelectPanelViewModel,
} from './token-select-panel.utils';
import {
  groupTokens,
  summarizeHoldings,
  type TokenGroup,
} from './token-groups.utils';
import {
  type LinkedTokenHolding,
  walletSupportsNetwork,
} from '@domains/wallet/application/linked-wallet-balances.facade';
import { networkLabel } from '@shared/utils/network.utils';

@Component({
  selector: 'app-token-select-panel',
  standalone: false,
  templateUrl: './token-select-panel.component.html',
})
export class TokenSelectPanelComponent implements OnChanges {
  @Input() title = 'Select token';
  @Input() tokens: ExchangeToken[] = [];
  @Input() loading = false;
  @Input() loadError = '';
  @Input() selectedAssetId = '';
  @Input() excludedAssetId = '';
  @Input() showWalletTokens = false;
  @Input() walletTokensLoading = false;
  @Input() isOpen = false;

  @Input() holdings: LinkedTokenHolding[] = [];
  @Input() fundingSelection = false;
  @Input() selectionBusy = false;
  @Input() selectionError = '';
  @Input() balanceErrorMessage?: string;
  @Input() balancesIncomplete = false;
  @Output() fundingSelected = new EventEmitter<LinkedTokenHolding>();
  @Output() retryRequested = new EventEmitter<void>();
  @ViewChild('stepTitle') private stepTitle?: ElementRef<HTMLElement>;
  public groupSymbol: string | null = null;
  public copyFeedback: string | null = null;
  private copyFeedbackTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly failedNetworkIcons = new Set<string>();

  @Output() tokenSelected = new EventEmitter<ExchangeToken>();
  @Output() closeRequested = new EventEmitter<void>();

  public filterQuery = '';

  public get availableTokens(): ExchangeToken[] {
    return this.tokens.filter(token => token.assetId !== this.excludedAssetId);
  }

  public get filteredTokens(): ExchangeToken[] {
    return filterTokensByQuery(this.availableTokens, this.filterQuery);
  }

  public get viewModel(): TokenSelectPanelViewModel {
    return resolveTokenSelectPanelViewModel({
      loading: this.loading,
      loadError: this.loadError,
      availableTokenCount: this.availableTokens.length,
    });
  }

  public get groups(): TokenGroup[] {
    const matching = new Set(this.filteredTokens.map(token => token.assetId));
    return groupTokens(this.availableTokens).filter(group =>
      group.tokens.some(token => matching.has(token.assetId))
    );
  }

  public get selectedGroup(): TokenGroup | undefined {
    return groupTokens(this.availableTokens).find(
      group => group.symbol === this.groupSymbol
    );
  }

  /** Networks for the open asset, balances first when wallet tokens are shown. */
  public networkTokens(group: TokenGroup): ExchangeToken[] {
    const tokens = [...group.tokens];
    if (!this.showWalletTokens) {
      return tokens;
    }
    return tokens.sort((left, right) => {
      const leftRank = this.balanceSortRank(left);
      const rightRank = this.balanceSortRank(right);
      if (leftRank !== rightRank) {
        return rightRank - leftRank;
      }
      return this.networkName(left).localeCompare(this.networkName(right));
    });
  }

  public holdingsFor(tokens: ExchangeToken[]): LinkedTokenHolding[] {
    const ids = new Set(tokens.map(token => token.assetId));
    return this.holdings.filter(holding => ids.has(holding.token.assetId));
  }

  public balanceSummary(tokens: ExchangeToken[]) {
    return summarizeHoldings(this.holdingsFor(tokens));
  }

  public holdingSummary(holding: LinkedTokenHolding) {
    return summarizeHoldings([holding]);
  }

  public fiatLabel(token: ExchangeToken, amountLabel: string): string {
    const price = Number(token.priceUsd);
    if (!Number.isFinite(price) || price <= 0) {
      return '';
    }
    const amount = Number(amountLabel.replace(/,/g, ''));
    if (!Number.isFinite(amount)) {
      return '';
    }
    const fiat = amount * price;
    if (fiat > 0 && fiat < 0.01) {
      return '<$0.01';
    }
    return fiat.toLocaleString('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 2,
      minimumFractionDigits: 2,
    });
  }

  public groupSelected(group: TokenGroup): boolean {
    return group.tokens.some(token => token.assetId === this.selectedAssetId);
  }

  public openGroup(group: TokenGroup): void {
    this.groupSymbol = group.symbol;
    setTimeout(() => this.stepTitle?.nativeElement.focus());
  }

  public back(): void {
    this.groupSymbol = null;
    setTimeout(() => this.stepTitle?.nativeElement.focus());
  }

  public canSelectFundingHolding(holding: LinkedTokenHolding): boolean {
    return walletSupportsNetwork(holding.wallet, holding.network);
  }

  public chooseHolding(holding: LinkedTokenHolding): void {
    if (!this.selectionBusy && this.canSelectFundingHolding(holding))
      this.fundingSelected.emit(holding);
  }

  public ngOnChanges(changes: SimpleChanges): void {
    if (changes['isOpen']?.currentValue === true) {
      this.filterQuery = '';
      this.groupSymbol = null;
    }
    if (this.groupSymbol && !this.selectedGroup) this.groupSymbol = null;
  }

  public handleSelect(token: ExchangeToken): void {
    if (this.selectionBusy) return;
    this.filterQuery = '';
    this.tokenSelected.emit(token);
  }

  public networkName(token: ExchangeToken): string {
    return networkLabel(token.blockchain);
  }

  /** @deprecated Prefer networkName for network rows; kept for callers expecting a label. */
  public tokenNetworkLabel(token: ExchangeToken): string {
    return this.networkName(token);
  }

  public assetSymbol(token: ExchangeToken): string {
    return (token.displaySymbol || token.symbol).trim();
  }

  public assetName(token: ExchangeToken): string {
    const name = token.name?.trim();
    if (name) {
      return name;
    }
    return this.assetSymbol(token);
  }

  public contractLabel(token: ExchangeToken): string {
    const raw = (token.contractAddress || '').trim();
    if (!raw) {
      return '';
    }
    return this.truncateAddress(raw);
  }

  public truncateAddress(address: string): string {
    const value = address.trim();
    if (value.length <= 16) {
      return value;
    }
    if (value.startsWith('0x') && value.length >= 12) {
      return `${value.slice(0, 6)}…${value.slice(-4)}`;
    }
    return `${value.slice(0, 10)}…${value.slice(-8)}`;
  }

  public explorerUrl(token: ExchangeToken): string | null {
    return explorerUrlForToken(token);
  }

  public async copyContract(token: ExchangeToken, event: Event): Promise<void> {
    event.stopPropagation();
    event.preventDefault();
    const raw = (token.contractAddress || '').trim();
    if (!raw) {
      return;
    }
    try {
      await navigator.clipboard.writeText(raw);
      this.showCopyFeedback('Copied');
    } catch {
      this.showCopyFeedback('Copy failed');
    }
  }

  public handleClose(): void {
    this.filterQuery = '';
    this.groupSymbol = null;
    this.closeRequested.emit();
  }

  public resolveTokenIcon(token: ExchangeToken): string {
    return resolveExchangeTokenIconUrl(token);
  }

  public avatarFallback(token: ExchangeToken): string {
    return tokenAvatarFallback(tokenAvatarLabel(token));
  }

  public networkInitial(token: ExchangeToken): string {
    const label = this.networkName(token).trim();
    return (label[0] ?? '?').toUpperCase();
  }

  public networkIcon(token: ExchangeToken): string {
    const chain = String(token.blockchain || '')
      .trim()
      .toLowerCase();
    const symbol = this.assetSymbol(token).toLowerCase();
    const brandMatch =
      !!chain &&
      !!symbol &&
      (chain === symbol || chain === token.symbol.toLowerCase());

    // Brand L1s (ADI): reuse the asset mark already shown in the header.
    if (brandMatch) {
      const assetIcon = this.resolveTokenIcon(token);
      if (assetIcon && !this.failedNetworkIcons.has(assetIcon)) {
        return assetIcon;
      }
    }

    const fromChain = networkIconUrl(token.blockchain);
    if (fromChain && !this.failedNetworkIcons.has(fromChain)) {
      return fromChain;
    }

    const fromSource = networkIconUrl(
      token.sourceNetwork || token.balanceNetwork
    );
    if (fromSource && !this.failedNetworkIcons.has(fromSource)) {
      return fromSource;
    }

    return '';
  }

  public onNetworkIconError(event: Event): void {
    const img = event.target;
    if (!(img instanceof HTMLImageElement)) {
      return;
    }
    const src = img.getAttribute('src')?.trim();
    if (!src) {
      return;
    }
    this.failedNetworkIcons.add(src);
  }

  public rowAriaLabel(token: ExchangeToken): string {
    const summary = this.balanceSummary([token]);
    const parts = [
      this.assetSymbol(token),
      `on ${this.networkName(token)}`,
      summary.label,
    ];
    if (summary.incomplete) {
      parts.push('balance incomplete');
    }
    if (token.assetId === this.selectedAssetId) {
      parts.push('selected');
    }
    return parts.join(', ');
  }

  public holdingAriaLabel(holding: LinkedTokenHolding): string {
    const summary = this.holdingSummary(holding);
    const parts = [
      this.assetSymbol(holding.token),
      `on ${this.networkName(holding.token)}`,
      holding.wallet.address,
      summary.label,
    ];
    if (summary.incomplete) {
      parts.push('balance incomplete');
    }
    if (!this.canSelectFundingHolding(holding)) {
      parts.push('balance only');
    } else if (holding.wallet.isPrimary) {
      parts.push('active wallet');
    } else {
      parts.push('use as active wallet');
    }
    return parts.join(', ');
  }

  private balanceSortRank(token: ExchangeToken): number {
    const summary = this.balanceSummary([token]);
    if (summary.label === 'Balance unavailable') {
      return 0;
    }
    const amount = Number(summary.label.replace(/,/g, ''));
    return Number.isFinite(amount) ? amount : 0;
  }

  private showCopyFeedback(message: string): void {
    this.copyFeedback = message;
    if (this.copyFeedbackTimer != null) {
      clearTimeout(this.copyFeedbackTimer);
    }
    this.copyFeedbackTimer = setTimeout(() => {
      this.copyFeedback = null;
      this.copyFeedbackTimer = undefined;
    }, 1400);
  }
}
