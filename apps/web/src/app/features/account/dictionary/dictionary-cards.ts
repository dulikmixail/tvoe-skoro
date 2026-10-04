import type { Answer, PersonalAnswers, Question } from '@soon/shared';

export interface DictionaryCard {
  question: Question;
  answer: Answer | undefined;
  phrase: string;
}

/** Present the saved snapshot without substituting today's question set or joining rounds. */
export function dictionaryCards(entry: PersonalAnswers): DictionaryCard[] {
  return entry.questions.map((question) => ({
    question,
    answer: entry.answers.find((answer) => answer.questionId === question.id),
    phrase: question.context.match(/«[^»]+»/u)?.[0] ?? question.text,
  }));
}
