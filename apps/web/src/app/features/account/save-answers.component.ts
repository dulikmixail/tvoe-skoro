import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  inject,
} from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AccountService } from '../../core/account/account.service';
import { formatRange, phrase } from '../../shared/time/time-format';
import { SaveAnswersStateService } from './save-answers-state.service';

@Component({
  selector: 'app-save-answers',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, ReactiveFormsModule, RouterLink],
  providers: [SaveAnswersStateService],
  templateUrl: './save-answers.component.html',
})
export class SaveAnswersComponent {
  protected readonly accounts = inject(AccountService);
  protected readonly state = inject(SaveAnswersStateService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly phrase = phrase;

  constructor() {
    afterRenderEffect(() => {
      if (!this.state.loading() && this.accounts.known())
        this.host.nativeElement.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    });
  }

  protected answer(questionId: string): string {
    const answer = this.state
      .room()
      ?.self.answers?.find((value) => value.questionId === questionId);
    return answer ? formatRange(answer) : '—';
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    await this.state.submit();
  }
}
