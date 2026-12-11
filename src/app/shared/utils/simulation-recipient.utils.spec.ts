import { recipientAddressError } from './network.utils';
import { simulationRecipientForBlockchain } from './simulation-recipient.utils';

const SUPPORTED = [
  'eth',
  'base',
  'arb',
  'bsc',
  'near',
  'sol',
  'btc',
  'ton',
  'tron',
  'xrp',
  'doge',
  'dash',
  'ltc',
  'bch',
  'zec',
  'stellar',
  'cardano',
  'aleo',
  'aptos',
  'sui',
  'movement',
  'starknet',
  'adi',
  'monad',
  'plasma',
  'abs',
  'hood',
  'hlevm',
  'qtc',
  'fogo',
] as const;

describe('simulationRecipientForBlockchain', () => {
  it('returns a host-valid placeholder for each supported chain family', () => {
    for (const blockchain of SUPPORTED) {
      const address = simulationRecipientForBlockchain(blockchain);
      expect(address)
        .withContext(`missing placeholder for ${blockchain}`)
        .toBeTruthy();
      expect(recipientAddressError(blockchain, address ?? ''))
        .withContext(`invalid placeholder for ${blockchain}: ${address}`)
        .toBe('');
    }
  });

  it('returns undefined for unknown address formats so UI can ask for a recipient', () => {
    expect(simulationRecipientForBlockchain('future-chain')).toBeUndefined();
    expect(simulationRecipientForBlockchain('miden')).toBeUndefined();
    expect(simulationRecipientForBlockchain('')).toBeUndefined();
    expect(simulationRecipientForBlockchain(undefined)).toBeUndefined();
  });

  it('uses checksum-valid TON and Quantus placeholders for BFF validators', () => {
    expect(simulationRecipientForBlockchain('ton')).toBe(
      'EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c'
    );
    expect(simulationRecipientForBlockchain('qtc')).toBe(
      'qzmTAz3UUw1WGUuVh8nbFmPwcftomduwy6twq6NDR6y9qqtEs'
    );
    expect(
      recipientAddressError('ton', simulationRecipientForBlockchain('ton') ?? '')
    ).toBe('');
    expect(
      recipientAddressError('qtc', simulationRecipientForBlockchain('qtc') ?? '')
    ).toBe('');
    expect(recipientAddressError('qtc', `q${'1'.repeat(48)}`)).not.toBe('');
  });
});
