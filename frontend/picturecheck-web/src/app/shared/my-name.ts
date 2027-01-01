import { Component, inject } from '@angular/core';

import { Language } from '../core/language';
import { Session } from '../core/session';

/** Onder welke naam je speelt. Met een account wijzig je hem in het gebruikersmenu, zonder account hier. */
@Component({
  selector: 'app-my-name',
  template: `
    <div class="row">
      <span class="muted">{{
        language.t('myName.as', { name: session.account().name ?? '' })
      }}</span>
      @if (!session.account().email) {
        <button class="small plain" type="button" (click)="session.renaming.set(true)">
          {{ language.t('myName.change') }}
        </button>
      }
    </div>
  `,
})
export class MyName {
  protected readonly language = inject(Language);
  protected readonly session = inject(Session);
}
