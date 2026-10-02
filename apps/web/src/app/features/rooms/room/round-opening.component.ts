import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { Comparison, Question, Relation } from '@soon/shared';
import { formatRange, phrase } from '../../../shared/time/time-format';

const conversationQuestions: Readonly<Record<string, Readonly<Record<Relation, string>>>> = {
  call_soon: {
    disjoint: 'Как сказать, во сколько ждать звонка, чтобы оба понимали «скоро» одинаково?',
    overlap: 'Как уточнить время звонка, если «скоро» может означать целый диапазон?',
    identical: 'Как сообщить друг другу, если звонок случится позже, чем вы ожидаете?',
  },
  late_a_little: {
    disjoint: 'Как предупреждать об опоздании, чтобы другой человек понимал, сколько ждать?',
    overlap: 'Как уточнить время встречи, если каждый немного по-разному понимает опоздание?',
    identical: 'Что поможет предупредить друг друга, если опоздание окажется дольше ожидаемого?',
  },
  short_visit: {
    disjoint: 'Как сказать, на сколько минут мы заходим в гости, чтобы оба понимали план?',
    overlap: 'Как заранее уточнить, сколько продлится визит, чтобы обоим было удобно?',
    identical: 'Как дать друг другу знать, что пора заканчивать визит?',
  },
  get_ready_quickly: {
    disjoint: 'Как сообщить, во сколько будем готовы выйти, вместо «быстро соберусь»?',
    overlap: 'Что значит «готовы выйти» для каждого из вас и как уточнить время?',
    identical: 'Как предупредить друг друга, если сборы займут больше времени, чем обычно?',
  },
  free_in_a_bit: {
    disjoint: 'Как сказать, когда освободимся, чтобы другой человек понимал, сколько ждать?',
    overlap: 'Как уточнить, когда человек освободится, если «несколько минут» звучит по-разному?',
    identical: 'Как дать друг другу знать, что уже освободились и можно продолжить разговор?',
  },
};

@Component({
  selector: 'app-round-opening',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './round-opening.component.html',
  styleUrl: './round-opening.component.css',
})
export class RoundOpeningComponent {
  readonly comparison = input.required<Comparison>();
  readonly question = input.required<Question>();
  protected readonly format = formatRange;
  protected readonly phrase = phrase;
  protected readonly title = computed(
    () =>
      ({
        identical: 'Здесь вы совпали',
        overlap: 'Ваше время встречается',
        disjoint: 'Ваше время разошлось',
      })[this.comparison().relation],
  );
  protected readonly observation = computed(() => {
    const comparison = this.comparison();
    if (comparison.relation === 'disjoint')
      return 'Эти диапазоны не пересекаются. Есть повод уточнить, какое время каждый имеет в виду.';
    if (comparison.relation === 'identical')
      return 'В этой ситуации вы указали одинаковые диапазоны. Посмотрите, как получилось с другими фразами.';
    if (
      comparison.intersection &&
      comparison.intersection.minMinutes === comparison.intersection.maxMinutes
    )
      return 'Ваши диапазоны встречаются в одной точке. Это совпадение ответов, а не готовая договорённость.';
    return 'У ваших диапазонов есть общий участок. Можно обсудить, что каждый имел в виду.';
  });
  protected readonly conversationPrompt = computed(
    () =>
      conversationQuestions[this.question().id]?.[this.comparison().relation] ??
      'Как уточнить время в этой ситуации, чтобы оба понимали друг друга?',
  );
}
