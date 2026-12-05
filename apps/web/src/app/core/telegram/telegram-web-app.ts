interface TelegramWebApp {
  readonly initData: string;
  ready(): void;
  openTelegramLink?(url: string): void;
}

export function getTelegramWebApp(): TelegramWebApp | undefined {
  return (window as Window & { Telegram?: { WebApp?: TelegramWebApp } }).Telegram?.WebApp;
}
