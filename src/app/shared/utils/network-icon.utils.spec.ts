import {
  NETWORKS_WITH_ICONS,
  networkIconUrl,
  normalizeBlockchainKey,
} from './network-icon.utils';

/** Canonical host networks from NETWORK_LABELS + cs-assets EVM + balance-only. */
const EXPECTED_NETWORKS = [
  'eth',
  'base',
  'arb',
  'near',
  'btc',
  'sol',
  'ton',
  'dash',
  'doge',
  'xrp',
  'zec',
  'gnosis',
  'bera',
  'bsc',
  'pol',
  'tron',
  'sui',
  'op',
  'avax',
  'cardano',
  'ltc',
  'xlayer',
  'monad',
  'bch',
  'adi',
  'plasma',
  'scroll',
  'starknet',
  'aleo',
  'stellar',
  'aptos',
  'abs',
  'hood',
  'hlevm',
  'hypercore',
  'fogo',
  'movement',
  'qtc',
  'prl',
] as const;

describe('networkIconUrl', () => {
  it('resolves known chain logos', () => {
    expect(networkIconUrl('eth')).toContain('1027.png');
    expect(networkIconUrl('ethereum')).toContain('1027.png');
    expect(networkIconUrl('near')).toContain('6535.png');
    expect(networkIconUrl('bsc')).toContain('1839.png');
    expect(networkIconUrl('monad')).toContain('30495.png');
    expect(networkIconUrl('plasma')).toContain('36645.png');
    expect(networkIconUrl('adi')).toContain('38185.png');
    expect(networkIconUrl('aleo')).toContain('32193.png');
    expect(networkIconUrl('abs')).toContain('abstract');
    expect(networkIconUrl('xlayer')).toContain('x-layer');
    expect(networkIconUrl('hlevm')).toContain('hyperevm');
    expect(networkIconUrl('hypercore')).toContain('32196.png');
  });

  it('covers every host-known network with a non-empty logo URL', () => {
    for (const network of EXPECTED_NETWORKS) {
      expect(networkIconUrl(network))
        .withContext(`missing logo for ${network}`)
        .not.toBe('');
    }
    for (const network of NETWORKS_WITH_ICONS) {
      expect(networkIconUrl(network))
        .withContext(`NETWORKS_WITH_ICONS entry empty: ${network}`)
        .not.toBe('');
    }
  });

  it('normalizes CAIP network ids to chain logos', () => {
    expect(networkIconUrl('eip155:1')).toContain('1027.png');
    expect(networkIconUrl('eip155:8453')).toContain('27716.png');
    expect(networkIconUrl('eip155:36900')).toContain('38185.png');
    expect(networkIconUrl('eip155:143')).toContain('30495.png');
    expect(networkIconUrl('near:mainnet')).toContain('6535.png');
    expect(networkIconUrl('oneclick:hypercore')).toContain('32196.png');
  });

  it('maps ADI chain id to adi', () => {
    expect(normalizeBlockchainKey('eip155:36900')).toBe('adi');
    expect(normalizeBlockchainKey('eip155:2741')).toBe('abs');
    expect(normalizeBlockchainKey('eip155:4663')).toBe('hood');
  });

  it('returns empty for completely unknown non-EVM chains', () => {
    expect(networkIconUrl('unknown-chain')).toBe('');
    expect(networkIconUrl('')).toBe('');
    expect(networkIconUrl(undefined)).toBe('');
  });

  it('uses a neutral fallback for unknown EVM chains instead of Ethereum', () => {
    expect(normalizeBlockchainKey('eip155:11155111')).toBe('eip155:11155111');
    expect(networkIconUrl('eip155:11155111')).toBe('');
    expect(networkIconUrl('eip155:999999')).toBe('');
    // Known Ethereum still resolves to the ETH mark.
    expect(networkIconUrl('eip155:1')).toContain('1027.png');
    expect(networkIconUrl('eth')).toContain('1027.png');
  });
});
