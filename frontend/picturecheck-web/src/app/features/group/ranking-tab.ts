import { Component, inject } from '@angular/core';

import { Language } from '../../core/language';
import { Player } from '../../core/models';
import { GroupStore } from './group-store';

@Component({
  selector: 'app-ranking-tab',
  templateUrl: './ranking-tab.html',
})
export class RankingTab {
  protected readonly language = inject(Language);
  protected readonly store = inject(GroupStore);

  protected rank(player: Player): string {
    const place = this.store.data().players.filter((other) => other.score > player.score).length;
    return (player.score > 0 && ['🥇', '🥈', '🥉'][place]) || `${place + 1}`;
  }
}
