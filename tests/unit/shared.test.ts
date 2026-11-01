import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  QUESTIONS,
  QUESTION_SETS,
  QUESTION_SET_VERSION,
  DEFAULT_ROOM_THEME_ID,
  ROOM_THEMES,
  WALK_THEME,
  ValidationError,
  compareRanges,
  isUuid,
  roomThemeForVersion,
  validateCreateSession,
  validateSubmission,
} from '../../packages/shared/src/index';
import type { SubmissionInput } from '../support/submission-input';

describe('shared UUID validation', () => {
  it('accepts the existing UUID shape without restricting version or hex letter case', () => {
    for (const id of [
      '00000000-0000-0000-0000-000000000000',
      '12345678-abcd-1234-abcd-1234567890ab',
      '12345678-ABCD-1234-ABCD-1234567890AB',
    ])
      assert.equal(isUuid(id), true);
  });

  it('rejects non-string values instead of coercing them', () => {
    const id = '12345678-abcd-1234-abcd-1234567890ab';
    for (const value of [undefined, null, 42, true, [id], { id }])
      assert.equal(isUuid(value), false);
  });

  it('requires exactly one complete UUID without whitespace or URL syntax', () => {
    const id = '12345678-abcd-1234-abcd-1234567890ab';
    for (const value of [
      '',
      id.slice(1),
      id + '0',
      id.replace('a', 'g'),
      id.replace('-', '%2D'),
      ` ${id}`,
      `${id} `,
      `${id}\n`,
      `${id}?before=other`,
      `${id}#answer`,
      `{${id}}`,
    ])
      assert.equal(isUuid(value), false);
  });
});

const answers = [
  { questionId: 'call_soon', minMinutes: 10, maxMinutes: 20 },
  { questionId: 'late_a_little', minMinutes: 5, maxMinutes: 10 },
  { questionId: 'short_visit', minMinutes: 30, maxMinutes: 60 },
  { questionId: 'get_ready_quickly', minMinutes: 5, maxMinutes: 15 },
  { questionId: 'free_in_a_bit', minMinutes: 3, maxMinutes: 10 },
];

function validBody(): SubmissionInput {
  return { questionSetVersion: QUESTION_SET_VERSION, answers: structuredClone(answers) };
}

function rejects(body: unknown, version = QUESTION_SET_VERSION): void {
  assert.throws(
    () => validateSubmission(body, version),
    (error: unknown) => {
      assert.ok(error instanceof ValidationError);
      assert.equal(typeof error.fieldErrors, 'object');
      assert.ok(Object.keys(error.fieldErrors).length > 0);
      return true;
    },
  );
}

describe('fixed question set and complete submission validation', () => {
  it('preserves the specified five questions and their canonical order', () => {
    assert.equal(QUESTION_SET_VERSION, 'time-ru-v1');
    assert.deepEqual(
      QUESTIONS.map((question) => question.id),
      answers.map((answer) => answer.questionId),
    );
  });

  it('accepts all five answers and canonicalizes shuffled submissions', () => {
    assert.deepEqual(validateSubmission(validBody()), answers);
    const body = validBody();
    body.answers.reverse();
    assert.deepEqual(validateSubmission(body), answers);
  });

  it('accepts zero, exact numbers, and each upper boundary', () => {
    const body = validBody();
    body.answers[0] = { questionId: 'call_soon', minMinutes: 0, maxMinutes: 180 };
    body.answers[1] = { questionId: 'late_a_little', minMinutes: 60, maxMinutes: 60 };
    body.answers[2] = { questionId: 'short_visit', minMinutes: 0, maxMinutes: 240 };
    body.answers[3] = { questionId: 'get_ready_quickly', minMinutes: 0, maxMinutes: 60 };
    body.answers[4] = { questionId: 'free_in_a_bit', minMinutes: 0, maxMinutes: 0 };
    assert.deepEqual(validateSubmission(body), body.answers);
  });

  for (const [name, mutate] of [
    ['missing answer', (body: SubmissionInput) => body.answers.pop()],
    [
      'duplicate question',
      (body: SubmissionInput) => {
        body.answers[4] = body.answers[0];
      },
    ],
    [
      'unknown question',
      (body: SubmissionInput) => {
        body.answers[0].questionId = 'not_a_question';
      },
    ],
    [
      'unknown answer field',
      (body: SubmissionInput) => {
        body.answers[0].participantId = 'spoofed';
      },
    ],
    [
      'unknown body field',
      (body: SubmissionInput) => {
        body.participantId = 'spoofed';
      },
    ],
    [
      'wrong question set',
      (body: SubmissionInput) => {
        body.questionSetVersion = 'time-ru-v2';
      },
    ],
    [
      'missing question set',
      (body: SubmissionInput) => {
        delete body.questionSetVersion;
      },
    ],
    [
      'reversed interval',
      (body: SubmissionInput) => {
        body.answers[0].minMinutes = 30;
      },
    ],
    [
      'negative minutes',
      (body: SubmissionInput) => {
        body.answers[0].minMinutes = -1;
      },
    ],
    [
      'minutes above maximum',
      (body: SubmissionInput) => {
        body.answers[0].maxMinutes = 181;
      },
    ],
    [
      'fractional minutes',
      (body: SubmissionInput) => {
        body.answers[0].minMinutes = 10.5;
      },
    ],
    [
      'incorrect five-minute step',
      (body: SubmissionInput) => {
        body.answers[2].minMinutes = 31;
      },
    ],
    [
      'numeric string',
      (body: SubmissionInput) => {
        body.answers[0].minMinutes = '10';
      },
    ],
    [
      'null instead of a number',
      (body: SubmissionInput) => {
        body.answers[0].minMinutes = null;
      },
    ],
    [
      'boolean instead of a number',
      (body: SubmissionInput) => {
        body.answers[0].minMinutes = false;
      },
    ],
    [
      'NaN',
      (body: SubmissionInput) => {
        body.answers[0].minMinutes = Number.NaN;
      },
    ],
    [
      'infinity',
      (body: SubmissionInput) => {
        body.answers[0].maxMinutes = Number.POSITIVE_INFINITY;
      },
    ],
    [
      'missing endpoint',
      (body: SubmissionInput) => {
        delete body.answers[0].maxMinutes;
      },
    ],
  ] as const) {
    it(`rejects ${name}`, () => {
      const body = validBody();
      mutate(body);
      rejects(body);
    });
  }

  it('rejects non-array answers', () => {
    rejects({ ...validBody(), answers: {} });
  });

  it('rejects a missing or non-object request', () => {
    for (const body of [undefined, null, [], 'answers', 42]) rejects(body);
  });

  it('uses the room question-set version when it is provided', () => {
    assert.throws(() => validateSubmission(validBody(), 'unknown-version'), ValidationError);
  });
});

describe('submission validation diagnostics', () => {
  function expectErrors(body: unknown, expected: Record<string, string>): void {
    assert.throws(
      () => validateSubmission(body),
      (error: unknown) => {
        assert.ok(error instanceof ValidationError);
        assert.equal(error.code, 'VALIDATION_ERROR');
        assert.equal(error.message, 'Проверьте ответы на все пять вопросов.');
        assert.deepEqual(Object.entries(error.fieldErrors), Object.entries(expected));
        return true;
      },
    );
  }

  it('keeps duplicate diagnostics when the first occurrence has an invalid number type', () => {
    const body = validBody();
    body.answers[0].minMinutes = '10';
    body.answers[1] = { questionId: 'call_soon', minMinutes: 5, maxMinutes: 8 };
    expectErrors(body, {
      'call_soon.minMinutes': 'Введите целое число от 0 до 180 с шагом 1.',
      'answers.1.questionId': 'Вопрос повторяется.',
      late_a_little: 'Ответьте на этот вопрос.',
    });
  });

  it('does not report a present answer as missing when both endpoints have invalid types', () => {
    const body = validBody();
    body.answers[0].minMinutes = null;
    body.answers[0].maxMinutes = '20';
    expectErrors(body, {
      'call_soon.minMinutes': 'Введите целое число от 0 до 180 с шагом 1.',
      'call_soon.maxMinutes': 'Введите целое число от 0 до 180 с шагом 1.',
    });
  });

  it('preserves all error paths and their order when several fields are invalid', () => {
    expectErrors(
      {
        unexpected: true,
        questionSetVersion: 'wrong-version',
        answers: [
          null,
          { questionId: 'unknown', minMinutes: 5, maxMinutes: 10, unexpected: true },
          { questionId: 'short_visit', minMinutes: 31, maxMinutes: 20 },
          ...validBody().answers.slice(3),
        ],
      },
      {
        body: 'Неизвестные поля запроса.',
        questionSetVersion: 'Версия вопросов не совпадает с комнатой.',
        'answers.0': 'Ожидается ответ.',
        'answers.1': 'Неизвестные поля ответа.',
        'answers.1.questionId': 'Неизвестный вопрос.',
        'short_visit.minMinutes': 'Введите целое число от 0 до 240 с шагом 5.',
        short_visit: 'Значение «От» не может быть больше «До».',
        call_soon: 'Ответьте на этот вопрос.',
        late_a_little: 'Ответьте на этот вопрос.',
      },
    );
  });

  it('keeps reversed-range diagnostics alongside invalid numeric endpoints', () => {
    const body = validBody();
    body.answers[0].minMinutes = Number.POSITIVE_INFINITY;
    body.answers[0].maxMinutes = -1;
    expectErrors(body, {
      'call_soon.minMinutes': 'Введите целое число от 0 до 180 с шагом 1.',
      'call_soon.maxMinutes': 'Введите целое число от 0 до 180 с шагом 1.',
      call_soon: 'Значение «От» не может быть больше «До».',
    });
  });

  it('accepts frozen inputs and returns independent answers in canonical order', () => {
    const body = validBody();
    body.answers.reverse();
    for (const answer of body.answers) Object.freeze(answer);
    Object.freeze(body.answers);
    Object.freeze(body);
    const result = validateSubmission(body);
    assert.deepEqual(result, answers);
    for (const answer of result)
      assert.notEqual(
        answer,
        body.answers.find((value) => value.questionId === answer.questionId),
      );
  });
});

describe('room theme selection and version registry', () => {
  it('keeps the original question set as the default and registers walking separately', () => {
    assert.equal(DEFAULT_ROOM_THEME_ID, 'everyday');
    assert.equal(QUESTION_SET_VERSION, 'time-ru-v1');
    assert.deepEqual(
      ROOM_THEMES.map((theme) => theme.id),
      ['everyday', 'walk'],
    );
    assert.deepEqual(Object.keys(QUESTION_SETS).sort(), ['time-ru-v1', 'walk-ru-v1']);
    assert.equal(QUESTION_SETS[QUESTION_SET_VERSION], QUESTIONS);
    assert.equal(QUESTION_SETS[WALK_THEME.questionSetVersion], WALK_THEME.questions);
    assert.equal(roomThemeForVersion(QUESTION_SET_VERSION), ROOM_THEMES[0]);
    assert.equal(roomThemeForVersion(WALK_THEME.questionSetVersion), WALK_THEME);
  });

  it('defaults an absent or empty create request and accepts only explicit known theme IDs', () => {
    for (const body of [undefined, {}, { themeId: 'everyday' }]) {
      const theme = validateCreateSession(body);
      assert.equal(theme.id, DEFAULT_ROOM_THEME_ID);
      assert.equal(theme.questionSetVersion, QUESTION_SET_VERSION);
      assert.equal(theme.questions, QUESTIONS);
    }
    assert.equal(validateCreateSession({ themeId: 'walk' }), WALK_THEME);
  });

  for (const [name, body] of [
    ['unknown theme', { themeId: 'unknown' }],
    ['empty theme', { themeId: '' }],
    ['null theme', { themeId: null }],
    ['number theme', { themeId: 1 }],
    ['boolean theme', { themeId: false }],
    ['array theme', { themeId: ['walk'] }],
    ['object theme', { themeId: { id: 'walk' } }],
    ['undefined theme', { themeId: undefined }],
    ['extra field', { themeId: 'walk', participantId: 'spoofed' }],
    ['version selection', { questionSetVersion: 'walk-ru-v1' }],
    ['theme and version selection', { themeId: 'walk', questionSetVersion: 'walk-ru-v1' }],
    ['null request', null],
    ['array request', []],
    ['string request', 'walk'],
    ['number request', 42],
    ['boolean request', false],
    ['prototype key', { themeId: '__proto__' }],
    ['constructor key', { themeId: 'constructor' }],
    ['object method key', { themeId: 'toString' }],
  ] as const) {
    it(`rejects ${name} on create`, () => {
      assert.throws(() => validateCreateSession(body), ValidationError);
    });
  }

  it('does not resolve unknown or inherited object keys as question versions', () => {
    for (const version of ['unknown-version', '__proto__', 'constructor', 'toString']) {
      assert.equal(roomThemeForVersion(version), undefined);
      rejects(validBody(), version);
    }
  });
});

describe('walking question set and complete submission validation', () => {
  const walkAnswers = [
    { questionId: 'walk_leave_home', minMinutes: 0, maxMinutes: 10 },
    { questionId: 'walk_arrive_at_park', minMinutes: 3, maxMinutes: 7 },
    { questionId: 'walk_duration', minMinutes: 30, maxMinutes: 60 },
    { questionId: 'walk_coffee_stop', minMinutes: 1, maxMinutes: 1 },
    { questionId: 'walk_return_home', minMinutes: 131, maxMinutes: 132 },
  ];
  const walkBody = (): SubmissionInput => ({
    questionSetVersion: WALK_THEME.questionSetVersion,
    answers: structuredClone(walkAnswers),
  });

  it('preserves all five walking questions in canonical order with their separate limits', () => {
    assert.equal(WALK_THEME.questionSetVersion, 'walk-ru-v1');
    assert.deepEqual(
      WALK_THEME.questions.map((question) => question.id),
      walkAnswers.map((answer) => answer.questionId),
    );
    assert.deepEqual(
      WALK_THEME.questions.map(({ minMinutes, maxMinutes, step }) => ({
        minMinutes,
        maxMinutes,
        step,
      })),
      [
        { minMinutes: 0, maxMinutes: 60, step: 1 },
        { minMinutes: 0, maxMinutes: 90, step: 1 },
        { minMinutes: 0, maxMinutes: 240, step: 5 },
        { minMinutes: 0, maxMinutes: 60, step: 1 },
        { minMinutes: 0, maxMinutes: 180, step: 1 },
      ],
    );
    assert.deepEqual(validateSubmission(walkBody(), WALK_THEME.questionSetVersion), walkAnswers);
    const shuffled = walkBody();
    shuffled.answers.reverse();
    assert.deepEqual(validateSubmission(shuffled, WALK_THEME.questionSetVersion), walkAnswers);
  });

  it('accepts zero, all upper boundaries, and exact answers for every walking question', () => {
    for (const mode of ['full-range', 'exact-zero', 'exact-maximum'] as const) {
      const body = {
        questionSetVersion: WALK_THEME.questionSetVersion,
        answers: WALK_THEME.questions.map((question) => ({
          questionId: question.id,
          minMinutes: mode === 'exact-maximum' ? question.maxMinutes : 0,
          maxMinutes: mode === 'exact-zero' ? 0 : question.maxMinutes,
        })),
      };
      assert.deepEqual(validateSubmission(body, WALK_THEME.questionSetVersion), body.answers);
    }
  });

  it('accepts one-minute return-home answers above the original everyday limit', () => {
    const body = walkBody();
    body.answers[4].minMinutes = 179;
    body.answers[4].maxMinutes = 180;
    assert.deepEqual(validateSubmission(body, WALK_THEME.questionSetVersion), body.answers);
  });

  for (const [name, mutate] of [
    ['missing answer', (body: SubmissionInput) => body.answers.pop()],
    [
      'duplicate question',
      (body: SubmissionInput) => {
        body.answers[4] = body.answers[0];
      },
    ],
    [
      'foreign everyday ID',
      (body: SubmissionInput) => {
        body.answers[0].questionId = 'call_soon';
      },
    ],
    [
      'unknown question',
      (body: SubmissionInput) => {
        body.answers[0].questionId = 'walk_unknown';
      },
    ],
    [
      'negative minutes',
      (body: SubmissionInput) => {
        body.answers[0].minMinutes = -1;
      },
    ],
    [
      'leave-home overflow',
      (body: SubmissionInput) => {
        body.answers[0].maxMinutes = 61;
      },
    ],
    [
      'arrival overflow',
      (body: SubmissionInput) => {
        body.answers[1].maxMinutes = 91;
      },
    ],
    [
      'duration overflow',
      (body: SubmissionInput) => {
        body.answers[2].maxMinutes = 245;
      },
    ],
    [
      'coffee-stop overflow',
      (body: SubmissionInput) => {
        body.answers[3].maxMinutes = 61;
      },
    ],
    [
      'return-home overflow',
      (body: SubmissionInput) => {
        body.answers[4].maxMinutes = 181;
      },
    ],
    [
      'duration minimum step',
      (body: SubmissionInput) => {
        body.answers[2].minMinutes = 31;
      },
    ],
    [
      'duration maximum step',
      (body: SubmissionInput) => {
        body.answers[2].maxMinutes = 61;
      },
    ],
    [
      'reversed interval',
      (body: SubmissionInput) => {
        body.answers[0].minMinutes = 11;
      },
    ],
    [
      'fractional minutes',
      (body: SubmissionInput) => {
        body.answers[4].minMinutes = 131.5;
      },
    ],
    [
      'numeric string',
      (body: SubmissionInput) => {
        body.answers[4].minMinutes = '131';
      },
    ],
    [
      'wrong body version',
      (body: SubmissionInput) => {
        body.questionSetVersion = QUESTION_SET_VERSION;
      },
    ],
  ] as const) {
    it(`rejects ${name} for a walking room`, () => {
      const body = walkBody();
      mutate(body);
      rejects(body, WALK_THEME.questionSetVersion);
    });
  }

  it('rejects swapping either registered set into a room pinned to the other version', () => {
    rejects(walkBody(), QUESTION_SET_VERSION);
    rejects(validBody(), WALK_THEME.questionSetVersion);
    rejects({ ...walkBody(), questionSetVersion: QUESTION_SET_VERSION }, QUESTION_SET_VERSION);
    rejects(
      { ...validBody(), questionSetVersion: WALK_THEME.questionSetVersion },
      WALK_THEME.questionSetVersion,
    );
  });
});

describe('interval comparisons', () => {
  for (const example of [
    {
      label: 'identical intervals',
      a: [10, 20],
      b: [10, 20],
      relation: 'identical',
      intersection: [10, 20],
    },
    {
      label: 'partial overlap',
      a: [10, 30],
      b: [20, 40],
      relation: 'overlap',
      intersection: [20, 30],
    },
    {
      label: 'one interval inside another',
      a: [0, 60],
      b: [15, 20],
      relation: 'overlap',
      intersection: [15, 20],
    },
    {
      label: 'touching boundaries',
      a: [10, 20],
      b: [20, 30],
      relation: 'overlap',
      intersection: [20, 20],
    },
    {
      label: 'disjoint intervals',
      a: [10, 20],
      b: [30, 40],
      relation: 'disjoint',
      intersection: null,
    },
    {
      label: 'identical exact answers',
      a: [0, 0],
      b: [0, 0],
      relation: 'identical',
      intersection: [0, 0],
    },
    {
      label: 'an exact answer inside an interval',
      a: [5, 5],
      b: [0, 10],
      relation: 'overlap',
      intersection: [5, 5],
    },
  ]) {
    it(`handles ${example.label} symmetrically`, () => {
      const a = { minMinutes: example.a[0], maxMinutes: example.a[1] };
      const b = { minMinutes: example.b[0], maxMinutes: example.b[1] };
      const expected = {
        relation: example.relation,
        intersection: example.intersection
          ? { minMinutes: example.intersection[0], maxMinutes: example.intersection[1] }
          : null,
      };
      assert.deepEqual(compareRanges(a, b), expected);
      assert.deepEqual(compareRanges(b, a), expected);
    });
  }
});
