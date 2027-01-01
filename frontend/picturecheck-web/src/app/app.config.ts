import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  ApplicationConfig,
  inject,
  isDevMode,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import {
  provideRouter,
  Router,
  RouteReuseStrategy,
  withHashLocation,
  withNavigationErrorHandler,
} from '@angular/router';
import { provideTransloco, provideTranslocoTranspiler } from '@jsverse/transloco';

import { playerInterceptor } from './core/api';
import { Language } from './core/language';
import { LANGUAGES, TextLoader, TextTranspiler } from './i18n/texts';
import { FreshPages, routes } from './app.routes';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(
      routes,
      withHashLocation(),
      // Na een release bestaan de schermen van de vorige versie niet meer. Wie de app nog open had, krijgt de nieuwe.
      withNavigationErrorHandler(({ url }) => {
        if (!inject(Router).navigated) return; // vers geladen: opnieuw laden helpt niet
        history.replaceState(null, '', `/#${url}`);
        location.reload();
      }),
    ),
    { provide: RouteReuseStrategy, useClass: FreshPages },
    provideHttpClient(withInterceptors([playerInterceptor])),
    provideTransloco({
      config: {
        availableLangs: LANGUAGES.map((language) => language.code),
        defaultLang: 'nl',
        reRenderOnLangChange: true,
        prodMode: !isDevMode(),
      },
      loader: TextLoader,
    }),
    provideTranslocoTranspiler(TextTranspiler),
    provideAppInitializer(() => inject(Language).start()),
  ],
};
