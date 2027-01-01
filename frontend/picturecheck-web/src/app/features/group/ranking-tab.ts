import { Component, inject, signal } from '@angular/core';

import { Language } from '../../core/language';
import { Player } from '../../core/models';
import { Photo } from '../../shared/photo';
import { GroupStore } from './group-store';
import { ReportButton } from './report-button';
import { Thread } from './thread';

@Component({
  selector: 'app-ranking-tab',
  imports: [Photo, ReportButton, Thread],
  templateUrl: './ranking-tab.html',
})
export class RankingTab {
  protected readonly language = inject(Language);
  protected readonly store = inject(GroupStore);
  /** Eerdere onderwerpen waarvan de reacties openstaan. */
  protected readonly openThreads = signal<ReadonlySet<string>>(new Set());

  protected rank(player: Player): string {
    const place = this.store.data().players.filter((other) => other.score > player.score).length;
    return (player.score > 0 && ['🥇', '🥈', '🥉'][place]) || `${place + 1}`;
  }

  protected toggle(word: string): void {
    this.openThreads.update((open) => {
      const next = new Set(open);
      if (!next.delete(word)) next.add(word);
      return next;
    });
  }
}
