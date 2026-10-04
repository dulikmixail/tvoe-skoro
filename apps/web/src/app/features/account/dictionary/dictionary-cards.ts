import type { Answer, PersonalAnswers, Question } from '@soon/shared';
import { dictionaryMatchesQuestion, dictionaryPhrase } from '@soon/shared';

export interface DictionaryCard {
  question: Question;
  answer: Answer | undefined;
  phrase: string;
}

/** Present the saved snapshot without substituting today's question set or joining rounds. */
export function dictionaryCards(entry: PersonalAnswers, q?: string): DictionaryCard[] {
  return entry.questions
    .filter((question) => q === undefined || dictionaryMatchesQuestion(question, q))
    .map((question) => ({
      question,
      answer: entry.answers.find((answer) => answer.questionId === question.id),
      phrase: dictionaryPhrase(question),
    }));
}
