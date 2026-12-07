import { Component } from '@angular/core';
import type { CsCatalogCardStatusTone, CsExplainerColumn } from '@vodis/cs-ui';

export type GrowCatalogItem = {
  readonly id: string;
  readonly title: string;
  readonly source: string;
  readonly statusLabel: string;
  readonly statusTone: CsCatalogCardStatusTone;
  readonly description: string;
  readonly ctaLabel: string;
};

@Component({
  selector: 'app-farm',
  standalone: false,
  templateUrl: './farm.component.html',
  styleUrls: [],
})
export class FarmComponent {
  public readonly explainerTitle = 'Grow lists products you can put to work';
  public readonly explainerBody =
    'Explore CraftScript growth products as they ship. Cards only show status we actually have — no placeholder APRs.';

  public readonly explainerColumns: readonly CsExplainerColumn[] = [
    {
      heading: 'Browse',
      body: 'See upcoming and available growth products in one catalog.',
    },
    {
      heading: 'Follow',
      body: 'Open a product page when it is ready, or check back as new ones launch.',
    },
  ];

  public readonly products: readonly GrowCatalogItem[] = [
    {
      id: 'yield-vault',
      title: 'Yield Vault',
      source: 'CraftScript',
      statusLabel: 'Soon',
      statusTone: 'neutral',
      description:
        'A curated vault surface for supported assets. Metrics appear when live data is available.',
      ctaLabel: 'Notify me',
    },
    {
      id: 'liquidity-route',
      title: 'Liquidity Route',
      source: 'CraftScript',
      statusLabel: 'Soon',
      statusTone: 'neutral',
      description:
        'Route idle balances into supported liquidity paths without inventing reward figures.',
      ctaLabel: 'Notify me',
    },
  ];

  public onReadMore(): void {
    window.open('https://docs.craftscript.com/', '_blank', 'noopener');
  }

  public onProductCta(product: GrowCatalogItem): void {
    console.info(`[grow] CTA for ${product.id}`);
  }
}
