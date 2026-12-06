import type {
  Digest,
  DigestListEntry,
  EmailDeliveryStatus,
  ForwardingNotice,
  NewsletterCard,
  NewsletterDetail,
  SearchHit,
  Settings,
  SourceRow,
  SourceStatus,
  TodayPayload,
} from '../../shared/types'

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
  }
}

/** Called on any 401 so the router can send the user to the login page. */
let onUnauthorized: (() => void) | null = null
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn)

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    cache: 'no-store',
    credentials: 'same-origin',
    ...init,
    headers: init.method && init.method !== 'GET' ? { 'content-type': 'application/json', ...init.headers } : init.headers,
  })
  const data = await res.json().catch(() => ({}))
  if (res.status === 401 && !path.startsWith('/api/auth/')) onUnauthorized?.()
  if (!res.ok) throw new ApiError((data as { error?: string }).error || `HTTP ${res.status}`, res.status)
  return data as T
}

const send = <T>(method: string, path: string, body: unknown = {}) => request<T>(path, { method, body: JSON.stringify(body) })

export interface ArchiveDay {
  day: string
  received: number
  digest: { itemCount: number; intro: string } | null
}

export const api = {
  session: () => request<{ configured: boolean; authenticated: boolean }>('/api/auth/session'),
  login: (password: string) => send<{ ok: true }>('POST', '/api/auth/login', { password }),
  logout: () => send<{ ok: true }>('POST', '/api/auth/logout'),

  today: () => request<TodayPayload>('/api/today'),
  digests: () => request<{ digests: DigestListEntry[] }>('/api/digests'),
  digest: (day: string) => request<{ digest: Digest }>(`/api/digests/${day}`),
  regenerate: (day?: string) => send<{ day: string; digest: Digest }>('POST', '/api/digests/regenerate', day ? { day } : {}),
  archive: () => request<{ days: ArchiveDay[] }>('/api/archive'),

  newsletters: (q: { day?: string; source?: number } = {}) => {
    const p = new URLSearchParams()
    if (q.day) p.set('day', q.day)
    if (q.source) p.set('source', String(q.source))
    return request<{ newsletters: NewsletterCard[] }>(`/api/newsletters?${p}`)
  },
  newsletter: (id: number) => request<{ newsletter: NewsletterDetail }>(`/api/newsletters/${id}`),
  original: (id: number) => request<{ html: string }>(`/api/newsletters/${id}/original`),
  resummarise: (id: number) => send<{ ok: boolean; newsletter: NewsletterDetail }>('POST', `/api/newsletters/${id}/summarise`),
  deleteNewsletter: (id: number) => send<{ ok: true }>('DELETE', `/api/newsletters/${id}`),

  search: (q: string) => request<{ hits: SearchHit[] }>(`/api/search?q=${encodeURIComponent(q)}`),

  sources: () => request<{ sources: SourceRow[] }>('/api/sources'),
  setSourceStatus: (id: number, status: SourceStatus) => send<{ ok: true }>('PUT', `/api/sources/${id}`, { status }),

  settings: () => request<{ settings: Settings; model: string; raw: boolean; notificationsConfigured: boolean; latestEmailDelivery: EmailDeliveryStatus | null }>('/api/settings'),
  saveSettings: (s: Settings) => send<{ settings: Settings }>('PUT', '/api/settings', s),

  notices: (all = false) => request<{ notices: ForwardingNotice[] }>(`/api/notices${all ? '?all=1' : ''}`),
  dismissNotice: (id: number) => send<{ ok: true }>('POST', `/api/notices/${id}/dismiss`),
}
