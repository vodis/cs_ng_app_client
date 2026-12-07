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
  readonly statusLabel: string;
  readonly statusTone: CsCatalogCardStatusTone;
  readonly description: string;
  readonly metricLabel?: string;
  readonly meta?: readonly CsCatalogCardMetaItem[];
  readonly ctaLabel: string;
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
    'Browse CraftScript agents, check their status, and open the ones you want to run. No invented yields — only real bot state.';

  public readonly explainerColumns: readonly CsExplainerColumn[] = [
    {
      heading: 'Browse',
      body: 'Scan available bots and see whether each one is active or paused.',
    },
    {
      heading: 'Control',
      body: 'Open a bot to review settings, enable it, or pause it when you need to.',
    },
  ];

  /**
   * Catalog entries with only fields we can stand behind today.
   * Metric / progress / social slots stay empty until real data exists.
   */
  public readonly bots: readonly BotCatalogItem[] = [
    {
      id: 'rebalance',
      title: 'Rebalance Guard',
      source: 'CraftScript',
      statusLabel: 'Paused',
      statusTone: 'warning',
      description:
        'Watches portfolio weights and prepares rebalance steps when bands drift.',
      metricLabel: 'Not run yet',
      ctaLabel: 'Open',
    },
    {
      id: 'limit-watch',
      title: 'Limit Watch',
      source: 'CraftScript',
      statusLabel: 'Paused',
      statusTone: 'warning',
      description:
        'Tracks target prices for selected pairs and surfaces alerts when levels hit.',
      metricLabel: 'Not run yet',
      ctaLabel: 'Open',
    },
    {
      id: 'session-health',
      title: 'Session Health',
      source: 'CraftScript',
      statusLabel: 'Active',
      statusTone: 'success',
      description:
        'Summarizes wallet session health so you can reconnect before a trade fails.',
      meta: [{ label: 'Scope', value: 'Account' }],
      ctaLabel: 'Manage',
    },
  ];

  public onReadMore(): void {
    window.open('https://docs.craftscript.com/', '_blank', 'noopener');
  }

  public onBotCta(bot: BotCatalogItem): void {
    // Placeholder until bot detail routes exist.
    console.info(`[bots] CTA for ${bot.id}`);
  }
}
