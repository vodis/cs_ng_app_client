import type { WalletBalance } from '@shared/services/wallet-balances.service';
import {
  AfterViewInit,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  OnInit,
  ViewChild,
} from '@angular/core';
import { CountUp } from 'countup.js';
import { Subscription } from 'rxjs';
import {
  inactiveAuthEmptyHint,
  inactiveAuthEmptyTitle,
} from '@core/auth/auth-presence';
import type { AuthSession, BackendWallet } from '@core/auth/auth-session.types';
import { LastConnectedWallet } from '@domains/wallet/models/wallet.models';
import type {
  PortfolioPosition,
  PortfolioSnapshot,
} from '../../portfolio/portfolio.models';
import {
  ACTIVITY_MONTH_WEEKDAY_LABELS,
  activityMonthBounds,
  activityYearMonthFromIso,
  buildActivityHeatmapForMonth,
  clampActivityYearMonth,
  compareActivityYearMonth,
  formatActivityDayDetail,
  formatActivityDayTooltip,
  formatActivityMonthName,
  formatActivityMonthTitle,
  shiftActivityYearMonth,
  type ActivityHeatmapDay,
  type ActivityHeatmapWeek,
  type ActivityYearMonth,
} from '@shared/utils/activity-heatmap.utils';
import { EXCHANGE_TOKEN_ICON_URLS } from '@shared/utils/token-avatar.utils';
import { isNearWalletAddress } from '@shared/utils/network.utils';
import {
  MockProfileActivitySource,
  ProfileActivitySource,
  type ProfileActivitySnapshot,
} from './profile-activity.source';
import {
  balanceQuantityFullLabel,
  balanceTokenAvatarFallback,
  balanceTokenIconUrl,
  balanceUsdTone,
  compareWalletBalancesByUsd,
  formatBalanceUsdDisplay,
  formatTokenBalanceDisplay,
  isZeroWalletBalance,
} from './profile-balance-display.utils';
import {
  ProfileFacade,
  type ProfileOnboardingStep,
  type ProfileOnboardingViewModel,
} from './profile.facade';

const CHAIN_ICON_URLS: Record<string, string> = {
  ethereum: EXCHANGE_TOKEN_ICON_URLS['ETH'],
  near: EXCHANGE_TOKEN_ICON_URLS['NEAR'],
  ton: 'https://s2.coinmarketcap.com/static/img/coins/128x128/11419.png',
};

type WalletPrimaryStatusView = {
  label: string;
  active: string;
  detail: string;
  detailTone: 'success' | 'neutral';
};

const REQUIRED_SWAP_COUNT = 5;
const ZERO_USD_LABEL = '$0.00';

function formatUsdAmount(value: number): string {
  return value.toFixed(2);
}

function formatUsdCurrency(value: number): string {
  if (!Number.isFinite(value)) {
    return ZERO_USD_LABEL;
  }
  return value.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
  });
}

@Component({
  selector: 'app-profile',
  standalone: false,
  templateUrl: './profile.component.html',
  styleUrls: ['./profile.component.scss'],
  providers: [
    { provide: ProfileActivitySource, useClass: MockProfileActivitySource },
  ],
})
export class ProfileComponent implements OnInit, AfterViewInit, OnDestroy {
  @ViewChild('usdBalanceValue')
  private usdBalanceValue?: ElementRef<HTMLElement>;

  public session: AuthSession | null = null;
  public walletMessage = '';
  public passkeyMessage = '';
  public error = '';
  public busyWalletId = '';
  public passkeyLoading = false;
  public balances: WalletBalance[] = [];
  public balancesLoading = false;
  public balanceStateMessage = 'Connect the active wallet to load balances.';
  public showZeroBalances = false;
  public portfolio: PortfolioSnapshot | null = null;
  public portfolioStatus: 'idle' | 'loading' | 'ready' | 'error' = 'idle';
  public activeWalletId?: string;
  public activeAccount: string | null = null;
  public activeNetwork?: string;
  public walletRestoring = false;
  public walletConnecting = false;
  public connectedAccount: string | null = null;
  public connectedChainId: number | null = null;
  public lastConnectedWallet: LastConnectedWallet | null = null;
  public walletActionBusy = false;
  public onboardingDetailsOpen = false;
  public walletLoading = false;
  public copiedWalletId = '';
  private addFundsTrigger: HTMLElement | null = null;

  public readonly requiredSwapCount = REQUIRED_SWAP_COUNT;
  public readonly monthWeekdayLabels = ACTIVITY_MONTH_WEEKDAY_LABELS;
  /** How many years the desktop vertical carousel shows at once. */
  public readonly heatmapYearWindowSize = 3;
  public activity: ProfileActivitySnapshot;
  public activityMonth: ActivityYearMonth;
  public monthWeeks: readonly ActivityHeatmapWeek[] = [];
  public selectedActivityDay: ActivityHeatmapDay | null = null;
  public activityYearMenuOpen = false;
  public onboarding: ProfileOnboardingViewModel;
  /** Newest-first index of the first visible year in the carousel. */
  public heatmapYearWindowStart = 0;

  private subscription?: Subscription;
  private copiedWalletClearTimer: ReturnType<typeof setTimeout> | null = null;
  private portfolioRequestId = 0;
  private portfolioCacheKeyLoaded: string | null = null;
  private portfolioInFlightKey: string | null = null;
  private displayedBalanceValue = 0;
  private pendingBalanceAnimation: number | null = null;
  private balanceCountUp: CountUp | null = null;

  constructor(
    public readonly profile: ProfileFacade,
    private readonly activitySource: ProfileActivitySource
  ) {
    this.activity = this.activitySource.snapshot();
    this.activityMonth = activityYearMonthFromIso(this.activity.latestIsoDate);
    this.refreshMonthHeatmap();
    this.onboarding = this.buildOnboardingViewModel();
  }

  public inactiveProfileTitle(): string {
    return inactiveAuthEmptyTitle(this.profile.presence, 'profile');
  }

  public inactiveProfileHint(): string {
    return inactiveAuthEmptyHint(this.profile.presence);
  }

  public signIn(): void {
    void this.profile.requestSignIn();
  }

  public ngOnInit(): void {
    this.profile.revalidateBalances();
    this.subscription = new Subscription();
    this.subscription.add(
      this.profile.activeWallet$.subscribe(state => {
        const identityChanged =
          this.activeWalletId !== state.wallet?.id ||
          this.activeNetwork !== state.network ||
          this.session?.user.id !== state.session?.user.id;
        if (identityChanged) this.resetPortfolioDisplay();
        this.activeWalletId = state.wallet?.id;
        this.activeAccount = state.wallet?.address ?? null;
        this.activeNetwork = state.network;
        this.walletRestoring = state.restoring === true;
        this.walletConnecting = state.connecting === true;
        const session = state.session ?? null;
        const account = state.connected ? state.snapshot : undefined;
        this.connectedAccount = account?.account ?? null;
        this.connectedChainId = account?.chainId ?? null;
        this.session = session;
        if (session && this.activeAccount && this.activeNetwork) {
          void this.ensurePortfolioLoaded();
        } else {
          this.balances = [];
          this.resetPortfolioDisplay();
        }
        this.refreshOnboarding();
      })
    );
    this.subscription.add(
      this.profile.lastConnected$.subscribe(wallet => {
        this.lastConnectedWallet = wallet ?? null;
        this.refreshOnboarding();
      })
    );
    this.subscription.add(
      this.profile.balances$.subscribe(state => {
        if (state.status === 'ready' || state.status === 'partial')
          void this.ensurePortfolioLoaded(true);
        this.balances = state.rows;
        this.balancesLoading = state.status === 'loading';
        this.balanceStateMessage =
          state.errorMessage ??
          (state.status === 'idle'
            ? this.activeAccount
              ? 'Select a wallet network to load balances.'
              : 'Select an active wallet to load balances.'
            : state.status === 'ready' && state.rows.length === 0
              ? 'No balances found for this wallet.'
              : '');
      })
    );
    this.subscription.add(
      this.profile.swapSettled$.subscribe(() => {
        void this.ensurePortfolioLoaded(true);
      })
    );
  }

  public ngAfterViewInit(): void {
    if (this.pendingBalanceAnimation != null) {
      this.animateBalanceTo(this.pendingBalanceAnimation);
      this.pendingBalanceAnimation = null;
    } else if (this.usdBalanceValue) {
      this.usdBalanceValue.nativeElement.textContent = this.usdBalanceLabel();
    }
  }

  public ngOnDestroy(): void {
    this.portfolioRequestId += 1;
    this.cancelBalanceAnimation();
    this.clearCopiedWalletFeedback();
    this.subscription?.unsubscribe();
  }

  public shortAddress(address: string): string {
    const parts = this.addressDisplayParts(address);
    if (!parts) {
      return address;
    }
    return `${parts.prefix}...${parts.suffix}`;
  }

  /**
   * Split a long address so the UI can keep the suffix visible when the row
   * is squeezed beside Make active / Remove. Short values stay intact.
   */
  public addressDisplayParts(
    address: string
  ): { prefix: string; suffix: string } | null {
    if (address.length <= 12) {
      return null;
    }
    return {
      prefix: address.slice(0, 6),
      suffix: address.slice(-4),
    };
  }

  public walletMeta(wallet: BackendWallet): string {
    const chain = this.capitalizeLabel(wallet.chainType);
    const kind = this.isEmbeddedWallet(wallet) ? 'Embedded' : 'External';
    return [chain, kind].filter(Boolean).join(' • ');
  }

  public walletListMeta(wallet: BackendWallet): string {
    const parts = [this.walletMeta(wallet)];
    if (this.isEmbeddedWallet(wallet) && !wallet.isPrimary) {
      parts.push('Linked');
    }
    return parts.filter(Boolean).join(' • ');
  }

  public walletPrimaryStatus(
    wallet: BackendWallet
  ): WalletPrimaryStatusView | null {
    if (!wallet.isPrimary) {
      return null;
    }
    if (this.activeWalletId === wallet.id && this.isLiveConnected()) {
      if (this.walletConnecting) {
        return {
          label: 'Active · Connecting',
          active: 'Active',
          detail: 'Connecting',
          detailTone: 'neutral',
        };
      }
      return {
        label: 'Active · Connected',
        active: 'Active',
        detail: 'Connected',
        detailTone: 'success',
      };
    }
    if (this.walletRestoring) {
      return {
        label: 'Active · Restoring',
        active: 'Active',
        detail: 'Restoring',
        detailTone: 'neutral',
      };
    }
    return {
      label: 'Active · Disconnected',
      active: 'Active',
      detail: 'Disconnected',
      detailTone: 'neutral',
    };
  }

  public walletPrimaryStatusLabel(wallet: BackendWallet): string {
    return this.walletPrimaryStatus(wallet)?.label ?? '';
  }

  public walletConnectionIcon(status: WalletPrimaryStatusView): string {
    return status.detailTone === 'success' ? 'link' : 'link_off';
  }

  public lastConnectedMeta(wallet: LastConnectedWallet): string {
    const chain = this.capitalizeLabel(this.lastConnectedChainType(wallet));
    const kind = this.isEmbeddedWallet(wallet) ? 'Embedded' : 'External';
    return [chain, kind].filter(Boolean).join(' • ');
  }

  public walletChainIcon(chainType: string | null | undefined): string {
    return CHAIN_ICON_URLS[String(chainType || '').toLowerCase()] ?? '';
  }

  public lastConnectedChainIcon(wallet: LastConnectedWallet): string {
    return this.walletChainIcon(this.lastConnectedChainType(wallet));
  }

  public visibleBalances(): WalletBalance[] {
    const rows = this.showZeroBalances
      ? [...this.balances]
      : this.balances.filter(balance => !isZeroWalletBalance(balance));
    return rows.sort((left, right) =>
      compareWalletBalancesByUsd(left, right, balance =>
        this.balanceUsdValue(balance)
      )
    );
  }

  public hasHiddenZeroBalances(): boolean {
    return (
      !this.showZeroBalances &&
      this.balances.some(balance => isZeroWalletBalance(balance))
    );
  }

  public toggleShowZeroBalances(): void {
    this.showZeroBalances = !this.showZeroBalances;
  }

  public balanceAmount(balance: WalletBalance): string {
    return formatTokenBalanceDisplay(balance);
  }

  public balanceAmountTitle(balance: WalletBalance): string {
    return balanceQuantityFullLabel(balance);
  }

  public balanceUsdLabel(balance: WalletBalance): string {
    return formatBalanceUsdDisplay(this.balanceUsdValue(balance), {
      isZeroBalance: isZeroWalletBalance(balance),
      portfolioLoading: this.portfolioStatus === 'loading',
    });
  }

  public balanceUsdTone(
    balance: WalletBalance
  ): 'priced' | 'unavailable' | 'zero' {
    return balanceUsdTone(
      this.balanceUsdValue(balance),
      isZeroWalletBalance(balance)
    );
  }

  public balanceIconUrl(balance: WalletBalance): string {
    return balanceTokenIconUrl(balance.symbol);
  }

  public balanceIconFallback(balance: WalletBalance): string {
    return balanceTokenAvatarFallback(balance.symbol);
  }

  public balancesEmptyCopy(): string {
    if (this.balancesLoading) {
      return 'Loading balances...';
    }
    if (this.balanceStateMessage) {
      return this.balanceStateMessage;
    }
    if (this.balances.length === 0) {
      return 'No balances found for this wallet.';
    }
    if (this.visibleBalances().length === 0 && this.hasHiddenZeroBalances()) {
      return 'No non-zero balances. Turn on Show zero balances to see the rest.';
    }
    return '';
  }

  public canEnablePasskey(): boolean {
    return this.profile.passkeyLinkEnabled;
  }

  public isPasskeyLinked(): boolean {
    return this.session?.user.passkeyEnabled === true;
  }

  public isPasskeyLoginAvailable(): boolean {
    return this.profile.passkeyLoginEnabled;
  }

  public async enablePasskey(): Promise<void> {
    this.error = '';
    this.passkeyMessage = '';
    this.passkeyLoading = true;
    try {
      await this.profile.enablePasskey();
      this.passkeyMessage = 'Passkey authentication enabled';
    } catch (error) {
      this.error =
        error instanceof Error ? error.message : 'Passkey enablement failed';
    } finally {
      this.passkeyLoading = false;
    }
  }

  public hasLinkedWallets(): boolean {
    return (this.session?.wallets.length ?? 0) > 0;
  }

  public showWalletSetupActions(): boolean {
    return !this.hasLinkedWallets();
  }

  public completedSwapCount(): number {
    return this.activity.completedSwapCount;
  }

  public isWalletStepDone(): boolean {
    return (
      this.onboarding.steps.find(step => step.id === 'wallet')?.done ?? false
    );
  }

  public isSecurityStepDone(): boolean {
    return (
      this.onboarding.steps.find(step => step.id === 'security')?.done ?? false
    );
  }

  public isSwapsStepDone(): boolean {
    return (
      this.onboarding.steps.find(step => step.id === 'swaps')?.done ?? false
    );
  }

  public onboardingSteps(): ProfileOnboardingStep[] {
    return this.onboarding.steps;
  }

  public onboardingRemainingCount(): number {
    return this.onboarding.remainingCount;
  }

  public onboardingProgressPercent(): number {
    return this.onboarding.progressPercent;
  }

  public nextOnboardingStep(): ProfileOnboardingStep | null {
    return this.onboarding.nextStep;
  }

  public nextOnboardingCta(): string {
    return this.onboarding.nextCta;
  }

  public nextOnboardingTitle(): string {
    return this.onboarding.nextTitle;
  }

  public onboardingRemainingLabel(): string {
    return this.onboarding.remainingLabel;
  }

  public isOnboardingComplete(): boolean {
    return this.onboarding.complete;
  }

  public showOnboardingDetailsContent(): boolean {
    return !this.isOnboardingComplete() || this.onboardingDetailsOpen;
  }

  public toggleOnboardingDetails(): void {
    if (!this.isOnboardingComplete()) {
      return;
    }
    this.onboardingDetailsOpen = !this.onboardingDetailsOpen;
  }

  public showOnboardingGenerateWallet(): boolean {
    return this.nextOnboardingStep()?.id === 'wallet';
  }

  public isCurrentOnboardingStep(step: ProfileOnboardingStep): boolean {
    return this.nextOnboardingStep()?.id === step.id;
  }

  public trackByOnboardingStep(
    _index: number,
    step: ProfileOnboardingStep
  ): string {
    return step.id;
  }

  public async runOnboardingStep(
    step: ProfileOnboardingStep | null = this.nextOnboardingStep()
  ): Promise<void> {
    this.error = '';
    const enablesPasskey =
      step?.id === 'security' &&
      !this.isPasskeyLinked() &&
      this.canEnablePasskey();
    if (enablesPasskey) {
      this.passkeyMessage = '';
      this.passkeyLoading = true;
    }
    try {
      const result = await this.profile.runOnboardingAction(
        step?.id ?? null,
        this.isPasskeyLinked()
      );
      if (result === 'passkey-enabled') {
        this.passkeyMessage = 'Passkey authentication enabled';
      } else if (result === 'passkey-unavailable') {
        this.error = 'Passkey linking is not enabled in this environment.';
      }
    } catch (error) {
      this.error =
        error instanceof Error ? error.message : 'Onboarding action failed';
    } finally {
      if (enablesPasskey) {
        this.passkeyLoading = false;
      }
    }
  }

  public usdBalanceLabel(): string {
    if (this.portfolioStatus === 'error') {
      return 'Unavailable';
    }
    if (this.portfolioStatus === 'ready') {
      const total = Number(this.portfolio?.totalValue ?? 0);
      return formatUsdCurrency(total);
    }
    return !this.activeAccount
      ? 'Select a wallet'
      : !this.activeNetwork
        ? 'Select a network'
        : 'Loading…';
  }

  public tokenBalanceLabel(): string {
    if (this.portfolioStatus !== 'ready' || !this.portfolio?.positions.length) {
      return '';
    }
    const visible = this.portfolio.positions.slice(0, 2).map(position => {
      const quantity = Number(position.quantity);
      const amount = Number.isFinite(quantity)
        ? quantity.toLocaleString('en-US', { maximumFractionDigits: 6 })
        : position.quantity;
      return `${amount} ${position.symbol}`;
    });
    const remaining = this.portfolio.positions.length - visible.length;
    return remaining > 0
      ? `${visible.join(' · ')} · +${remaining} more`
      : visible.join(' · ');
  }

  public usdChangeLabel(): string {
    return '+$0.00';
  }

  public usdChangePercentLabel(): string {
    return '0.00%';
  }

  public activityVolumeLabel(): string {
    return `$${formatUsdAmount(this.activity.volumeUsd)}`;
  }

  public activityFiatLabel(): string {
    return `≈ $${formatUsdAmount(this.activity.fiatUsd)}`;
  }

  public activityTodayLabel(): string {
    const sign = this.activity.todayDeltaUsd >= 0 ? '+' : '-';
    return `${sign}$${formatUsdAmount(Math.abs(this.activity.todayDeltaUsd))} (${this.activity.todayPercent.toFixed(2)}%)`;
  }

  public isActivityTodayUp(): boolean {
    return this.activity.todayDeltaUsd > 0;
  }

  public activitySwapCountLabel(): string {
    return `${this.activity.completedSwapCount} swaps`;
  }

  public heatmapDayTooltip(day: ActivityHeatmapDay): string {
    return formatActivityDayTooltip(day);
  }

  public heatmapDayDetail(day: ActivityHeatmapDay): string {
    return formatActivityDayDetail(day);
  }

  public activityMonthTitle(): string {
    return formatActivityMonthTitle(this.activityMonth);
  }

  public activityMonthName(): string {
    return formatActivityMonthName(this.activityMonth);
  }

  public isOutsideSelectedMonth(day: ActivityHeatmapDay): boolean {
    const [year, month] = day.isoDate.split('-').map(Number);
    return (
      year !== this.activityMonth.year || month - 1 !== this.activityMonth.month
    );
  }

  public canGoPrevActivityMonth(): boolean {
    return (
      compareActivityYearMonth(this.activityMonth, this.activityMonthMin()) > 0
    );
  }

  public canGoNextActivityMonth(): boolean {
    return (
      compareActivityYearMonth(this.activityMonth, this.activityMonthMax()) < 0
    );
  }

  public shiftActivityMonth(delta: number): void {
    if (delta < 0 && !this.canGoPrevActivityMonth()) {
      return;
    }
    if (delta > 0 && !this.canGoNextActivityMonth()) {
      return;
    }
    this.activityYearMenuOpen = false;
    this.setActivityMonth(shiftActivityYearMonth(this.activityMonth, delta));
  }

  public toggleActivityYearMenu(event: Event): void {
    event.stopPropagation();
    this.activityYearMenuOpen = !this.activityYearMenuOpen;
  }

  public selectActivityYearFromMenu(year: number): void {
    this.activityYearMenuOpen = false;
    this.selectHeatmapYear(year);
  }

  @HostListener('document:click')
  public closeActivityYearMenuOnOutsideClick(): void {
    if (this.activityYearMenuOpen) {
      this.activityYearMenuOpen = false;
    }
  }

  @HostListener('document:keydown.escape')
  public closeActivityYearMenuOnEscape(): void {
    if (this.activityYearMenuOpen) {
      this.activityYearMenuOpen = false;
    }
  }

  public selectHeatmapYear(year: number): void {
    this.activity = this.activitySource.snapshot(year);
    const bounds = activityMonthBounds(
      this.activity.earliestIsoDate,
      this.activity.latestIsoDate
    );
    // Keep the current calendar month when jumping years; clamp to data range.
    const preferred: ActivityYearMonth = {
      year,
      month: this.activityMonth.month,
    };
    this.setActivityMonth(
      clampActivityYearMonth(preferred, bounds.min, bounds.max)
    );
    this.ensureHeatmapYearVisible(year);
    this.refreshOnboarding();
  }

  public visibleHeatmapYears(): readonly number[] {
    return this.activity.years.slice(
      this.heatmapYearWindowStart,
      this.heatmapYearWindowStart + this.heatmapYearWindowSize
    );
  }

  public canScrollHeatmapYearsNewer(): boolean {
    return this.heatmapYearWindowStart > 0;
  }

  public canScrollHeatmapYearsOlder(): boolean {
    return (
      this.heatmapYearWindowStart + this.heatmapYearWindowSize <
      this.activity.years.length
    );
  }

  /** direction -1 = newer years, +1 = older years. */
  public scrollHeatmapYears(direction: -1 | 1): void {
    const maxStart = Math.max(
      0,
      this.activity.years.length - this.heatmapYearWindowSize
    );
    this.heatmapYearWindowStart = Math.min(
      maxStart,
      Math.max(0, this.heatmapYearWindowStart + direction)
    );
  }

  public isHeatmapMonthStart(weekIndex: number): boolean {
    if (weekIndex <= 0) {
      return false;
    }
    return this.activity.months.some(
      month => month.weekIndex - 1 === weekIndex
    );
  }

  public monthLabelAtWeek(weekIndex: number): string {
    const month = this.activity.months.find(
      item => item.weekIndex - 1 === weekIndex
    );
    return month?.label ?? '';
  }

  public selectActivityDay(day: ActivityHeatmapDay): void {
    if (!day.inRange) {
      return;
    }
    this.selectedActivityDay =
      this.selectedActivityDay?.isoDate === day.isoDate ? null : day;
  }

  public trackByHeatmapYear(_index: number, year: number): number {
    return year;
  }

  private ensureHeatmapYearVisible(year: number): void {
    const index = this.activity.years.indexOf(year);
    if (index < 0) {
      return;
    }
    if (index < this.heatmapYearWindowStart) {
      this.heatmapYearWindowStart = index;
      return;
    }
    const windowEnd = this.heatmapYearWindowStart + this.heatmapYearWindowSize;
    if (index >= windowEnd) {
      this.heatmapYearWindowStart = index - this.heatmapYearWindowSize + 1;
    }
  }

  public trackByHeatmapWeek(index: number, week: ActivityHeatmapWeek): string {
    return week.days[0]?.isoDate ?? String(index);
  }

  public trackByHeatmapDay(_index: number, day: ActivityHeatmapDay): string {
    return day.isoDate;
  }

  private activityMonthMin(): ActivityYearMonth {
    return activityMonthBounds(
      this.activity.earliestIsoDate,
      this.activity.latestIsoDate
    ).min;
  }

  private activityMonthMax(): ActivityYearMonth {
    return activityMonthBounds(
      this.activity.earliestIsoDate,
      this.activity.latestIsoDate
    ).max;
  }

  private setActivityMonth(next: ActivityYearMonth): void {
    const clamped = clampActivityYearMonth(
      next,
      this.activityMonthMin(),
      this.activityMonthMax()
    );
    this.activityMonth = clamped;
    if (clamped.year !== this.activity.selectedYear) {
      this.activity = this.activitySource.snapshot(clamped.year);
      this.refreshOnboarding();
    }
    this.refreshMonthHeatmap();
  }

  private refreshMonthHeatmap(): void {
    const yearSnapshot =
      this.activityMonth.year === this.activity.selectedYear
        ? this.activity
        : this.activitySource.snapshot(this.activityMonth.year);
    const daysByIso = new Map(
      yearSnapshot.weeks
        .flatMap(week => week.days)
        .filter(day => day.inRange)
        .map(day => [day.isoDate, day] as const)
    );

    this.monthWeeks = buildActivityHeatmapForMonth(
      this.activityMonth,
      this.activity.earliestIsoDate,
      this.activity.latestIsoDate,
      isoDate => {
        const day = daysByIso.get(isoDate);
        return day
          ? {
              swaps: day.swaps,
              deposits: day.deposits,
              volumeUsd: day.volumeUsd,
            }
          : { swaps: 0, deposits: 0, volumeUsd: 0 };
      }
    );

    if (
      this.selectedActivityDay &&
      !this.monthWeeks.some(week =>
        week.days.some(
          day =>
            day.inRange && day.isoDate === this.selectedActivityDay?.isoDate
        )
      )
    ) {
      this.selectedActivityDay = null;
    }
  }

  public async openAnalyzeAi(): Promise<void> {
    await this.profile.navigateTo('/portfolio');
  }

  public async openSendFunds(): Promise<void> {
    await this.profile.openSendFunds();
  }

  public async openAddFunds(event?: Event): Promise<void> {
    const target = event?.currentTarget;
    this.addFundsTrigger =
      target instanceof HTMLElement ? target : this.addFundsTrigger;
    await this.profile.openAddFunds();
  }

  public closeAddFunds(): void {
    this.profile.closeAddFunds();
    const trigger = this.addFundsTrigger;
    queueMicrotask(() => trigger?.focus());
  }

  public retryAddFundsTokens(): void {
    this.profile.loadAddFundsTokens();
  }

  public async openExchange(): Promise<void> {
    await this.profile.openExchange();
  }

  public walletPillLabel(): string {
    if (this.connectedAccount) {
      return this.shortAddress(this.connectedAccount);
    }

    const last = this.resolveLastConnectedWallet();
    if (last) {
      return this.isEmbeddedWallet(last)
        ? 'CraftScript wallet'
        : this.shortAddress(last.account);
    }

    return 'No wallet';
  }

  public isLiveConnected(): boolean {
    return Boolean(this.connectedAccount);
  }

  public showLastConnectedSection(): boolean {
    // Only for remembered browser wallets when the account has no linked rows.
    // Linked wallets reconnect inline on the primary row instead of a banner.
    return (
      !this.walletRestoring &&
      !this.walletConnecting &&
      !this.isLiveConnected() &&
      !this.hasLinkedWallets() &&
      Boolean(this.resolveLastConnectedWallet())
    );
  }

  public showEmptyConnectSection(): boolean {
    return (
      !this.isLiveConnected() &&
      !this.showLastConnectedSection() &&
      !this.hasLinkedWallets()
    );
  }

  /**
   * While a live browser session is connected, the header Wallets control opens
   * the balances board (wallet mode) with no connect-another path. Keep an
   * explicit connect-mode entry on the profile wallets header for linked or
   * live-connected accounts.
   */
  public showConnectedConnectAnother(): boolean {
    return this.isLiveConnected() || this.hasLinkedWallets();
  }

  public canReconnectPrimaryWallet(wallet: BackendWallet): boolean {
    return (
      wallet.isPrimary &&
      !this.isLiveConnected() &&
      !this.walletRestoring &&
      !this.walletConnecting &&
      Boolean(this.resolveLastConnectedWallet())
    );
  }

  public showPrimaryReconnectHint(wallet: BackendWallet): boolean {
    return this.canReconnectPrimaryWallet(wallet);
  }

  public resolveLastConnectedWallet(): LastConnectedWallet | null {
    return this.lastConnectedWallet;
  }

  public isEmbeddedWallet(
    wallet: LastConnectedWallet | BackendWallet | null | undefined
  ): boolean {
    if (!wallet) {
      return false;
    }

    if ('walletType' in wallet) {
      return String(wallet.walletType).toLowerCase() === 'embedded';
    }

    return false;
  }

  public canRemoveLinkedWallet(wallet: BackendWallet): boolean {
    return !this.isEmbeddedWallet(wallet);
  }

  public canDisconnectWallet(wallet: BackendWallet): boolean {
    if (!this.isLiveConnected() || !this.connectedAccount) {
      return false;
    }
    return wallet.address.toLowerCase() === this.connectedAccount.toLowerCase();
  }

  public async openWalletModal(): Promise<void> {
    await this.profile.openWalletModal();
  }

  public async copyWalletAddress(wallet: BackendWallet): Promise<void> {
    this.error = '';
    this.walletMessage = '';
    try {
      await navigator.clipboard.writeText(wallet.address);
      this.walletMessage = 'Address copied';
      this.copiedWalletId = wallet.id;
      this.clearCopiedWalletFeedback();
      this.copiedWalletClearTimer = setTimeout(() => {
        this.copiedWalletId = '';
        this.copiedWalletClearTimer = null;
      }, 2000);
    } catch {
      this.error = 'Could not copy address';
      this.copiedWalletId = '';
    }
  }

  private clearCopiedWalletFeedback(): void {
    if (this.copiedWalletClearTimer !== null) {
      clearTimeout(this.copiedWalletClearTimer);
      this.copiedWalletClearTimer = null;
    }
  }

  public async generateWallet(): Promise<void> {
    this.error = '';
    this.walletMessage = '';
    this.walletLoading = true;
    try {
      await this.profile.generateWallet();
      this.walletMessage = 'Wallet generated';
      await this.ensurePortfolioLoaded(true);
    } catch (error) {
      this.error =
        error instanceof Error ? error.message : 'Wallet setup failed';
    } finally {
      this.walletLoading = false;
    }
  }

  public async disconnectWallet(): Promise<void> {
    this.error = '';
    this.walletMessage = '';
    this.walletActionBusy = true;
    try {
      const current = this.connectedAccount;
      const linked = current ? this.findLinkedWallet(current) : undefined;
      this.profile.disconnectWallet(
        current,
        linked ? this.toLastConnected(linked) : this.lastConnectedWallet
      );
      this.walletMessage = 'Wallet disconnected';
    } catch (error) {
      this.error =
        error instanceof Error ? error.message : 'Wallet disconnect failed';
    } finally {
      this.walletActionBusy = false;
    }
  }

  public async reconnectWallet(): Promise<void> {
    this.error = '';
    this.walletMessage = '';
    this.walletActionBusy = true;
    try {
      if (await this.profile.reconnectWallet(this.lastConnectedWallet)) {
        this.walletMessage = 'Wallet reconnected';
      }
    } catch (error) {
      this.error =
        error instanceof Error ? error.message : 'Wallet reconnect failed';
    } finally {
      this.walletActionBusy = false;
    }
  }

  public connectAnotherWallet(): void {
    this.error = '';
    this.walletMessage = '';
    this.profile.requestWalletOpen();
  }

  public async refreshBalances(): Promise<void> {
    this.profile.refreshBalances();
    await this.ensurePortfolioLoaded(true);
  }

  public async ensurePortfolioLoaded(force = false): Promise<void> {
    if (!this.session || !this.activeAccount || !this.activeNetwork) {
      this.resetPortfolioDisplay();
      return;
    }
    const cacheKey = this.portfolioCacheKey();
    if (
      !force &&
      (this.portfolioCacheKeyLoaded === cacheKey ||
        this.portfolioInFlightKey === cacheKey)
    ) {
      return;
    }
    await this.refreshPortfolio();
  }

  public async refreshPortfolio(): Promise<void> {
    const requestId = ++this.portfolioRequestId;
    if (!this.session || !this.activeAccount || !this.activeNetwork) {
      this.resetPortfolioDisplay();
      return;
    }
    const cacheKey = this.portfolioCacheKey();
    this.portfolioInFlightKey = cacheKey;
    this.portfolioStatus = 'loading';
    this.cancelBalanceAnimation();
    if (!this.portfolio && this.usdBalanceValue)
      this.usdBalanceValue.nativeElement.textContent = 'Loading…';
    try {
      const portfolio = await this.profile.loadPortfolio(
        this.activeAccount,
        this.activeNetwork
      );
      if (requestId !== this.portfolioRequestId) {
        return;
      }
      this.portfolio = portfolio;
      this.portfolioStatus = 'ready';
      this.portfolioCacheKeyLoaded = cacheKey;
      this.portfolioInFlightKey = null;
      const total = Number(portfolio.totalValue ?? 0);
      this.settleBalanceDisplay(Number.isFinite(total) ? total : 0);
    } catch {
      if (requestId !== this.portfolioRequestId) {
        return;
      }
      this.portfolioStatus = 'error';
      this.portfolioCacheKeyLoaded = null;
      this.portfolioInFlightKey = null;
      this.cancelBalanceAnimation();
      const el = this.usdBalanceValue?.nativeElement;
      if (el) {
        el.textContent = this.portfolio
          ? formatUsdCurrency(Number(this.portfolio.totalValue))
          : 'Unavailable';
      }
    }
  }

  public async setPrimaryWallet(wallet: BackendWallet): Promise<void> {
    if (wallet.isPrimary || this.busyWalletId) {
      return;
    }

    this.error = '';
    this.walletMessage = '';
    this.busyWalletId = wallet.id;
    try {
      await this.profile.setPrimaryWallet(wallet.id);
      this.walletMessage = `${this.shortAddress(wallet.address)} is now active`;
    } catch (error) {
      this.error =
        error instanceof Error ? error.message : 'Wallet activation failed';
    } finally {
      this.busyWalletId = '';
    }
  }

  public async deleteWallet(wallet: BackendWallet): Promise<void> {
    if (this.busyWalletId) return;
    if (!this.canRemoveLinkedWallet(wallet)) {
      this.error =
        'Embedded wallets stay linked to your account and cannot be removed.';
      return;
    }

    this.error = '';
    this.walletMessage = '';
    this.busyWalletId = wallet.id;
    try {
      await this.profile.deleteWallet(wallet.id);
      this.walletMessage = `${this.shortAddress(wallet.address)} removed`;
    } catch (error) {
      this.error =
        error instanceof Error ? error.message : 'Wallet removal failed';
    } finally {
      this.busyWalletId = '';
    }
  }

  private portfolioCacheKey(): string {
    return [
      this.session?.user.id ?? '',
      this.session?.user.sessionId ?? '',
      this.activeWalletId ?? '',
      this.activeAccount ?? '',
      this.activeNetwork ?? '',
    ].join(':');
  }

  private resetPortfolioDisplay(): void {
    this.portfolio = null;
    this.portfolioStatus = 'idle';
    this.portfolioCacheKeyLoaded = null;
    this.portfolioInFlightKey = null;
    this.portfolioRequestId += 1;
    this.cancelBalanceAnimation();
    if (this.usdBalanceValue)
      this.usdBalanceValue.nativeElement.textContent = this.activeAccount
        ? this.activeNetwork
          ? 'Loading…'
          : 'Select a network'
        : 'Select a wallet';
  }

  private settleBalanceDisplay(value: number): void {
    if (!this.usdBalanceValue?.nativeElement) {
      this.cancelBalanceAnimation();
      this.pendingBalanceAnimation = value;
      this.setBalanceLabelImmediate(value);
      return;
    }
    this.animateBalanceTo(value);
  }

  private stopActiveCountUp(): void {
    const active = this.balanceCountUp;
    if (!active) {
      return;
    }
    active.onDestroy();
    this.balanceCountUp = null;
  }

  private cancelBalanceAnimation(): void {
    this.pendingBalanceAnimation = null;
    this.stopActiveCountUp();
  }

  private setBalanceLabelImmediate(value: number): void {
    this.stopActiveCountUp();
    this.displayedBalanceValue = value;
    const el = this.usdBalanceValue?.nativeElement;
    if (el) {
      el.textContent = formatUsdCurrency(value);
    }
  }

  private animateBalanceTo(value: number): void {
    const el = this.usdBalanceValue?.nativeElement;
    if (!el) {
      this.cancelBalanceAnimation();
      this.pendingBalanceAnimation = value;
      this.setBalanceLabelImmediate(value);
      return;
    }

    this.cancelBalanceAnimation();
    const startVal = this.displayedBalanceValue;
    this.displayedBalanceValue = value;
    if (startVal === value) {
      el.textContent = formatUsdCurrency(value);
      return;
    }

    this.balanceCountUp = new CountUp(el, value, {
      startVal,
      duration: 1.1,
      decimalPlaces: 2,
      useEasing: true,
      useGrouping: true,
      formattingFn: (n: number) => formatUsdCurrency(n),
    });
    if (this.balanceCountUp.error) {
      el.textContent = formatUsdCurrency(value);
      this.balanceCountUp = null;
      return;
    }
    this.balanceCountUp.start();
  }

  private buildOnboardingViewModel(): ProfileOnboardingViewModel {
    return this.profile.buildOnboardingViewModel({
      walletDone: this.hasLinkedWallets() || this.isLiveConnected(),
      passkeyDone: this.isPasskeyLinked(),
      completedSwapCount: this.completedSwapCount(),
      requiredSwapCount: this.requiredSwapCount,
      walletLabel: this.walletPillLabel(),
    });
  }

  private refreshOnboarding(): void {
    this.onboarding = this.buildOnboardingViewModel();
  }

  private findLinkedWallet(address: string): BackendWallet | undefined {
    const normalized = address.toLowerCase();
    return this.session?.wallets.find(
      wallet => wallet.address.toLowerCase() === normalized
    );
  }

  private toLastConnected(wallet: BackendWallet): LastConnectedWallet {
    return {
      account: wallet.address,
      chainId: null,
      walletType:
        String(wallet.walletType).toLowerCase() === 'embedded'
          ? 'embedded'
          : 'external',
      source: wallet.source,
    };
  }

  private balanceUsdValue(balance: WalletBalance): number | null {
    const position = this.portfolioPositionFor(balance);
    if (!position || position.valueUsd === null) {
      return null;
    }
    const parsed = Number(position.valueUsd);
    return Number.isFinite(parsed) ? parsed : null;
  }

  private portfolioPositionFor(
    balance: WalletBalance
  ): PortfolioPosition | undefined {
    const positions = this.portfolio?.positions ?? [];
    return (
      positions.find(position => position.assetId === balance.assetId) ??
      positions.find(
        position =>
          position.symbol === balance.symbol &&
          position.walletRef === balance.walletAddress
      )
    );
  }

  private capitalizeLabel(value: string | null | undefined): string {
    if (!value) {
      return '';
    }

    return value.charAt(0).toUpperCase() + value.slice(1);
  }

  private lastConnectedChainType(
    wallet: LastConnectedWallet
  ): string | undefined {
    return (
      this.findLinkedWallet(wallet.account)?.chainType ||
      this.chainTypeFromId(wallet.chainId) ||
      (isNearWalletAddress(wallet.account) ? 'near' : undefined)
    );
  }

  private chainTypeFromId(chainId: number | null): string {
    if (chainId === 1) {
      return 'ethereum';
    }

    return '';
  }
}
