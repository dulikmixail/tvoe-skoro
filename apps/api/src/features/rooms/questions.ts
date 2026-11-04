import { QUESTION_SETS } from '../../../../../packages/shared/src';
import type { Question } from '../../../../../packages/shared/src';
export function questionsFor(version: string): readonly Question[] {
  const questions = Object.hasOwn(QUESTION_SETS, version) ? QUESTION_SETS[version] : undefined;
  if (!questions) throw new Error('Unknown stored question set version');
  return questions;
}
