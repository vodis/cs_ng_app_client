/**
 * Fixed known-valid destination addresses for dry-quote simulations only.
 *
 * Never assign these to form state, local storage, activity/history, or
 * executable (dry: false) prepare/sign paths. Callers must keep them
 * request-scoped to preview quotes.
 */
const EVM_SIMULATION_RECIPIENT =
  '0x00000000000000000000000000000000000000d1';

const SIMULATION_RECIPIENTS: Readonly<Record<string, string>> = {
  // EVM family (shared 0x40 format)
  eth: EVM_SIMULATION_RECIPIENT,
  base: EVM_SIMULATION_RECIPIENT,
  arb: EVM_SIMULATION_RECIPIENT,
  op: EVM_SIMULATION_RECIPIENT,
  bsc: EVM_SIMULATION_RECIPIENT,
  pol: EVM_SIMULATION_RECIPIENT,
  avax: EVM_SIMULATION_RECIPIENT,
  gnosis: EVM_SIMULATION_RECIPIENT,
  bera: EVM_SIMULATION_RECIPIENT,
  scroll: EVM_SIMULATION_RECIPIENT,
  xlayer: EVM_SIMULATION_RECIPIENT,
  monad: EVM_SIMULATION_RECIPIENT,
  plasma: EVM_SIMULATION_RECIPIENT,
  abs: EVM_SIMULATION_RECIPIENT,
  adi: EVM_SIMULATION_RECIPIENT,
  hood: EVM_SIMULATION_RECIPIENT,
  hlevm: EVM_SIMULATION_RECIPIENT,
  hypercore: EVM_SIMULATION_RECIPIENT,

  near: 'craftscript-simulation.near',
  sol: 'BYPsjxa3YuZESQz1dKuBw1QSFCSpecsm8nCQhY5xbU1Z',
  fogo: 'BYPsjxa3YuZESQz1dKuBw1QSFCSpecsm8nCQhY5xbU1Z',
  btc: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq',
  doge: 'D7Y55L4mQ1n4nKqA1n4nKqA1n4nKqA1',
  dash: 'XqXqXqXqXqXqXqXqXqXqXqXqXqXq111111',
  ltc: 'ltc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq',
  bch: 'bitcoincash:qp3wjpa3tjlj042z2wv7hahsldgmnk8g8vjqqqqqqq',
  zec: 't1Vw2bKzQqXqXqXqXqXqXqXqXqX11111111',
  xrp: 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh',
  tron: 'T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb',
  // Checksum-valid TON null address (BFF/1Click reject all-A placeholders).
  ton: 'EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c',
  stellar: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  cardano: 'addr1qqqqqqqqqqqqqqqqqqqq',
  aleo: 'aleo1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq',
  aptos: `0x${'11'.repeat(32)}`,
  sui: `0x${'22'.repeat(32)}`,
  movement: `0x${'33'.repeat(32)}`,
  starknet: `0x${'44'.repeat(32)}`,
  // Checksum-valid Quantus SS58 (prefix 189 / `qz…`); BFF rejects `q`+ones.
  qtc: 'qzmTAz3UUw1WGUuVh8nbFmPwcftomduwy6twq6NDR6y9qqtEs',
};

/**
 * Returns a fixed valid destination address for dry-quote simulation, or
 * `undefined` when the host has no validator/format for that chain.
 */
export function simulationRecipientForBlockchain(
  blockchain: string | null | undefined
): string | undefined {
  const key = String(blockchain || '')
    .trim()
    .toLowerCase();
  if (!key) {
    return undefined;
  }
  return SIMULATION_RECIPIENTS[key];
}
