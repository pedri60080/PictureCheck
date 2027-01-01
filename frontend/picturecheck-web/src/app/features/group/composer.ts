import { Component, inject, input } from '@angular/core';

import { Api } from '../../core/api';
import { Language } from '../../core/language';
import { singleAction } from '../../core/toast';
import { GroupStore } from './group-store';

@Component({
  selector: 'app-composer',
  template: `
    <form class="composer" (submit)="$event.preventDefault(); send(text)">
      <input
        #text
        type="text"
        maxlength="300"
        autocomplete="off"
        [placeholder]="language.t('chat.write')"
      />
      <button [disabled]="action.busy()">{{ language.t('chat.send') }}</button>
    </form>
  `,
})
export class Composer {
  readonly word = input.required<string>();
  protected readonly language = inject(Language);
  protected readonly action = singleAction();
  private readonly api = inject(Api);
  private readonly store = inject(GroupStore);

  protected send(input: HTMLInputElement): void {
    void this.action.run(async () => {
      const path = `/groups/${this.store.id}/words/${this.word()}/comments`;
      await this.api.post(path, { text: input.value });
      input.value = '';
      await this.store.refresh();
    });
  }
}
