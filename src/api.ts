// The backend is a separate project. By default the browser calls the same origin ("/api"), which Vite (development)
// or the static host's rewrite rule (production) forwards to the API. Set VITE_API_BASE_URL to call an API origin directly.
const base = `${(import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '')}/api`

export class ApiError extends Error {
  readonly status: number
  constructor(message: string, status: number) { super(message); this.status = status; this.name = 'ApiError' }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${base}${path}`, {
    ...init,
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...init.headers },
  })
  if (!response.ok) {
    const problem = await response.json().catch(() => null) as { error?: string; title?: string; errors?: Record<string, string[]> } | null
    const message = problem?.error ?? problem?.title ?? Object.values(problem?.errors ?? {}).flat().join(' ') ?? `Request failed (${response.status})`
    throw new ApiError(message, response.status)
  }
  const body = await response.text()
  if (!body.trim()) return undefined as T
  return JSON.parse(body) as T
}

export type Workspace = { id: string; name: string; createdAt: string }
export type Project = { id: string; workspaceId: string; name: string; type: string; isArchived: boolean }
export type User = { userId: string; email: string }
export type Strategy = { id: string; version: number; isActive: boolean; positioning: string; audienceAnalysis: string; painPoints: string; valueProposition: string; objectives: string; platformStrategy: string; brandVoice: string; growthStrategy: string; acquisitionStrategy: string; engagementStrategy: string; conversionStrategy: string; recommendedFormats: string; pillars: { id: string; name: string; description: string; percentage: number }[] }
export type CalendarItem = { id: string; title: string; copy: string | null; brief: string | null; sourceContentItemId: string | null; category: string | null; pillar: string | null; objective: string | null; format: string | null; platform: string; status: string; scheduledAt: string | null }
export type Asset = { id: string; name: string; assetType: string; contentType: string; createdAt: string; version: number; downloadUrl: string }
export type ProjectDetail = { id: string; workspaceId: string; name: string; description: string | null; type: string; industry: string | null; website: string | null; targetAudienceSummary: string | null; objectivesSummary: string | null; brandIdentityNotes: string | null; marketingBudget: number | null; preferredPostsPerWeek: number | null; brand: { primaryColor: string | null; secondaryColor: string | null; accentColor: string | null; typography: string | null; personality: string | null; toneOfVoice: string | null; preferredAdStyles: string | null } | null; missingInformation: { field: string; whyItMatters: string }[] }
export type AnalyticsMetric = { id: string; platform: string; metricName: string; metricValue: number; dataSource: string; periodStart: string; periodEnd: string; recordedAt: string; notes: string | null }
export type GenerationStatus = { id: string; status: string; progressPercent: number; error: string | null }
export type VideoModel = { key: string; label: string; tier: string; resolution: string; usdPerSecond: number; durations: number[]; aspectRatios: string[]; summary: string; isDefault: boolean; provider: string; pricingUrl: string }
export type GenerationHistoryEntry = GenerationStatus & { operationType: string; provider: string; model: string; prompt: string; createdAt: string }
export type UsageEntry = { id: string; operationType: string; provider: string; model: string; units: number; estimatedCostUsd: number | null; createdAt: string; projectId: string | null }
export type Campaign = { id: string; name: string; objective: string; kpis: string | null; startsAt: string | null; endsAt: string | null; budget: number | null; createdAt: string }

export const api = {
  me: () => request<User>('/auth/me'),
  login: (email: string, password: string) => request<void>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  register: (email: string, password: string, workspaceName: string) => request<void>('/auth/register', { method: 'POST', body: JSON.stringify({ email, password, workspaceName }) }),
  logout: () => request<void>('/auth/logout', { method: 'POST' }),
  workspaces: () => request<Workspace[]>('/workspaces'),
  createWorkspace: (name: string) => request<{ id: string }>('/workspaces', { method: 'POST', body: JSON.stringify({ name }) }),
  projects: (workspaceId: string) => request<Project[]>(`/workspaces/${workspaceId}/projects`),
  createProject: (workspaceId: string, name: string, type: string, description: string) => request<{ id: string }>(`/workspaces/${workspaceId}/projects`, { method: 'POST', body: JSON.stringify({ name, type, description: description || null }) }),
  project: (projectId: string) => request<ProjectDetail>(`/projects/${projectId}`),
  updateOnboarding: (projectId: string, values: Omit<ProjectDetail, 'id'|'workspaceId'|'name'|'type'|'brand'|'missingInformation'>) => request<void>(`/projects/${projectId}/onboarding`, { method: 'PUT', body: JSON.stringify(values) }),
  updateBrand: (projectId: string, brand: NonNullable<ProjectDetail['brand']>) => request<void>(`/projects/${projectId}/brand`, { method: 'PUT', body: JSON.stringify({ logoStorageKey: null, ...brand }) }),
  strategy: (projectId: string) => request<Strategy | null>(`/projects/${projectId}/strategy`),
  generateStrategy: (projectId: string) => request<{ id: string }>(`/projects/${projectId}/strategy`, { method: 'POST' }),
  approveStrategy: (strategyId: string) => request<void>(`/strategies/${strategyId}/approve`, { method: 'POST' }),
  calendar: (projectId: string, from: string, to: string) => request<CalendarItem[]>(`/projects/${projectId}/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
  planCalendar: (projectId: string, weekStart: string) => request<{ created: number }>(`/projects/${projectId}/calendar/plan`, { method: 'POST', body: JSON.stringify({ weekStart }) }),
  contentPack: (projectId: string, weekStart: string, topics: { title: string; notes: string | null }[]) => request<{ created: number }>(`/projects/${projectId}/content-packs`, { method: 'POST', body: JSON.stringify({ weekStart, topics }) }),
  campaigns: (projectId:string) => request<Campaign[]>(`/projects/${projectId}/campaigns`),
  createCampaign: (projectId:string, name:string, objective:string, kpis:string, budget:number|null) => request<{id:string}>(`/projects/${projectId}/campaigns`, {method:'POST', body:JSON.stringify({name,objective,kpis:kpis||null,budget})}),
  updateCopy: (contentId: string, copy: string) => request<void>(`/content/${contentId}/copy`, { method: 'PUT', body: JSON.stringify({ copy }) }),
  approveContent: (contentId: string) => request<void>(`/content/${contentId}/approve`, { method: 'POST' }),
  rejectContent: (contentId:string, reason:string) => request<void>(`/content/${contentId}/reject`, {method:'POST',body:JSON.stringify({reason})}),
  exportContent: (contentId: string) => request<void>(`/content/${contentId}/export`, { method: 'POST' }),
  analytics: (projectId: string) => request<AnalyticsMetric[]>(`/projects/${projectId}/analytics`),
  recordMetric: (projectId: string, value: Omit<AnalyticsMetric, 'id'|'dataSource'|'recordedAt'>) => request<{id:string}>(`/projects/${projectId}/analytics`, { method: 'POST', body: JSON.stringify({ platform:value.platform, metricName:value.metricName, value:value.metricValue, periodStart:value.periodStart, periodEnd:value.periodEnd, contentItemId:null, notes:value.notes }) }),
  providerKeys: () => request<{ provider: string; lastFour: string }[]>('/providers/keys'),
  saveProviderKey: (provider: string, apiKey: string) => request<void>(`/providers/keys/${provider}`, { method: 'PUT', body: JSON.stringify({ apiKey }) }),
  deleteProviderKey: (provider: string) => request<void>(`/providers/keys/${provider}`, { method: 'DELETE' }),
  assets: (projectId: string) => request<Asset[]>(`/projects/${projectId}/assets`),
  generateImage: (projectId: string, prompt: string, aspectRatio: string, confirmCost: boolean, idempotencyKey: string) => request<{ generationRequestId: string }>(`/projects/${projectId}/assets/images`, { method: 'POST', body: JSON.stringify({ prompt, aspectRatio, confirmCost, idempotencyKey }) }),
  generateMotionVideo: (projectId: string, prompt: string, aspectRatio: string, durationSeconds: number, confirmCost: boolean, idempotencyKey: string, modelKey?: string, contentItemId?: string) => request<{ generationRequestId: string }>(`/projects/${projectId}/assets/motion-videos`, { method: 'POST', body: JSON.stringify({ prompt, aspectRatio, durationSeconds, confirmCost, idempotencyKey, modelKey, contentItemId }) }),
  videoModels: () => request<VideoModel[]>('/video-models'),
  generationStatus: (id: string) => request<GenerationStatus>(`/generation-requests/${id}`),
  generations: (projectId:string) => request<GenerationHistoryEntry[]>(`/projects/${projectId}/generations`),
  usage: () => request<UsageEntry[]>('/usage'),
  spendingLimit: () => request<{softLimitUsd:number|null;hardLimitUsd:number|null}>('/usage/limits'),
  setSpendingLimit: (softLimitUsd:number, hardLimitUsd:number) => request<void>('/usage/limits', { method:'PUT', body:JSON.stringify({softLimitUsd,hardLimitUsd,projectId:null}) }),
}
