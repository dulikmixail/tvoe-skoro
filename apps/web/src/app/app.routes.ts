import type { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    loadComponent: () =>
      import('./features/home/home.component').then((module) => module.HomeComponent),
    title: 'Твоё «скоро» — у каждого своё время',
  },
  {
    path: 'join/:token',
    loadComponent: () =>
      import('./features/rooms/invitation/invitation.component').then(
        (module) => module.InvitationComponent,
      ),
    title: 'Приглашение — Твоё «скоро»',
  },
  {
    path: 's/:sessionId',
    loadComponent: () =>
      import('./features/rooms/room/room.component').then((module) => module.RoomComponent),
    title: 'Ваша комната — Твоё «скоро»',
  },
  {
    path: 'mini-app',
    loadComponent: () =>
      import('./features/account/mini-app.component').then((module) => module.MiniAppComponent),
    title: 'Вход через Telegram — Твоё «скоро»',
  },
  {
    path: 'login',
    loadComponent: () =>
      import('./features/account/login.component').then((module) => module.LoginComponent),
    title: 'Вход — Твоё «скоро»',
  },
  {
    path: 'save/:sessionId',
    loadComponent: () =>
      import('./features/account/save-answers.component').then(
        (module) => module.SaveAnswersComponent,
      ),
    title: 'Сохранить мои ответы — Твоё «скоро»',
  },
  {
    path: 'account/dictionary/history/:entryId/:questionId',
    loadComponent: () =>
      import('./features/account/history/history.component').then(
        (module) => module.HistoryComponent,
      ),
    title: 'История ситуации — Твоё «скоро»',
  },
  {
    path: 'account/dictionary',
    loadComponent: () =>
      import('./features/account/dictionary/dictionary.component').then(
        (module) => module.DictionaryComponent,
      ),
    title: 'Словарик времени — Твоё «скоро»',
  },
  {
    path: 'account/answers/:id',
    loadComponent: () =>
      import('./features/account/personal-answers.component').then(
        (module) => module.PersonalAnswersComponent,
      ),
    title: 'Моё скоро — Твоё «скоро»',
  },
  {
    path: 'account',
    loadComponent: () =>
      import('./features/account/account.component').then((module) => module.AccountComponent),
    title: 'Мои ответы — Твоё «скоро»',
  },
  { path: '**', redirectTo: '' },
];
