import { Component, computed, inject, input, resource, signal } from '@angular/core';

import { Language } from '../../core/language';
import { CurrentWord } from '../../core/models';
import { Session } from '../../core/session';
import { Toast } from '../../core/toast';
import { CameraRequests } from '../../shared/camera';
import { GroupStore } from './group-store';

@Component({
  selector: 'app-current-word',
  templateUrl: './current-word.html',
})
export class CurrentWordCard {
  readonly word = input.required<CurrentWord>();
  protected readonly language = inject(Language);
  protected readonly store = inject(GroupStore);
  private readonly camera = inject(CameraRequests);
  private readonly session = inject(Session);
  private readonly toast = inject(Toast);

  /** Ligt er een foto, dan gaat het om het oordeel: de tijd alleen nog klein, voor wie zelf nog kan insturen. */
  protected readonly judging = computed(() => this.store.data().photos.length > 0);
  protected readonly mine = computed(() => this.word().chosenBy === this.store.data().me.id);
  protected readonly config = resource({ loader: () => this.session.config() });
  protected readonly refusersShown = signal(false);

  protected shoot(): void {
    this.camera.request.set({ word: this.word().word, send: this.store.sendPhoto });
  }

  protected pick(picker: HTMLInputElement): void {
    const file = picker.files?.[0];
    picker.value = ''; // dezelfde foto moet nog eens te kiezen zijn
    if (!file) return;
    const request = { word: this.word().word, send: this.store.sendPhoto };
    void this.toast.try(() => this.camera.openWith(file, request));
  }

  protected refuse(): void {
    const word = this.word();
    if (word.refusers) return this.refusersShown.update((shown) => !shown); // al gestemd, of je eigen onderwerp
    const question = this.language.tn('word.refuseConfirm', word.refusalsNeeded, {
      word: word.word,
      name: this.store.nameOf(word.chosenBy),
    });
    if (!confirm(word.held ? `${question} ${this.language.t('word.refuseHeld')}` : question))
      return;
    this.refusersShown.set(true);
    this.sendRefusal(true);
  }

  protected withdraw(): void {
    this.refusersShown.set(false);
    this.sendRefusal(false);
  }

  private sendRefusal(refuse: boolean): void {
    void this.store.post(`/words/${this.word().id}/refuse`, { refuse });
  }
}
