import { Component, computed, inject, signal } from '@angular/core';

import { Api, ApiError } from '../../core/api';
import { Language } from '../../core/language';
import { singleAction } from '../../core/toast';
import { IDEAS } from '../../i18n/ideas';
import { GroupStore } from './group-store';

const SHOWN = 3;

function shuffled(length: number): number[] {
  const order = Array.from({ length }, (_, index) => index);
  for (let i = length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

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
      <div class="ideas">
        @for (idea of ideas(); track idea) {
          <button type="button" class="small plain" (click)="word.value = idea">{{ idea }}</button>
        }
        <button type="button" class="small plain more" (click)="shuffle()">
          {{ language.t('word.more') }}
        </button>
      </div>
    </section>
  `,
})
export class ChooseWord {
  protected readonly language = inject(Language);
  protected readonly action = singleAction();
  private readonly api = inject(Api);
  private readonly store = inject(GroupStore);

  // Een willekeurige volgorde van de lijst; daaruit tonen we er steeds drie.
  private readonly order = signal(shuffled(IDEAS['nl'].length));
  private readonly from = signal(0);
  protected readonly ideas = computed(() => {
    const list = IDEAS[this.language.code()] ?? IDEAS['nl'];
    return this.order()
      .slice(this.from(), this.from() + SHOWN)
      .map((index) => list[index]);
  });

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

  protected shuffle(): void {
    const next = this.from() + SHOWN;
    // Pas als alles voorbij is gekomen, opnieuw schudden.
    if (next + SHOWN > this.order().length) {
      this.order.set(shuffled(this.order().length));
      this.from.set(0);
    } else {
      this.from.set(next);
    }
  }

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
