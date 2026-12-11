# Architecture guide

This guide defines the target architecture for `cs_ng_app_client` as an Angular dApp host shell integrated with `mfe-wallets` and NestJS backend APIs.

## 1. Goals

- Build a deterministic, auditable, and scalable frontend architecture.
- Keep boundaries explicit between host, MFE, and backend.
- Standardize execution flows for complex financial workflows.
- Reduce regressions by enforcing clear ownership and contracts.

## 2. System Context

- Host app (this repo): `cs_ng_app_client`
- Wallet MFE local source: `../mfe-wallets`
- Wallet MFE remote git: `git@github.com:vodis/cs_mfe-wallets.git`
- Wallet remote origin: `environment.mfeWalletsRemoteUrl` (host appends
  `/remoteEntry.js` in `src/main.ts`)

Remote origin expectations:

- Production (`environment.production.ts`): `https://wallets.craftscript.com`
- Staging (`environment.staging.ts`): `https://staging-wallets.craftscript.com`
- Local default (`environment.ts` / `environment.local.ts`): `http://localhost:5002`

Production remote entries must come from approved CraftScript wallet origins
only. The host should not load arbitrary external wallet bundles in the
production-ready state.

## 3. Ownership Boundaries

- Host owns:
  - app shell layout and top-level routing
  - global session/network/preferences
  - cross-cutting concerns (logging, telemetry, error policy)
  - host-side integration contracts with MFE and backend
- `mfe-wallets` owns:
  - wallet domain pages and internal workflows
  - wallet-specific domain state and UI behavior
  - browser account-provider lifecycle and provider wallet operations
- NestJS backend owns:
  - BFF/API orchestration and aggregation
  - integration with external providers
  - normalized API contract and observability outputs

Rule: no hidden coupling across boundaries. Only documented contracts are allowed.

The wallet MFE loads the authoritative NestJS public auth configuration and
owns provider session coordination. Angular starts the federated provider
without blocking public shell routes, consumes only normalized sessions, and
auth guards await a terminal provider state before restoring a protected
session. The canonical provider contract lives in the open `cs_mfe-wallets`
repository; Angular keeps a structural, runtime-version-checked consumer copy.

### Provider ownership decision

The cross-repository decision and deployment order are canonical in
[`cs_orchestrator/docs/architecture/privy-wallet-ownership.md`](https://github.com/vodis/cs_orchestrator/blob/main/docs/architecture/privy-wallet-ownership.md).
The browser contract is canonical in
[`cs_mfe-wallets/src/contracts/auth-provider-contract.ts`](https://github.com/vodis/cs_mfe-wallets/blob/main/src/contracts/auth-provider-contract.ts).

`PrivyProvider -> PrivyConnector -> WalletIdentity -> PrivySessionCoordinator -> WalletGateway -> generic host event`

Angular begins only at the final boundary. It:

- mounts `./auth-provider` with the generic backend `apiBaseUrl`;
- consumes versioned provider-neutral snapshots and normalized sessions;
- may use generic bearer tokens for backend API access;
- may call provider-neutral account actions such as `linkPasskey()` and render
  normalized session fields such as `passkeyEnabled`;
- must not import the Privy SDK, parse Privy configuration, register wallets,
  interpret Privy linked accounts, store passkey credential IDs, or expose
  Privy-specific fields in UI/domain models.

Any change that would move those responsibilities into Angular is an
architecture change, not a local implementation shortcut, and requires updates
to the MFE contract, backend contract, and the canonical orchestrator decision.

## 4. Angular Layering Model

Use explicit layers and one-way flow:

- Presentation layer:
  - standalone components, templates, user interactions
  - no direct transport calls
- Application layer:
  - facades and workflow orchestrators
  - coordinates async steps, retries, and transitions
- Domain layer:
  - domain models and pure business logic
- Infrastructure layer:
  - API clients, adapters, mappers, external integrations

Flow direction:

- `component -> facade/workflow -> domain service -> gateway/api`

### Post-login navigation

- Accounts with at least one linked wallet continue to the safe `returnUrl`.
- First-time accounts with no linked or generated wallet go to `/profile`.
- `/profile` shows a BFF-valued USD balance hero beside an Onboarding
  portfolio card (wallet, passkey, five swaps). When all steps are done the
  card collapses to a compact row (`Onboarding completed` + **Details**).
  Expanding Details restores the full card (status, progress, checklist capped
  at the swap goal, and **Go to Exchange**); **Hide details** collapses it
  again. Incomplete onboarding stays fully expanded. Under the card, fund
  actions offer **Send Funds** and **Add Funds** (desktop); mobile also shows
  **Exchange**. **Send Funds** stays disabled with a **Soon** label until the
  send view ships. **Add Funds** opens a compact right-side host drawer (Token →
  Network → Deposit) with popular tokens and friendly network names. The panel
  accepts validated receive instructions, renders an address QR for memo-free
  deposits, and offers Copy confirmation. Expired or mismatched instructions
  are hidden. It does not open the wallet Select modal. The demo address
  generator is removed. ProfileFacade requests authenticated backend deposit
  instructions for the selected asset and active linked wallet. The backend
  resolves the wallet recipient/refund address and requests a 1Click
  `dry: false`, `EXACT_INPUT` quote using the entered decimal amount, converted
  to atomic units using server decimals. This requires provider support for the
  same-asset route; rejection leaves the panel without an address. No arbitrary amount or direct-wallet
  fallback is substituted. The UI shows the exact input, minimum received after
  fees, refund destination and deadline. Editing the amount hides old instructions.
  Wallet/session changes close the drawer and discard
  pending results. Memo-required deposits show the memo and omit address-only QR
  codes. Expiry removes the QR and copy target until instructions are renewed.
  Receiving uses no local signer and does not invoke the MFE swap workflow.
  Exchange navigates to Token Exchange. The hero reads
  `GET /api/v1/portfolio`, passing the backend-selected wallet address and
  CAIP-2 network when available. It renders both USD value and token
  quantities.
  While the first valuation is in flight the hero shows `Loading…`; zero is
  displayed only after a successful read. Same-wallet refreshes retain the
  previous value and show failures explicitly. Portfolio is fetched once per
  session/account and refreshed after swaps, wallet generation, or an
  explicit balances refresh — not on every session tick. The wallet address
  pill above the balance is omitted — wallet identity and token balances live
  in the Wallets list. Wallet setup is not a blocking interstitial.
- Connected wallets on `/profile` render as one compact list: primary wallets
  show a small neutral Active label above the address, then address + copy and
  network meta. The bottom row pairs a connection status (link icon + green
  Connected, or link_off + neutral Disconnected / Connecting / Restoring) with
  an outlined Disconnect or Reconnect action. Disconnected primary also shows
  a short “Reconnect to sign transactions” hint under the wallet meta (no
  bordered banner). Make active remains for non-primary wallets; Remove for
  external linked wallets. On mobile the header keeps Connect another on the
  right and the bottom row wraps cleanly on narrow screens. The header Connect
  another control stays available whenever linked wallets exist or a live
  session is connected. The last-connected strip remains only when the account
  has no linked wallets but browser history still has a wallet.
- Profile **Balances** hide zero balances by default (with a Show zero balances
  toggle), show token icon + symbol on the left, and USD (primary) with a
  compact token amount (secondary) on the right. USD uses two decimals,
  `<$0.01` for dust, `$0.00` for zeros, and `Price unavailable` when pricing is
  missing. Rows sort by USD descending with unpriced non-zero balances after
  priced holdings. Asset ids and cache metadata stay out of the UI.
- Legacy `/generate-wallet` links redirect to `/profile`.
- Sidebar **Profile** opens `/profile`. The header account icon opens
  `/settings` (agent preferences, 2FA/passkey security, sessions, and
  sign-out — balance/holdings UI removed). The header also shows a
  notifications control and a wallets control beside the account icon. Wallets
  opens the existing wallet MFE drawer; notifications remains a UI placeholder
  until a feed is wired.

Profile boundary rules:

- `ProfileComponent` owns presentation state and formatting only.
- `ProfileFacade` owns wallet, passkey, balance, Add Funds asset loading, and
  navigation workflows and is the component's only integration dependency.
- `ProfileActivitySource` supplies one activity snapshot for the activity panel
  and swap-onboarding progress. The temporary mock implementation is
  component-scoped and can be replaced by a backend adapter without changing
  the component.

## 5. Execution Flows (Banking-grade approach)

Complex flows (swap, transfer, payout, order execution) must be represented as explicit workflow services.

Recommended flow states:

- `idle`
- `validating`
- `requestingQuote`
- `awaitingUserSignature`
- `submittingTransaction`
- `confirming`
- `completed`
- `failed`

Workflow requirements:

- Each transition is explicit and logged.
- Each failure state maps to a known recovery action.
- Retries use policy-based limits (no infinite loops).
- UI consumes state from facade/workflow; UI does not orchestrate flow.

## 6. State Management Strategy

Use split-by-scope state, not one giant global store.

- Global state (small and durable):
  - auth/session
  - network/account context
  - feature flags and user preferences
- Domain state (feature-local):
  - market/quote/transaction form state
  - portfolio and filter state
- Ephemeral UI state:
  - dialog visibility
  - temporary view selections

Recommended primitives:

- Angular Signals for local/domain state
- RxJS for async streams and integration boundaries
- Introduce heavy global store only if cross-domain complexity demands it

## 7. Subscription and Side-effect Policy

- Prefer `async` pipe and `toSignal()` in components.
- Use `takeUntilDestroyed()` or `DestroyRef` for service/facade subscriptions.
- Do not leave unmanaged subscriptions.
- Keep side-effects in facades/workflows, not in presentational components.
- Ban "naked subscribe" in components except one-shot UI actions with clear lifecycle.

## 8. Storage Policy

Storage must be tiered and explicit by data class.

- In-memory:
  - runtime flow state and sensitive transient data
- `sessionStorage`:
  - tab-scoped transient, non-sensitive flow context
- `localStorage`:
  - non-sensitive preferences only
- IndexedDB:
  - larger non-sensitive caches (token metadata, market snapshots)

Never store:

- private keys
- sensitive credentials
- secrets or signed payloads beyond safe transient usage

Version all storage keys and support migration:

- Example: `app:v1:preferences`, `app:v1:market-cache`,
  `app:v1:client-rpc-preferences` (see [Client RPC settings](client-rpc-settings.md))

## 9. Logging, Telemetry, and Audit

All critical flows require structured logs.

Standard fields:

- `traceId`
- `sessionId`
- `flowName`
- `step`
- `result`
- `durationMs`
- `errorCode`
- `retryable`

Requirements:

- Propagate correlation IDs to backend where supported.
- Log major workflow transitions and terminal failures.
- Keep logs actionable, minimal, and privacy-safe.

## 10. API Contract Rules (NestJS BFF)

- Version APIs from day one (`/v1/...`).
- Use typed DTOs and host-owned mapping to domain models.
- Standardize error shape:
  - `code`, `message`, `retryable`, `details`
- Never pass raw backend DTOs directly to UI components.
- Validate boundary responses before domain mapping.

## 11. Host <-> MFE Contract Rules

Contract levels:

- Level 0: build/runtime wiring (remote URL, exposed modules)
- Level 1: mount/navigation contract
- Level 2: data contract (typed inputs/outputs)
- Level 3: event contract (versioned event names and payload schema)
- Level 4: operational behavior (errors, loading, auth/session assumptions)

Contract change policy:

- Prefer additive changes.
- Mark deprecations before removal.
- Update host and MFE docs together for Level 2+ changes.

## 11.1 dApp Communication Layer

The communication layer is a protocol, not an implementation detail.

Channels:

- Runtime channel (Host <-> MFE)
  - mount lifecycle, typed inputs/outputs, versioned events
- API channel (Host <-> NestJS BFF)
  - request/response DTOs, standardized errors, correlation IDs
- State normalization channel (Host internal)
  - adapters map external payloads to host-owned domain models

Required runtime events (wallet baseline):

- `wallet.connected`
- `wallet.disconnected`
- `wallet.accountChanged`
- `wallet.chainChanged`
- `wallet.txSigned`
- `wallet.error`

Required event payload envelope:

- `eventVersion`
- `traceId`
- `timestamp`
- `source`
- `payload`

Protocol governance:

- Event and API changes are additive by default.
- Breaking payload changes require version bump and migration note.
- Host and MFE release notes must reference matching contract updates.

## 12. Suggested Frontend Structure

Baseline structure for this repository:

- `src/app/core`
  - app bootstrap, interceptors, providers, global configuration
- `src/app/shared`
  - reusable stateless UI and utility helpers
- `src/app/domains/<domain>/ui`
  - pages and domain components
- `src/app/domains/<domain>/application`
  - facades, workflows, use-cases
- `src/app/domains/<domain>/data-access`
  - API clients, adapters, mappers
- `src/app/domains/<domain>/models`
  - domain types and interfaces
- `src/app/mfe-contracts`
  - host/MFE event names, payload contracts, boundary types

## 13. Minimum Quality Gates

Before merge:

- `pnpm run lint`
- `pnpm exec ng test --no-watch --no-progress --browsers=ChromeHeadlessNoSandbox`
- `pnpm run build-prod`

Integration checks:

- Host starts and resolves configured wallet remote entry.
- Wallet mount flow works on happy path.
- At least one backend-connected flow validates mapping + error handling.
- Fallback UI appears for remote/API failures.

## 14. Decision Checklist (for new features)

For every new feature, answer:

1. Which layer owns this behavior?
2. Is this host logic or MFE logic?
3. What contract is introduced/changed?
4. Where is state stored and why?
5. What failure modes exist and how are they recovered?
6. What logs/telemetry are required for supportability?
7. Which communication channel(s) are touched and what version changes are needed?

If these answers are not explicit, implementation should not start.

## 15. Authentication and Session Flow

The host owns top-level auth routing and session restoration. The wallet MFE owns
provider login, passkey linking, and wallet modal workflows.

### Public routes

Login is optional. Guests can browse the shell without a session.

| Route                 | Purpose                 |
| --------------------- | ----------------------- |
| `/`                   | Token Exchange          |
| `/farm`, `/proposals` | Product pages           |
| `/home`               | Placeholder shell page  |
| `/transactions`       | Full swap activity (`app-swap-history`) |
| `/history`            | Redirects to `/transactions` |
| `/login`              | Returning-user sign in  |
| `/register`           | New account creation    |
| `/terms`              | Post-auth Terms gate (session required) |

`/login`, `/register`, and `/terms` render outside the main shell (no
header/sidebar). Route prefixes are owned in
`src/app/core/routing/auth-shell.routes.ts` and applied by `LayoutComponent`
via `*ngIf` — do not duplicate them in `index.html`.

### Protected routes

| Route              | Guard       | Purpose                                                |
| ------------------ | ----------- | ------------------------------------------------------ |
| `/profile`         | `AuthGuard` | Balance hero, onboarding portfolio, activity, wallets  |
| `/settings`        | `AuthGuard` | Agents, security, account (legacy `/portfolio` redirects here) |
| `/generate-wallet` | `AuthGuard` | Legacy redirect to `/profile`                          |
| `/terms`           | `TermsGuard` | Scroll-to-agree Terms; requires session, skips if already accepted |

### Login methods on `/login`

The login page always offers these social entry points:

- Passkey
- Google
- Apple
- Telegram

Email code login remains available as a fallback form.

Passkey UX rule:

- Passkey is always visible on `/login`.
- If the user has not enabled passkey in profile yet, the host maps provider
  errors to a friendly message that directs them to sign in with Google, Apple,
  or Telegram first, then enable passkey from `/profile`.

### Session policy

`AuthGuard` applies only to protected account routes. Public shell routes must
not wait on the provider or redirect to `/login`.

On public routes the host still restores `AuthSessionService` once the auth
provider reaches `ready` and a provider access token is available. That keeps
the header profile control in sync with a valid provider session (for example
after refresh on Token Exchange) without blocking navigation.

`AuthGuard` behavior:

1. Allow navigation when `AuthSessionService.session` is already populated and
   the current Terms version is accepted for that user.
2. Otherwise wait for the auth provider to reach a terminal state.
3. Attempt `AuthSessionService.refresh()` when the provider is `ready`.
4. Redirect to a **localized** `/login?returnUrl=<safe-path>` (via
   `preferredLocalePath`) when there is no valid session and refresh cannot
   restore one. Unprefixed `/login` locale redirects drop query params.
5. Redirect to a **localized** `/terms?returnUrl=<safe-path>` when a session
   exists but the current Terms version is not accepted (covers refresh and
   deep links into protected routes). `TermsGuard` similarly sends guests to
   localized `/login` so `returnUrl` survives.

Logout clears host session state and navigates to Token Exchange (`/`).

### Terms acceptance (host prototype)

After successful login/register, the host routes through `/terms` when the user
has not accepted `CURRENT_TERMS_VERSION`. Titles:

- First acceptance: **Terms and Conditions**
- Prior acceptance of an older version: **Our Terms of Service have changed**

Acceptance is stored per backend `user.id` in localStorage under
`craftscript.termsAcceptance.v1.prototype`. This is an explicit browser-local
prototype — it does not sync across devices or browsers. Replace with a
backend-backed acceptance record before production multi-device enforcement.
If `localStorage` writes fail (quota/blocked), the host keeps acceptance in
memory for the current tab so AuthGuard does not bounce back to `/terms`.
Wallet MFE is out of scope: Terms are host UX after a normalized session exists.

`I agree` stays disabled until the Terms panel is scrolled to the end (or the
content fits without overflow). `returnUrl` from login is preserved through the
Terms step.

### Post-auth wallet onboarding

Account creation or login without linked wallets still enters the app shell
after Terms acceptance. The host routes to `/profile`, which shows a `$0.00`
balance hero and an Onboarding portfolio card.

First-time setup on `/profile`:

- Connect or generate a wallet (MFE modal or host auth-session bridge)
- Enable passkey or 2FA
- Complete five swaps on Exchange
- Stay on `/profile` after a wallet is created or linked

Legacy `/generate-wallet` links redirect to `/profile`. Returning users with
linked wallets continue to the safe `returnUrl`.

### Active-wallet reads and signing

The backend primary wallet is the selected identity. `ActiveWalletFacade` owns
root-lifetime balance state, scoped to authenticated user/session, wallet and
network. Profile, Trade, wallet details and token selection share that state.
A live connector is required only for signing; missing connectivity does not
block authenticated BFF balance or portfolio reads. Profile's root facade caches
valuation for the same identity/network and always sends both to the BFF.

Requests cancel on identity changes; logout clears account data. Route changes
retain rows and revalidate expired data. Refresh, focus and settled swaps retry
reads without fabricating zero balances. Remembered network preferences are
user/wallet-scoped display context and never proof of signing capability.

### Dynamic exchange catalog and funding families

The backend's complete 1Click catalog is refreshed on the existing minute timer.
New asset variants appear without a host release. Removed routes invalidate their
selection's quote/review; changed contract, decimals or execution identity require
a fresh quote. Price-only refreshes preserve the current selection and quote.
`sourceNetwork` and `balanceAssetId` are backend metadata; host filters and balance
matching consume them. The backend still validates every execution against a
fresh catalog and rejects unsupported/unconfigured funding networks.

Receiving is independent of the connected source wallet. Destination addresses
are validated for the selected network. XRP optionally accepts a uint32 tag,
carried as `destinationMemo` through preview, executable quote identity and review.
An XRP X-address cannot also provide a separate tag. Other memo types remain
unsupported. Tagged requests require remote `destinationMemoVersion: '1.0.0'`.

Connected-wallet sources include the shared EVM adapter, NEAR, TON, Solana
(Phantom / Solflare / Jupiter) and UniSat on Bitcoin mainnet. Their CAIP
identifiers and balance aliases come from the BFF catalog. The host carries
provider-neutral Solana/Bitcoin transaction envelopes and mirrors Solana
`WalletConnectorId` values; the MFE owns all wallet/provider I/O. Bitcoin never
enters the Intents signature path. Unsupported chains have no manual
external-deposit fallback. Bitcoin forks and Solana Token-2022/non-associated
source accounts need further adapter support. Deploy BFF, MFE, then host;
RPC/Esplora configuration must be enabled separately by the operator. No
real-value transfer is part of tests.

### Balance-only networks

The linked-wallet holdings board uses the additive backend `balanceNetwork`
field, falling back to `sourceNetwork` for older API versions. The separate
field permits reads on networks without a funding adapter. For HyperCore, the
catalog mapper uses the backend route type to enable spot balance reads for HIP-1
assets. Other HyperCore routes remain in the catalog and are skipped by holdings
reads. HyperCore signing, wallet linking, and swap funding are unavailable. Other
new families require an existing linked address of the corresponding chain type.
The source-token picker shows balance-only holdings with funding disabled.
Destination-token selection remains independent. Missing or stale reads mark
only the affected token rows as incomplete. Totals use the available holdings.
