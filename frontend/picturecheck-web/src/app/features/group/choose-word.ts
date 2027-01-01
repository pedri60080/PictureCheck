import { Component, computed, inject } from '@angular/core';

import { Api, ApiError } from '../../core/api';
import { Language } from '../../core/language';
import { singleAction } from '../../core/toast';
import { GroupStore } from './group-store';

@Component({
  selector: 'app-choose-word',
  template: `
    <section>
      <h2>{{ language.t(race() ? 'word.race' : 'word.choose') }}</h2>
      <p>{{ race() ?? deadline() }}</p>
      <p class="muted">💡 {{ language.t('word.anything') }}</p>
      <form (submit)="$event.preventDefault(); start(word.value)">
        <input
          #word
          type="text"
          maxlength="40"
          autocomplete="off"
          [placeholder]="language.t('word.example')"
        />
        <button class="big" [disabled]="action.busy()">{{ language.t('word.start') }}</button>
      </form>
    </section>
  `,
})
export class ChooseWord {
  protected readonly language = inject(Language);
  protected readonly action = singleAction();
  private readonly api = inject(Api);
  private readonly store = inject(GroupStore);

  /** Waarom iedereen mag kiezen; wie het eerst is, wint. */
  protected readonly race = computed(() => {
    const { race, group } = this.store.data();
    switch (race?.why) {
      case 'refused':
        return this.language.t('word.raceText', { word: race.word });
      case 'expired':
        return this.language.t('word.raceExpired', { word: race.word });
      case 'late':
        return this.language.t('word.raceLate', { name: this.store.nameOf(group.pickerId) });
      default:
        return null;
    }
  });

  protected readonly deadline = computed(() => {
    const { anyoneAt } = this.store.data();
    return anyoneAt
      ? this.language.t('word.chooseBefore', { time: this.language.when(anyoneAt) })
      : this.language.t('word.chooseLate');
  });

  protected start(word: string): void {
    void this.action.run(async () => {
      try {
        await this.api.post(`/groups/${this.store.id}/words`, { word });
      } catch (error) {
        // Een ander was eerder: toon dat onderwerp.
        if (error instanceof ApiError && error.status === 409) await this.store.refresh();
        throw error;
      }
      await this.store.refresh();
    });
  }
}
