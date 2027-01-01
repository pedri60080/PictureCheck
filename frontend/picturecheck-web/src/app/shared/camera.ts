import {
  afterNextRender,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  Injectable,
  input,
  signal,
  viewChild,
} from '@angular/core';

import { Language } from '../core/language';

const MAX_SIDE = 1280;

export interface CameraRequest {
  word: string;
  /** Stuurt de foto in, of bewaart hem. Geeft terug of dat lukte. */
  send: (photo: Blob, hold: boolean) => Promise<boolean>;
  /** Een al gekozen foto: dan begint dit meteen bij de controle. */
  chosen?: Blob;
}

/** Verkleint een video- of fotobeeld en maakt er JPEG van. */
function toJpeg(source: CanvasImageSource, width: number, height: number): Promise<Blob | null> {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
}

@Injectable({ providedIn: 'root' })
export class CameraRequests {
  private readonly language = inject(Language);
  readonly request = signal<CameraRequest | null>(null);

  async openWith(file: File, request: CameraRequest): Promise<void> {
    const bitmap = await createImageBitmap(file).catch(() => null);
    const chosen = bitmap && (await toJpeg(bitmap, bitmap.width, bitmap.height));
    if (!chosen) throw new Error(this.language.t('camera.unreadable'));
    this.request.set({ ...request, chosen });
  }
}

/** Live camerabeeld. Een bestaande foto kiezen kan alleen als de feature flag CAMERA_REQUIRED uit staat. */
@Component({
  selector: 'app-camera',
  host: { '(window:hashchange)': 'close()' },
  template: `
    <div id="camera">
      <p>
        {{
          denied()
            ? language.t('camera.denied')
            : language.t('camera.hint', { word: request().word })
        }}
      </p>
      <video #video autoplay playsinline [muted]="true" [hidden]="!!preview()"></video>
      @if (preview(); as url) {
        <img [src]="url" [alt]="language.t('photo.yours')" />
      }
      <div class="bar">
        @if (preview()) {
          @if (request().chosen) {
            <button class="plain" type="button" [disabled]="busy()" (click)="close()">
              {{ language.t('close') }}
            </button>
          } @else {
            <button class="plain" type="button" [disabled]="busy()" (click)="start()">
              {{ language.t('camera.again') }}
            </button>
          }
          <button type="button" [disabled]="busy()" (click)="send(true)">
            {{ language.t('camera.hold') }}
          </button>
          <button type="button" [disabled]="busy()" (click)="send(false)">
            {{ language.t('camera.send') }}
          </button>
        } @else {
          <button class="plain" type="button" (click)="close()">{{ language.t('close') }}</button>
          <button
            class="shutter"
            type="button"
            [attr.aria-label]="language.t('camera.shoot')"
            (click)="shoot()"
          ></button>
          <button class="plain" type="button" (click)="turn()">
            {{ language.t('camera.turn') }}
          </button>
        }
      </div>
    </div>
  `,
})
export class Camera {
  readonly request = input.required<CameraRequest>();

  protected readonly language = inject(Language);
  private readonly requests = inject(CameraRequests);
  private readonly video = viewChild.required<ElementRef<HTMLVideoElement>>('video');
  protected readonly preview = signal<string | null>(null);
  protected readonly denied = signal(false);
  protected readonly busy = signal(false);

  private photo: Blob | null = null;
  private stream: MediaStream | null = null;
  private facing: 'environment' | 'user' = 'environment';
  private open = true;

  constructor() {
    afterNextRender(() => {
      const { chosen } = this.request();
      if (chosen) this.review(chosen);
      else void this.start();
    });
    inject(DestroyRef).onDestroy(() => {
      this.open = false;
      this.stop();
      this.review(null);
    });
  }

  protected close(): void {
    this.requests.request.set(null);
  }

  protected turn(): void {
    this.facing = this.facing === 'environment' ? 'user' : 'environment';
    void this.start();
  }

  protected async start(): Promise<void> {
    this.stop();
    this.review(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: this.facing, width: { ideal: 1920 }, height: { ideal: 1440 } },
      });
      this.stop(); // een eerdere aanvraag kan net ook zijn gelukt
      this.stream = stream;
      if (!this.open) return this.stop();
      const video = this.video().nativeElement;
      video.srcObject = stream;
      await video.play();
      this.denied.set(false);
    } catch {
      this.denied.set(true);
    }
  }

  protected async shoot(): Promise<void> {
    const video = this.video().nativeElement;
    if (!video.videoWidth) return;
    const photo = await toJpeg(video, video.videoWidth, video.videoHeight);
    this.stop();
    this.review(photo);
  }

  protected async send(hold: boolean): Promise<void> {
    if (!this.photo) return;
    this.busy.set(true);
    if (await this.request().send(this.photo, hold)) this.close();
    else this.busy.set(false);
  }

  private review(photo: Blob | null): void {
    const old = this.preview();
    if (old) URL.revokeObjectURL(old);
    this.photo = photo;
    this.preview.set(photo && URL.createObjectURL(photo));
  }

  private stop(): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
  }
}
