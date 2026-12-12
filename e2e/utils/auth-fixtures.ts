import type { WalletConnectionSnapshot } from '../../src/app/mfe-contracts/wallet-mfe.types';
import type { Page, Route } from '@playwright/test';

import {
  CURRENT_TERMS_VERSION,
  TERMS_ACCEPTANCE_STORAGE_KEY,
} from '../../src/app/core/auth/terms-acceptance.constants';
import { resolveWalletRemoteEntryUrl } from '../../src/app/mfe-contracts/wallet-remote-entrypoints';
import { environment } from '../../src/environments/environment';

export const API_BASE_URL = environment.apiUrl.replace(/\/+$/, '');
const AUTH_PROVIDER_REMOTE_ENTRY_URL = resolveWalletRemoteEntryUrl(
  environment.mfeWalletsRemoteUrl
);
const E2E_ACCESS_TOKEN = 'e2e-access-token';
const CROSS_ORIGIN_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE, PATCH, OPTIONS',
};

export type E2eAuthUser = {
  id: string;
  providerUserId: string;
  sessionId: string;
  email?: string | null;
  authMethod?: string | null;
  passkeyEnabled?: boolean;
};

export type E2eAuthWallet = {
  id: string;
  providerWalletId: string;
  address: string;
  chainType: string;
  walletType: string;
  source?: string;
  status?: string;
  isPrimary: boolean;
  deletedAt?: string | null;
};

export type E2eAuthenticatedSession = {
  user: E2eAuthUser;
  wallets: E2eAuthWallet[];
  accessToken: string;
  connection?: WalletConnectionSnapshot;
  unavailableQuoteRecipient?: string;
  requireLogin?: boolean;
  /**
   * Host Terms prototype seed for protected-route e2e.
   * - `current` (default): accept CURRENT_TERMS_VERSION
   * - `stale`: store an older version so the “have changed” title appears
   * - `none`: leave acceptance empty so AuthGuard routes through `/terms`
   */
  termsAcceptance?: 'current' | 'stale' | 'none';
};

const DEFAULT_AUTHENTICATED_SESSION: E2eAuthenticatedSession = {
  user: {
    id: 'e2e-user',
    providerUserId: 'e2e-provider-user',
    sessionId: 'e2e-session',
    email: 'e2e@craftscript.test',
    authMethod: 'email',
    passkeyEnabled: false,
  },
  wallets: [
    {
      id: 'e2e-wallet',
      providerWalletId: 'e2e-provider-wallet',
      address: '0x0000000000000000000000000000000000000001',
      chainType: 'evm',
      walletType: 'embedded',
      source: 'e2e',
      status: 'active',
      isPrimary: true,
      deletedAt: null,
    },
  ],
  accessToken: E2E_ACCESS_TOKEN,
};

export async function useGuestSession(page: Page): Promise<void> {
  await mockAuthProviderRemote(page, null);
}

export async function useAuthenticatedSession(
  page: Page,
  session: E2eAuthenticatedSession = DEFAULT_AUTHENTICATED_SESSION,
  realGatewayUrl?: string
): Promise<void> {
  await seedTermsAcceptance(page, session.user.id, session.termsAcceptance);
  await mockAuthProviderRemote(page, session, realGatewayUrl);
  await mockAuthSessionApi(page, session);
}

/** Prototype host Terms gate — seed so authenticated e2e can reach protected routes. */
export async function seedTermsAcceptance(
  page: Page,
  userId: string,
  mode: 'current' | 'stale' | 'none' = 'current'
): Promise<void> {
  await page.addInitScript(
    ({ storageKey, id, acceptanceMode, currentVersion }) => {
      if (acceptanceMode === 'none') {
        window.localStorage.removeItem(storageKey);
        return;
      }

      const version =
        acceptanceMode === 'stale' ? '1970-01-01' : currentVersion;
      window.localStorage.setItem(
        storageKey,
        JSON.stringify({
          [id]: {
            version,
            acceptedAt:
              acceptanceMode === 'stale'
                ? '1970-01-01T00:00:00.000Z'
                : new Date().toISOString(),
          },
        })
      );
    },
    {
      storageKey: TERMS_ACCEPTANCE_STORAGE_KEY,
      id: userId,
      acceptanceMode: mode,
      currentVersion: CURRENT_TERMS_VERSION,
    }
  );
}

export async function mockJsonApi(
  page: Page,
  path: string,
  body: unknown
): Promise<void> {
  await page.route(
    url => matchesOriginPath(url, `${API_BASE_URL}${path}`),
    route => fulfillJson(route, body)
  );
}

async function mockAuthProviderRemote(
  page: Page,
  session: E2eAuthenticatedSession | null,
  realGatewayUrl?: string
): Promise<void> {
  await page.route(
    url => matchesOriginPath(url, AUTH_PROVIDER_REMOTE_ENTRY_URL),
    async route => {
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({
          status: 204,
          headers: CROSS_ORIGIN_HEADERS,
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/javascript',
        headers: CROSS_ORIGIN_HEADERS,
        body: createAuthProviderRemoteEntry(session, realGatewayUrl),
      });
    }
  );
}

async function mockAuthSessionApi(
  page: Page,
  session: E2eAuthenticatedSession
): Promise<void> {
  await mockJsonApi(page, '/api/v1/me', { user: session.user });
  await mockJsonApi(page, '/api/v1/wallets', { wallets: session.wallets });
}

async function fulfillJson(
  route: Route,
  body: unknown,
  status = 200
): Promise<void> {
  if (route.request().method() === 'OPTIONS') {
    await route.fulfill({
      status: 204,
      headers: CROSS_ORIGIN_HEADERS,
    });
    return;
  }

  await route.fulfill({
    status,
    contentType: 'application/json',
    headers: CROSS_ORIGIN_HEADERS,
    body: JSON.stringify(body),
  });
}

function matchesOriginPath(url: URL, expected: string): boolean {
  const target = new URL(expected);
  return url.origin === target.origin && url.pathname === target.pathname;
}

function createAuthProviderRemoteEntry(
  session: E2eAuthenticatedSession | null,
  realGatewayUrl?: string
): string {
  const serializedSession = JSON.stringify(
    session
      ? {
          user: session.user,
          wallets: session.wallets,
        }
      : null
  );
  const serializedAccessToken = JSON.stringify(session?.accessToken ?? null);

  return `
const snapshot = {
  status: 'ready',
  loginMethods: ['email'],
  passkeyLoginEnabled: false,
  passkeySignupEnabled: false,
  passkeyLinkEnabled: false,
  embeddedWalletEnabled: true
};
const session = ${serializedSession};
const requireLogin = ${JSON.stringify(session?.requireLogin ?? false)};
const unavailableQuoteRecipient = ${JSON.stringify(session?.unavailableQuoteRecipient ?? null)};
function completeLogin() { sessionStorage.setItem('e2e:logged-in', 'true'); return session ? Promise.resolve(session) : Promise.reject(new Error('No e2e session')); }
let walletSnapshot = ${JSON.stringify(
    session?.connection ?? {
      status: 'disconnected',
      account: null,
      chainId: null,
      isVerified: false,
      safetyStatus: null,
      isBypassed: false,
      executionState: 'operating.idle',
    }
  )};
const modules = {
  'auth-provider': {
    mountAuthProvider: function () {
      return {
        contractVersion: '2.3.0',
        unmount: function () {},
        subscribe: function (listener) {
          queueMicrotask(function () { listener(snapshot); });
          return function () {};
        },
        getSnapshot: function () { return snapshot; },
        login: completeLogin,
        sendEmailCode: function () { return Promise.resolve(); },
        verifyEmailCode: completeLogin,
        linkPasskey: function () {
          return session
            ? Promise.resolve(session)
            : Promise.reject(new Error('No e2e session'));
        },
        ensureEmbeddedWallet: function () {
          return session && session.wallets[0]
            ? Promise.resolve(session.wallets[0])
            : Promise.reject(new Error('No e2e session'));
        },
        logout: function () { return Promise.resolve(); },
        getAccessToken: function () {
          return Promise.resolve(!requireLogin || sessionStorage.getItem('e2e:logged-in') ? ${serializedAccessToken} : null);
        }
      };
    }
  },
  'mount': {
    mount: function (container) {
      const listeners = new Set();
      function publishWallet(next) {
        walletSnapshot = next;
        listeners.forEach(listener => listener({ type: 'connection.snapshot.updated', payload: next }));
      }
      if (container) {
        container.innerHTML = ${JSON.stringify(`<div class="wallets-mfe">
  <div class="connect-wallet">
    <div class="connect-wallet__header">
      <h1 class="connect-wallet__title">Connect</h1>
    </div>
    <div class="connect-wallet__grid">
      <button type="button" class="connect-wallet__grid-btn" data-wallet="phantom">
        <span class="connect-wallet__grid-name">Phantom</span>
        <span class="connect-wallet__grid-desc">Solana wallet for web and mobile</span>
      </button>
      <button type="button" class="connect-wallet__grid-btn" data-wallet="solflare">
        <span class="connect-wallet__grid-name">Solflare</span>
        <span class="connect-wallet__grid-desc">Solana wallet extension</span>
      </button>
      <button type="button" class="connect-wallet__grid-btn" data-wallet="jupiter">
        <span class="connect-wallet__grid-name">Jupiter</span>
        <span class="connect-wallet__grid-desc">Solana super-app wallet</span>
      </button>
      <button type="button" class="connect-wallet__grid-btn" data-wallet="tonkeeper">
        <span class="connect-wallet__grid-name">TON Wallets</span>
        <span class="connect-wallet__grid-desc">Scan with your mobile wallet</span>
      </button>
      <button type="button" class="connect-wallet__grid-btn" data-wallet="unisat">
        <span class="connect-wallet__grid-name">UniSat</span>
        <span class="connect-wallet__grid-desc">Connect your Bitcoin wallet</span>
      </button>
    </div>
  </div>
</div>`)};
      }
      return {
        unmount: function () {
          if (container) {
            container.innerHTML = '';
          }
        },
        subscribe: function (listener) { listeners.add(listener); return function () { listeners.delete(listener); }; },
        getSnapshot: function () { return walletSnapshot; },
        disconnectWallet: function () {},
        sendGatewayEvent: function (event) {
          if (event.type === 'VERIFY_REQUESTED' && walletSnapshot.executionState === 'operating.verificationPending') {
            publishWallet({ ...walletSnapshot, executionState: 'operating.verifyingSignature' });
            setTimeout(function () {
              publishWallet({ ...walletSnapshot, isVerified: true, executionState: 'operating.verified' });
            }, 100);
          }
        },
        selectionContractVersion: '1.0.0',
        updateSelection: function () {},
        syncConnectedWallet: function () { return Promise.resolve(walletSnapshot); },
        ...(unavailableQuoteRecipient ? {
          swapContractVersion: '2.0.0',
          executionReadinessVersion: '1.0.0',
          requestSwapQuote: function (input, options) {
            if (input.recipient === unavailableQuoteRecipient) {
              return Promise.reject({ status: 400, error: { code: 'ROUTE_UNAVAILABLE', message: 'Quoting for this pair is not available' } });
            }
            return Promise.resolve({
              traceId: options.traceId,
              amountInAtomic: input.amount,
              amountOut: '1',
              amountOutAtomic: '1000000000000000000',
              expiresAt: '2099-01-01T00:00:00Z',
              raw: {},
            });
          },
        } : {})
      };
    }
  }
};

export function init() {
  return Promise.resolve();
}

export function get(exposedModule) {
  if (exposedModule === './mount' && ${JSON.stringify(realGatewayUrl ?? '')}) {
    return import(${JSON.stringify(realGatewayUrl ?? '')}).then(module => () => module);
  }
  const key = exposedModule.replace(/^\\.\\//, '');
  const module = modules[key];
  if (!module) {
    return Promise.reject(new Error('Unknown e2e remote module: ' + exposedModule));
  }
  return Promise.resolve(function () { return module; });
}
`;
}
