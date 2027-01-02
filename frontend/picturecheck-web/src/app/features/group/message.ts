import { Component, computed, inject, input } from '@angular/core';

import { Language } from '../../core/language';
import { Comment } from '../../core/models';
import { GroupStore } from './group-store';

@Component({
  selector: 'app-message',
  template: `
    @let c = comment();
    <div class="message" [class.own]="own()" [class.deleted]="c.deletedBy">
      <p class="muted">
        {{ own() ? language.when(c.created) : c.name + ', ' + language.when(c.created) }}
        @if (!c.deletedBy && (own() || store.data().me.isHost)) {
          <button
            class="delete"
            type="button"
            [attr.aria-label]="language.t('chat.delete', { name: c.name })"
            (click)="delete()"
          >
            🗑️
          </button>
        }
      </p>
      @if (c.deletedBy; as by) {
        <p class="muted">{{ language.t('chat.deletedBy', { name: by }) }}</p>
      } @else {
        <p>{{ c.text }}</p>
      }
    </div>
  `,
})
export class Message {
  readonly comment = input.required<Comment>();
  protected readonly language = inject(Language);
  protected readonly store = inject(GroupStore);
  protected readonly own = computed(() => this.comment().playerId === this.store.data().me.id);

  protected delete(): void {
    if (confirm(this.language.t('chat.deleteConfirm')))
      void this.store.delete(`/comments/${this.comment().id}`);
  }
}
