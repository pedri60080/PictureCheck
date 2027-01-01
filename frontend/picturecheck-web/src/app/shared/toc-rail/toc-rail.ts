import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';

export interface TocRailItem {
  id: string;
  text: string;
  /** Heading level (1–6). Used for indentation in the expanded list. */
  level: number;
  /** Optional count shown next to the title, e.g. the number of rows in a table section. */
  count: number | null;
}

/** Heading attributes the rail reads. Changes to them update the rail live. */
export const TOC_RAIL_ATTRS = {
  /** Number shown as a badge next to the title (e.g. `[attr.data-toc-count]="rows().length"`). */
  count: 'data-toc-count',
  /** Title shown in the rail instead of the heading text. */
  label: 'data-toc-label',
  /** Level override (1–6), for elements that are not h1–h6, such as `caption`. */
  level: 'data-toc-level',
} as const;

/**
 * Overgenomen uit Concepts (libs/shared-ui/ui/toc-rail). Toegevoegd voor PictureCheck: openen en sluiten met een tik.
 *
 * Compact "minimap" table of contents: one short bar per heading, the active
 * section highlighted. Hover or focus expands it into a list of heading titles.
 * Clicking an entry scrolls to that heading.
 *
 * Headings are scanned from `target` (re-scanned when its content or the
 * `data-toc-*` attributes change). Headings without an id get a slug id.
 */
@Component({
  selector: 'mr-toc-rail',
  templateUrl: './toc-rail.html',
  styleUrl: './toc-rail.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.mr-toc-rail--expanded]': 'expanded()',
    '(mouseenter)': 'hovered.set(true)',
    '(mouseleave)': 'hovered.set(false); dismissed.set(false)',
    '(click)': 'openByTap($event)',
    '(document:pointerdown)': 'closeOutside($event)',
    '(focusin)': 'focused.set(true)',
    '(focusout)': 'onFocusOut($event)',
  },
})
export class TocRailComponent {
  /** Element that contains the headings. */
  readonly target = input.required<HTMLElement>();
  /** CSS selector for headings inside `target`. */
  readonly selector = input('h1, h2, h3');
  /** Scrolling element. Defaults to the nearest scrollable ancestor of `target`, else the window. */
  readonly scrollContainer = input<HTMLElement | null>(null);
  /** Distance (px) from the top of the scroll area at which a heading counts as active. */
  readonly offset = input(80);
  /** Accessible label for the navigation landmark. */
  readonly label = input('Table of contents');
  /** Word read by screen readers after a count, e.g. "12 records". */
  readonly countLabel = input('records');

  protected readonly items = signal<TocRailItem[]>([]);
  protected readonly activeId = signal<string | null>(null);
  protected readonly hovered = signal(false);
  protected readonly focused = signal(false);
  /** Set after choosing an item, so the list collapses until the pointer leaves. */
  protected readonly dismissed = signal(false);
  protected readonly expanded = computed(
    () => (this.hovered() || this.focused()) && !this.dismissed(),
  );
  protected readonly minLevel = computed(() =>
    this.items().reduce((min, item) => Math.min(min, item.level), 6),
  );

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private headings: HTMLElement[] = [];
  private frame = 0;
  /** While a click-triggered smooth scroll runs, keep the clicked item active. */
  private lockedUntil = 0;

  constructor() {
    const destroyRef = inject(DestroyRef);

    effect((onCleanup) => {
      const target = this.target();
      const selector = this.selector();
      const scroller = this.scrollContainer() ?? findScrollParent(target);
      const scrollTarget: HTMLElement | Window = scroller ?? window;

      const scan = () => {
        this.headings = Array.from(target.querySelectorAll<HTMLElement>(selector));
        const used = new Set<string>();
        this.items.set(
          this.headings.map((el) => {
            if (!el.id) {
              el.id = uniqueSlug(el.textContent ?? '', used);
            }
            used.add(el.id);
            return {
              id: el.id,
              text: (el.getAttribute(TOC_RAIL_ATTRS.label) ?? el.textContent ?? '').trim(),
              level: readLevel(el),
              count: readCount(el),
            };
          }),
        );
        this.updateActive(scroller);
      };

      const onScroll = () => {
        cancelAnimationFrame(this.frame);
        this.frame = requestAnimationFrame(() => this.updateActive(scroller));
      };

      const observer = new MutationObserver(() => scan());
      observer.observe(target, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: Object.values(TOC_RAIL_ATTRS),
      });
      // Layout can settle after the first scan (lazy tabs, fonts, images).
      const resizeObserver = new ResizeObserver(() => onScroll());
      resizeObserver.observe(target);
      scrollTarget.addEventListener('scroll', onScroll, { passive: true });
      window.addEventListener('resize', onScroll, { passive: true });
      scan();

      onCleanup(() => {
        observer.disconnect();
        resizeObserver.disconnect();
        scrollTarget.removeEventListener('scroll', onScroll);
        window.removeEventListener('resize', onScroll);
        cancelAnimationFrame(this.frame);
      });
    });

    destroyRef.onDestroy(() => cancelAnimationFrame(this.frame));
  }

  protected scrollTo(event: Event, item: TocRailItem): void {
    event.preventDefault();
    const el = this.headings.find((h) => h.id === item.id);
    if (!el) {
      return;
    }
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    this.activeId.set(item.id);
    this.lockedUntil = performance.now() + 1000;
    // Collapse back to the bar view; it opens again once the pointer leaves and returns.
    this.dismissed.set(true);
    (event.currentTarget as HTMLElement | null)?.blur();
    this.focused.set(false);
  }

  /** Touch screens send no new mouseenter for a second tap in the same place. */
  protected openByTap(event: Event): void {
    if (event.target !== event.currentTarget) return;
    this.dismissed.set(false);
    this.hovered.set(true);
  }

  protected closeOutside(event: Event): void {
    if (!this.host.contains(event.target as Node)) this.hovered.set(false);
  }

  protected onFocusOut(event: FocusEvent): void {
    const host = event.currentTarget as HTMLElement;
    if (!host.contains(event.relatedTarget as Node | null)) {
      this.focused.set(false);
    }
  }

  private updateActive(scroller: HTMLElement | null): void {
    if (performance.now() < this.lockedUntil) {
      return;
    }
    if (this.headings.length === 0) {
      this.activeId.set(null);
      return;
    }
    const top = (scroller?.getBoundingClientRect().top ?? 0) + this.offset();
    let active = this.headings[0];
    for (const el of this.headings) {
      if (el.getBoundingClientRect().top <= top) {
        active = el;
      } else {
        break;
      }
    }
    // At the bottom of the scroll area, the last heading wins even if it never reaches the top.
    const atBottom = scroller
      ? scroller.scrollTop > 0 &&
        scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2
      : window.scrollY > 0 &&
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
    if (atBottom && this.lastHeadingVisible(scroller)) {
      active = this.headings[this.headings.length - 1];
    }
    // At the very top, the first heading wins even if the offset reaches past it.
    const atTop = scroller ? scroller.scrollTop <= 0 : window.scrollY <= 0;
    if (atTop) {
      active = this.headings[0];
    }
    this.activeId.set(active.id);
  }

  private lastHeadingVisible(scroller: HTMLElement | null): boolean {
    const last = this.headings[this.headings.length - 1];
    const bottom = scroller?.getBoundingClientRect().bottom ?? window.innerHeight;
    return last.getBoundingClientRect().top < bottom;
  }
}

function readLevel(el: HTMLElement): number {
  const override = Number(el.getAttribute(TOC_RAIL_ATTRS.level));
  if (override >= 1 && override <= 6) {
    return override;
  }
  const fromTag = /^H([1-6])$/.exec(el.tagName);
  return fromTag ? Number(fromTag[1]) : 2;
}

function readCount(el: HTMLElement): number | null {
  const raw = el.getAttribute(TOC_RAIL_ATTRS.count);
  if (raw === null || raw.trim() === '') {
    return null;
  }
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function findScrollParent(el: HTMLElement): HTMLElement | null {
  let node = el.parentElement;
  while (node && node !== document.body && node !== document.documentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

function uniqueSlug(text: string, used: Set<string>): string {
  const base =
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'section';
  let slug = base;
  let n = 2;
  while (used.has(slug) || document.getElementById(slug)) {
    slug = `${base}-${n++}`;
  }
  return slug;
}
