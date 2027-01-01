import { Component, inject } from '@angular/core';

import { Api } from '../core/api';
import { Language } from '../core/language';
import { LoginStep } from '../core/login-step';
import { Session } from '../core/session';
import { singleAction, Toast } from '../core/toast';

/** Inloggen met een code per e-mail. */
@Component({
  selector: 'app-login',
  template: `
    <h2>{{ language.t('account.title') }}</h2>
    @if (step.codeFor(); as email) {
      <p>{{ language.t('account.sent', { email }) }}</p>
      <form (submit)="$event.preventDefault(); verify(email, code.value)">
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
        <button class="big" [disabled]="action.busy()">{{ language.t('account.login') }}</button>
      </form>
      <button class="big plain" type="button" (click)="step.waitForCode('')">
        {{ language.t('account.other') }}
      </button>
    } @else {
      <p class="muted">{{ language.t('account.info') }}</p>
      <form (submit)="$event.preventDefault(); send(address.value)">
        <input
          #address
          type="text"
          maxlength="254"
          inputmode="email"
          autocomplete="email"
          autocapitalize="off"
          spellcheck="false"
          [placeholder]="language.t('account.email')"
          [attr.aria-label]="language.t('account.email')"
        />
        <button class="big" [disabled]="action.busy()">{{ language.t('account.send') }}</button>
      </form>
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

  protected send(email: string): void {
    void this.action.run(async () => {
      await this.api.post('/login', { email });
      this.step.waitForCode(email.trim());
    });
  }

  protected verify(email: string, code: string): void {
    void this.action.run(async () => {
      const { dropped } = await this.api.post<{ dropped: string[] }>('/login/verify', {
        email,
        code,
      });
      this.step.waitForCode('');
      await this.session.loggedIn();
      this.toast.show(
        dropped.length
          ? this.language.t('account.dropped', { groups: dropped.join(', ') })
          : this.language.t('account.welcome'),
      );
    });
  }
}
