import { TestBed } from '@angular/core/testing';
import { RedirectCommand, provideRouter } from '@angular/router';
import { LocalizedRoutingService } from './localized-routing.service';
import { redirectPortfolioToSettings } from './portfolio-to-settings.redirect';

describe('redirectPortfolioToSettings', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: LocalizedRoutingService,
          useValue: {
            currentLocale: () => 'en',
            path: (path: string, locale = 'en') =>
              `/${locale}${path === '/' ? '' : path}`,
          },
        },
      ],
    });
  });

  it('rewrites /portfolio to /settings and keeps query + fragment', () => {
    const result = TestBed.runInInjectionContext(() =>
      redirectPortfolioToSettings(
        {} as never,
        {
          url: '/en/portfolio?connect=device#portfolio-ai',
        } as never
      )
    );

    expect(result).toBeInstanceOf(RedirectCommand);
    const command = result as RedirectCommand;
    expect(command.redirectTo.toString()).toBe(
      '/en/settings?connect=device#portfolio-ai'
    );
  });

  it('uses the incoming URL locale instead of the previous router locale', () => {
    const result = TestBed.runInInjectionContext(() =>
      redirectPortfolioToSettings(
        {} as never,
        {
          url: '/pt/portfolio#portfolio-security',
        } as never
      )
    );

    expect(result).toBeInstanceOf(RedirectCommand);
    const command = result as RedirectCommand;
    expect(command.redirectTo.toString()).toBe(
      '/pt/settings#portfolio-security'
    );
  });

  it('rewrites nested agent authorize paths', () => {
    const result = TestBed.runInInjectionContext(() =>
      redirectPortfolioToSettings(
        {} as never,
        {
          url: '/en/portfolio/agent/authorize?transaction=abc',
        } as never
      )
    );

    expect(result).toBeInstanceOf(RedirectCommand);
    const command = result as RedirectCommand;
    expect(command.redirectTo.toString()).toBe(
      '/en/settings/agent/authorize?transaction=abc'
    );
  });
});
