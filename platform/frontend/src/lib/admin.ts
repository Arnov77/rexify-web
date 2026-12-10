import { apiRequest } from './api';

// Klien API dashboard admin. Semua endpoint dijaga kolom users.is_admin di server,
// jadi 403 di sini berarti akun tidak punya akses admin (bukan bug UI).

export interface AdminSummary {
  users: { total: number; baru_7h: number; nonaktif: number };
  sessions: { total: number; aktif: number };
  revenue: { total: number; bulan_ini: number; jumlah: number };
  plans: { plan: string; n: number }[];
}

export interface AdminUser {
  id: string;
  email: string;
  plan: string;
  plan_expires_at: string | null;
  created_at: string;
  is_admin: boolean;
  is_active: boolean;
  sessions: number;        // total bot yang pernah dibuat
  sessions_running?: number; // bot yang sedang berjalan (connecting/qr_pending/active)
}

export interface AccountStatusResult {
  ok: boolean;
  email: string;
  active: boolean;
  bots_stopped: number;
}

export async function setUserActive(userId: string, active: boolean): Promise<AccountStatusResult> {
  return apiRequest<AccountStatusResult>(`/admin/users/${encodeURIComponent(userId)}/status`, {
    method: 'POST',
    body: { active },
  });
}

export interface ResetCredentialsResult {
  ok: boolean;
  email: string;
  session_id: string;
}

export interface AdminBot {
  id: string;
  label: string | null;
  status: string;
  phone_number: string | null;
  created_at: string;
}

export async function getAdminUserBots(userId: string): Promise<AdminBot[]> {
  const data = await apiRequest<{ sessions: AdminBot[] }>(
    `/admin/users/${encodeURIComponent(userId)}/sessions`,
  );
  return data.sessions;
}

export async function resetSessionCredentials(sessionId: string): Promise<ResetCredentialsResult> {
  return apiRequest<ResetCredentialsResult>(
    `/admin/sessions/${encodeURIComponent(sessionId)}/reset-credentials`,
    { method: 'POST' },
  );
}

export interface AdminTransaction {
  order_id: string;
  plan: string;
  amount: number;
  status: string;
  payment_type: string | null;
  midtrans_transaction_id: string | null;
  created_at: string;
  updated_at: string;
  email: string;
  user_id: string;
}

export async function getAdminSummary(): Promise<AdminSummary> {
  return apiRequest<AdminSummary>('/admin/summary');
}

export async function getAdminUsers(q = ''): Promise<AdminUser[]> {
  const query = q ? `?q=${encodeURIComponent(q)}` : '';
  const data = await apiRequest<{ users: AdminUser[] }>(`/admin/users${query}`);
  return data.users;
}

export async function getAdminTransactions(params: { status?: string; q?: string } = {}): Promise<AdminTransaction[]> {
  const search = new URLSearchParams();
  if (params.status) search.set('status', params.status);
  if (params.q) search.set('q', params.q);
  const qs = search.toString();
  const data = await apiRequest<{ transactions: AdminTransaction[] }>(
    `/admin/transactions${qs ? `?${qs}` : ''}`,
  );
  return data.transactions;
}

export interface SyncResult {
  ok: boolean;
  midtrans_status: string;
  applied: boolean;
}

export async function syncTransaction(orderId: string): Promise<SyncResult> {
  return apiRequest<SyncResult>(`/admin/transactions/${encodeURIComponent(orderId)}/sync`, {
    method: 'POST',
  });
}

export interface BulkSyncResult {
  checked: number;
  applied: number;
  skipped: number;
  failed: number;
  detail: { order_id: string; status: string; applied: boolean }[];
}

// Sinkron semua transaksi pending sekaligus — pengaman kalau webhook terlewat.
export async function syncPendingTransactions(): Promise<BulkSyncResult> {
  return apiRequest<BulkSyncResult>('/admin/transactions/sync-pending', { method: 'POST' });
}

export interface PlanChangeResult {
  ok: boolean;
  email: string;
  plan: string;
  plan_expires_at: string | null;
}

export async function changeUserPlan(
  userId: string,
  plan: string,
  durationDays?: number,
): Promise<PlanChangeResult> {
  return apiRequest<PlanChangeResult>(`/admin/users/${encodeURIComponent(userId)}/plan`, {
    method: 'POST',
    body: { plan, duration_days: durationDays },
  });
}