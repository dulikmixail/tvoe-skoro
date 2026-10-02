import { registerLocaleData } from '@angular/common';
import localeRu from '@angular/common/locales/ru';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideHttpClient } from '@angular/common/http';
import { provideRouter, withInMemoryScrolling } from '@angular/router';
import { AppComponent } from './app/app.component';
import { HomeComponent } from './app/home.component';
import { InvitationComponent } from './app/invitation.component';
import { RoomComponent } from './app/room.component';
import { LoginComponent } from './app/login.component';
import { SaveAnswersComponent } from './app/save-answers.component';
import { AccountComponent } from './app/account.component';
import { PersonalAnswersComponent } from './app/personal-answers.component';

registerLocaleData(localeRu);

bootstrapApplication(AppComponent, {
  providers: [
    provideHttpClient(),
    provideRouter([
      { path: '', component: HomeComponent, title: 'Твоё «скоро» — у каждого своё время' },
      { path: 'join/:token', component: InvitationComponent, title: 'Приглашение — Твоё «скоро»' },
      { path: 's/:sessionId', component: RoomComponent, title: 'Ваша комната — Твоё «скоро»' },
      { path: 'login', component: LoginComponent, title: 'Вход по email — Твоё «скоро»' },
      { path: 'save/:sessionId', component: SaveAnswersComponent, title: 'Сохранить мои ответы — Твоё «скоро»' },
      { path: 'account', component: AccountComponent, title: 'Мои ответы — Твоё «скоро»' },
      { path: 'account/answers/:id', component: PersonalAnswersComponent, title: 'Моё скоро — Твоё «скоро»' },
      { path: '**', redirectTo: '' }
    ], withInMemoryScrolling({ scrollPositionRestoration: 'top' }))
  ]
}).catch(() => {
  document.body.textContent = 'Не удалось запустить приложение. Обновите страницу, чтобы попробовать ещё раз.';
});
