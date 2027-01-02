import { inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';

import { Api } from './api';
import { Language } from './language';
import { Account, Config, MyGroup } from './models';
import { Photos } from './photos';
import { PlayerToken } from './player-token';

const NOBODY: Account = { email: null, name: null, admin: false };

/** Wie er speelt: dit toestel, of het account waarmee het is ingelogd. */
@Injectable({ providedIn: 'root' })
export class Session {
  private readonly api = inject(Api);
  private readonly language = inject(Language);
  private readonly photos = inject(Photos);
  private readonly token = inject(PlayerToken);
  private readonly router = inject(Router);

  readonly account = signal<Account>(NOBODY);
  /** Telt op als een andere speler verdergaat: dan moet elke pagina opnieuw laden. */
  readonly changes = signal(0);

  /** Of het venster om je naam te wijzigen open is. */
  readonly renaming = signal(false);

  private loading?: Promise<Config>;

  config(): Promise<Config> {
    this.loading ??= this.api.get<Config>('/config').catch((error: unknown) => {
      this.loading = undefined;
      throw error;
    });
    return this.loading;
  }

  async loadAccount(): Promise<Account> {
    const asked = this.token.value();
    const found = await this.api.get<Account>('/me');
    if (asked === this.token.value()) this.account.set(found);
    return found;
  }

  /** Na het inloggen hoort dit toestel bij het account. */
  async loggedIn(): Promise<void> {
    this.photos.forget();
    await this.loadAccount();
    const group = this.router.url.startsWith('/g/') ? undefined : await this.onlyGroup();
    this.changes.update((n) => n + 1);
    if (group) await this.router.navigate(['/g', group]);
  }

  /** De groep van wie maar in één groep speelt. */
  async onlyGroup(): Promise<string | undefined> {
    try {
      const mine = await this.api.get<MyGroup[]>('/mine');
      return mine.length === 1 && mine[0].status === 'active' ? mine[0].id : undefined;
    } catch {
      return undefined; // lukt het niet, dan toont Home zelf wat er mis is
    }
  }

  /** Eén naam, in al je groepen. */
  async rename(name: string): Promise<void> {
    await this.api.post('/name', { name });
    await this.loadAccount();
    this.changes.update((n) => n + 1);
  }

  async logout(): Promise<void> {
    const worker = await navigator.serviceWorker?.getRegistration();
    const subscription = await worker?.pushManager?.getSubscription();
    await this.api.post('/logout', { endpoint: subscription?.endpoint });
    this.startOver();
  }

  async deleteAccount(): Promise<void> {
    await this.api.delete('/account');
    this.startOver();
  }

  restore(token: string): void {
    this.token.use(token);
    this.photos.forget();
    this.changes.update((n) => n + 1);
  }

  async chooseLanguage(code: string): Promise<void> {
    await this.language.choose(code);
    this.api.post('/language').catch(() => {}); // meldingen in dezelfde taal
  }

  // Na uitloggen of verwijderen begint dit toestel als nieuwe speler.
  private startOver(): void {
    this.token.renew();
    this.photos.forget();
    this.account.set(NOBODY);
    this.changes.update((n) => n + 1);
    void this.router.navigateByUrl('/');
  }
}
