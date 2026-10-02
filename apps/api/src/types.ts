import type { Answer } from '../../../packages/shared/src/index';
export type { Question, Answer, Comparison, MinuteRange as Range } from '../../../packages/shared/src/index';
export interface GuestRow { id: string; token_hash: string; created_at: Date; expires_at: Date }
export interface SessionRow {
  id: string; question_set_version: string; locale: string; invite_token: string;
  created_at: Date; expires_at: Date;
}
export interface ParticipantRow {
  id: string; session_id: string; guest_id: string; slot: 1 | 2;
  joined_at: Date; submitted_at: Date | null; answers: Answer[] | null; account_id: string | null;
}
export interface AccountRow { id: string; email: string; created_at: Date }
export interface AuthSession { id: string; account_id: string; expires_at: Date; email: string }
export interface RoomIdentity { guest: GuestRow | null; accountId: string | null }
