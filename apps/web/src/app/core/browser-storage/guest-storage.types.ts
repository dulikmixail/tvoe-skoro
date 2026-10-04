export interface DraftValue {
  minMinutes: number | null;
  maxMinutes: number | null;
}
export type Draft = Record<string, DraftValue>;
export interface SavedRoom {
  sessionId: string;
  expiresAt: string;
  createdAt: string;
  status: 'answering' | 'waiting' | 'ready';
  questionSetVersion?: string;
}
