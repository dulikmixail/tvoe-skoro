import type { MinuteRange, Question } from '@soon/shared';

export interface HistoryScale {
  left: number;
  width: number;
  point: boolean;
}

function validQuestion(question: Question): boolean {
  return (
    Number.isInteger(question.minMinutes) &&
    Number.isInteger(question.maxMinutes) &&
    question.maxMinutes >= question.minMinutes &&
    Number.isInteger(question.step) &&
    question.step > 0
  );
}

export function historyScale(question: Question, answer: MinuteRange | null): HistoryScale | null {
  if (
    !answer ||
    !validQuestion(question) ||
    !Number.isInteger(answer.minMinutes) ||
    !Number.isInteger(answer.maxMinutes) ||
    answer.minMinutes < question.minMinutes ||
    answer.maxMinutes > question.maxMinutes ||
    answer.minMinutes > answer.maxMinutes ||
    answer.minMinutes % question.step !== 0 ||
    answer.maxMinutes % question.step !== 0
  )
    return null;
  const span = question.maxMinutes - question.minMinutes;
  return {
    left: span === 0 ? 0 : ((answer.minMinutes - question.minMinutes) / span) * 100,
    width: span === 0 ? 0 : ((answer.maxMinutes - answer.minMinutes) / span) * 100,
    point: answer.minMinutes === answer.maxMinutes,
  };
}

export function historyTicks(question: Question): number[] {
  if (!validQuestion(question)) return [];
  const span = question.maxMinutes - question.minMinutes;
  return [
    ...new Set([
      question.minMinutes,
      ...[0.25, 0.5, 0.75].map((fraction) =>
        Math.max(
          question.minMinutes,
          Math.min(
            question.maxMinutes,
            Math.round((question.minMinutes + span * fraction) / question.step) * question.step,
          ),
        ),
      ),
      question.maxMinutes,
    ]),
  ];
}
