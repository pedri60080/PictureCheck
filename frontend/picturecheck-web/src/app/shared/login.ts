import { Component, effect, inject, signal } from '@angular/core';

import { Api } from '../core/api';
import { Language } from '../core/language';
import { LoginStep } from '../core/login-step';
import { Session } from '../core/session';
import { singleAction, Toast } from '../core/toast';

/** Inloggen met een wachtwoord. Met een code per e-mail kies je het eerste of een nieuw wachtwoord. */
@Component({
  selector: 'app-login',
  template: `
    <h2>{{ language.t('account.title') }}</h2>
    @if (step.codeFor(); as email) {
      @if (refused()) {
        <p role="alert">⚠️ {{ language.t('account.refused', { email }) }}</p>
      } @else {
        <p>{{ language.t('account.sent', { email }) }}</p>
      }
      <form [hidden]="refused()" (submit)="$event.preventDefault(); verify(email, code.value, password.value)">
        <input
          #code
          type="text"
          maxlength="7"
          inputmode="numeric"
          autocomplete="one-time-code"
          autocapitalize="off"
          spellcheck="false"
          [placeholder]="language.t('account.code')"
          [attr.aria-label]="language.t('account.code')"
        />
        <!-- Zo weet een wachtwoordbeheerder bij welk adres het wachtwoord hoort. -->
        <input type="text" autocomplete="username" readonly hidden [value]="email" />
        <input
          #password
          type="password"
          maxlength="200"
          autocomplete="new-password"
          [placeholder]="language.t('account.newPassword')"
          [attr.aria-label]="language.t('account.newPassword')"
        />
        <button class="big" [disabled]="action.busy()">
          {{ language.t('account.savePassword') }}
        </button>
      </form>
      <button class="big plain" type="button" (click)="step.waitForCode('')">
        {{ language.t('account.other') }}
      </button>
    } @else {
      <p class="muted">{{ language.t('account.info') }}</p>
      <form (submit)="$event.preventDefault(); login(address.value, password.value)">
        <input
          #address
          type="text"
          maxlength="254"
          inputmode="email"
          autocomplete="username"
          autocapitalize="off"
          spellcheck="false"
          [placeholder]="language.t('account.email')"
          [attr.aria-label]="language.t('account.email')"
        />
        <input
          #password
          type="password"
          maxlength="200"
          autocomplete="current-password"
          [placeholder]="language.t('account.password')"
          [attr.aria-label]="language.t('account.password')"
        />
        <button class="big" [disabled]="action.busy()">{{ language.t('account.login') }}</button>
      </form>
      <p class="muted">{{ language.t('account.first') }}</p>
      <button
        class="big plain"
        type="button"
        [disabled]="action.busy()"
        (click)="send(address.value)"
      >
        {{ language.t('account.send') }}
      </button>
    }
  `,
})
export class Login {
  protected readonly language = inject(Language);
  protected readonly step = inject(LoginStep);
  protected readonly action = singleAction();
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly toast = inject(Toast);

  /** De mailprovider heeft de mail met de code geweigerd. */
  protected readonly refused = signal(false);

  constructor() {
    // De weigering komt pas even na het versturen binnen, dus een paar minuten navragen.
    effect((onCleanup) => {
      const email = this.step.codeFor();
      this.refused.set(false);
      if (!email) return;
      let left = 40;
      const timer = setInterval(async () => {
        if (--left === 0) clearInterval(timer);
        const status = await this.api
          .post<{ refused: boolean }>('/login/status', { email })
          .catch(() => null);
        if (status?.refused && this.step.codeFor() === email) {
          this.refused.set(true);
          clearInterval(timer);
        }
      }, 3000);
      onCleanup(() => clearInterval(timer));
    });
  }

  protected send(email: string): void {
    void this.action.run(async () => {
      await this.api.post('/login', { email });
      this.step.waitForCode(email.trim());
    });
  }

  protected login(email: string, password: string): void {
    void this.action.run(() => this.enter('/login/password', { email, password }));
  }

  protected verify(email: string, code: string, password: string): void {
    void this.action.run(async () => {
      await this.enter('/login/verify', { email, code, password });
      this.step.waitForCode('');
    });
  }

  private async enter(path: string, body: object): Promise<void> {
    const { dropped } = await this.api.post<{ dropped: string[] }>(path, body);
    await this.session.loggedIn();
    this.toast.show(
      dropped.length
        ? this.language.t('account.dropped', { groups: dropped.join(', ') })
        : this.language.t('account.welcome'),
    );
  }
}
