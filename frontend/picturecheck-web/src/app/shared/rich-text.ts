import { Component, computed, input } from '@angular/core';

/** Tekst met **vet** erin. */
@Component({
  selector: 'app-rich-text',
  template: `@for (part of parts(); track $index) {
    @if ($odd) {
      <strong>{{ part }}</strong>
    } @else {
      {{ part }}
    }
  }`,
})
export class RichText {
  readonly text = input.required<string>();
  protected readonly parts = computed(() => this.text().split('**'));
}
