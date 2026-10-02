import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  QUESTIONS,
  QUESTION_SET_VERSION,
  ValidationError,
  compareRanges,
  validateSubmission,
} from '../../packages/shared/src/index';
import type { SubmissionInput } from '../support/submission-input';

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

function rejects(body: unknown): void {
  assert.throws(
    () => validateSubmission(body),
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
