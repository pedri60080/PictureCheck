import { Injectable, signal } from '@angular/core';

import { read, save } from './storage';

// crypto.randomUUID bestaat alleen via https; op een lokaal http-adres is er wel getRandomValues.
const newToken = (): string =>
  crypto.randomUUID?.() ??
  [...crypto.getRandomValues(new Uint8Array(16))]
    .map((b, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + b.toString(16).padStart(2, '0'))
    .join('');

/** Het geheime token waaraan de server dit toestel herkent. */
@Injectable({ providedIn: 'root' })
export class PlayerToken {
  private readonly token = signal(read('pc_token') ?? '');
  readonly value = this.token.asReadonly();

  constructor() {
    if (!this.token()) this.renew();
  }

  use(token: string): void {
    this.token.set(token);
    save('pc_token', token);
  }

  /** Dit toestel begint als nieuwe speler. */
  renew(): void {
    this.use(newToken());
  }
}
