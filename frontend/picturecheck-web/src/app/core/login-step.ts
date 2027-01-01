import { Injectable, signal } from '@angular/core';

import { read, save } from './storage';

const CODE_TIME = 10 * 60_000;

/** Een iPhone kan de app sluiten terwijl je je mail opent, dus het adres waar de code heen ging wordt bewaard. */
@Injectable({ providedIn: 'root' })
export class LoginStep {
  readonly codeFor = signal(this.saved());

  waitForCode(email: string): void {
    this.codeFor.set(email);
    save('pc_login', email && `${Date.now()} ${email}`);
  }

  private saved(): string {
    const [sent, email] = (read('pc_login') ?? '').split(' ');
    return email && Date.now() - Number(sent) < CODE_TIME ? email : '';
  }
}
