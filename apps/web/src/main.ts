import { registerLocaleData } from '@angular/common';
import localeRu from '@angular/common/locales/ru';
import { bootstrapApplication } from '@angular/platform-browser';
import { AppComponent } from './app/app.component';
import { appConfig } from './app/app.config';

registerLocaleData(localeRu);

bootstrapApplication(AppComponent, appConfig).catch(() => {
  document.body.textContent =
    'Не удалось запустить приложение. Обновите страницу, чтобы попробовать ещё раз.';
});
