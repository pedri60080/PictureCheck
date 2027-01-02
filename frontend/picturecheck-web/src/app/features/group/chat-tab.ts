import {
  afterNextRender,
  Component,
  computed,
  effect,
  inject,
  Injector,
  input,
  signal,
  untracked,
} from '@angular/core';

import { Api } from '../../core/api';
import { Language } from '../../core/language';
import { Chat, ChatWord, ChatPhoto, Comment } from '../../core/models';
import { Toast } from '../../core/toast';
import { Photo } from '../../shared/photo';
import { TocRailComponent } from '../../shared/toc-rail/toc-rail';
import { Composer } from './composer';
import { GroupStore } from './group-store';
import { Message } from './message';
import { Voters } from './voters';

const PAGE = 20;

type Talk = { id: string; created: number } & (
  { comment: Comment; photo?: never } | { photo: ChatPhoto; comment?: never }
);

/** Eén doorlopend gesprek: elk onderwerp begint met een kaart, daaronder wat erbij is gezegd. */
@Component({
  selector: 'app-chat-tab',
  imports: [Composer, Message, Photo, TocRailComponent, Voters],
  templateUrl: './chat-tab.html',
})
export class ChatTab {
  readonly visible = input.required<boolean>();
  protected readonly language = inject(Language);
  protected readonly store = inject(GroupStore);
  private readonly api = inject(Api);
  private readonly toast = inject(Toast);
  private readonly injector = inject(Injector);

  protected readonly chat = signal<Chat | null>(null);
  protected readonly words = computed(() =>
    (this.chat()?.words ?? []).map((word) => ({ ...word, talk: talk(word) })),
  );
  protected readonly quiet = computed(() => this.words().at(-1)?.talk.length === 0);
  protected readonly icons = {
    won: '✅',
    fake: '🚩',
    refused: '🚫',
    expired: '⌛',
    open: '📸',
  } as const;

  private size = PAGE;
  private asked = 0;

  constructor() {
    effect(() => {
      if (this.store.state() && this.store.topic())
        untracked(() => this.load(false).catch(() => {}));
    });
  }

  protected result(word: ChatWord): string {
    return this.language.t(`chat.${word.status}`, { name: word.winner, points: word.points });
  }

  protected startedBy(word: ChatWord): string {
    // Alleen bij een gewonnen onderwerp deelt de starter in de punten.
    const points = word.status === 'won' ? word.chooserPoints : null;
    return this.language.t(points ? 'chat.byPoints' : 'chat.by', { name: word.chosenBy, points });
  }

  protected older(): void {
    this.size = (this.chat()?.words.length ?? 0) + PAGE;
    void this.toast.try(() => this.load(true));
  }

  private async load(older: boolean): Promise<void> {
    const turn = ++this.asked;
    const found = await this.api.get<Chat>(`/groups/${this.store.id}/chat?words=${this.size}`);
    if (turn !== this.asked) return;
    const page = document.documentElement;
    const toBottom = page.scrollHeight - scrollY;
    const before = this.chat();
    const last = found.words.at(-1)?.comments.at(-1);
    const sent =
      last?.playerId === this.store.data().me.id &&
      last.id !== before?.words.at(-1)?.comments.at(-1)?.id;
    this.chat.set(found);
    if (!this.visible()) return;
    afterNextRender(
      () => {
        if (older)
          scrollTo(0, page.scrollHeight - toBottom); // je blijft bij hetzelfde bericht
        // Wie terugleest, blijft waar hij is.
        else if (!before || sent || toBottom - innerHeight < 80) scrollTo(0, page.scrollHeight);
      },
      { injector: this.injector },
    );
  }
}

/** Reacties en beoordeelde foto's door elkaar, op tijd. */
function talk(word: ChatWord): Talk[] {
  const all: Talk[] = [
    ...word.comments.map((comment) => ({ id: comment.id, created: comment.created, comment })),
    ...word.photos.map((photo) => ({ id: photo.id, created: photo.created, photo })),
  ];
  return all.sort((a, b) => a.created - b.created);
}
