import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  Injector,
  signal,
  untracked,
} from '@angular/core';

import { Language } from '../../core/language';
import { Session } from '../../core/session';
import { read, save } from '../../core/storage';
import { LoadError } from '../../shared/load-error';
import { ChatTab } from './chat-tab';
import { GroupStore } from './group-store';
import { Join } from './join';
import { PushPrompt } from './push-prompt';
import { RankingTab } from './ranking-tab';
import { SettingsTab } from './settings-tab';
import { WordTab } from './word-tab';

type Tab = 'word' | 'chat' | 'ranking' | 'settings';

const POLL = 8000;

@Component({
  selector: 'app-group',
  imports: [ChatTab, Join, LoadError, PushPrompt, RankingTab, SettingsTab, WordTab],
  providers: [GroupStore],
  host: { '(document:visibilitychange)': 'poll()' },
  template: `
    @if (error(); as message) {
      <app-load-error [message]="message" />
    } @else if (store.invite(); as invite) {
      <app-join [invite]="invite" />
    } @else if (store.state(); as state) {
      <h1>{{ state.group.name }}</h1>
      <app-push-prompt />
      <div [hidden]="tab() !== 'word'"><app-word-tab /></div>
      <div [hidden]="tab() !== 'chat'"><app-chat-tab [visible]="tab() === 'chat'" /></div>
      <div [hidden]="tab() !== 'ranking'"><app-ranking-tab /></div>
      <div [hidden]="tab() !== 'settings'"><app-settings-tab /></div>
      <nav class="tabs" [attr.aria-label]="language.t('tab.menu')">
        @for (item of tabs; track item.key) {
          <button
            type="button"
            [attr.aria-current]="tab() === item.key"
            [class.news]="news()[item.key] && tab() !== item.key"
            (click)="select(item.key)"
          >
            <span aria-hidden="true">{{ item.icon }}</span>{{ language.t(item.label) }}
          </button>
        }
      </nav>
    } @else {
      <p class="muted center">{{ language.t('loading') }}</p>
    }
  `,
})
export class GroupPage {
  protected readonly store = inject(GroupStore);
  protected readonly language = inject(Language);
  private readonly session = inject(Session);
  private readonly injector = inject(Injector);

  protected readonly error = signal<string | null>(null);
  protected readonly tab = signal<Tab>('word');
  protected readonly tabs = [
    { key: 'word', icon: '📸', label: 'tab.word' },
    { key: 'chat', icon: '💬', label: 'tab.chat' },
    { key: 'ranking', icon: '🏆', label: 'tab.ranking' },
    { key: 'settings', icon: '⚙️', label: 'tab.settings' },
  ] as const;

  private readonly seenKey = `pc_seen:${this.store.id}` as const;
  private readonly seen = signal(read(this.seenKey) ?? '');

  /** Een stip wijst op iets nieuws op een tabblad dat je nu niet ziet. */
  protected readonly news = computed<Partial<Record<Tab, boolean>>>(() => {
    const { requests, canChoose, photos, me } = this.store.data();
    const topic = this.store.topic();
    const [seenWord, seenCount] = this.seen().split(':');
    const read = topic && seenWord === topic.id ? Number(seenCount) : 0;
    return {
      word:
        requests.length > 0 ||
        canChoose ||
        photos.some((p) => p.inReview && p.playerId !== me.id && p.myVote === null),
      chat: (topic?.comments ?? 0) > read,
    };
  });

  constructor() {
    scrollTo(0, 0);
    effect(() => {
      this.session.changes(); // na het inloggen speel je verder als de speler van je account
      untracked(() => this.load());
    });
    effect(() => {
      if (this.tab() !== 'chat' || !this.store.state()) return;
      const topic = this.store.topic();
      if (!topic) return;
      this.seen.set(`${topic.id}:${topic.comments}`);
      save(this.seenKey, `${topic.id}:${topic.comments}`);
    });
    const poll = setInterval(() => this.poll(), POLL);
    const tick = setInterval(() => this.store.tick(), 1000);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(poll);
      clearInterval(tick);
    });
  }

  protected poll(): void {
    if (document.visibilityState === 'visible' && this.error() === null)
      this.store.refresh().catch(() => {});
  }

  protected select(tab: Tab): void {
    this.tab.set(tab);
    afterNextRender(() => scrollTo(0, tab === 'chat' ? document.documentElement.scrollHeight : 0), {
      injector: this.injector,
    });
  }

  private load(): void {
    this.session.loadAccount().catch(() => {});
    Promise.all([this.session.config(), this.store.refresh()]).catch((error: Error) => {
      if (!this.store.state()) this.error.set(error.message || this.language.t('error'));
    });
  }
}
