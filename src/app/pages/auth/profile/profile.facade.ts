import { DepositApiService } from '@shared/services/deposit-api.service';
import type { DepositInstructions } from '@shared/components/add-funds-panel/deposit-instructions';
import { combineLatest, map, Subscription } from 'rxjs';
import { ActiveWalletFacade } from '@domains/wallet/application/active-wallet.facade';
import { Injectable, OnDestroy } from '@angular/core';
import { Router } from '@angular/router';
import type { AuthPresence } from '@core/auth/auth-presence';
import { AuthSessionService } from '@core/auth/auth-session.service';
import type { AuthSession, BackendWallet } from '@core/auth/auth-session.types';
import {
  TelemetryGateway,
  telemetryErrorCategory,
} from '@core/telemetry/telemetry-gateway.service';
import { LocalizedRoutingService } from '@core/routing/localized-routing.service';
import type { LastConnectedWallet } from '@domains/wallet/models/wallet.models';
import type { ExchangeToken } from '@shared/models/exchange-token.model';
import { ExchangeAssetsService } from '@shared/services/exchange-assets.service';
import { WalletGatewayBridgeService } from '@shared/mfe/wallets/wallet-gateway.bridge.service';
import { WalletsService } from '@shared/mfe/wallets/wallets.service';
import { PortfolioApiService } from '../../portfolio/portfolio-api.service';
import type { PortfolioSnapshot } from '../../portfolio/portfolio.models';

export type ProfileOnboardingAction =
  | 'complete'
  | 'passkey-enabled'
  | 'passkey-unavailable'
  | 'wallet-opened';

export type ProfileOnboardingStepId = 'wallet' | 'security' | 'swaps';

export type ProfileOnboardingStep = {
  id: ProfileOnboardingStepId;
  title: string;
  hint: string;
  done: boolean;
};

export type ProfileOnboardingViewModel = {
  steps: ProfileOnboardingStep[];
  nextStep: ProfileOnboardingStep | null;
  remainingCount: number;
  remainingLabel: string;
  progressPercent: number;
  nextCta: string;
  nextTitle: string;
  complete: boolean;
};

export type ProfileOnboardingState = {
  walletDone: boolean;
  passkeyDone: boolean;
  completedSwapCount: number;
  requiredSwapCount: number;
  walletLabel: string;
};

@Injectable({ providedIn: 'root' })
export class ProfileFacade implements OnDestroy {
  private portfolioCache?: {
    key: string;
    loadedAt: number;
    result: Promise<PortfolioSnapshot>;
  };
  private readonly subscriptions = new Subscription();
  private contextKey = '';

  public readonly loading$ = this.authSession.loading$;
  public readonly presence$ = this.authSession.presence$;
  public readonly providerSnapshot$ = this.authSession.providerSnapshot$;
  public readonly activeWallet$ = this.activeWallet.state$;
  public readonly balances$ = this.activeWallet.balances$;
  public readonly lastConnected$ = combineLatest([
    this.activeWallet.state$,
    this.walletsService.lastConnected,
  ]).pipe(
    map(([state, remembered]) => {
      const userId = state.userId ?? state.session?.user.id;
      const wallet = state.wallet;
      if (wallet) {
        const fromSession: LastConnectedWallet = {
          account: wallet.address,
          chainId: state.connected ? (state.snapshot?.chainId ?? null) : null,
          walletType:
            wallet.walletType === 'embedded' ? 'embedded' : 'external',
          source: wallet.source,
          userId,
        };
        return fromSession;
      }
      // Orphan reconnect strip: only the current user's remembered identity.
      if (!remembered || !userId || remembered.userId !== userId) {
        return undefined;
      }
      return remembered;
    })
  );
  public readonly swapSettled$ = this.walletsService.swapSettled.asObservable();

  constructor(
    private readonly authSession: AuthSessionService,
    private readonly walletsService: WalletsService,
    private readonly walletGatewayBridge: WalletGatewayBridgeService,
    private readonly router: Router,
    private readonly localizedRouting: LocalizedRoutingService,
    private readonly portfolioApi: PortfolioApiService,
    private readonly activeWallet: ActiveWalletFacade,
    private readonly exchangeAssets: ExchangeAssetsService,
    private readonly deposits: DepositApiService,
    private readonly telemetry?: TelemetryGateway
  ) {
    this.subscriptions.add(
      this.activeWallet.state$.subscribe(state => {
        const key = JSON.stringify([
          state.userId ?? state.session?.user.id,
          state.sessionId ?? state.session?.user.sessionId,
          state.wallet?.id,
          state.network,
        ]);
        if (key !== this.contextKey) {
          this.portfolioCache = undefined;
          this.closeAddFunds();
        }
        this.contextKey = key;
      })
    );
    this.subscriptions.add(
      this.walletsService.swapSettled.subscribe(() => {
        this.portfolioCache = undefined;
      })
    );
  }

  ngOnDestroy(): void {
    this.closeAddFunds();
    this.addFundsAssetsSub?.unsubscribe();
    this.subscriptions.unsubscribe();
  }

  revalidateBalances(): void {
    this.activeWallet.revalidateBalances();
  }

  public get passkeyLinkEnabled(): boolean {
    return this.authSession.passkeyLinkEnabled;
  }

  public get passkeyLoginEnabled(): boolean {
    return this.authSession.passkeyLoginEnabled;
  }

  public async enablePasskey(): Promise<AuthSession> {
    return this.authSession.enablePasskey();
  }

  public async runOnboardingAction(
    stepId: ProfileOnboardingStepId | null,
    passkeyLinked: boolean
  ): Promise<ProfileOnboardingAction> {
    if (stepId === 'wallet') {
      await this.openWalletModal();
      return 'wallet-opened';
    }

    if (stepId === 'security') {
      if (passkeyLinked) {
        return 'complete';
      }
      if (!this.passkeyLinkEnabled) {
        return 'passkey-unavailable';
      }
      await this.enablePasskey();
      return 'passkey-enabled';
    }

    await this.navigateTo('/');
    return 'complete';
  }

  public buildOnboardingViewModel(
    state: ProfileOnboardingState
  ): ProfileOnboardingViewModel {
    const swapsDone = state.completedSwapCount >= state.requiredSwapCount;
    const steps: ProfileOnboardingStep[] = [
      {
        id: 'wallet',
        title: 'Connect or generate wallet',
        hint: state.walletDone
          ? state.walletLabel
          : 'Link a wallet to start trading',
        done: state.walletDone,
      },
      {
        id: 'security',
        title: 'Enable passkey or 2FA',
        hint: state.passkeyDone
          ? 'Passkey enabled'
          : 'Faster, safer sign in next time',
        done: state.passkeyDone,
      },
      {
        id: 'swaps',
        title: `Complete ${state.requiredSwapCount} swaps`,
        hint: `${Math.min(
          state.completedSwapCount,
          state.requiredSwapCount
        )}/${state.requiredSwapCount} swaps completed`,
        done: swapsDone,
      },
    ];
    const nextStep = steps.find(step => !step.done) ?? null;
    const remainingCount = steps.filter(step => !step.done).length;

    return {
      steps,
      nextStep,
      remainingCount,
      remainingLabel:
        remainingCount === 0
          ? 'All steps complete'
          : remainingCount === 1
            ? '1 step remaining'
            : `${remainingCount} steps remaining`,
      progressPercent: Math.round(
        (steps.filter(step => step.done).length / steps.length) * 100
      ),
      nextCta:
        nextStep?.id === 'wallet'
          ? 'Set up wallet'
          : nextStep?.id === 'security'
            ? 'Enable passkey'
            : nextStep?.id === 'swaps'
              ? 'Start swapping'
              : 'Go to Exchange',
      nextTitle: nextStep?.title ?? "You're all set",
      complete: remainingCount === 0,
    };
  }

  public async openWalletModal(): Promise<void> {
    await this.walletGatewayBridge.syncConnectedWallet().catch(() => undefined);
    this.walletsService.requestOpen('connect');
  }

  /**
   * Send transfer view is not shipped yet (wallet board still marks
   * "Send & receive" as Soon). Keep Send Funds disabled until that flow exists.
   */
  public readonly fundTransfersAvailable = false;

  /** Host receive drawer; deposit instructions require backend integration. */
  public readonly addFundsAvailable = true;
  public addFundsOpen = false;
  public addFundsTokens: ExchangeToken[] = [];
  public addFundsLoading = false;
  public addFundsError = '';
  private addFundsAssetsSub?: Subscription;
  public depositInstructions: DepositInstructions | null = null;
  public depositLoading = false;
  public depositError = '';
  private depositGeneration = 0;

  /** Open send/transfer when that view exists; no-op while unavailable. */
  public async openSendFunds(): Promise<void> {
    if (!this.fundTransfersAvailable) {
      return;
    }
    await this.walletGatewayBridge.syncConnectedWallet().catch(() => undefined);
    this.walletsService.requestOpen('wallet');
  }

  /** Open the host Add Funds receive dialog (no wallet connect / select). */
  public async openAddFunds(): Promise<void> {
    if (!this.addFundsAvailable) {
      return;
    }
    this.loadAddFundsTokens();
    this.addFundsOpen = true;
  }

  public closeAddFunds(): void {
    this.addFundsOpen = false;
    this.depositGeneration++;
    this.depositInstructions = null;
    this.depositLoading = false;
    this.depositError = '';
  }

  public async requestDeposit({
    token,
    amount,
  }: {
    token: ExchangeToken;
    amount: string;
  }): Promise<void> {
    const generation = ++this.depositGeneration;
    this.depositInstructions = null;
    this.depositError = '';
    this.depositLoading = false;
    const session = this.authSession.session;
    const wallet = session?.wallets.find(
      item => item.isPrimary && !item.deletedAt
    );
    if (!this.addFundsOpen || !session || !wallet || !token.sourceNetwork) {
      this.depositError =
        'Select an active wallet and a supported network to receive funds.';
      return;
    }
    this.depositLoading = true;
    try {
      const instructions = await this.deposits.create(
        wallet.id,
        token.assetId,
        token.sourceNetwork,
        wallet.address,
        amount
      );
      if (!this.isCurrentDeposit(generation, session)) return;
      this.depositInstructions = instructions;
      this.telemetry?.track('deposit.started', 'succeeded', {
        network: token.sourceNetwork,
      });
    } catch (error) {
      if (!this.isCurrentDeposit(generation, session)) return;
      this.telemetry?.track('deposit.started', 'failed', {
        network: token.sourceNetwork,
        error_category: telemetryErrorCategory(error),
      });
      this.depositError =
        'Deposit instructions are unavailable for this wallet and network. Try again or select another network.';
    } finally {
      if (generation === this.depositGeneration) this.depositLoading = false;
    }
  }

  private isCurrentDeposit(generation: number, session: AuthSession): boolean {
    const current = this.authSession.session;
    return (
      generation === this.depositGeneration &&
      current?.user.id === session.user.id &&
      current.user.sessionId === session.user.sessionId
    );
  }

  /** Load / retry depositable assets for the Add Funds drawer. */
  public loadAddFundsTokens(): void {
    this.addFundsAssetsSub?.unsubscribe();
    this.addFundsLoading = true;
    this.addFundsError = '';
    this.addFundsAssetsSub = this.exchangeAssets.loadAssets().subscribe({
      next: tokens => {
        this.addFundsTokens = tokens;
        this.addFundsLoading = false;
        if (tokens.length === 0) {
          this.addFundsError = 'No assets available to receive.';
        }
      },
      error: () => {
        this.addFundsLoading = false;
        this.addFundsError = 'Failed to load assets. Try again later.';
      },
    });
  }

  public async openExchange(): Promise<void> {
    await this.navigateTo('/');
  }

  public async generateWallet(): Promise<void> {
    await this.authSession.ensureEmbeddedWallet();
    const wallets = await this.authSession.reloadWallets();
    if (wallets.length === 0) {
      throw new Error(
        'Wallet was created but profile refresh returned no wallets.'
      );
    }
  }

  public disconnectWallet(
    account: string | null,
    connectedWallet: LastConnectedWallet | null
  ): void {
    const userId = this.authSession.session?.user.id;
    if (account && userId) {
      const matchesCurrentAccount =
        connectedWallet?.account.toLowerCase() === account.toLowerCase();
      this.walletsService.rememberConnectedWallet(
        matchesCurrentAccount && connectedWallet
          ? connectedWallet
          : {
              account,
              chainId: this.walletsService.account.value?.chainId ?? null,
              walletType: connectedWallet?.walletType ?? 'external',
              source: connectedWallet?.source,
              connectorId: connectedWallet?.connectorId,
            },
        userId
      );
    }
    this.walletGatewayBridge.disconnectWallet();
    this.walletsService.setAccount(undefined);
    this.walletsService.requestClose();
  }

  public async reconnectWallet(
    previousWallet: LastConnectedWallet | null
  ): Promise<boolean> {
    try {
      const snapshot = await this.walletGatewayBridge.syncConnectedWallet();
      if (!snapshot.account || !this.activeWallet.state.connected) {
        this.activeWallet.requestConnection();
        return false;
      }

      this.walletsService.setAccount({
        account: snapshot.account,
        chainId: snapshot.chainId,
      });
      const userId = this.authSession.session?.user.id;
      if (userId) {
        this.walletsService.rememberConnectedWallet(
          {
            account: snapshot.account,
            chainId: snapshot.chainId,
            walletType:
              snapshot.identity?.walletType ??
              previousWallet?.walletType ??
              'external',
            source: snapshot.identity?.connectorId ?? previousWallet?.source,
            connectorId:
              snapshot.identity?.connectorId ?? previousWallet?.connectorId,
          },
          userId
        );
      }
      return true;
    } catch (error) {
      this.walletsService.requestOpen('connect');
      throw error;
    }
  }

  public requestWalletOpen(): void {
    this.walletsService.requestOpen('connect');
  }

  public reloadWallets(): Promise<BackendWallet[]> {
    return this.authSession.reloadWallets();
  }

  public refreshBalances(): void {
    this.portfolioCache = undefined;
    this.activeWallet.refreshBalances();
  }

  public loadPortfolio(
    account?: string | null,
    network?: string
  ): Promise<PortfolioSnapshot> {
    if (!account || !network)
      return Promise.reject(
        new Error('Select a wallet network to load its portfolio.')
      );
    const query = { walletAddress: account, network };
    const key = `${this.contextKey}|${JSON.stringify(query)}`;
    if (
      this.portfolioCache?.key === key &&
      Date.now() - this.portfolioCache.loadedAt < 15_000
    )
      return this.portfolioCache.result;
    const entry = {
      key,
      loadedAt: Infinity,
      result: this.portfolioApi.loadPortfolio(query),
    };
    this.portfolioCache = entry;
    void entry.result.then(
      () => {
        entry.loadedAt = Date.now();
      },
      () => {
        if (this.portfolioCache === entry) this.portfolioCache = undefined;
      }
    );
    return entry.result;
  }

  public setPrimaryWallet(walletId: string): Promise<BackendWallet> {
    return this.authSession.setPrimaryWallet(walletId);
  }

  public deleteWallet(walletId: string): Promise<void> {
    return this.authSession.deleteWallet(walletId);
  }

  public requestDeletion(): Promise<string> {
    return this.authSession.requestDeletion();
  }

  public logout(): Promise<void> {
    return this.authSession.logout();
  }

  public get presence(): AuthPresence {
    return this.authSession.presence;
  }

  public loginPath(): string {
    const returnUrl =
      this.router.url.startsWith('/') && !this.router.url.startsWith('//')
        ? this.router.url
        : '/';
    return `${this.localizedRouting.path('/login')}?returnUrl=${encodeURIComponent(returnUrl)}`;
  }

  public requestSignIn(): Promise<boolean> {
    return this.router.navigateByUrl(this.loginPath());
  }

  public navigateTo(path: '/' | '/portfolio'): Promise<boolean> {
    return this.router.navigateByUrl(this.localizedRouting.path(path));
  }
}
