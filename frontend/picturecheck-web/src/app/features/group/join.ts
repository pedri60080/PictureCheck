import { Component, inject, input } from '@angular/core';

import { Language } from '../../core/language';
import { Invite } from '../../core/models';
import { read, save } from '../../core/storage';
import { GroupStore } from './group-store';

@Component({
  selector: 'app-join',
  template: `
    <h1>{{ invite().name }}</h1>
    <section>
      @switch (invite().status) {
        @case ('pending') {
          <h2>{{ language.t('join.wait') }}</h2>
          <p>{{ language.t('join.waitText') }}</p>
        }
        @case ('removed') {
          <p>{{ language.t('join.removed') }}</p>
        }
        @default {
          <h2>{{ language.t('join.title') }}</h2>
          <form (submit)="$event.preventDefault(); join(player.value)">
            <input
              #player
              type="text"
              maxlength="20"
              autocomplete="off"
              [placeholder]="language.t('name')"
              [value]="playerName"
            />
            <button class="big">
              {{ language.t(invite().isPublic ? 'join.ask' : 'join.title') }}
            </button>
          </form>
        }
      }
    </section>
  `,
})
export class Join {
  readonly invite = input.required<Invite>();
  protected readonly language = inject(Language);
  protected readonly playerName = read('pc_name') ?? '';
  private readonly store = inject(GroupStore);

  protected join(player: string): void {
    save('pc_name', player.trim());
    void this.store.post('/join', { player });
  }
}
