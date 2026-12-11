import { inject } from '@angular/core';
import { CanActivateFn, RedirectCommand, Router } from '@angular/router';
import {
  LocalizedRoutingService,
  localeSlugFromUrl,
  stripLocalePrefix,
} from './localized-routing.service';

/**
 * Preserve locale, query, and hash when retiring /portfolio → /settings.
 * Covers /portfolio, /portfolio#…, ?connect=device, and /portfolio/agent/authorize.
 * Locale comes from the incoming URL (not the previous successful router URL).
 */
export const redirectPortfolioToSettings: CanActivateFn = (_route, state) => {
  const router = inject(Router);
  const localizedRouting = inject(LocalizedRoutingService);
  const current = router.parseUrl(state.url);
  const pathOnly = stripLocalePrefix(state.url).split(/[?#]/)[0] || '/';
  const suffix = pathOnly.replace(/^\/portfolio/, '') || '';
  const incomingLocale = localeSlugFromUrl(state.url);
  const targetPath = localizedRouting.path(
    `/settings${suffix}`,
    incomingLocale ?? localizedRouting.currentLocale()
  );
  const next = router.parseUrl(targetPath);
  next.queryParams = { ...current.queryParams };
  next.fragment = current.fragment;
  return new RedirectCommand(next, { replaceUrl: true });
};
