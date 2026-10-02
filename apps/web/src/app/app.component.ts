import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';
import { BrowserStorageService } from './core/browser-storage/browser-storage.service';
import { AccountService } from './core/account/account.service';

@Component({
  selector: 'app-root',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, RouterLink],
  templateUrl: './app.component.html',
})
export class AppComponent {
  protected readonly storage = inject(BrowserStorageService);
  protected readonly accounts = inject(AccountService);
  skipToContent(event: Event): void {
    event.preventDefault();
    const content = document.getElementById('main-content');
    content?.focus({ preventScroll: true });
    content?.scrollIntoView({ block: 'start' });
  }
}
