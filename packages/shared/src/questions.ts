export const QUESTION_SET_VERSION = 'time-ru-v1';

export interface Question {
  id: string;
  context: string;
  text: string;
  minMinutes: number;
  maxMinutes: number;
  step: number;
}

export const QUESTIONS: readonly Question[] = [
  {
    id: 'call_soon',
    context: 'Вы переписываетесь вечером, вопрос несрочный. Человек пишет: «Скоро перезвоню».',
    text: 'Через сколько минут ты ожидаешь звонка?',
    minMinutes: 0,
    maxMinutes: 180,
    step: 1,
  },
  {
    id: 'late_a_little',
    context:
      'Вы договорились встретиться в определённое время. Человек предупреждает: «Немного опоздаю».',
    text: 'На сколько минут позже он, по твоему пониманию, придёт?',
    minMinutes: 0,
    maxMinutes: 60,
    step: 1,
  },
  {
    id: 'short_visit',
    context: 'Друг предлагает после работы зайти в гости: «Зайдём ненадолго».',
    text: 'Сколько минут, по твоему пониманию, продлится визит?',
    minMinutes: 0,
    maxMinutes: 240,
    step: 5,
  },
  {
    id: 'get_ready_quickly',
    context: 'Вы собираетесь выйти на обычную прогулку. Человек говорит: «Я быстро соберусь».',
    text: 'Через сколько минут он будет готов выйти?',
    minMinutes: 0,
    maxMinutes: 60,
    step: 1,
  },
  {
    id: 'free_in_a_bit',
    context:
      'Дома человек заканчивает несрочное дело и говорит: «Освобожусь через несколько минут».',
    text: 'Через сколько минут ты ожидаешь, что он освободится?',
    minMinutes: 0,
    maxMinutes: 60,
    step: 1,
  },
];
