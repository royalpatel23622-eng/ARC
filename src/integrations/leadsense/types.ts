export interface LeadSenseHealthStatus {
  configured: boolean;
  reachable: boolean;
  baseUrl: string;
  statusNote: string;
  endpoints: {
    health: string;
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
