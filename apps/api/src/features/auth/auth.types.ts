export interface AccountRow {
  id: string;
  email: string | null;
  created_at: Date;
}
export interface AuthSession {
  id: string;
  account_id: string;
  expires_at: Date;
  email: string | null;
}
