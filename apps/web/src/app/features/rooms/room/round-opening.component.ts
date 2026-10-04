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
  walk_leave_home: {
    disjoint: 'Как сказать, когда выйдем из дома, чтобы другой человек понимал, сколько ждать?',
    overlap: 'Как уточнить время выхода, если «сейчас» для каждого означает разный диапазон?',
    identical: 'Как дать друг другу знать, что уже вышли из дома?',
  },
  walk_arrive_at_park: {
    disjoint: 'Как сообщить время прихода к парку, чтобы оба понимали, сколько осталось ждать?',
    overlap: 'Как уточнить время встречи у парка, если «пара минут» означает разный диапазон?',
    identical: 'Как предупредить друг друга, если дорога к парку займёт больше времени?',
  },
  walk_duration: {
    disjoint:
      'Как заранее назвать длительность всей прогулки, включая остановки и возвращение домой?',
    overlap: 'Как уточнить, сколько продлится прогулка от выхода из дома до возвращения?',
    identical: 'Как дать друг другу знать, что пора возвращаться домой после прогулки?',
  },
  walk_coffee_stop: {
    disjoint: 'Как уточнить, сколько продлится остановка за кофе до продолжения прогулки?',
    overlap: 'Что стоит учесть во времени остановки за кофе: очередь, заказ и саму паузу?',
    identical: 'Как сообщить друг другу, если остановка за кофе затянется?',
  },
  walk_return_home: {
    disjoint: 'Как назвать время возвращения домой, чтобы оба понимали, сколько ещё идти?',
    overlap: 'Как уточнить, через сколько минут вы войдёте домой, если «скоро» звучит по-разному?',
    identical: 'Как предупредить друг друга, если возвращение домой займёт больше времени?',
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
