# Exchange page reference

The default route (`/`) renders the Token Exchange screen inside the host shell.
The page is public: guests can browse indicative prices and markets without a login
session. Indicative estimates exclude destination delivery fees. A delivery quote
requires a connected wallet and a recipient for cross-network swaps. Connecting a
wallet is required only to submit a swap.
Treat this document as the product baseline when changing the page structure,
behavior, or styles.

## Ownership and source files

| Area                      | Route                      | Primary files                   |
| ------------------------- | -------------------------- | ------------------------------- |
| Header and wallet control | Global                     | `src/app/components/header/`    |
| Sidebar navigation        | `/`, `/farm`, `/proposals` | `src/app/components/sidebar/`   |
| Application frame         | Global                     | `src/app/components/layout/`    |
| Token Exchange page       | `/`                        | `src/app/pages/home/`           |
| Exchange styles           | `/`                        | `src/styles/exchange-page.scss` |
| Recent activity styles    | `/`, `/transactions`       | `src/styles/swap-history.scss`  |

Wallet connection lives in the header through `app-wallet-bar` from the wallet
MFE. Submitting a swap also requires a connected wallet.

## Page structure

The page contains:

1. An intro banner with the Token Exchange title and CraftScript subtitle.
2. A swap panel with token selectors, amount fields, rate details, and the
   wallet-aware primary action.
3. A market panel with pair summary, timeframe controls, relative-performance
   chart, Market/Product mock labels, and supporting note text.
4. A full-width recent-activity table below the two-column top section.

On desktop, the top grid uses a `42% / 58%` split for the swap and market
panels. At `1100px` and below, the panels share one flip card: Market Overview
sits on the back face, and a chart (`show_chart`) control in the swap header
rotates the card 180° to reveal it. The same control on the market face rotates
back. Card height is measured from the active face so content does not overflow.
The inactive mobile face is inert; flipping moves keyboard focus to the visible
face's chart toggle. Both faces remain interactive on desktop.
While the market face is open, the chart control keeps an orange icon and
border; closed uses the default border. Desktop keeps both panels visible side
by side (no flip chrome). On narrow screens, token Website / Whitepaper /
Explorer links render as plain text and socials as bare icons with larger tap
targets.

### Swap panel

| Block          | Markup            | Behavior                                                                                                                                                 |
| -------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Header         | `.panelHeader`    | Title, mobile chart flip control, and swap settings                                                                                                      |
| From row       | `.swapRow.first`  | Token selector, clickable max balance, amount input, USD estimate                                                                                        |
| Flip control   | `.swapCircle`     | Swaps the selected tokens and reloads market comparison                                                                                                  |
| To row         | `.swapRow`        | Token selector, clickable max balance, quoted amount, USD estimate                                                                                       |
| Details        | `.stats`, `.stat` | Rate, price impact, editable slippage, and network fee. Empty amount hides rate / impact / min received and shows a short hint; slippage stays available |
| Primary action | `.connectMain`    | Confirms a fresh balance, then opens MFE review. Disabled state is muted charcoal; enabled restores the orange CTA                                       |

Token selectors open `app-side-modal` with `app-token-select-panel`. Amount
editing, paste guards, and decimal validation remain owned by `HomeComponent`.
Clicking a usable From balance prefills the From amount and quotes exact input.
Native assets use the backend spendable estimate, reserving storage and gas;
final preparation validates actual funding again. Destination balances are
read-only. Both amount fields stay editable. Typing a sell amount uses
`EXACT_INPUT`. Typing a receive amount uses `EXACT_OUTPUT`, keeps that receive
amount fixed, and requests its input cost. Clearing the receive amount returns
to exact input. The quote mode participates in cancellation and preparation
identity.
The swap-panel settings button and the Slippage row open the shared
`cs-swap-settings` form (`@vodis/cs-ui`) inside the same right-hand
`app-side-modal` slide dialog used for token selection (full-height sheet on
mobile). It sets the route (`direct` or `cross-chain`), privacy (`public` or
`confidential`), and slippage presets (`0.1%`, `0.25%`, `0.5%`, `1%`, `3%`)
plus custom input. Done applies the draft; × / backdrop / Esc discard it.
Choosing a route selects a destination token on a matching network when one
exists. The token selector still lists every destination network; picking a
token makes the route follow that pair. The host stores slippage as basis
points (default `50` = `0.5%`) and includes slippage and the privacy choice in
dry quote and review intent payloads.

### Market panel

The market panel supports Price, Volume, and Liquidity views and the `1H`, `1D`,
`1W`, `1M`, and `1Y` comparison windows. Default selection is `1W` on first load;
the user’s chosen window is kept when the pair changes in the same session. The
host requests the selected `timeframe` from `GET /api/v1/markets/comparison`.
BFF lookback/granularity guidance: `1M` ≈ 4h points, `1Y` ≈ 1d points. When a
token has less history than the window, the chart shows available points with a
short “limited history” note.

The relative-performance chart renders the quote-token move minus the base-token
move. Keep the summary column compact so the chart retains most of the available
width. The Advanced Chart entry control is hidden for now; advanced market view
state and `app-live-chart` wiring remain in `HomeComponent` for a later return.

Under the chart, the right-hand info area shows temporary **Market** and
**Product** mock labels (`Spot` / `Token Exchange`) until the BFF exposes real
metadata.

Directly under the pair summary inside the same market panel, a compact
**Token marketing** block shows From (left) and To (right) in a CoinMarketCap-
style row layout: muted labels on the left, compact pills/icons on the right.
Market Cap is shown only when
`GET /api/v1/markets/snapshots` returns a positive `marketCapUsd` — host mocks
are not used for that figure, so a failed/empty snapshot does not invent values
like `$32B`. Website, Whitepaper, Socials, and Explorers still use host-owned
mocks in `token-project.mock.ts` until those snapshot fields exist. Explorers
prefer the selected token’s network and contract via `explorerUrlForToken`, so
bridged assets (e.g. USDC on Base) do not open the Ethereum mock link. Price and
24h Volume are omitted from this block (pair price stays in the market summary).
Technical fields (Network, Contract, Decimals) are omitted. On viewports
`<= 1100px` the two columns stack. Website / Whitepaper chips sit on their own
row under each token name; social and explorer targets wrap with larger tap
areas on narrow screens.

### Recent activity

The compact home panel (`.activity` → `app-swap-history` with `compact`) and
the Exchange history page (`/transactions` → same component, full list) share
one component. `/history` redirects to `/transactions`. v1 is Exchanges-only
(no multi-tab product history).

Desktop uses an aligned table (relative time, pair, paid, received, status,
explorer). At `<= 1100px` rows use a dense card list: pair + inline
`paid → received` with a status chip, then relative time and explorer. Row
click opens a right side-modal with full amounts (copyable), recipient,
reference, refunded amount when present, Check status, and explorer. Display
amounts cap at 6 fraction digits (tiny non-zero values show `<0.000001`); the
full precision stays in tooltips and copy actions.

Status chips are coarse product labels: Quoted, Processing, Completed,
Refunded, Failed. Paid/Received meta still distinguishes Quoted / Sent /
Expected / Settled under those chips.

Compact mode shows up to 8 latest rows and links to `/transactions` via the
locale-aware orange “View all →” control. The full page adds a “← Back to Trade”
link to `/`, status/pair/rows filters (synced to the URL query), Export CSV, and
cursor pagination (Latest / Older swaps). Section titles: “Recent activity” on
Trade, “Exchange history” on the full page. Refresh disables and spins while a fetch is in flight and
keeps previously loaded rows visible. Empty copy is “No swaps yet” with muted
“Your swap history will appear here.” Loading and error states include Retry;
failed refreshes retain the last loaded exchanges and pagination cursor with a
stale-status warning. Explorer links come from validated settlement receipts.
Mobile content clearance for the home-indicator safe area is owned by the shell
main content padding.

## API and asset ownership

| Action            | Endpoint                                  | Owner                             |
| ----------------- | ----------------------------------------- | --------------------------------- |
| Dry quote         | `POST /api/v1/quotes/one-click`           | NestJS BFF                        |
| Market comparison | `GET /api/v1/markets/comparison`          | NestJS BFF                        |
| Wallet balances   | `POST /api/v1/balances`                   | NestJS BFF                        |
| Final preparation | `POST /api/v1/swaps/prepare`              | Wallet MFE through host transport |
| Swap submission   | `POST /api/v1/swaps/execute`              | Wallet MFE through host transport |
| Settlement status | `GET /api/v1/swaps/status/:preparationId` | Wallet MFE through host transport |

Client token metadata in `HomeComponent.exchangeTokens` is display and
bootstrap data only. The backend is authoritative for tradability, chain
mapping, quote validation, and execution eligibility.

The host requests every backend-allowlisted asset for the connected wallet's
CAIP-2 network, splitting the catalog into API requests of at most 20 asset ids.
Balance responses are matched by exact `network` and `assetId`, never display
symbol, and a response containing a different wallet or network is rejected. A
response with `meta.partial: true` is shown as incomplete even when it contains
usable rows. Expired or `stale: true` values may be retained as last known context but
must not authorize a swap. The UI must not substitute demo or zero balances when
the backend has no fresh result, and failed requests remain retryable after
provider initialization or a transient backend failure.

Both token selectors use two steps in the same drawer. First, backend-provided
assets are grouped by display symbol (for example ETH), with a total across the
user's active linked wallets. This is display grouping only: it does not assert
that same-symbol contracts are interchangeable. Wrapped/native symbols remain
separate. Search matches names, symbols, networks, contracts and asset IDs; a
matching variant makes its group visible.

Selecting a group always opens its network/asset variants, even for one variant.
Each variant retains its exact contract and execution identity. From displays
compatible linked funding wallets under each variant; choosing one saves that
wallet as the backend primary wallet and sets the chosen network as explicit
product context for the current session. Live signer events cannot silently
replace that network choice; the MFE must still validate/reconnect the signer
before execution. Destination selection changes no wallet selection. Back keeps
the search; closing/reopening resets the picker.

The linked-wallet balance facade uses backend `balanceNetwork` metadata with
`sourceNetwork` as a fallback and requests compatible holdings in batches of at
most 20 assets, with at most three network targets in flight. It rejects
mismatched response provenance and clears/cancels reads on logout, account
changes and drawer close.
Totals use exact raw-amount arithmetic and deduplicate wallet address, network
and canonical balance identity. Missing reads are unavailable, never fabricated
zeroes; partial or expired values are marked incomplete/last known and can be
retried. Networks lacking compatible linked wallets remain visible. Guests can
browse/select exact assets without balance reads.

Combined balances are informational. Max amount, quotes and final funding checks
use the selected wallet's exact asset/network only. The backend remains the asset
and execution authority, and unsupported routes remain blocked by the existing
funding/recipient checks. The existing asset, balance, primary-wallet and MFE swap
contracts are reused without a version change.

### Native NEAR identity

Balance/display identity and execution identity are intentionally separate:

- Native NEAR uses canonical balance asset id `near:native` and symbol `NEAR`.
- Wrapped NEAR uses NEP-141 asset id `nep141:wrap.near` and symbol `wNEAR`.
- Wrapped NEAR on every network keeps the `wNEAR` label and `Wrapped NEAR`
  name. It is never grouped under `NEAR` or combined with native NEAR balances.
- `PUBLIC_NEAR` remains its own NEP-141 token and is never a native-balance
  fallback.
- Native NEAR quotes use `nep141:wrap.near` as the provider asset identifier,
  with `ORIGIN_CHAIN` deposit and refund routing. The wallet sends native NEAR
  to the prepared 1Click deposit address; it does not sign a transfer from an
  unfunded Intents account. USDC delivery remains on the destination chain.
- Deposit submission remains pending until provider settlement succeeds. Deploy
  the backend preparation storage change, then wallet settlement tracking,
  then the host routing change. No contract version or schema change is needed.

The missing native balance was caused by mapping the backend wrapped-NEAR asset
to a display token named NEAR and then matching balances against that NEP-141
id. Portfolio used the shared connected-wallet balance feed, whose native row is
`near:native`, so Trade could not match the known native row and displayed an
unavailable/zero-like balance. Trade now consumes the same
`ConnectedWalletBalancesFacade`, preserves exact asset ids during filtering and
deduplication, and invalidates shared balance requests on account or network
changes.

### Active wallet and automatic balances

The authenticated backend wallet list owns the active selection through
`isPrimary` and `PATCH /api/v1/wallets/:walletId/primary`. Profile and Trade
consume `ActiveWalletFacade`; browser connection history does not select an
account wallet. An available primary wallet is restored after session loading,
and a matching live MFE connection is required to sign. A linked wallet without
that connection remains readable; signing actions offer the standard connection flow.

The facade shares balance loading across Profile and Trade once session,
selected wallet, and network are resolved. Requests are scoped to account,
session, wallet, and network; switching context cancels old subscriptions and
clears their rows. Manual Refresh retries failures, and confirmed settlement
refreshes balances. A closed wallet drawer does not mount another balance view.
Late wallet-list responses cannot overwrite an active primary-wallet mutation.

Review accepts a valid dry-run preview for the authenticated backend-selected
wallet. The host checks product inputs, source balance freshness, network and
quote expiry. Quotes do not require a connected or verified browser signer.
There is no separate host **Verify wallet** action or safety-provider gate.

When the user opens review, the MFE reconnects the selected provider if needed,
checks the live account/network and confirms backend ownership before final
preparation. Existing verified NEAR links are reused without another message
signature; a missing ownership marker requires the initial link proof. The
transaction or intent approval remains an explicit action after review. Wallet
or user changes cancel pending readiness and prevent stale execution.

### Quote and review lifecycle

The host owns amount/token/settings input and debounced dry quotes. A dry quote
does not require a spendable balance, so the user can preview a route before
the wallet can fund it. Every quote-affecting value is part of the request key.
Changing or invalidating input clears the preview and cancels the active
observable; a monotonic request version additionally prevents late responses
from updating state. Displayed balances are context only. The host does not
block the dry quote on a missing, stale, or insufficient balance, and it does
not show a balance-loading error.

The connected-wallet action is `Review` and is enabled for a current, unexpired
preview with no newer request pending. A pristine empty amount keeps the
`Review` label (disabled). After the From amount field is edited, an empty or
zero amount shows `Enter a valid amount.` inside the button. Other blocking and
recovery messages (quote failures, unsupported funding, balance checks, and
similar) also replace the button label instead of rendering above it. If a dry
quote request fails, the button shows the error copy and stays clickable to
retry while the form is still valid.

`Review` confirms the source balance with a fresh backend read for the linked
address and starts the executable (`dry: false`) preparation at the same time.
If that balance check fails, the host cancels the preparation and replaces the
button label with the failure, for example `Insufficient NEAR balance`. A
confirmed balance opens the wallet MFE in the existing right-side drawer with a
versioned immutable swap intent. The confirm panel (`SwapReviewPanel` in
`cs_mfe-wallets`) uses the Confirm swap layout: header (`REVIEW TRANSACTION` /
`Confirm swap`), You pay / You receive summary card, bordered Swap details and
Wallet & recipient lists, collapsed Advanced details, a live `mm:ss` quote
countdown, and a pinned footer with **Confirm in wallet**. Amounts use en-US
grouping (`10,691.0948`) in both the Trade form and the panel. Missing optional
values are omitted or shown as `Unavailable` (never raw `—`). When the quote
expires, Confirm is disabled and the panel offers Refresh quote. The dialog
adopts the executable quote already in flight and renders its result, or an
error with a requote action when preparation fails. The MFE owns final amount
disclosure, expiry/retry state, reconfirmation within slippage policy, wallet
signing, single-flight submission, and the success callback. Authenticated BFF
calls remain host transport services so the MFE does not duplicate session or
API-client logic. The dialog receives the v2 product input and current preview.
Dry quote configuration stays with the MFE; Review starts the executable
preparation in
parallel with the balance check and cancels it when the balance cannot fund
the swap.

Executable preparation and requotes preserve `sourceAssetId` and `network`;
both fields are part of the in-flight quote identity. Balance confirmation
uses the same backend-provided `balanceAssetId` and canonical asset matching
as displayed holdings, restricted to the requested account and network.

Final preparation sends the user's bearer token; the BFF checks that the signer
is an active wallet link before the MFE asks the wallet to sign. Deploy this host
change before enforcing the authenticated preparation endpoint in the BFF.

Exchange balances represent assets in the connected wallet. Both dry quotes
and final preparation use `depositType: ORIGIN_CHAIN`, `refundType: ORIGIN_CHAIN`,
and `recipientType: DESTINATION_CHAIN`. A NEP-141 execution asset identifier
identifies the token; it does not mean the wallet has an Intents balance.
Confidential mode is unavailable for this wallet-funded flow until its separate
1Click confidentiality contract is supported. Never substitute
`CONFIDENTIAL_INTENTS` funding for a wallet balance.
Native NEAR deposits are supported. The MFE rejects other origin-chain deposits
before confirmation until their chain/token transfer adapters are implemented.
The MFE discloses the source wallet and recipient, requests a wallet transfer,
and tracks settlement through the BFF. Existing Intents-balance callers may
still sign the provider-generated message and submit it through the backend.
The MFE selects `one-click` in both preview and final preparation requests so the BFF does
not substitute a solver-relay quote for this flow.
An intent hash confirms submission. Only `SUCCESS` confirms settlement;
`REFUNDED` and `FAILED` are shown separately.

## Styling contract

Keep exchange-specific rules scoped below `.exchange-page` in
`src/styles/exchange-page.scss`; do not leak them into global shell styles. Use
the canonical tokens and dimensions in the [branding guide](branding.md).

Important page targets:

- swap panel padding: `24px`
- market panel padding: `24px 28px`
- swap row height: `112px`
- stats row height: `70px`
- swap panel minimum desktop height: `560px`, growing with disclosure and recovery text; market panel height: `560px`
- market summary/chart grid: `104px / 1fr`
- numeric amount font: `Aeonik Fono` through `.amount`

## Change checklist

1. Change the home template structure only when the product layout changes.
2. Mirror class renames in `src/styles/exchange-page.scss`.
3. Preserve wallet gating, token selection, quote submission, and comparison
   reload when flipping tokens.
4. Verify both the desktop split and the mobile single-column breakpoint.
5. Run lint, unit tests, and the production build.
6. Run `pnpm run e2e` for changes to the shell, header, sidebar, or exchange
   page chrome.

Shell regression coverage lives in `e2e/shell-layout.spec.ts`. It protects the
64px header, content alignment, persistent divider, one-seventh desktop sidebar,
and shared grid row for the sidebar, divider, and routed content.

### Wallet swap request ownership

Home sends asset metadata, amount, recipient, expected account/network, slippage,
and privacy choice to the MFE through `SwapQuoteGateway`. It does not construct
provider funding/authentication fields or deadlines. The host keeps debounce,
refresh, cancellation, HTTP/session transport, and display; the MFE returns
quote action guidance and resolves the live wallet context. See the
[v2 wallet swap contract](../src/app/mfe-contracts/README.md#wallet-swap-contract-200)
for compatibility and deployment order.

The MFE shows exchange progress and a receipt after confirmation. Its additive
`onSwapSettled` callback refreshes wallet balances after confirmed completion or
another terminal provider result; submission alone is too early to show the
updated destination balance. Closing the receipt remains a user action.

Balance loading is independent of connector restoration. The shared root store
survives route subscriptions, retains same-wallet rows while revalidating, and
rejects responses from previous user/wallet/network contexts. Empty, loading,
partial and failed reads have distinct UI states. Asset matching uses canonical
IDs plus network, including equivalent NEP-141 prefixes and EVM native-address
sentinels; native NEAR and wrapped NEAR remain separate holdings.
Partial refreshes replace successfully read assets and retain missing holdings
as stale within the same user/wallet/network context. A complete response
replaces the retained holdings, including confirmed zero or empty balances.

### Balance refresh, USD estimates and wallet funding

Ordinary refreshes retain the current balance label without a freshness suffix.
Concurrent refresh requests coalesce into one pending refresh; a wallet/network
change cancels old work and clears the queued refresh. Internal freshness still
controls eligibility; partial/error responses never become authoritative balances.
The UI never renders the word “stale”.

Swap USD estimates multiply canonical decimal amounts by the exact asset's
backend price using integer arithmetic and round to cents (`0.146146` USDC at
`0.999734` USD becomes `$0.15`). Missing asset prices display `—`; symbol-based
market comparison prices are not a fallback. Positive sub-cent values show
`<$0.01`. Display grouping is never reparsed as a canonical amount.

Origin-chain transfers now use the additive wallet funding contract documented
in `src/app/mfe-contracts/README.md`; the backend, MFE, and host must be rolled
out together in that order. A valid dry quote alone does not prove wallet
ownership, available gas, or an executable transfer adapter.

The assets API provides optional `balanceAssetId` for native provider routes.
The host matches it to native RPC holdings while preserving `assetId` for quotes
and execution. Native classification is backend-owned and never inferred from
a missing contract or display symbol.

USD swap estimates consume asset-ID-bound prices from the BFF asset list. Prices
refresh every minute without changing selected assets, amounts or active quotes.
Overlapping refreshes are coalesced. Missing, invalid, future or older-than-five-minute
`priceUpdatedAt` values render an unavailable estimate (`—`), including when refresh
requests fail. Symbol-based market snapshots never substitute for an asset price.

### Durable swap recovery

- The host supplies `startSwapAttempt` and `recordSwapOutcome` transports. A
  failed initial history write prevents a wallet send. Later notification failure
  never causes another transfer; the persisted preparation is reconciled instead.
- Rollout: backend history migration and APIs, then wallet MFE, then host.
  Existing history columns may remain during an application rollback. Do not
  remove them while any version uses them, and do not delete recovery records.

### Swap UX and recovery contract

- `POST /api/v1/quotes/preview` provides indicative prices for guests and
  connected wallets with a missing cross-network recipient. The BFF uses its
  anonymous Intents pricing configuration and returns amounts with a 30-second
  display lifetime. Trade labels the estimate and shows delivery limits only
  after a wallet quote. Saving a valid recipient requests that quote and opens
  Review when it is ready for the current wallet and route. Wallet or route
  changes cancel the pending review, and leaving Trade stops quote refreshes.
- Quote refresh follows the preview expiry with a five-second safety margin,
  bounded between five and sixty seconds. A successful refresh clears errors;
  pending refreshes and failed refreshes cannot authorize Review.
- `GET /api/v1/swaps/policy` supplies the current slippage maximum. Settings
  warn at 3% and above. The server remains authoritative if policy loading fails.
- Executable preparation errors are normalized in the host `prepareSwap`
  service (`WalletsComponent`). Recovery copy is keyed by the backend error
  code (`swapRecoveryMessage` / `swapPrepareRecoveryMessage` in
  `swap-flow-error.ts`); unknown prepare codes get a neutral generic message,
  never raw provider prose or an unsupported-network message. The MFE still
  receives the HTTP `status` and body so it can detect wallet authorization
  failures.
- `SLIPPAGE_EXCEEDED` on the active review closes its drawer and shows an inline
  warning in the swap card. A valid rejection can suggest a setting based on
  the failed quote's shortfall with a buffer. The quick action is available
  after the current BFF policy confirms that the suggestion is within both
  the server and settings editor limits. Suggestions at or above 3% require
  explicit confirmation. A replacement preview clears the guidance and any
  confirmation. A late response for the previous quote cannot restore them.
  **Set slippage to X% and retry** requests a fresh preview. That preview
  supplies the amount disclosure and the user still chooses **Review** to
  request a new executable quote. **Slippage settings** opens the editor.
- The v2 wallet contract adds optional `swapType` and `amountInAtomic`; omitted
  mode remains exact-input. Host exact-output requires the remote capability
  `exactOutputVersion: '1.0.0'`, including again when opening review.
- Exact-output `amountIn` includes the provider slippage buffer. Display it as
  Maximum paid without adding slippage again. Requotes disclose changed input,
  require acceptance within the review tolerance and block changes beyond it.
- Native Max calls authenticated `POST /api/v1/swaps/spendable`. This is an
  estimate with gas reserve, not a promise that the final transfer is executable.
  Late estimates are discarded when the form, selected wallet or network changes.
