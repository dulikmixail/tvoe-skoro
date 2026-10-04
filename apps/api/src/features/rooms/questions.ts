import { QUESTION_SETS, QUESTION_SET_VERSION } from '../../../../../packages/shared/src/index';
import type { Question } from '../../../../../packages/shared/src/index';
export const CURRENT_QUESTION_SET = QUESTION_SET_VERSION;
export function questionsFor(version: string): readonly Question[] {
  const questions = Object.hasOwn(QUESTION_SETS, version) ? QUESTION_SETS[version] : undefined;
  if (!questions) throw new Error('Unknown stored question set version');
  return questions;
}
