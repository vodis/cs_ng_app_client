import { expect, test } from '@playwright/test';
import { mockJsonApi, useAuthenticatedSession } from './utils/auth-fixtures';

test('shows a no-route response in the cross-network recipient dialog', async ({
  page,
}) => {
  const address = 'alice.near';
  const recipient = `0x${'1'.repeat(40)}`;
  const wallet = {
    id: 'near',
    providerWalletId: 'near',
    address,
    chainType: 'near',
    walletType: 'external',
    isPrimary: true,
  };
  await useAuthenticatedSession(page, {
    user: { id: 'user', providerUserId: 'provider', sessionId: 'session' },
    wallets: [wallet],
    accessToken: 'test',
    unavailableQuoteRecipient: recipient,
    connection: {
      status: 'connected',
      account: address,
      chainId: null,
      identity: {
        address,
        chainType: 'near',
        connectorId: 'near',
        walletType: 'external',
      },
      isVerified: true,
      safetyStatus: 'safe',
      isBypassed: false,
      executionState: 'operating.verified',
    },
  });
  await mockJsonApi(page, '/api/v1/assets', {
    data: [
      {
        assetId: 'nep141:wrap.near',
        balanceAssetId: 'near:native',
        symbol: 'NEAR',
        blockchain: 'near',
        sourceNetwork: 'near:mainnet',
        decimals: 24,
      },
      {
        assetId: 'nep141:bnb.omdep.near',
        symbol: 'BNB',
        blockchain: 'bsc',
        sourceNetwork: 'eip155:56',
        decimals: 18,
      },
    ],
  });
  await mockJsonApi(page, '/api/v1/markets/snapshots', { data: [] });
  await mockJsonApi(page, '/api/v1/swaps/history', { data: [], meta: {} });
  await mockJsonApi(page, '/api/v1/balances', {
    data: [
      {
        walletId: wallet.id,
        walletAddress: address,
        chainType: 'near',
        network: 'near:mainnet',
        assetId: 'near:native',
        symbol: 'NEAR',
        decimals: 24,
        balanceRaw: '2000000000000000000000000',
        balanceDecimal: '2',
        source: 'rpc',
        fetchedAt: new Date().toISOString(),
        expiresAt: '2099-01-01T00:00:00Z',
        stale: false,
      },
    ],
    meta: { partial: false },
  });

  await page.goto('/en');
  await page.locator('.swapRow:not(.first) .select').click();
  const picker = page.locator('app-token-select-panel');
  await picker
    .getByRole('button', { name: /\bBNB\b.*network \/ asset options/ })
    .click();
  await picker.getByRole('button', { name: /BNB Chain/ }).click();
  await page.getByRole('textbox', { name: 'Amount to sell' }).fill('1');
  await page.getByRole('button', { name: 'ENTER A RECIPIENT ADDRESS' }).click();
  const dialog = page.locator('app-recipient-address-panel');
  await dialog.getByRole('textbox', { name: 'Wallet address' }).fill(recipient);
  await dialog.getByRole('button', { name: 'SAVE RECIPIENT' }).click();
  await expect(dialog.getByRole('alert')).toContainText(
    "This pair isn't available right now."
  );
});
