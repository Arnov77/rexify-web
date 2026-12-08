// API client AI Plugin Builder.
import { apiRequest } from './api';
import type { ApiError } from './api';

export interface PluginSummary {
  id: string;
  command: string;
  name: string;
  status: string;
  last_test_ok: boolean | null;
  updated_at: string;
}

export interface PluginListResponse {
  plugins: PluginSummary[];
  quota: number;
  used: number;
}

export interface PluginForm {
  command: string;
  description: string;
  fallback_text: string;
  allow_domains: string[];
}

export interface GenerateResponse {
  ok: boolean;
  code: string;
  errors: string[];
}

export interface TestResponse {
  ok: boolean;
  replies: string[];
  logs: string[];
  error: string | null;
}

export async function listPlugins(): Promise<PluginListResponse> {
  return apiRequest<PluginListResponse>('/plugins');
}

export interface GenerateJobStatus {
  status: 'running' | 'done' | 'failed';
  elapsed_ms?: number;
  ok?: boolean;
  code?: string;
  errors?: string[];
  message?: string;
  error?: string;
}

// Generate jalan sebagai job di server (bisa >100s); POST hanya mengembalikan job_id.
export async function startGenerate(form: PluginForm): Promise<{ job_id: string }> {
  return apiRequest<{ job_id: string }>('/plugins/generate', { method: 'POST', body: form });
}

export async function getGenerateJob(jobId: string): Promise<GenerateJobStatus> {
  return apiRequest<GenerateJobStatus>(`/plugins/generate/${jobId}`);
}

export async function scanPlugin(code: string): Promise<GenerateResponse> {
  return apiRequest<GenerateResponse>('/plugins/scan', { method: 'POST', body: { code } });
}

export async function testPlugin(
  id: string | null,
  body: { code?: string; text?: string; domains?: string[] },
): Promise<TestResponse> {
  // Draft belum tersimpan: pakai id 'draft' — backend menerima kode dari body.
  return apiRequest<TestResponse>(`/plugins/${id ?? 'draft'}/test`, { method: 'POST', body });
}

export async function savePlugin(form: PluginForm, code: string): Promise<{ id: string }> {
  return apiRequest<{ id: string }>('/plugins/save', {
    method: 'POST',
    body: { ...form, code },
  });
}

export async function activatePlugin(id: string): Promise<{ status: string }> {
  return apiRequest<{ status: string }>(`/plugins/${id}/activate`, { method: 'POST' });
}

export async function deletePlugin(id: string): Promise<void> {
  await apiRequest<never>(`/plugins/${id}`, { method: 'DELETE' });
}

export function isFeatureUnavailable(err: unknown): boolean {
  const e = err as ApiError;
  return e instanceof Error && 'status' in e && (e as ApiError).status === 404;
}
