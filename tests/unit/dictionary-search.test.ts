import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  dictionaryMatchesQuestion,
  dictionaryPhrase,
  normalizeDictionarySearch,
  type Question,
} from '../../packages/shared/src/index';

function question(
  context = 'Знакомый сказал «Скоро вернёмся», пока ждал автобус.',
  text = 'Через сколько минут ты ждёшь возвращение?',
): Question {
  return { id: 'retired_question', context, text, minMinutes: 0, maxMinutes: 180, step: 1 };
}

describe('literal dictionary phrase search uses saved wording', () => {
  it('folds Russian case and ё while removing quotes and collapsing JS whitespace', () => {
    assert.equal(normalizeDictionarySearch(' \t«СКОРО\u00a0 ВЕРНЁМСЯ»\n" '), 'скоро вернемся');
    assert.equal(normalizeDictionarySearch('\ufeffЕЩЁ\r\n ЧУТЬ\tЧУТЬ '), 'еще чуть чуть');
  });

  it('preserves punctuation and SQL wildcard characters as literal search text', () => {
    assert.equal(normalizeDictionarySearch(" «Пауза 50%_Soon's» "), "пауза 50%_soon's");
  });

  it('extracts the first saved guillemet phrase without consulting the active question registry', () => {
    const saved = question('В этой записи сказали «Через мгновение», затем «Позже».');
    saved.id = 'call_soon';
    assert.equal(dictionaryPhrase(saved), '«Через мгновение»');
    assert.equal(dictionaryMatchesQuestion(saved, 'мгновЕНИЕ'), true);
    assert.equal(dictionaryMatchesQuestion(saved, 'скоро перезвоню'), false);
    assert.equal(dictionaryMatchesQuestion(saved, 'позже'), false);
  });

  it('matches only the saved phrase when the context and question contain unrelated words', () => {
    const saved = question();
    assert.equal(dictionaryMatchesQuestion(saved, '«СКОРО  ВЕРНЕМСЯ»'), true);
    assert.equal(dictionaryMatchesQuestion(saved, 'автобус'), false);
    assert.equal(dictionaryMatchesQuestion(saved, 'возвращение'), false);
  });

  it('falls back to the saved question text for unquoted or empty quoted contexts', () => {
    for (const context of ['Сохранённая ситуация без цитаты.', 'Пустая цитата «».']) {
      const saved = question(context, 'Когда закончится редкая пауза?');
      assert.equal(dictionaryPhrase(saved), saved.text);
      assert.equal(dictionaryMatchesQuestion(saved, 'РЕДКАЯ ПАУЗА'), true);
      assert.equal(dictionaryMatchesQuestion(saved, 'сохраненная ситуация'), false);
    }
  });

  it('uses literal containment for percent, underscore and apostrophe instead of wildcard matching', () => {
    const saved = question("Сказали «Пауза 50%_Soon's».");
    assert.equal(dictionaryMatchesQuestion(saved, '%_'), true);
    assert.equal(dictionaryMatchesQuestion(saved, "soon's"), true);
    assert.equal(dictionaryMatchesQuestion(saved, '50anything'), false);
    assert.equal(dictionaryMatchesQuestion(question('Сказали «Пауза обычная».'), '%'), false);
    assert.equal(dictionaryMatchesQuestion(question('Сказали «Пауза обычная».'), '_'), false);
  });

  it('treats blank and quotes-only searches as an unfiltered collection', () => {
    for (const q of ['', ' \n\t ', '«"»'])
      assert.equal(dictionaryMatchesQuestion(question(), q), true);
  });
});
