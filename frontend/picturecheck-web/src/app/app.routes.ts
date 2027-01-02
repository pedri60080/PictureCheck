import { inject } from '@angular/core';
import {
  ActivatedRouteSnapshot,
  BaseRouteReuseStrategy,
  Router,
  Routes,
  UrlTree,
} from '@angular/router';

import { Api } from './core/api';
import { Language } from './core/language';
import { MyGroup } from './core/models';
import { PlayerToken } from './core/player-token';
import { Session } from './core/session';

/** Van de ene groep naar de andere begint de pagina opnieuw. */
export class FreshPages extends BaseRouteReuseStrategy {
  override shouldReuseRoute(next: ActivatedRouteSnapshot, now: ActivatedRouteSnapshot): boolean {
    return super.shouldReuseRoute(next, now) && next.params['id'] === now.params['id'];
  }
}

/** Een persoonlijke herstellink zet dit toestel over naar de speler van die link. */
function restorePlayer(route: ActivatedRouteSnapshot): UrlTree {
  const token = route.params['token'] as string;
  const known = inject(PlayerToken).value() === token;
  if (/^[0-9a-f-]{36}$/.test(token) && !known && confirm(inject(Language).t('restore.confirm')))
    inject(Session).restore(token);
  return inject(Router).parseUrl('/');
}

/** Wie in één groep speelt, komt bij het openen van de app meteen daar uit. Daarna is Home gewoon te bereiken. */
async function onlyGroup(): Promise<boolean | UrlTree> {
  const router = inject(Router);
  if (router.navigated) return true;
  try {
    const mine = await inject(Api).get<MyGroup[]>('/mine');
    return mine.length === 1 && mine[0].status === 'active'
      ? router.createUrlTree(['/g', mine[0].id])
      : true;
  } catch {
    return true; // lukt het niet, dan toont Home zelf wat er mis is
  }
}

const home = () => import('./features/home/home-page').then((m) => m.HomePage);

// Deze adressen staan in uitnodigingen, herstellinks en pushberichten (sw.js): niet veranderen.
export const routes: Routes = [
  {
    path: 'g/:id',
    loadComponent: () => import('./features/group/group-page').then((m) => m.GroupPage),
  },
  {
    path: 'admin',
    loadComponent: () => import('./features/admin/admin-page').then((m) => m.AdminPage),
  },
  {
    path: 'admin/:id',
    loadComponent: () => import('./features/admin/admin-group').then((m) => m.AdminGroupPage),
  },
  { path: 'herstel/:token', canActivate: [restorePlayer], children: [] },
  { path: '', pathMatch: 'full', canActivate: [onlyGroup], loadComponent: home },
  { path: '**', loadComponent: home },
];
