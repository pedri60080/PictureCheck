import { Component, inject } from '@angular/core';

import { Language } from '../../core/language';
import { Photo } from '../../shared/photo';
import { ChooseWord } from './choose-word';
import { CurrentWordCard } from './current-word';
import { GroupStore } from './group-store';
import { PastWords } from './past-words';
import { ReviewPhoto } from './review-photo';
import { Voters } from './voters';

@Component({
  selector: 'app-word-tab',
  imports: [ChooseWord, CurrentWordCard, PastWords, Photo, ReviewPhoto, Voters],
  templateUrl: './word-tab.html',
})
export class WordTab {
  protected readonly language = inject(Language);
  protected readonly store = inject(GroupStore);

  protected discard(photo: string): void {
    if (confirm(this.language.t('held.discardConfirm'))) void this.store.delete(`/photos/${photo}`);
  }
}
