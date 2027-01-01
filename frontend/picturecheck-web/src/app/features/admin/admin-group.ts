import { Component, inject, linkedSignal, resource, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';

import { Api } from '../../core/api';
import { Language } from '../../core/language';
import { AdminGroup, AdminWord } from '../../core/models';
import { Session } from '../../core/session';
import { LoadError } from '../../shared/load-error';
import { Photo } from '../../shared/photo';
import { MEMBER_STATUS } from './member-status';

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
  imports: [LoadError, Photo, RouterLink],
  template: `
    @if (shown(); as group) {
      <p>
        <a routerLink="/admin">← {{ language.t('admin.title') }}</a>
      </p>
      <h1>{{ group.name }}</h1>
      <section>
        <h2>{{ language.t('admin.players') }}</h2>
        <p class="muted">
          {{ language.t(group.isPublic ? 'admin.open' : 'admin.private') }} ·
          {{ language.date(group.created) }}
        </p>
        @for (player of group.players; track player.id) {
          <div class="row">
            <span>
              {{ player.name }}{{ player.isHost ? ' ★' : '' }}
              @if (player.status !== 'active') {
                <span class="muted">({{ language.t(joined[player.status]) }})</span>
              }
            </span>
            <span>{{ player.score }}</span>
          </div>
        }
      </section>
      @for (word of group.words; track word.id) {
        <section>
          <h2>{{ word.word }}</h2>
          <p class="muted">{{ result(word) }} · {{ language.date(word.created) }}</p>
          <div class="attempts">
            @for (photo of word.photos; track photo.id) {
              @let maker = language.t('photo.of', { name: photo.name });
              <div>
                @if (photo.status !== 'gone') {
                  <app-photo
                    [group]="group.id"
                    [photo]="photo.id"
                    kind="thumb"
                    [caption]="maker + ', ' + word.word"
                  />
                }
                <strong>{{ photo.name }}</strong>
                <span class="muted">{{ language.t(status[photo.status]) }}</span>
                <span class="muted">{{ language.date(photo.created) }}</span>
              </div>
            }
          </div>
          <div class="messages">
            @for (comment of word.comments; track comment.id) {
              <div class="message">
                <p class="muted">{{ comment.name }}, {{ language.date(comment.created) }}</p>
                <p>{{ comment.text }}</p>
              </div>
            }
          </div>
        </section>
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
    } @else if (data.error(); as error) {
      <app-load-error [message]="error.message" />
    } @else {
      <p class="muted center">{{ language.t('loading') }}</p>
    }
  `,
})
export class AdminGroupPage {
  protected readonly language = inject(Language);
  protected readonly status = PHOTO_STATUS;
  protected readonly joined = MEMBER_STATUS;
  protected readonly page = PAGE;
  protected readonly size = signal(PAGE);
  private readonly api = inject(Api);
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

  constructor() {
    scrollTo(0, 0);
    this.session.loadAccount().catch(() => {});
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
