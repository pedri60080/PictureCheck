import { Component, inject, signal } from '@angular/core';

import { Language } from '../../core/language';
import { Photo } from '../../shared/photo';
import { GroupStore } from './group-store';
import { ReportButton } from './report-button';
import { Thread } from './thread';

/** Eerdere onderwerpen, uitklapbaar onderaan de pagina Onderwerp. */
@Component({
  selector: 'app-past-words',
  imports: [Photo, ReportButton, Thread],
  templateUrl: './past-words.html',
})
export class PastWords {
  protected readonly language = inject(Language);
  protected readonly store = inject(GroupStore);
  protected readonly shown = signal(false);
  /** Eerdere onderwerpen waarvan de reacties openstaan. */
  protected readonly openThreads = signal<ReadonlySet<string>>(new Set());

  protected toggle(word: string): void {
    this.openThreads.update((open) => {
      const next = new Set(open);
      if (!next.delete(word)) next.add(word);
      return next;
    });
  }
}
