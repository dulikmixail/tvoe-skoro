import { DOCUMENT } from '@angular/common';
import { Injectable, inject, signal, type OnDestroy } from '@angular/core';

type Appearance = 'light' | 'dark';
const storageKey = 'soon:appearance:v1';

function preference(value: string | null): Appearance | null {
  return value === 'light' || value === 'dark' ? value : null;
}

@Injectable({ providedIn: 'root' })
export class AppearanceService implements OnDestroy {
  private readonly document = inject(DOCUMENT);
  private readonly media = window.matchMedia('(prefers-color-scheme: dark)');
  private selected: Appearance | null = this.readPreference();
  private readonly darkState = signal(false);
  readonly dark = this.darkState.asReadonly();

  private readonly onSystemChange = () => {
    if (!this.selected) this.apply(this.media.matches ? 'dark' : 'light');
  };
  private readonly onStorageChange = (event: StorageEvent) => {
    if (event.key !== storageKey && event.key !== null) return;
    this.selected = event.key === null ? null : preference(event.newValue);
    this.apply(this.selected ?? (this.media.matches ? 'dark' : 'light'));
  };

  constructor() {
    this.apply(this.selected ?? (this.media.matches ? 'dark' : 'light'));
    this.media.addEventListener('change', this.onSystemChange);
    window.addEventListener('storage', this.onStorageChange);
  }

  toggle(): void {
    this.selected = this.dark() ? 'light' : 'dark';
    this.apply(this.selected);
    try {
      localStorage.setItem(storageKey, this.selected);
    } catch {
      // The choice still works in this tab when storage is unavailable.
    }
  }

  ngOnDestroy(): void {
    this.media.removeEventListener('change', this.onSystemChange);
    window.removeEventListener('storage', this.onStorageChange);
  }

  private readPreference(): Appearance | null {
    try {
      return preference(localStorage.getItem(storageKey));
    } catch {
      return null;
    }
  }

  private apply(value: Appearance): void {
    this.darkState.set(value === 'dark');
    this.document.documentElement.dataset['theme'] = value;
    this.document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', value === 'dark' ? '#141218' : '#fff9e8');
  }
}
