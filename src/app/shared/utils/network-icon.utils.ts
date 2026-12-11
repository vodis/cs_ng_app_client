import { EXCHANGE_TOKEN_ICON_URLS } from './token-avatar.utils';

const CMC = (id: number) =>
  `https://s2.coinmarketcap.com/static/img/coins/128x128/${id}.png`;

/** DefiLlama chain marks — used when CMC has no dedicated network brand. */
const LLAMA = (slug: string) =>
  `https://icons.llamao.fi/icons/chains/rsz_${slug}.jpg`;

/**
 * Chain / network logos used across the host.
 * Keys match `blockchain` on ExchangeToken / NETWORK_LABELS / cs-assets.
 * CMC ids are verified against CoinMarketCap idmaps (not guessed).
 */
const NETWORK_ICON_URLS: Record<string, string> = {
  // Major L1 / L2
  eth: EXCHANGE_TOKEN_ICON_URLS['ETH'],
  ethereum: EXCHANGE_TOKEN_ICON_URLS['ETH'],
  near: EXCHANGE_TOKEN_ICON_URLS['NEAR'],
  btc: EXCHANGE_TOKEN_ICON_URLS['BTC'],
  sol: EXCHANGE_TOKEN_ICON_URLS['SOL'],
  ton: CMC(11419),
  bsc: CMC(1839),
  pol: CMC(3890),
  matic: CMC(3890),
  avax: CMC(5805),
  arb: CMC(11841),
  op: CMC(11840),
  base: CMC(27716),
  tron: CMC(1958),
  sui: CMC(20947),
  aptos: CMC(21794),
  starknet: CMC(22691),
  scroll: CMC(26998),
  gnosis: CMC(1659),
  bera: CMC(24647),
  cardano: CMC(2010),
  ltc: CMC(2),
  bch: CMC(1831),
  doge: CMC(74),
  dash: CMC(131),
  xrp: CMC(52),
  zec: CMC(1437),
  stellar: CMC(512),
  aleo: CMC(32193),

  // CraftScript EVM networks (cs-assets EVM_NETWORKS)
  monad: CMC(30495),
  plasma: CMC(36645),
  adi: CMC(38185),
  xlayer: LLAMA('x-layer'),
  abs: LLAMA('abstract'),
  hood: CMC(35566), // Robinhood Chain (eip155:4663)
  hlevm: LLAMA('hyperevm'),
  hypercore: CMC(32196),

  // Balance-only / adjacent brands
  fogo: CMC(38356),
  movement: CMC(32452),
  qtc: CMC(17313),
  prl: CMC(15669),
};

/** Matches CHAIN_ID_TO_BLOCKCHAIN in network.utils.ts */
const EIP155_TO_BLOCKCHAIN: Record<string, string> = {
  '1': 'eth',
  '10': 'op',
  '56': 'bsc',
  '100': 'gnosis',
  '137': 'pol',
  '143': 'monad',
  '196': 'xlayer',
  '999': 'hlevm',
  '2741': 'abs',
  '4663': 'hood',
  '8453': 'base',
  '9745': 'plasma',
  '42161': 'arb',
  '43114': 'avax',
  '534352': 'scroll',
  '80094': 'bera',
  '36900': 'adi',
};

/**
 * EVM ids that should show the ETH diamond when they have no dedicated logo.
 * Keep narrow — prefer an explicit NETWORK_ICON_URLS entry instead.
 */
const EVM_FALLBACK_CHAINS = new Set(['eth']);

/** Every host-known blockchain key that must resolve to a logo URL. */
export const NETWORKS_WITH_ICONS: readonly string[] = Object.freeze(
  Object.keys(NETWORK_ICON_URLS).filter(key => key !== 'ethereum' && key !== 'matic')
);

export function networkIconUrl(
  blockchain: string | null | undefined
): string {
  const key = normalizeBlockchainKey(blockchain);
  if (!key) {
    return '';
  }
  const direct = NETWORK_ICON_URLS[key];
  if (direct) {
    return direct;
  }
  // Unknown EVM-family ids still get a chain mark instead of a letter.
  if (EVM_FALLBACK_CHAINS.has(key) || key.startsWith('eip155')) {
    return EXCHANGE_TOKEN_ICON_URLS['ETH'];
  }
  return '';
}

export function normalizeBlockchainKey(
  blockchain: string | null | undefined
): string {
  const raw = String(blockchain || '')
    .trim()
    .toLowerCase();
  if (!raw) {
    return '';
  }
  // CAIP-2 style: eip155:1 / near:mainnet
  if (raw.includes(':')) {
    const [ns, reference] = raw.split(':');
    if (ns === 'eip155') {
      return EIP155_TO_BLOCKCHAIN[reference] || 'eth';
    }
    if (ns === 'near') {
      return 'near';
    }
    if (ns === 'solana') {
      return 'sol';
    }
    if (ns === 'bip122') {
      return 'btc';
    }
    if (ns === 'ton' || ns === 'tvm') {
      return 'ton';
    }
    // oneclick:hypercore → hypercore
    if (ns === 'oneclick' && reference) {
      return reference;
    }
    return ns || reference || raw;
  }
  return raw;
}
