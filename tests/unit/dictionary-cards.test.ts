import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PersonalAnswers } from '../../packages/shared/src/index';
import { dictionaryCards } from '../../apps/web/src/app/features/account/dictionary/dictionary-cards';

function snapshot(): PersonalAnswers {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    sourceSessionId: '00000000-0000-4000-8000-000000000002',
    questionSetVersion: 'archived-ru-v1',
    completedAt: '2026-10-04T12:00:00.000Z',
    savedAt: '2026-10-04T12:01:00.000Z',
    roomExpiresAt: '2026-10-07T12:00:00.000Z',
    questions: [
      {
        id: 'call_soon',
        context: 'Сохранённая ситуация: человек сказал «Через мгновение».',
        text: 'Через сколько минут ты ждёшь ответ в этой ситуации?',
        minMinutes: 0,
        maxMinutes: 60,
        step: 1,
      },
      {
        id: 'retired_question',
        context: 'Этот вопрос отсутствует в текущем реестре.',
        text: 'Сколько времени длилась пауза?',
        minMinutes: 0,
        maxMinutes: 120,
        step: 1,
      },
    ],
    answers: [
      { questionId: 'retired_question', minMinutes: 17, maxMinutes: 23 },
      { questionId: 'call_soon', minMinutes: 0, maxMinutes: 0 },
    ],
  };
}

describe('dictionary cards keep the saved question context', () => {
  it('uses the saved phrase instead of the current wording for the same question id', () => {
    const cards = dictionaryCards(snapshot());
    assert.equal(cards[0].phrase, '«Через мгновение»');
    assert.equal(cards[0].question.context, snapshot().questions[0].context);
  });

  it('shows a retired question using its saved text when its context has no quoted phrase', () => {
    const cards = dictionaryCards(snapshot());
    assert.equal(cards[1].phrase, 'Сколько времени длилась пауза?');
    assert.equal(cards[1].question.id, 'retired_question');
  });

  it('pairs answers by id while retaining question order and an exact zero answer', () => {
    const cards = dictionaryCards(snapshot());
    assert.deepEqual(
      cards.map((card) => card.question.id),
      ['call_soon', 'retired_question'],
    );
    assert.deepEqual(cards[0].answer, {
      questionId: 'call_soon',
      minMinutes: 0,
      maxMinutes: 0,
    });
    assert.deepEqual(cards[1].answer, {
      questionId: 'retired_question',
      minMinutes: 17,
      maxMinutes: 23,
    });
  });

  it('never substitutes a different question answer or zero for a missing answer', () => {
    const entry = snapshot();
    entry.answers = entry.answers.filter((answer) => answer.questionId !== 'call_soon');
    const cards = dictionaryCards(entry);
    assert.equal(cards[0].answer, undefined);
    assert.equal(cards[1].answer?.minMinutes, 17);
  });

  it('filters cards by their saved phrase while preserving an exact zero answer', () => {
    const entry = snapshot();
    const cards = dictionaryCards(entry, '«ЧЕРЕЗ   МГНОВЕНИЕ»');
    assert.equal(cards.length, 1);
    assert.equal(cards[0].question, entry.questions[0]);
    assert.deepEqual(cards[0].answer, { questionId: 'call_soon', minMinutes: 0, maxMinutes: 0 });
    assert.deepEqual(dictionaryCards(entry, 'скоро перезвоню'), []);
    assert.deepEqual(dictionaryCards(entry, 'сохраненная ситуация'), []);
  });

  it('filters retired question text without inventing an answer for a missing matching card', () => {
    const entry = snapshot();
    entry.answers = entry.answers.filter((answer) => answer.questionId !== 'retired_question');
    const cards = dictionaryCards(entry, 'ДЛИЛАСЬ ПАУЗА');
    assert.equal(cards.length, 1);
    assert.equal(cards[0].question.id, 'retired_question');
    assert.equal(cards[0].answer, undefined);
  });

  it('returns all saved cards in question order when the normalized search is empty', () => {
    assert.deepEqual(dictionaryCards(snapshot(), ' «"» '), dictionaryCards(snapshot()));
  });

  it('does not mutate the snapshot while presenting its values', () => {
    const entry = snapshot();
    const before = structuredClone(entry);
    for (const question of entry.questions) Object.freeze(question);
    for (const answer of entry.answers) Object.freeze(answer);
    Object.freeze(entry.questions);
    Object.freeze(entry.answers);
    Object.freeze(entry);
    dictionaryCards(entry, 'мгновение');
    assert.deepEqual(entry, before);
  });
});
