import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { themeTitle } from '../../apps/web/src/app/shared/themes/theme-presentation';

describe('theme titles preserve room provenance', () => {
  it('names each published question version with its own theme', () => {
    assert.equal(themeTitle('time-ru-v1'), 'Повседневное «скоро»');
    assert.equal(themeTitle('walk-ru-v1'), 'Собираемся гулять');
  });

  it('does not label a legacy room without version metadata as the default theme', () => {
    assert.equal(themeTitle(undefined), 'Тема не указана');
  });

  it('keeps unknown and inherited version names distinct from either known theme', () => {
    for (const version of [
      'time-ru-v2',
      'walk-ru-v2',
      'archived-ru-v1',
      '__proto__',
      'constructor',
      'toString',
    ])
      assert.equal(themeTitle(version), 'Сохранённая тема');
  });
});
