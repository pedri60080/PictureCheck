import { Component, computed, inject, input } from '@angular/core';

import { Language } from '../../core/language';
import { PendingPhoto } from '../../core/models';
import { Photo } from '../../shared/photo';
import { GroupStore } from './group-store';
import { ReportButton } from './report-button';
import { Voters } from './voters';

@Component({
  selector: 'app-review-photo',
  imports: [Photo, ReportButton, Voters],
  template: `
    @let p = photo();
    <section>
      <h2>{{ own() ? language.t('photo.yours') : language.t('photo.of', { name: name() }) }}</h2>
      <app-photo
        [group]="store.id"
        [photo]="p.id"
        kind="photo"
        [caption]="language.t('photo.caption', { word: word(), name: name() })"
      />
      @if (!p.inReview) {
        <p class="muted">{{ language.t('review.queue') }}</p>
      } @else {
        <p class="muted">{{ language.t('review.question') }}</p>
        @if (own()) {
          <p>👍 {{ p.up }} &nbsp; 👎 {{ p.down }}</p>
        } @else {
          <div class="votes">
            <button [class]="p.myVote === true ? 'on' : 'plain'" type="button" (click)="vote(true)">
              👍 {{ p.up }}
            </button>
            <button
              [class]="p.myVote === false ? 'on' : 'plain'"
              type="button"
              (click)="vote(false)"
            >
              👎 {{ p.down }}
            </button>
          </div>
        }
        <div class="ballot"><app-voters [votes]="p.votes" /></div>
      }
      @if (!own() || p.reports > 0) {
        <div class="fakes">
          <app-report-button [photo]="p.id" [maker]="name()" [report]="p" />
        </div>
      }
    </section>
  `,
})
export class ReviewPhoto {
  readonly photo = input.required<PendingPhoto>();
  readonly word = input.required<string>();
  protected readonly language = inject(Language);
  protected readonly store = inject(GroupStore);
  protected readonly own = computed(() => this.photo().playerId === this.store.data().me.id);
  protected readonly name = computed(() => this.store.nameOf(this.photo().playerId));

  protected vote(up: boolean): void {
    if (this.photo().myVote !== up) void this.store.post(`/photos/${this.photo().id}/vote`, { up });
  }
}
