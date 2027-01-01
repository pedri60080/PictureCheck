import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { RouterLink } from '@angular/router';

import { Language } from '../../core/language';
import { Photo } from '../../shared/photo';
import { AdminMemory } from './admin-memory';

export interface Sort {
  column: string;
  down: boolean;
}

export interface Link {
  text: string;
  route: string[];
  note?: string;
}

export interface Column<T> {
  label: string;
  /** Waarop de kolom sorteert, en wat er staat als er geen `text` is. Zonder waarde is er niets te sorteren. */
  value?: (row: T) => string | number;
  text?: (row: T) => string;
  links?: (row: T) => Link[];
  photo?: (row: T) => { group: string; id: string; caption: string } | null;
}

/** Een tabel die je sorteert door op een kolomkop te tikken; nog een keer draait de volgorde om. */
@Component({
  selector: 'app-admin-table',
  imports: [Photo, RouterLink],
  template: `
    <div class="table">
      <table>
        <thead>
          <tr>
            @for (column of columns(); track column.label) {
              <th scope="col" [attr.aria-sort]="direction(column)">
                @if (column.value) {
                  <button type="button" (click)="toggle(column)">{{ column.label }}</button>
                } @else {
                  {{ column.label }}
                }
              </th>
            }
          </tr>
        </thead>
        <tbody>
          @for (row of sorted(); track row.id) {
            <tr>
              @for (column of columns(); track column.label) {
                <td>
                  @if (column.links) {
                    @for (link of column.links(row); track $index) {
                      <div>
                        <a [routerLink]="link.route">{{ link.text }}</a>
                        @if (link.note) {
                          <span class="muted"> ({{ link.note }})</span>
                        }
                      </div>
                    }
                  } @else if (column.photo) {
                    @if (column.photo(row); as photo) {
                      <app-photo
                        [group]="photo.group"
                        [photo]="photo.id"
                        kind="pic"
                        [caption]="photo.caption"
                      />
                    }
                  } @else {
                    {{ column.text ? column.text(row) : column.value?.(row) }}
                  }
                </td>
              }
            </tr>
          }
        </tbody>
      </table>
    </div>
  `,
})
export class AdminTable<T extends { id: string }> {
  readonly columns = input.required<Column<T>[]>();
  readonly rows = input.required<T[]>();
  /** Tabellen met dezelfde naam onthouden dezelfde volgorde. */
  readonly name = input.required<string>();
  private readonly language = inject(Language);
  private readonly memory = inject(AdminMemory);

  private readonly sort = linkedSignal<Sort | null>(
    () => this.memory.sorts.get(this.name()) ?? null,
  );

  protected readonly sorted = computed(() => {
    const sort = this.sort();
    const value = this.columns().find((column) => column.label === sort?.column)?.value;
    if (!sort || !value) return this.rows();
    const compare = new Intl.Collator(this.language.code(), { numeric: true }).compare;
    return [...this.rows()].sort((a, b) => {
      const [x, y] = [value(a), value(b)];
      const order =
        typeof x === 'number' && typeof y === 'number' ? x - y : compare(String(x), String(y));
      return sort.down ? -order : order;
    });
  });

  protected direction(column: Column<T>): 'ascending' | 'descending' | null {
    const sort = this.sort();
    if (sort?.column !== column.label) return null;
    return sort.down ? 'descending' : 'ascending';
  }

  protected toggle(column: Column<T>): void {
    const sort = { column: column.label, down: this.direction(column) === 'ascending' };
    this.memory.sorts.set(this.name(), sort);
    this.sort.set(sort);
  }
}
