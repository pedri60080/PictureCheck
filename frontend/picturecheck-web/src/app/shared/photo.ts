import { Component, computed, effect, inject, input, signal } from '@angular/core';

import { Language } from '../core/language';
import { Photos } from '../core/photos';

/** Een foto die je groot kunt bekijken door erop te tikken. */
@Component({
  selector: 'app-photo',
  template: `
    <button
      class="open-photo"
      type="button"
      [attr.aria-label]="language.t('photo.view', { caption: caption() })"
      (click)="enlarge()"
    >
      <img
        [class]="kind()"
        [attr.src]="src()"
        [alt]="gone() ? language.t('photo.gone') : caption()"
      />
    </button>
  `,
})
export class Photo {
  readonly group = input.required<string>();
  readonly photo = input.required<string>();
  readonly caption = input.required<string>();
  readonly kind = input.required<'photo' | 'thumb' | 'pic'>();

  protected readonly language = inject(Language);
  private readonly photos = inject(Photos);
  protected readonly src = signal<string | null>(null);
  protected readonly gone = signal(false);
  private readonly path = computed(() => `/groups/${this.group()}/photos/${this.photo()}`);

  constructor() {
    effect((onCleanup) => {
      let current = true;
      onCleanup(() => (current = false));
      this.src.set(null);
      this.gone.set(false);
      this.photos.load(this.path()).then(
        (url) => current && this.src.set(url),
        () => current && this.gone.set(true),
      );
    });
  }

  protected enlarge(): void {
    const src = this.src();
    if (src) this.photos.enlarged.set({ src, caption: this.caption() });
  }
}
