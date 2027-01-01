import { Component, effect, inject, input, signal } from '@angular/core';

import { Api } from '../../core/api';
import { Language } from '../../core/language';
import { Comment } from '../../core/models';
import { Composer } from './composer';
import { GroupStore } from './group-store';
import { Message } from './message';

/** Reacties bij één eerder onderwerp, onder Ranking. */
@Component({
  selector: 'app-thread',
  imports: [Composer, Message],
  template: `
    <div class="thread">
      <div class="messages">
        @for (comment of comments(); track comment.id) {
          <app-message [comment]="comment" />
        } @empty {
          @if (comments()) {
            <p class="muted center">{{ language.t('chat.empty') }}</p>
          }
        }
      </div>
      <app-composer [word]="word()" />
    </div>
  `,
})
export class Thread {
  readonly word = input.required<string>();
  protected readonly language = inject(Language);
  protected readonly comments = signal<Comment[] | null>(null);
  private readonly api = inject(Api);
  private readonly store = inject(GroupStore);

  constructor() {
    effect((onCleanup) => {
      this.store.state();
      let current = true;
      onCleanup(() => (current = false));
      this.api.get<Comment[]>(`/groups/${this.store.id}/words/${this.word()}/comments`).then(
        (comments) => current && this.comments.set(comments),
        () => {}, // de volgende keer beter
      );
    });
  }
}
