import type { Question } from '../questions';

export const WALK_THEME: {
  readonly id: 'walk';
  readonly questionSetVersion: 'walk-ru-v1';
  readonly title: string;
  readonly description: string;
  readonly shortDescription: string;
  readonly questions: readonly Question[];
} = {
  id: 'walk',
  questionSetVersion: 'walk-ru-v1',
  title: 'Собираемся гулять',
  description:
    'Сейчас выйду, заглянем за кофе, скоро вернёмся… Одна прогулка — пять поводов узнать, какое время каждый имеет в виду.',
  shortDescription: 'От выхода из дома до возвращения — пять фраз о времени.',
  questions: [
    {
      id: 'walk_leave_home',
      context: 'Вы собираетесь на прогулку без спешки. Человек ещё дома и говорит: «Сейчас выйду».',
      text: 'Через сколько минут после этих слов ты ожидаешь, что он выйдет из квартиры?',
      minMinutes: 0,
      maxMinutes: 60,
      step: 1,
    },
    {
      id: 'walk_arrive_at_park',
      context:
        'Вы встречаетесь у входа в парк. Человек уже в пути. Ты получаешь от него сообщение: «Буду через пару минут».',
      text: 'Через сколько минут после получения сообщения ты ожидаешь его у входа в парк?',
      minMinutes: 0,
      maxMinutes: 90,
      step: 1,
    },
    {
      id: 'walk_duration',
      context:
        'Вы собираетесь пройтись и вернуться домой. Человек предлагает: «Давай ненадолго». Считаем всю прогулку, включая остановки.',
      text: 'Сколько минут, по твоему пониманию, пройдёт от выхода из дома до возвращения?',
      minMinutes: 0,
      maxMinutes: 240,
      step: 5,
    },
    {
      id: 'walk_coffee_stop',
      context:
        'На прогулке человек предлагает зайти за кофе: «На минутку». Считаем всю остановку, от паузы в ходьбе до продолжения прогулки.',
      text: 'Сколько минут, по твоему пониманию, продлится эта остановка?',
      minMinutes: 0,
      maxMinutes: 60,
      step: 1,
    },
    {
      id: 'walk_return_home',
      context: 'Вы решили возвращаться домой. Человек говорит: «Скоро вернёмся».',
      text: 'Через сколько минут после этих слов ты ожидаешь, что вы войдёте домой?',
      minMinutes: 0,
      maxMinutes: 180,
      step: 1,
    },
  ],
};
