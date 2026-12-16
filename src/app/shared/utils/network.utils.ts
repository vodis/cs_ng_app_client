const EVM_BLOCKCHAINS = new Set([
  'eth',
  'base',
  'arb',
  'gnosis',
  'bera',
  'bsc',
  'pol',
  'op',
  'avax',
  'xlayer',
  'monad',
  'plasma',
  'scroll',
  'abs',
  'adi',
  'hood',
  'hlevm',
  'hypercore',
]);

const CHAIN_ID_TO_BLOCKCHAIN: Record<number, string> = {
  2741: 'abs',
  1: 'eth',
  10: 'op',
  56: 'bsc',
  100: 'gnosis',
  137: 'pol',
  8453: 'base',
  42161: 'arb',
  43114: 'avax',
  534352: 'scroll',
  80094: 'bera',
  143: 'monad',
  196: 'xlayer',
  9745: 'plasma',
  36900: 'adi',
  4663: 'hood',
  999: 'hlevm',
};

const NETWORK_LABELS: Record<string, string> = {
  eth: 'Ethereum',
  base: 'Base',
  arb: 'Arbitrum',
  near: 'NEAR',
  btc: 'Bitcoin',
  sol: 'Solana',
  ton: 'TON',
  dash: 'Dash',
  doge: 'Dogecoin',
  xrp: 'XRP',
  zec: 'Zcash',
  gnosis: 'Gnosis',
  bera: 'Berachain',
  bsc: 'BNB Chain',
  pol: 'Polygon',
  tron: 'Tron',
  sui: 'Sui',
  op: 'Optimism',
  avax: 'Avalanche',
  cardano: 'Cardano',
  ltc: 'Litecoin',
  xlayer: 'X Layer',
  monad: 'Monad',
  bch: 'Bitcoin Cash',
  adi: 'ADI',
  plasma: 'Plasma',
  scroll: 'Scroll',
  starknet: 'Starknet',
  aleo: 'Aleo',
  stellar: 'Stellar',
  aptos: 'Aptos',
  abs: 'Abstract',
  hood: 'Robinhood Chain',
  hlevm: 'HyperEVM',
  hypercore: 'Hyperliquid',
  fogo: 'Fogo',
  movement: 'Movement',
  qtc: 'Qitcoin',
  prl: 'Parallel',
  miden: 'Miden',
};

export function networkLabel(blockchain: string | undefined): string {
  if (!blockchain) return 'Connect wallet';
  return (
    NETWORK_LABELS[blockchain] ??
    blockchain.charAt(0).toUpperCase() + blockchain.slice(1)
  );
}

/** Maps a CAIP-2 network id (e.g. `near:mainnet`, `eip155:1`) to a short UI label. */
export function caipNetworkLabel(network: string | undefined): string {
  if (!network) {
    return '';
  }
  const [namespace, reference = ''] = network.split(':');
  const ns = namespace.toLowerCase();
  if (ns === 'near') {
    return networkLabel('near');
  }
  if (ns === 'eip155') {
    const chainId = Number(reference);
    const blockchain = CHAIN_ID_TO_BLOCKCHAIN[chainId];
    return blockchain ? networkLabel(blockchain) : `Chain ${reference}`;
  }
  if (ns === 'solana') {
    return networkLabel('sol');
  }
  if (ns === 'bip122') {
    return networkLabel('btc');
  }
  return networkLabel(ns);
}

export function walletBlockchain(
  account: string,
  chainId: number | null
): string | undefined {
  if (isNearWalletAddress(account)) return 'near';
  return chainId == null ? undefined : CHAIN_ID_TO_BLOCKCHAIN[chainId];
}

export function isNearWalletAddress(address: string): boolean {
  return /^(?:[a-z0-9._-]+\.(?:near|testnet|tg)|[a-f0-9]{64})$/i.test(address);
}

export function nearNetworkForAddress(
  address: string
): 'near:mainnet' | 'near:testnet' {
  return /\.testnet$/i.test(address) ? 'near:testnet' : 'near:mainnet';
}

export function recipientAddressError(
  blockchain: string,
  rawAddress: string
): string {
  const address = rawAddress.trim();
  if (!address) return 'Enter a recipient address.';
  if (/\s/.test(address)) return 'Wallet addresses cannot contain spaces.';

  let valid = true;
  if (EVM_BLOCKCHAINS.has(blockchain))
    valid = /^0x[a-fA-F0-9]{40}$/.test(address);
  else if (blockchain === 'near') valid = isNearWalletAddress(address);
  else if (blockchain === 'sol' || blockchain === 'fogo')
    valid = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address);
  else if (blockchain === 'btc')
    valid =
      /^(?:[13][a-km-zA-HJ-NP-Z1-9]{25,34}|bc1[ac-hj-np-z02-9]{11,87})$/i.test(
        address
      );
  else if (blockchain === 'qtc')
    // Quantus SS58 prefix 189 — addresses are always `qz` + 47 base58 chars.
    valid = /^qz[1-9A-HJ-NP-Za-km-z]{47}$/.test(address);
  else if (blockchain === 'doge')
    valid = /^[DA9][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(address);
  else if (blockchain === 'zec')
    valid = /^t[13][1-9A-HJ-NP-Za-km-z]{20,}$/.test(address);
  else if (blockchain === 'bch')
    valid =
      /^(?:[13][1-9A-HJ-NP-Za-km-z]{25,34}|(?:bitcoincash:)?[qp][a-z0-9]{41,})$/i.test(
        address
      );
  else if (blockchain === 'ltc')
    valid =
      /^(?:[LM3][1-9A-HJ-NP-Za-km-z]{25,34}|ltc1[ac-hj-np-z02-9]{11,87})$/i.test(
        address
      );
  else if (blockchain === 'dash')
    valid = /^X[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(address);
  else if (blockchain === 'xrp')
    valid =
      /^(?:r[1-9A-HJ-NP-Za-km-z]{24,34}|X[1-9A-HJ-NP-Za-km-z]{40,})$/.test(
        address
      );
  else if (blockchain === 'tron')
    valid = /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address);
  else if (blockchain === 'ton')
    valid = /^(?:EQ|UQ)[A-Za-z0-9_-]{46}$/.test(address);
  else if (blockchain === 'stellar') valid = /^G[A-Z2-7]{55}$/.test(address);
  else if (blockchain === 'cardano')
    valid = /^addr1[0-9a-z]{20,}$/.test(address);
  else if (blockchain === 'aleo') valid = /^aleo1[0-9a-z]{58}$/.test(address);
  else if (
    blockchain === 'aptos' ||
    blockchain === 'sui' ||
    blockchain === 'movement'
  )
    valid = /^0x[a-fA-F0-9]{64}$/.test(address);
  else if (blockchain === 'starknet')
    valid = /^0x[a-fA-F0-9]{1,64}$/.test(address);
  else
    return `Recipient addresses for ${networkLabel(
      blockchain
    )} are not supported yet.`;

  return valid ? '' : `Enter a valid ${networkLabel(blockchain)} address.`;
}

export function destinationMemoError(
  blockchain: string,
  memo: string,
  recipient?: string
): string {
  if (!memo) return '';
  if (recipient?.startsWith('X'))
    return 'An XRP X-address already includes its destination tag.';
  if (blockchain !== 'xrp')
    return 'This network does not support a destination memo.';
  return /^(0|[1-9][0-9]{0,9})$/.test(memo) && BigInt(memo) <= 4294967295n
    ? ''
    : 'Enter an XRP destination tag between 0 and 4294967295.';
}
