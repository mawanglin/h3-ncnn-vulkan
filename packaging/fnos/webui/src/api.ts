import type {
  GalleryItem,
  GenerationParams,
  HardwareState,
  JobItem,
  LoraItem,
  MemoryEstimate,
  ModelsState,
  StudioConfig,
  UploadedMedia,
} from './types';

/**
 * 将相对路径解析为适配当前部署前缀的地址（直连端口 `/` 或飞牛网关 `/app/h3-studio/`）。
 */
export function apiUrl(path: string): string {
  const clean = path.replace(/^\/+/, '');
  return new URL(clean, document.baseURI).toString();
}

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(url), {
    credentials: 'same-origin',
    ...init,
    headers: {
      ...(init?.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers || {}),
    },
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text };
  }
  if (!res.ok) {
    const err = new Error(data?.error || `请求失败 (HTTP ${res.status})`);
    (err as any).status = res.status;
    throw err;
  }
  return data as T;
}

export const api = {
  authStatus: () =>
    apiFetch<{
      authenticated: boolean;
      authEnabled: boolean;
      viaGateway?: boolean;
      user: string | null;
      expectedUser: string;
    }>('api/auth/status'),
  login: (username: string, password: string) =>
    apiFetch<{ ok: boolean; user: string }>('api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  logout: () => apiFetch<{ ok: boolean }>('api/auth/logout', { method: 'POST' }),

  hardware: (refresh = false) => apiFetch<HardwareState>(`api/hardware${refresh ? '?refresh=1' : ''}`),
  getConfig: () =>
    apiFetch<{ config: StudioConfig; paths: Record<string, string>; runtime: HardwareState['runtime'] }>('api/config'),
  saveConfig: (config: StudioConfig) =>
    apiFetch<{ config: StudioConfig; activeSelection: HardwareState['activeSelection'] }>('api/config', {
      method: 'PUT',
      body: JSON.stringify(config),
    }),

  models: () => apiFetch<ModelsState>('api/models'),
  startDownload: (bundleId: string) =>
    apiFetch<{ download: ModelsState['download'] }>('api/models/download', {
      method: 'POST',
      body: JSON.stringify({ bundleId }),
    }),
  cancelDownload: () => apiFetch<{ cancelled: boolean }>('api/models/download/cancel', { method: 'POST' }),
  clearTmp: () => apiFetch<{ ok: boolean; freedBytes: number }>('api/storage/clear-tmp', { method: 'POST' }),

  uploadLora: async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return apiFetch<{ files: UploadedMedia[]; loras: LoraItem[] }>('api/loras/upload', {
      method: 'POST',
      body: fd,
    });
  },
  deleteLora: (name: string) =>
    apiFetch<{ ok: boolean; loras: LoraItem[] }>(`api/loras/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  downloadLora: (loraId: string) =>
    apiFetch<{ download: ModelsState['download'] }>('api/loras/download', {
      method: 'POST',
      body: JSON.stringify({ loraId }),
    }),

  uploadMedia: async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    const res = await apiFetch<{ files: UploadedMedia[] }>('api/uploads', { method: 'POST', body: fd });
    return res.files[0];
  },

  estimate: (params: GenerationParams) =>
    apiFetch<MemoryEstimate>('api/estimate', { method: 'POST', body: JSON.stringify(params) }),
  listJobs: () => apiFetch<{ jobs: JobItem[] }>('api/jobs'),
  enqueueJob: (params: GenerationParams) =>
    apiFetch<{ job: JobItem }>('api/jobs', { method: 'POST', body: JSON.stringify(params) }),
  cancelJob: (id: string) =>
    apiFetch<{ job: JobItem }>(`api/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST' }),
  deleteJob: (id: string, deleteFile = false) =>
    apiFetch<{ ok: boolean }>(`api/jobs/${encodeURIComponent(id)}${deleteFile ? '?deleteFile=1' : ''}`, {
      method: 'DELETE',
    }),

  gallery: () => apiFetch<{ items: GalleryItem[] }>('api/gallery'),
  deleteOutput: (filename: string) =>
    apiFetch<{ ok: boolean }>(`api/outputs/${encodeURIComponent(filename)}`, { method: 'DELETE' }),

  logs: () => apiFetch<{ lines: string[]; path: string }>('api/logs'),
};

export function formatBytes(bytes: number, digits = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx === 0 ? 0 : digits)} ${units[idx]}`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return '—';
  const s = Math.round(seconds);
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return `${m} 分 ${rem} 秒`;
  const h = Math.floor(m / 60);
  return `${h} 时 ${m % 60} 分`;
}

export function roundH3Frames(n: number): number {
  const clamped = Math.max(22, Math.min(345, Math.round(n)));
  const k = Math.max(1, Math.ceil((clamped - 5) / 17));
  return 17 * k + 5;
}
