export type LeadSenseConnectionState =
  | 'connected'
  | 'unconfigured'
  | 'unavailable'
  | 'degraded';

export interface LeadSenseHealthStatus {
  state: LeadSenseConnectionState;
  configured: boolean;
  reachable: boolean;
  baseUrl: string;
  statusNote: string;
  checkedAt: string;
  endpoints: {
    health: string;
    arcSummary?: string;
    opportunities: string;
    salesClients: string;
    salesActivities: string;
    salesReminders: string;
    prospects: string;
    websiteIntelligence: string;
    tasks: string;
  };
}

export interface LeadSenseProspectSummary {
  id: string;
  businessName: string;
  website: string;
  category: string;
  location: string;
  stage: string;
  email?: string;
  phone?: string;
}

export interface LeadSensePipelineSnapshot {
  state: LeadSenseConnectionState;
  health: LeadSenseHealthStatus;
  prospects: LeadSenseProspectSummary[] | null;
  prospectsCount: number | null;
  prospectsError: string | null;
  stageDistribution: Record<string, number> | null;
  clientsCount: number | null;
  clientsError: string | null;
  remindersCount: number | null;
  remindersError: string | null;
  openOpportunities?: number | null;
  dueFollowUps?: number | null;
  pendingTasks?: number | null;
  pipelineValueTotal?: number | null;
  wonRevenueTotal?: number | null;
  recentActivities7d?: number | null;
  activityByKind7d?: Record<string, number> | null;
  conversionRatePercent?: number | null;
  readOnlyAggregate?: boolean;
  cached?: boolean;
  stale?: boolean;
  cachedAt?: string;
  lastError?: string | null;
  checkedAt: string;
}

export interface LeadSenseWebsiteAuditResult {
  targetUrl: string;
  pagesScanned: number;
  siteOpportunityScore: number;
  findings: Array<{
    id: string;
    status: string;
    severity: string;
    summary: string;
    sourceUrl: string;
  }>;
  opportunities: Array<{
    id: string;
    label: string;
    service: string;
    score: number;
    tier: string;
    confirmedProblem: string;
  }>;
  notice: string;
}
