import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Question } from '../../packages/shared/src/index';
import {
  historyScale,
  historyTicks,
} from '../../apps/web/src/app/features/account/history/history-display';

const saved: Question = {
  id: 'retired_saved_question',
  context: 'Старая ситуация «Через мгновение».',
  text: 'Сколько минут ты ожидал?',
  minMinutes: 5,
  maxMinutes: 185,
  step: 5,
};

describe('history uses one honest scale from the saved question', () => {
  it('offsets ranges from a nonzero saved minimum instead of stretching each answer', () => {
    assert.deepEqual(historyScale(saved, { minMinutes: 50, maxMinutes: 95 }), {
      left: 25,
      width: 25,
      point: false,
    });
    assert.deepEqual(historyScale(saved, { minMinutes: 5, maxMinutes: 50 }), {
      left: 0,
      width: 25,
      point: false,
    });
    assert.deepEqual(historyScale(saved, { minMinutes: 5, maxMinutes: 185 }), {
      left: 0,
      width: 100,
      point: false,
    });
  });

  it('shows exact values as points at the saved edges, including an exact zero', () => {
    assert.deepEqual(historyScale(saved, { minMinutes: 5, maxMinutes: 5 }), {
      left: 0,
      width: 0,
      point: true,
    });
    assert.deepEqual(historyScale(saved, { minMinutes: 185, maxMinutes: 185 }), {
      left: 100,
      width: 0,
      point: true,
    });
    assert.deepEqual(
      historyScale(
        { ...saved, minMinutes: 0, maxMinutes: 60, step: 1 },
        { minMinutes: 0, maxMinutes: 0 },
      ),
      { left: 0, width: 0, point: true },
    );
  });

  it('never turns a missing or invalid range into zero or a clamped answer', () => {
    assert.equal(historyScale(saved, null), null);
    for (const answer of [
      { minMinutes: 0, maxMinutes: 5 },
      { minMinutes: 5, maxMinutes: 190 },
      { minMinutes: 50, maxMinutes: 5 },
      { minMinutes: 6, maxMinutes: 10 },
      { minMinutes: 5.5, maxMinutes: 10 },
      { minMinutes: NaN, maxMinutes: 10 },
      { minMinutes: 5, maxMinutes: Infinity },
    ])
      assert.equal(historyScale(saved, answer), null);
  });

  it('handles a saved one-value scale without division by zero or invented extent', () => {
    const point = { ...saved, minMinutes: 7, maxMinutes: 7, step: 1 };
    assert.deepEqual(historyScale(point, { minMinutes: 7, maxMinutes: 7 }), {
      left: 0,
      width: 0,
      point: true,
    });
    assert.deepEqual(historyTicks(point), [7]);
    assert.equal(historyScale(point, { minMinutes: 7, maxMinutes: 8 }), null);
  });

  it('keeps saved bounds and step in ordered ticks without duplicate labels', () => {
    assert.deepEqual(historyTicks(saved), [5, 50, 95, 140, 185]);
    assert.deepEqual(
      historyTicks({ ...saved, minMinutes: 0, maxMinutes: 60, step: 1 }),
      [0, 15, 30, 45, 60],
    );
    assert.deepEqual(
      historyTicks({ ...saved, minMinutes: 0, maxMinutes: 180, step: 5 }),
      [0, 45, 90, 135, 180],
    );
    assert.deepEqual(historyTicks({ ...saved, minMinutes: 3, maxMinutes: 9, step: 3 }), [3, 6, 9]);
  });

  it('refuses malformed saved scales and leaves the saved question untouched', () => {
    for (const question of [
      { ...saved, minMinutes: 5.5 },
      { ...saved, maxMinutes: 185.5 },
      { ...saved, minMinutes: 190 },
      { ...saved, step: 0 },
      { ...saved, step: 0.5 },
    ]) {
      assert.equal(historyScale(question, { minMinutes: 5, maxMinutes: 10 }), null);
      assert.deepEqual(historyTicks(question), []);
    }
    const before = structuredClone(saved);
    Object.freeze(saved);
    historyTicks(saved);
    historyScale(saved, { minMinutes: 5, maxMinutes: 10 });
    assert.deepEqual(saved, before);
  });
});
