import {
  afterNextRender,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';

import { Language } from '../core/language';
import { Photos } from '../core/photos';

const MAX_ZOOM = 6;
const DOUBLE_TAP = 300;

type Point = [x: number, y: number];

/**
 * Een foto groot bekijken: knijpen of scrollen om te zoomen, slepen om te schuiven, dubbeltik om te wisselen.
 * Terug kan met het kruisje, een tik op de foto, Escape en het terugveegje van de telefoon.
 */
@Component({
  selector: 'app-photo-viewer',
  host: { '(window:popstate)': 'left()', '(window:resize)': 'show()' },
  template: `
    <dialog #dialog class="viewer" [attr.aria-label]="caption()" (close)="close()">
      <div class="viewer-top">
        <strong class="viewer-title">{{ caption() }}</strong>
        <button
          class="viewer-close"
          type="button"
          [attr.aria-label]="language.t('close')"
          (click)="close()"
        >
          ✕
        </button>
      </div>
      <div
        #stage
        class="stage"
        (pointerdown)="press($event)"
        (pointermove)="move($event)"
        (pointerup)="release($event)"
        (pointercancel)="release($event)"
      >
        <img
          #img
          [src]="src()"
          [alt]="caption()"
          draggable="false"
          [style.transform]="transform()"
        />
      </div>
    </dialog>
  `,
})
export class PhotoViewer {
  readonly src = input.required<string>();
  readonly caption = input.required<string>();

  protected readonly language = inject(Language);
  private readonly photos = inject(Photos);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly stage = viewChild.required<ElementRef<HTMLElement>>('stage');
  private readonly img = viewChild.required<ElementRef<HTMLImageElement>>('img');
  protected readonly transform = signal('');

  private readonly fingers = new Map<number, Point>();
  private zoom = 1;
  private x = 0;
  private y = 0;
  private moved = 0;
  private lastTap = 0;
  private tap?: ReturnType<typeof setTimeout>;
  private inHistory = true;

  constructor() {
    afterNextRender(() => {
      history.pushState(history.state, '');
      this.dialog().nativeElement.showModal();
      // Angular luistert passief, en dan zou de pagina meescrollen.
      this.stage().nativeElement.addEventListener('wheel', (event) => this.wheel(event), {
        passive: false,
      });
    });
    inject(DestroyRef).onDestroy(() => clearTimeout(this.tap));
  }

  protected press(event: PointerEvent): void {
    this.stage().nativeElement.setPointerCapture(event.pointerId);
    this.moved = this.fingers.size ? Infinity : 0; // met twee vingers is het geen tik
    this.fingers.set(event.pointerId, this.fromCenter(event));
  }

  protected move(event: PointerEvent): void {
    if (!this.fingers.has(event.pointerId)) return;
    const before = this.grip();
    this.fingers.set(event.pointerId, this.fromCenter(event));
    const after = this.grip();
    this.moved += Math.hypot(after.x - before.x, after.y - before.y);
    this.x += after.x - before.x;
    this.y += after.y - before.y;
    this.zoomTo(before.span ? (this.zoom * after.span) / before.span : this.zoom, [
      after.x,
      after.y,
    ]);
  }

  protected release(event: PointerEvent): void {
    const known = this.fingers.delete(event.pointerId);
    if (!known || this.fingers.size || event.type !== 'pointerup' || this.moved > 10) return;
    clearTimeout(this.tap);
    const double = event.timeStamp - this.lastTap < DOUBLE_TAP;
    this.lastTap = double ? 0 : event.timeStamp;
    if (double) this.zoomTo(this.zoom > 1 ? 1 : 2.5, this.fromCenter(event));
    // Een losse tik sluit, tenzij er een tweede volgt.
    else if (this.zoom === 1) this.tap = setTimeout(() => this.close(), DOUBLE_TAP);
  }

  /** De stap in de geschiedenis is al weg. */
  protected left(): void {
    this.inHistory = false;
    this.photos.enlarged.set(null);
  }

  protected close(): void {
    if (!this.inHistory) return;
    this.left();
    history.back();
  }

  /** De foto blijft altijd in beeld; x en y zijn de verschuiving vanaf het midden. */
  protected show(): void {
    const img = this.img().nativeElement;
    const stage = this.stage().nativeElement;
    const limit = (size: number, space: number) => Math.max(0, (size * this.zoom - space) / 2);
    const maxX = limit(img.clientWidth, stage.clientWidth);
    const maxY = limit(img.clientHeight, stage.clientHeight);
    this.x = Math.min(maxX, Math.max(-maxX, this.x));
    this.y = Math.min(maxY, Math.max(-maxY, this.y));
    this.transform.set(`translate(${this.x}px, ${this.y}px) scale(${this.zoom})`);
  }

  private wheel(event: WheelEvent): void {
    event.preventDefault();
    this.zoomTo(this.zoom * Math.exp(-event.deltaY / 400), this.fromCenter(event));
  }

  /** Zoomt zo dat het punt onder de vinger of muis op zijn plek blijft. */
  private zoomTo(wanted: number, [px, py]: Point): void {
    const next = Math.min(MAX_ZOOM, Math.max(1, wanted));
    this.x = px - ((px - this.x) * next) / this.zoom;
    this.y = py - ((py - this.y) * next) / this.zoom;
    this.zoom = next;
    this.show();
  }

  private fromCenter(event: MouseEvent): Point {
    const box = this.stage().nativeElement.getBoundingClientRect();
    return [event.clientX - box.left - box.width / 2, event.clientY - box.top - box.height / 2];
  }

  private grip(): { x: number; y: number; span: number } {
    const [a, b = a] = [...this.fingers.values()];
    return {
      x: (a[0] + b[0]) / 2,
      y: (a[1] + b[1]) / 2,
      span: Math.hypot(a[0] - b[0], a[1] - b[1]),
    };
  }
}
