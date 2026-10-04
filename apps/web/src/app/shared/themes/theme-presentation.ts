import { roomThemeForVersion } from '@soon/shared';
import type { RoomThemeId } from '@soon/shared';

export function themeTitle(version: string | undefined): string {
  if (version === undefined) return 'Тема не указана';
  return roomThemeForVersion(version)?.title ?? 'Сохранённая тема';
}

export function themeArtwork(themeId: RoomThemeId): string {
  return themeId === 'walk' ? 'assets/skoriki/club-walk.svg' : 'assets/skoriki/club-duo.svg';
}
