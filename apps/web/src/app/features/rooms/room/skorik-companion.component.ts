import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { SessionState } from '@soon/shared';

type CompanionScene = 'question' | 'review' | 'waiting';

@Component({
  selector: 'app-skorik-companion',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './skorik-companion.component.html',
  styleUrl: './skorik-companion.component.css',
})
export class SkorikCompanionComponent {
  readonly scene = input.required<CompanionScene>();
  readonly partnerStatus = input<SessionState['partnerStatus']>('not_joined');
  readonly sending = input(false);
  readonly uncertain = input(false);
  readonly checking = input(false);
  readonly offline = input(false);
  readonly rateLimited = input(false);
  protected readonly message = computed(() => {
    if (this.scene() === 'question') return 'У каждого своё время. Какое оно у тебя?';
    if (this.scene() === 'review') {
      if (this.uncertain()) {
        if (this.offline()) return 'Подтверждение ждёт сети. Повторно отправлять пока не нужно.';
        return this.checking()
          ? 'Проверяем отправку. Подождём подтверждения.'
          : 'Пока не знаем, дошли ли ответы. Сначала проверим отправку.';
      }
      if (this.sending()) return 'Держу листок. Отправляем твои ответы.';
      if (this.offline()) return 'Листок на месте. Отправить ответы можно, когда появится сеть.';
      if (this.checking()) return 'Листок на месте. Проверяем состояние комнаты.';
      if (this.rateLimited()) return 'Листок на месте. Перед отправкой нужна короткая пауза.';
      return 'Ещё один взгляд — и можно отправлять.';
    }
    if (this.offline()) return 'Твоя часть готова. Узнаем новый статус, когда появится сеть.';
    const status = this.partnerStatus();
    if (status === 'submitted')
      return this.checking()
        ? 'Оба участника закончили. Открываем сравнение.'
        : 'Оба ответа готовы. Осталось открыть сравнение.';
    return {
      not_joined: 'Твоя часть готова. Приглашение ждёт второго участника.',
      answering: 'Другой участник отвечает. А мы пока заварим чай.',
    }[status];
  });
}
