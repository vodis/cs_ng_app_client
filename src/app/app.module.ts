import { APP_INITIALIZER, NgModule } from '@angular/core';
import { BrowserModule } from '@angular/platform-browser';
import {
  CsTranslationsModule,
  CsTranslationsService,
} from '@vodis/cs-foundation/angular';
import { AppRoutingModule } from './app-routing.module';
import { AppComponent } from './app.component';
import { HeaderComponent } from '@components/header/header.component';
import { LayoutComponent } from '@components/layout/layout.component';
import { SidebarComponent } from '@components/sidebar/sidebar.component';
import { MobileBottomNavComponent } from '@components/mobile-bottom-nav/mobile-bottom-nav.component';
import { SharedModule } from '@shared/shared.module';
import { RpcSettingsPanelComponent } from '@shared/components/rpc-settings-panel/rpc-settings-panel.component';
import { RpcStatusDotComponent } from '@shared/components/rpc-status-dot/rpc-status-dot.component';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { AuthProviderService } from '@core/auth/auth-provider.service';
import {
  NgxGoogleAnalyticsModule,
  provideGoogleAnalytics,
} from '@hakimio/ngx-google-analytics';
import { CsMenuButtonDirective } from '@vodis/cs-ui/angular';
import { TelemetryGateway } from '@core/telemetry/telemetry-gateway.service';
import { environment } from '../environments/environment';

function initializeAuthProvider(authProvider: AuthProviderService) {
  return () => {
    void authProvider.initialize();
  };
}

function initializeTelemetry(telemetry: TelemetryGateway) {
  return () => telemetry.init();
}

function initializeTranslations(translations: CsTranslationsService) {
  return () => translations.initialize().catch(() => undefined);
}

@NgModule({
  declarations: [
    AppComponent,
    HeaderComponent,
    LayoutComponent,
    SidebarComponent,
    MobileBottomNavComponent,
  ],
  imports: [
    BrowserModule,
    BrowserAnimationsModule,
    AppRoutingModule,
    SharedModule,
    RpcStatusDotComponent,
    RpcSettingsPanelComponent,
    NgxGoogleAnalyticsModule,
    CsMenuButtonDirective,
    CsTranslationsModule.forRoot({
      apiBaseUrl: environment.apiUrl,
      defaultLanguage: 'EN',
      supportedLanguages: ['EN', 'UA', 'PT'],
    }),
  ],
  providers: [
    provideAnimationsAsync(),
    provideGoogleAnalytics('G-XL80CN2QPP'),
    {
      provide: APP_INITIALIZER,
      useFactory: initializeAuthProvider,
      deps: [AuthProviderService],
      multi: true,
    },
    {
      provide: APP_INITIALIZER,
      useFactory: initializeTelemetry,
      deps: [TelemetryGateway],
      multi: true,
    },
    {
      provide: APP_INITIALIZER,
      useFactory: initializeTranslations,
      deps: [CsTranslationsService],
      multi: true,
    },
  ],
  bootstrap: [AppComponent],
})
export class AppModule {}
