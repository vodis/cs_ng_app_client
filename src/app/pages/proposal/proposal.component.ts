import { Component } from '@angular/core';
import type {
  CsCatalogCardMetaItem,
  CsCatalogCardStatusTone,
  CsExplainerColumn,
} from '@vodis/cs-ui';

export type BotCatalogItem = {
  readonly id: string;
  readonly title: string;
  readonly source: string;
  /** Catalog availability only — not per-account runtime state. */
  readonly statusLabel: string;
  readonly statusTone: CsCatalogCardStatusTone;
  readonly description: string;
  readonly metricLabel?: string;
  readonly meta?: readonly CsCatalogCardMetaItem[];
  /** Omit until bot detail / control routes exist. */
  readonly ctaLabel?: string;
};

@Component({
  selector: 'app-proposal',
  standalone: false,
  templateUrl: './proposal.component.html',
  styleUrls: [],
})
export class ProposalComponent {
  public readonly explainerTitle = 'Bots automate routine DeFi work';
  public readonly explainerBody =
    'Browse upcoming CraftScript agents as previews. Live per-account status appears when each bot is connected to real runtime data.';

  public readonly explainerColumns: readonly CsExplainerColumn[] = [
    {
      heading: 'Browse',
      body: 'Scan the catalog of agents we plan to ship — cards are product previews, not live account state.',
    },
    {
      heading: 'Watch',
      body: 'Check back as new agents launch. Detail, control, and real status arrive with each product.',
    },
  ];

  /**
   * Catalog previews only. No Active/Paused runtime badges until authoritative
   * bot state is available per account.
   */
  public readonly bots: readonly BotCatalogItem[] = [
    {
      id: 'rebalance',
      title: 'Rebalance Guard',
      source: 'CraftScript',
      statusLabel: 'Preview',
      statusTone: 'neutral',
      description:
        'Watches portfolio weights and prepares rebalance steps when bands drift.',
    },
    {
      id: 'limit-watch',
      title: 'Limit Watch',
      source: 'CraftScript',
      statusLabel: 'Preview',
      statusTone: 'neutral',
      description:
        'Tracks target prices for selected pairs and surfaces alerts when levels hit.',
    },
    {
      id: 'session-health',
      title: 'Session Health',
      source: 'CraftScript',
      statusLabel: 'Preview',
      statusTone: 'neutral',
      description:
        'Summarizes wallet session health so you can reconnect before a trade fails.',
      meta: [{ label: 'Scope', value: 'Account' }],
    },
  ];

  public onReadMore(): void {
    window.open('https://docs.craftscript.com/', '_blank', 'noopener');
  }
}
