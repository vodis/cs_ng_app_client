import { DestroyRef, inject, Injectable } from '@angular/core';
import { TelemetryGateway } from '@core/telemetry/telemetry-gateway.service';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import {
  SESSION_EXPIRED_ACTION_LABEL,
  type AuthPresence,
} from '@core/auth/auth-presence';
import { AuthSessionService } from '@core/auth/auth-session.service';
import type { AuthSession, BackendWallet } from '@core/auth/auth-session.types';
import { LocalizedRoutingService } from '@core/routing/localized-routing.service';
import type { WalletConnectionSnapshot } from '@mfe-contracts/wallet-mfe.types';
import { WalletGatewayBridgeService } from '@shared/mfe/wallets/wallet-gateway.bridge.service';
import { WalletsService } from '@shared/mfe/wallets/wallets.service';
import { walletSupportsNetwork } from './linked-wallet-balances.facade';
import { nearNetworkForAddress } from '@shared/utils/network.utils';
import { canonicalBalanceAssetId } from '@shared/utils/balance-asset.utils';
import {
  BehaviorSubject,
  combineLatest,
  distinctUntilChanged,
  map,
  of,
  fromEvent,
  scan,
  switchMap,
} from 'rxjs';
import {
  ConnectedWalletBalancesFacade,
  type ConnectedWalletBalancesState,
} from './connected-wallet-balances.facade';

export type ActiveWalletState = {
  session?: AuthSession;
  userId?: string;
  sessionId?: string;
  wallet?: BackendWallet;
  snapshot?: WalletConnectionSnapshot;
  network?: string;
  restoring?: boolean;
  /** True while MFE is replacing the live signer (Connect another). */
  connecting?: boolean;
  connected: boolean;
  canRequestSwap: boolean;
  /** Host auth presence for empty-state CTAs (not derived from reason copy). */
  presence: AuthPresence;
  reason: string;
};

export type ActiveWalletBalances = Omit<
  ConnectedWalletBalancesState,
  'status'
> & {
  status: ConnectedWalletBalancesState['status'] | 'idle';
};

/** Resolves the account-owned selection separately from a live signing connection. */
@Injectable({ providedIn: 'root' })
export class ActiveWalletFacade {
  private readonly stateSubject = new BehaviorSubject<ActiveWalletState>({
    connected: false,
    canRequestSwap: false,
    presence: 'guest',
    reason: 'Sign in to use your wallet.',
  });
  private readonly destroyRef = inject(DestroyRef);
  private readonly balancesSubject = new BehaviorSubject<ActiveWalletBalances>({
    status: 'idle',
    account: '',
    network: '',
    rows: [],
  });
  private fundingSelectionVersion = 0;
  private selectedNetwork?: {
    userId: string;
    sessionId: string;
    walletId: string;
    network: string;
  };
  private loadedAt = 0;
  private refreshQueued = false;
  private balanceKey = '';
  private readonly refreshSubject = new BehaviorSubject(0);
  readonly state$ = this.stateSubject.asObservable();
  readonly balances$ = this.balancesSubject.asObservable();

  constructor(
    private readonly auth: AuthSessionService,
    private readonly gateway: WalletGatewayBridgeService,
    private readonly wallets: WalletsService,
    private readonly balances: ConnectedWalletBalancesFacade,
    private readonly router: Router,
    private readonly localizedRouting: LocalizedRoutingService,
    private readonly telemetry?: TelemetryGateway
  ) {
    combineLatest([
      this.auth.session$,
      this.auth.presence$,
      this.gateway.snapshot$,
    ])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(([session, , snapshot]) => {
        const wasConnected = this.state.connected;
        this.resolve(session, snapshot);
        if (!wasConnected && this.state.connected) {
          this.revalidateBalances();
          this.trackWalletConnect();
        }
      });
    combineLatest([
      this.state$.pipe(
        map(state =>
          state.wallet && state.network
            ? {
                userId: state.userId,
                sessionId: state.sessionId,
                walletId: state.wallet.id,
                account: state.wallet.address,
                network: state.network,
              }
            : undefined
        ),
        distinctUntilChanged((a, b) => JSON.stringify(a) === JSON.stringify(b))
      ),
      this.refreshSubject,
    ])
      .pipe(
        switchMap(([request]) => {
          const key = JSON.stringify(request) ?? '';
          if (key !== this.balanceKey) this.refreshQueued = false;
          const previous =
            key === this.balanceKey ? this.balancesSubject.value.rows : [];
          this.balanceKey = key;
          this.loadedAt = 0;
          if (!request)
            return of<ActiveWalletBalances>({
              status: 'idle',
              account: '',
              network: '',
              rows: [],
            });
          return this.balances.load(request).pipe(
            scan(
              (retained: ActiveWalletBalances, next): ActiveWalletBalances => {
                if (next.status === 'loading')
                  return { ...next, rows: retained.rows };
                if (next.status === 'error' && !next.sessionExpired)
                  return {
                    ...next,
                    rows: retained.rows.map(row => ({ ...row, stale: true })),
                  };
                if (next.status === 'partial') {
                  const refreshed = new Set(
                    next.rows.map(row =>
                      canonicalBalanceAssetId(row.assetId, request.network)
                    )
                  );
                  return {
                    ...next,
                    rows: [
                      ...next.rows,
                      ...retained.rows
                        .filter(
                          row =>
                            !refreshed.has(
                              canonicalBalanceAssetId(
                                row.assetId,
                                request.network
                              )
                            )
                        )
                        .map(row => ({ ...row, stale: true })),
                    ],
                  };
                }
                return next;
              },
              {
                status: 'loading',
                account: request.account,
                network: request.network,
                rows: previous,
              }
            )
          );
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(state => {
        if (state.sessionExpired) {
          this.auth.clear();
          return;
        }
        if (state.status === 'ready' || state.status === 'partial')
          this.loadedAt = Date.now();
        this.balancesSubject.next(state);
        if (state.status !== 'loading' && this.refreshQueued) {
          this.refreshQueued = false;
          this.refreshBalances();
        }
      });
    this.wallets.swapSettled
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.refreshBalances());
    fromEvent(window, 'focus')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.revalidateBalances());
  }

  get state(): ActiveWalletState {
    return this.stateSubject.value;
  }

  async selectFundingWallet(walletId: string, network: string): Promise<void> {
    const version = ++this.fundingSelectionVersion;
    const session = this.auth.session;
    const wallet = session?.wallets.find(item => item.id === walletId);
    if (!session || !wallet || !walletSupportsNetwork(wallet, network))
      throw new Error('Wallet is not available for this network.');
    if (!wallet.isPrimary) await this.auth.setPrimaryWallet(walletId);
    if (
      version !== this.fundingSelectionVersion ||
      this.auth.session?.user.id !== session.user.id ||
      this.auth.session?.user.sessionId !== session.user.sessionId ||
      this.state.wallet?.id !== walletId
    )
      throw new Error('Wallet selection changed. Please try again.');
    this.selectedNetwork = {
      userId: session.user.id,
      sessionId: session.user.sessionId,
      walletId,
      network,
    };
    this.resolve(this.auth.session, this.state.snapshot);
  }

  cancelFundingSelection(): void {
    this.fundingSelectionVersion++;
  }

  requestConnection(): void {
    if (!this.auth.session && this.auth.presence === 'expired') {
      const returnUrl = this.safeReturnUrl(this.router.url);
      void this.router.navigateByUrl(
        `${this.localizedRouting.path('/login')}?returnUrl=${encodeURIComponent(returnUrl)}`
      );
      return;
    }
    if (this.state.snapshot?.account && !this.state.connected)
      this.gateway.disconnectWallet();
    this.wallets.requestOpen('connect');
  }

  private safeReturnUrl(url: string): string {
    return url.startsWith('/') && !url.startsWith('//') ? url : '/';
  }

  private trackWalletConnect(): void {
    const { network, wallet, snapshot } = this.state;
    const walletType = snapshot?.identity?.walletType ?? wallet?.walletType;
    this.telemetry?.track('wallet.connect', 'succeeded', {
      network,
      wallet_type:
        walletType === 'embedded' || walletType === 'external'
          ? walletType
          : undefined,
    });
  }

  revalidateBalances(): void {
    const current = this.balancesSubject.value;
    if (current.status === 'loading') return;
    if (
      !this.loadedAt ||
      Date.now() - this.loadedAt >= 15_000 ||
      current.rows.some(
        row => row.stale || Date.parse(row.expiresAt) <= Date.now()
      )
    )
      this.refreshBalances();
  }

  refreshBalances(): void {
    if (this.balancesSubject.value.status === 'loading') {
      this.refreshQueued = true;
      return;
    }
    this.refreshSubject.next(this.refreshSubject.value + 1);
  }

  private available(wallet: BackendWallet): boolean {
    return !wallet.deletedAt && (!wallet.status || wallet.status === 'active');
  }

  private matches(
    wallet: BackendWallet,
    snapshot: WalletConnectionSnapshot | null | undefined
  ): boolean {
    const address = snapshot?.account;
    if (
      !address ||
      !snapshot?.identity ||
      (wallet.chainType === 'ethereum'
        ? snapshot.identity.address.toLowerCase() !== address.toLowerCase()
        : snapshot.identity.address !== address)
    )
      return false;
    return (
      wallet.chainType === snapshot?.identity?.chainType &&
      (wallet.chainType === 'ethereum'
        ? wallet.address.toLowerCase() === address.toLowerCase()
        : wallet.address === address)
    );
  }

  private resolveNetwork(
    userId: string,
    wallet: BackendWallet,
    snapshot?: WalletConnectionSnapshot | null
  ): string | undefined {
    const selection = this.selectedNetwork;
    if (
      selection?.userId === userId &&
      selection.walletId === wallet.id &&
      selection.sessionId === this.auth.session?.user.sessionId
    )
      return selection.network;
    if (wallet.chainType === 'solana')
      return 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
    if (wallet.chainType === 'bitcoin')
      return 'bip122:000000000019d6689c085ae165831e93';
    if (wallet.chainType === 'near')
      return nearNetworkForAddress(wallet.address);
    const key = `app:v1:wallet-network:${userId}:${wallet.id}`;
    const live =
      wallet.chainType === 'ethereum' && snapshot?.chainId != null
        ? `eip155:${snapshot.chainId}`
        : wallet.chainType === 'ton' && snapshot
          ? snapshot.chainId === -3
            ? 'ton:testnet'
            : 'ton:mainnet'
          : undefined;
    try {
      if (live) localStorage.setItem(key, live);
      const remembered = localStorage.getItem(key);
      if (
        wallet.chainType === 'ethereum' &&
        remembered &&
        /^eip155:[1-9]\d*$/.test(remembered)
      )
        return live ?? remembered;
      if (wallet.chainType === 'ton')
        return (
          live ?? (remembered === 'ton:testnet' ? remembered : 'ton:mainnet')
        );
    } catch {
      /* Network preferences are optional when browser storage is disabled. */
    }
    return live;
  }

  private resolve(
    session: AuthSession | null,
    snapshot: WalletConnectionSnapshot | null | undefined
  ): void {
    if (!session) {
      this.selectedNetwork = undefined;
      const presence = this.auth.presence;
      this.stateSubject.next({
        connected: false,
        canRequestSwap: false,
        presence,
        reason:
          presence === 'expired'
            ? SESSION_EXPIRED_ACTION_LABEL
            : 'Sign in to use your wallet.',
      });
      return;
    }
    const available = session.wallets.filter(wallet => this.available(wallet));
    // The authenticated backend owns selection; connection restoration must not replace it.
    const wallet = available.find(item => item.isPrimary);
    const liveConnected = Boolean(
      wallet &&
      this.matches(wallet, snapshot) &&
      snapshot?.status === 'connected'
    );
    // "Connect another" publishes status=connecting with a cleared account. Keep the
    // prior live session for host UI so the Reconnect strip does not flash/jump.
    const previous = this.stateSubject.value;
    const switching = snapshot?.status === 'connecting';
    const retainConnection = Boolean(
      switching &&
      previous.connected &&
      previous.userId === session.user.id &&
      previous.sessionId === session.user.sessionId &&
      wallet &&
      previous.wallet?.id === wallet.id &&
      this.matches(wallet, previous.snapshot)
    );
    const connected = liveConnected || retainConnection;
    const uiSnapshot = retainConnection
      ? previous.snapshot
      : (snapshot ?? undefined);
    const network = wallet
      ? this.resolveNetwork(
          session.user.id,
          wallet,
          connected ? uiSnapshot : undefined
        )
      : undefined;
    const restoring =
      snapshot?.restorationStatus === 'pending' ||
      snapshot?.restorationStatus === 'restoring';
    // Selection permits product quotes; the MFE checks the live signer on execution.
    const reason = !wallet
      ? 'Connect a wallet linked to this account.'
      : !network
        ? 'Select a supported wallet network.'
        : '';
    this.stateSubject.next({
      session,
      userId: session.user.id,
      sessionId: session.user.sessionId,
      wallet,
      snapshot: uiSnapshot,
      network,
      connected,
      restoring,
      connecting: switching,
      canRequestSwap: !reason,
      presence: this.auth.presence,
      reason,
    });
  }
}
