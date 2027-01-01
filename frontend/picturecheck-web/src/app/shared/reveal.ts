import { NgTemplateOutlet } from '@angular/common';
import {
  afterNextRender,
  Component,
  contentChild,
  ElementRef,
  inject,
  Injector,
  input,
  signal,
  TemplateRef,
  viewChild,
} from '@angular/core';

import { Language } from '../core/language';

/** Een knop die pas na een tik plaatsmaakt voor het onderdeel zelf. */
@Component({
  selector: 'app-reveal',
  imports: [NgTemplateOutlet],
  template: `
    @if (open()) {
      <section>
        <ng-container [ngTemplateOutlet]="content()" />
        <button class="big plain" type="button" (click)="hide()">
          {{ closeLabel() || language.t('cancel') }}
        </button>
      </section>
    } @else {
      <button #button [class]="'big reveal ' + kind()" type="button" (click)="open.set(true)">
        {{ label() }}
      </button>
    }
  `,
})
export class Reveal {
  readonly label = input.required<string>();
  readonly kind = input<'' | 'sun' | 'plain'>('');
  readonly closeLabel = input('');
  protected readonly language = inject(Language);
  protected readonly open = signal(false);
  protected readonly content = contentChild.required(TemplateRef);
  private readonly button = viewChild<ElementRef<HTMLButtonElement>>('button');
  private readonly injector = inject(Injector);

  protected hide(): void {
    this.open.set(false);
    afterNextRender(() => this.button()?.nativeElement.focus(), { injector: this.injector });
  }
}
