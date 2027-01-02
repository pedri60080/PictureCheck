import { computed, inject, Injectable, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';

import { Api, ApiError } from '../../core/api';
import { Language } from '../../core/language';
import { GroupState, Invite, PastWord } from '../../core/models';
import { Share } from '../../core/share';
import { Toast } from '../../core/toast';

/** De stand van één groep, en alles wat een speler daarin doet. */
@Injectable()
export class GroupStore {
  private readonly api = inject(Api);
  private readonly language = inject(Language);
  private readonly share = inject(Share);
  private readonly toast = inject(Toast);

  private readonly route = inject(ActivatedRoute);
  readonly id = this.route.snapshot.params['id'] as string;
  readonly state = signal<GroupState | null>(null);
  /** Voor wie (nog) niet in de groep zit. */
  readonly invite = signal<Invite | null>(null);
  /** De klok van de server telt, niet die van de telefoon. */
  readonly now = signal(Date.now());

  /** De stand voor de tabbladen, die alleen bestaan als er een stand is. */
  readonly data = computed(() => this.state()!);
  /** Het onderwerp van nu. Na een ronde praat je door over het laatste onderwerp. */
  readonly topic = computed(() => this.data().word ?? this.data().history.at(0) ?? null);
  /** Er is nog tijd om het onderwerp te fotograferen. */
  readonly open = computed(() => (this.data().word?.expires ?? 0) > this.now());

  private asked = 0;
  private applied = 0;
  private ahead = 0;
  private snapshot = '';
  private passed = 0;

  /** De code uit de uitnodigingslink, als je daarmee binnenkwam. */
  get code(): string {
    return this.route.snapshot.queryParamMap.get('u') ?? '';
  }

  async refresh(): Promise<void> {
    const turn = ++this.asked;
    let state: GroupState | null = null;
    let invite: Invite | null = null;
    try {
      state = await this.api.get<GroupState>(`/groups/${this.id}`);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 403) throw error;
      invite = await this.api.get<Invite>(`/groups/${this.id}/invite?code=${encodeURIComponent(this.code)}`);
    }
    if (turn < this.applied) return; // een later verzoek was al eerder klaar
    this.applied = turn;
    this.invite.set(invite);
    if (state) {
      this.ahead = state.now - Date.now();
      this.now.set(state.now);
    }
    // Alleen iets echt nieuws telt: de chat laadt bij elke nieuwe stand opnieuw.
    const snapshot = JSON.stringify({ ...state, now: 0 });
    if (snapshot === this.snapshot) return;
    this.snapshot = snapshot;
    this.state.set(state);
  }

  /** Elke seconde: laat de tijd lopen en haal bij een nieuwe puntenstand of het einde de stand op. */
  tick(): void {
    const state = this.state();
    const word = state?.word;
    // Loopt er geen onderwerp, dan telt het moment waarop iedereen mag kiezen.
    if (!state || (!word && !state.anyoneAt)) return;
    const now = Date.now() + this.ahead;
    this.now.set(now);
    // Ook het vanzelf vallen van een oordeel over een foto.
    const judged = state.photos.map((photo) => photo.autoAt ?? Infinity);
    const moment = word
      ? Math.min(word.expires, word.next?.at ?? Infinity, ...judged)
      : state.anyoneAt!;
    if (now < moment || this.passed === moment) return;
    this.passed = moment;
    this.refresh().catch(() => {});
  }

  /** Speeltijd tot een moment: 's nachts staat de klok stil. */
  playTimeUntil(at: number, nights = this.data().word?.nights ?? []): number {
    const now = this.now();
    return nights.reduce(
      (left, [from, to]) => left - Math.max(0, Math.min(to, at) - Math.max(from, now)),
      at - now,
    );
  }

  nameOf(playerId: string): string {
    return (
      this.data().players.find((player) => player.id === playerId)?.name ??
      this.language.t('formerPlayer')
    );
  }

  names(playerIds: string[]): string {
    return playerIds.map((id) => this.nameOf(id)).join(', ');
  }

  outcome(word: PastWord): string {
    const name = word.winnerId ? this.nameOf(word.winnerId) : '';
    switch (word.status) {
      case 'won':
        return `${name} +${word.points}`;
      case 'fake':
        return this.language.t('outcome.fake', {
          name,
          points: word.points,
          names: this.names(word.reporters ?? []),
        });
      case 'refused':
        return this.language.t('outcome.refused', { names: this.names(word.refusers ?? []) });
      case 'expired':
        return this.language.t('outcome.expired');
    }
  }

  /** Doet iets en haalt de nieuwe stand op. Een fout komt in beeld; geeft terug of het lukte. */
  act(action: () => Promise<unknown>): Promise<boolean> {
    return this.toast.try(async () => {
      await action();
      await this.refresh();
    });
  }

  post(path: string, body?: object): Promise<boolean> {
    return this.act(() => this.api.post(`/groups/${this.id}${path}`, body));
  }

  delete(path: string): Promise<boolean> {
    return this.act(() => this.api.delete(`/groups/${this.id}${path}`));
  }

  readonly sendPhoto = (photo: Blob, hold: boolean): Promise<boolean> =>
    this.act(() => this.api.sendPhoto(`/groups/${this.id}/photos${hold ? '?hold=1' : ''}`, photo));

  get link(): string {
    return `${location.origin}/#/g/${this.id}?u=${this.data().group.invite}`;
  }

  shareInvite(): void {
    const title = this.language.t('invite.share', { group: this.data().group.name });
    void this.share.open(this.link, title, true);
  }
}
