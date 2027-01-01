import { Injectable } from '@angular/core';

import { Sort } from './admin-table';

/** Onthoudt tijdens het bezoek welke kaarten dicht zijn en hoe tabellen zijn gesorteerd. */
@Injectable({ providedIn: 'root' })
export class AdminMemory {
  readonly closed = new Set<string>();
  readonly sorts = new Map<string, Sort>();
}
