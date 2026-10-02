// Deliberately mutable and untrusted fields let validation tests represent
// invalid JSON values without claiming they satisfy the public Submission DTO.
export interface SubmissionInput {
  questionSetVersion?: unknown;
  answers: {
    questionId: string;
    minMinutes?: unknown;
    maxMinutes?: unknown;
    [key: string]: unknown;
  }[];
  [key: string]: unknown;
}
