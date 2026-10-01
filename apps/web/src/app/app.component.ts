import { Component, inject } from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';
import { StorageService } from './storage.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, RouterLink],
  template: `
    <a class="skip-link" href="#main-content" (click)="skipToContent($event)">К содержимому</a>
    <header class="site-header shell">
      <a routerLink="/" class="wordmark" aria-label="Твоё скоро — на главную">
        <span class="brand-icon club-brand-symbol" aria-hidden="true"><span></span></span>
        твоё скоро
      </a>
      <span class="header-note">У каждого своё время</span>
    </header>
    @if (storage.unavailable()) {
      <div class="storage-warning shell" role="status">Браузер не разрешает локальное сохранение. Черновик сохранится только пока открыта эта страница.</div>
    }
    <main id="main-content" class="shell" tabindex="-1"><router-outlet /></main>
    <footer class="site-footer shell">
      <span>Одни слова. Два ощущения времени.</span>
      <span>Для двоих · Без регистрации</span>
    </footer>
  `
})
export class AppComponent {
  readonly storage = inject(StorageService);
  skipToContent(event: Event): void {
    event.preventDefault();
    const content = document.getElementById('main-content');
    content?.focus({ preventScroll: true });
    content?.scrollIntoView({ block: 'start' });
  }
}
