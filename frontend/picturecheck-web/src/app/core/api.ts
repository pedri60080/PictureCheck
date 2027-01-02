import {
  HttpClient,
  HttpErrorResponse,
  HttpHeaders,
  HttpInterceptorFn,
} from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom, Observable } from 'rxjs';

import { Language } from './language';
import { PlayerToken } from './player-token';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** De versie van de schermen zoals ze nu op dit toestel draaien; kan ouder zijn dan die van de server. */
const appVersion = document.querySelector<HTMLMetaElement>('meta[name="app-version"]')?.content ?? '';

export const playerInterceptor: HttpInterceptorFn = (request, next) =>
  next(
    request.clone({
      setHeaders: {
        authorization: `Bearer ${inject(PlayerToken).value()}`,
        'x-lang': inject(Language).code(),
        'x-zone': Intl.DateTimeFormat().resolvedOptions().timeZone,
        'x-app-version': appVersion,
      },
    }),
  );

@Injectable({ providedIn: 'root' })
export class Api {
  private readonly http = inject(HttpClient);
  private readonly language = inject(Language);

  get<T>(path: string): Promise<T> {
    return this.answer(this.http.get<T>(`/api${path}`));
  }

  post<T = unknown>(path: string, body: object = {}): Promise<T> {
    return this.answer(this.http.post<T>(`/api${path}`, body));
  }

  delete(path: string): Promise<unknown> {
    return this.answer(this.http.delete(`/api${path}`));
  }

  sendPhoto(path: string, photo: Blob): Promise<unknown> {
    const headers = new HttpHeaders({ 'content-type': 'image/jpeg' });
    return this.answer(this.http.post(`/api${path}`, photo, { headers }));
  }

  photo(path: string): Promise<Blob> {
    return this.answer(this.http.get(`/api${path}`, { responseType: 'blob' }));
  }

  /** De server geeft fouten al in de taal van de speler. */
  private async answer<T>(response: Observable<T>): Promise<T> {
    try {
      return await firstValueFrom(response);
    } catch (error) {
      if (!(error instanceof HttpErrorResponse)) throw error;
      const text = (error.error as { error?: unknown } | null)?.error;
      throw new ApiError(typeof text === 'string' ? text : this.language.t('error'), error.status);
    }
  }
}
