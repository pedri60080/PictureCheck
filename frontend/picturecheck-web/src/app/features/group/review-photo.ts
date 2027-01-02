import { Component, computed, inject, input } from '@angular/core';

import { Language } from '../../core/language';
import { PendingPhoto } from '../../core/models';
import { Photo } from '../../shared/photo';
import { GroupStore } from './group-store';
import { ReportButton } from './report-button';
import { Thumb } from './thumb';
import { Voters } from './voters';

@Component({
  selector: 'app-review-photo',
  imports: [Photo, ReportButton, Thumb, Voters],
  template: `
    @let p = photo();
    <section>
      <h2>{{ own() ? language.t('photo.yours') : language.t('photo.of', { name: name() }) }}</h2>
      <!-- Een foto van een ander in de wachtrij zie je pas als hij aan de beurt is. -->
      @let visible = own() || p.inReview;
      @if (visible) {
        <app-photo
          [group]="store.id"
          [photo]="p.id"
          kind="photo"
          [caption]="language.t('photo.caption', { word: word(), name: name() })"
        />
      }
      <p class="center">
        {{
          language.t('review.info', {
            time: language.when(p.created),
            points: language.tn('points', p.points),
          })
        }}
      </p>
      @if (p.autoAt; as at) {
        <p class="center">
          {{ language.t(p.down > p.up ? 'review.autoReject' : 'review.autoApprove') }}
          <strong class="ticking">{{
            language.countdown(store.playTimeUntil(at, p.nights))
          }}</strong>
        </p>
      }
      @if (!p.inReview) {
        <p class="muted">
          {{ language.t('review.queue') }}
          @if (!visible) {
            {{ language.t('review.later') }}
          }
        </p>
      } @else {
        <p class="muted">{{ language.t('review.question') }}</p>
        @if (own()) {
          <p><app-thumb [up]="true" /> {{ p.up }} &nbsp; <app-thumb [up]="false" /> {{ p.down }}</p>
        } @else {
          <div class="votes">
            <button [class]="p.myVote === true ? 'on' : 'plain'" type="button" (click)="vote(true)">
              <app-thumb [up]="true" /> {{ p.up }}
            </button>
            <button
              [class]="p.myVote === false ? 'on' : 'plain'"
              type="button"
              (click)="vote(false)"
            >
              <app-thumb [up]="false" /> {{ p.down }}
            </button>
          </div>
        }
        <div class="ballot"><app-voters [votes]="p.votes" /></div>
      }
      @if (visible && (!own() || p.reports > 0)) {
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
