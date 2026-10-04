import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { ROOM_THEMES } from '@soon/shared';
import type { RoomThemeId } from '@soon/shared';
import { themeArtwork } from './theme-presentation';

@Component({
  selector: 'app-theme-picker',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './theme-picker.component.html',
  styleUrl: './theme-picker.component.css',
})
export class ThemePickerComponent {
  readonly selected = input.required<RoomThemeId>();
  readonly disabled = input(false);
  readonly name = input.required<string>();
  readonly legend = input('Выбери тему');
  readonly selectedChange = output<RoomThemeId>();
  protected readonly themes = ROOM_THEMES;
  protected readonly artwork = themeArtwork;

  protected choose(themeId: RoomThemeId): void {
    if (!this.disabled()) this.selectedChange.emit(themeId);
  }
}
