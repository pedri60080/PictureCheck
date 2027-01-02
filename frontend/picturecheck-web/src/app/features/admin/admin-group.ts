import { Component, computed, inject, linkedSignal, resource, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';

import { Api } from '../../core/api';
import { Language } from '../../core/language';
import { AdminGroup, AdminWord } from '../../core/models';
import { Session } from '../../core/session';
import { singleAction } from '../../core/toast';
import { LoadError } from '../../shared/load-error';
import { AdminCard } from './admin-card';
import { AdminTable, Column } from './admin-table';
import { MEMBER_STATUS } from './member-status';

type Player = AdminGroup['players'][number];
type SentPhoto = AdminWord['photos'][number];
type Comment = AdminWord['comments'][number];

const PAGE = 20;

const PHOTO_STATUS = {
  approved: 'verdict.approved',
  rejected: 'verdict.rejected',
  fake: 'verdict.fake',
  pending: 'admin.photo.pending',
  late: 'admin.photo.late',
  gone: 'admin.photo.gone',
} as const;

/** Eén groep: de spelers, en per onderwerp de foto's en de chat. Het nieuwste staat bovenaan. */
@Component({
  selector: 'app-admin-group',
  imports: [AdminCard, AdminTable, LoadError, RouterLink],
  template: `
    @if (shown(); as group) {
      <p>
        <a routerLink="/admin">← {{ language.t('admin.title') }}</a>
      </p>
      <h1>{{ group.name }}</h1>
      <p class="muted">
        {{ language.t(group.isPublic ? 'admin.open' : 'admin.private') }} ·
        {{ language.date(group.created) }}
      </p>
      <app-admin-card
        key="players"
        [title]="language.t('admin.players') + ' (' + group.players.length + ')'"
      >
        <app-admin-table name="players" [columns]="playerColumns()" [rows]="group.players" />
      </app-admin-card>
      @for (word of group.words; track word.id) {
        <app-admin-card [key]="word.id" [title]="word.word">
          <p class="muted">{{ result(word) }} · {{ language.date(word.created) }}</p>
          @if (word.photos.length) {
            <app-admin-table name="photos" [columns]="photoColumns()" [rows]="word.photos" />
          }
          @if (word.comments.length) {
            <app-admin-table name="comments" [columns]="commentColumns()" [rows]="word.comments" />
          }
        </app-admin-card>
      } @empty {
        <p class="muted center">{{ language.t('admin.none') }}</p>
      }
      @if (group.more) {
        <button
          class="big plain"
          type="button"
          [disabled]="data.isLoading()"
          (click)="size.set(size() + page)"
        >
          {{ language.t('chat.older') }}
        </button>
      }
      <button
        class="big plain danger"
        type="button"
        [disabled]="action.busy()"
        (click)="delete(group)"
      >
        {{ language.t('manage.deleteGroup') }}
      </button>
    } @else if (data.error(); as error) {
      <app-load-error [message]="error.message" />
    } @else {
      <p class="muted center">{{ language.t('loading') }}</p>
    }
  `,
})
export class AdminGroupPage {
  protected readonly language = inject(Language);
  protected readonly action = singleAction();
  protected readonly page = PAGE;
  protected readonly size = signal(PAGE);
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly session = inject(Session);
  private readonly id = inject(ActivatedRoute).snapshot.params['id'] as string;

  protected readonly data = resource({
    params: () => ({ size: this.size(), changes: this.session.changes() }),
    loader: ({ params }) =>
      this.api.get<AdminGroup>(`/admin/groups/${this.id}?words=${params.size}`),
  });
  /** Blijft staan terwijl er meer wordt geladen, maar niet na een fout (bijvoorbeeld na uitloggen). */
  protected readonly shown = linkedSignal<AdminGroup | undefined, AdminGroup | undefined>({
    source: () => (this.data.hasValue() ? this.data.value() : undefined),
    computation: (now, before) => now ?? (this.data.error() ? undefined : before?.value),
  });

  protected readonly playerColumns = computed<Column<Player>[]>(() => {
    const t = this.language;
    return [
      { label: t.t('admin.col.name'), value: (player) => player.name },
      { label: 'Pinkies', value: (player) => player.score },
      {
        label: t.t('admin.col.status'),
        value: (player) => t.t(player.isHost ? 'admin.status.host' : MEMBER_STATUS[player.status]),
      },
    ];
  });
  protected readonly photoColumns = computed<Column<SentPhoto>[]>(() => {
    const t = this.language;
    return [
      {
        label: t.t('admin.col.photo'),
        photo: (photo) =>
          photo.status === 'gone'
            ? null
            : { group: this.id, id: photo.id, caption: t.t('photo.of', { name: photo.name }) },
      },
      { label: t.t('admin.col.name'), value: (photo) => photo.name },
      { label: t.t('admin.col.result'), value: (photo) => t.t(PHOTO_STATUS[photo.status]) },
      {
        label: t.t('admin.col.time'),
        value: (photo) => photo.created,
        text: (photo) => t.date(photo.created),
      },
    ];
  });
  protected readonly commentColumns = computed<Column<Comment>[]>(() => {
    const t = this.language;
    return [
      { label: t.t('admin.col.name'), value: (comment) => comment.name },
      {
        label: t.t('admin.col.comment'),
        value: (comment) =>
          comment.deletedBy ? t.t('chat.deletedBy', { name: comment.deletedBy }) : comment.text,
      },
      {
        label: t.t('admin.col.time'),
        value: (comment) => comment.created,
        text: (comment) => t.date(comment.created),
      },
    ];
  });

  constructor() {
    scrollTo(0, 0);
    this.session.loadAccount().catch(() => {});
  }

  protected delete(group: AdminGroup): void {
    // Groepen kunnen dezelfde naam hebben, dus de spelers staan erbij.
    const players = group.players.map((player) => player.name).join(', ');
    const question = this.language.t('manage.deleteConfirm');
    if (!confirm(`${group.name} (${players})\n\n${question}`)) return;
    void this.action.run(async () => {
      await this.api.delete(`/admin/groups/${this.id}`);
      await this.router.navigateByUrl('/admin');
    });
  }

  protected result(word: AdminWord): string {
    const outcome = this.language.t(`chat.${word.status}`, {
      name: word.winner,
      points: word.points,
    });
    return word.chosenBy
      ? `${outcome} · ${this.language.t('chat.by', { name: word.chosenBy })}`
      : outcome;
  }
}
