import type { Question } from './questions';
import { QUESTIONS, QUESTION_SET_VERSION } from './questions';
import { WALK_THEME } from './themes/walk';

export type RoomThemeId = 'everyday' | 'walk';

export interface RoomTheme {
  readonly id: RoomThemeId;
  readonly title: string;
  readonly description: string;
  readonly shortDescription: string;
  readonly questionSetVersion: string;
  readonly questions: readonly Question[];
}

export const DEFAULT_ROOM_THEME_ID: RoomThemeId = 'everyday';

export const EVERYDAY_THEME: RoomTheme = {
  id: DEFAULT_ROOM_THEME_ID,
  title: 'Повседневное «скоро»',
  description:
    'Звонок, встреча, визит, сборы и дела дома — пять обычных ситуаций, в которых у каждого своё время.',
  shortDescription: 'Пять знакомых фраз о времени на каждый день.',
  questionSetVersion: QUESTION_SET_VERSION,
  questions: QUESTIONS,
};

export const ROOM_THEMES: readonly RoomTheme[] = [EVERYDAY_THEME, WALK_THEME];

/** Find a selectable theme without replacing an unknown or historical version. */
export function roomThemeForVersion(version: string): RoomTheme | undefined {
  return ROOM_THEMES.find((theme) => theme.questionSetVersion === version);
}

// Retain published sets for rooms and personal answers pinned to their versions.
export const QUESTION_SETS: Readonly<Record<string, readonly Question[]>> = {
  [QUESTION_SET_VERSION]: QUESTIONS,
  [WALK_THEME.questionSetVersion]: WALK_THEME.questions,
};
