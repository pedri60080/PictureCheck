import { Component, computed, inject, input } from '@angular/core';

import { Vote } from '../../core/models';
import { GroupStore } from './group-store';
import { Thumb } from './thumb';

/** Wie wat stemde of meldde. Wie niets deed, blijft ongenoemd. */
@Component({
  selector: 'app-voters',
  imports: [Thumb],
  template: `
    @for (row of rows(); track row.icon) {
      <p>
        @if (row.icon === '🚩') {
          {{ row.icon }}
        } @else {
          <app-thumb [up]="row.icon === '👍'" />
        }
        {{ store.names(row.players) }}
      </p>
    }
  `,
})
export class Voters {
  readonly votes = input<Vote[]>([]);
  readonly reporters = input<string[]>([]);
  protected readonly store = inject(GroupStore);

  protected readonly rows = computed(() => {
    const voted = (up: boolean) => this.votes().filter((vote) => vote.up === up);
    return [
      { icon: '👍', players: voted(true).map((vote) => vote.playerId) },
      { icon: '👎', players: voted(false).map((vote) => vote.playerId) },
      { icon: '🚩', players: this.reporters() },
    ].filter((row) => row.players.length);
  });
}
