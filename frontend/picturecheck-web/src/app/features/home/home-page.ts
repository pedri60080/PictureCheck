import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';

import { Api } from '../../core/api';
import { Device } from '../../core/device';
import { Language } from '../../core/language';
import { LoginStep } from '../../core/login-step';
import { Config, MyGroup, OpenGroup } from '../../core/models';
import { Session } from '../../core/session';
import { LoadError } from '../../shared/load-error';
import { Login } from '../../shared/login';
import { MyName } from '../../shared/my-name';
import { Reveal } from '../../shared/reveal';
import { InstallHelp } from './install-help';
import { NewGroup } from './new-group';

interface HomeData {
  config: Config;
  mine: MyGroup[];
  open: OpenGroup[];
}

/** De voorpagina: je eigen groepen bovenaan, daaronder het spel in het kort. */
@Component({
  selector: 'app-home',
  imports: [InstallHelp, LoadError, Login, MyName, NewGroup, Reveal, RouterLink],
  templateUrl: './home-page.html',
})
export class HomePage {
  protected readonly device = inject(Device);
  protected readonly language = inject(Language);
  protected readonly login = inject(LoginStep);
  protected readonly session = inject(Session);
  private readonly api = inject(Api);

  protected readonly data = signal<HomeData | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly email = computed(() => this.session.account().email);

  protected readonly steps = [
    { icon: '💡', title: 'home.step1', text: 'word.anything' },
    { icon: '📸', title: 'home.step2', text: 'home.step2text' },
    { icon: '👍', title: 'home.step3', text: 'home.step3text' },
  ] as const;
  protected readonly rules = [
    { title: 'home.smart', text: 'home.smartText' },
    { title: 'home.cheat', text: 'home.cheatText' },
    { title: 'home.goal', text: 'home.goalText' },
    { title: 'home.night', text: 'home.nightText' },
  ] as const;
  protected readonly bars = [
    { size: 'a', points: 1, hours: 0 },
    { size: 'b', points: 20, hours: 4 },
    { size: 'c', points: 33, hours: 8 },
    { size: 'd', points: 50, hours: 13 },
  ];

  constructor() {
    scrollTo(0, 0);
    effect((onCleanup) => {
      this.session.changes(); // na in- of uitloggen zijn het de groepen van een andere speler
      let current = true;
      onCleanup(() => (current = false));
      untracked(() => this.load()).then(
        (data) => current && this.data.set(data),
        (error: Error) => current && this.error.set(error.message || this.language.t('error')),
      );
    });
  }

  private async load(): Promise<HomeData> {
    const [config, mine, open] = await Promise.all([
      this.session.config(),
      this.api.get<MyGroup[]>('/mine'),
      this.api.get<OpenGroup[]>('/public').catch(() => []), // zoekmachines mogen /public niet lezen
      this.session.loadAccount(),
    ]);
    return { config, mine, open: open.filter((g) => !mine.some((m) => m.id === g.id)) };
  }
}
