export type AgentStageId =
  | 'understanding'
  | 'planning'
  | 'searching'
  | 'collecting'
  | 'analyzing'
  | 'generating';

export type StageStatus = 'pending' | 'active' | 'completed' | 'error';

export interface AgentStageState {
  id: AgentStageId;
  label: string;
  status: StageStatus;
  detail?: string;
}

export interface ResearchPlan {
  intentSummary: string;
  complexity: 'focused' | 'multi-faceted';
  subQueries: string[];
}

export interface VerifiedSource {
  index: number;
  title: string;
  websiteName: string;
  url: string;
  relevantInfo: string;
  publishedDate?: string;
}

export interface ReportSection {
  heading: string;
  summary: string;
  bullets: string[];
}

export interface ResearchReport {
  title: string;
  executiveSummary: string;
  sections: ReportSection[];
  keyTakeaways: string[];
  limitationsNote?: string;
}

export interface ResearchSession {
  id: string;
  query: string;
  createdAt: string;
  plan: ResearchPlan;
  stats: {
    queriesExecuted: number;
    rawResultsFound: number;
    uniqueSourcesCollected: number;
    sourcesCited: number;
  };
  sources: VerifiedSource[];
  report: ResearchReport;
}

export type ResearchStreamEvent =
  | {
      type: 'stage';
      stage: AgentStageId;
      status: StageStatus;
      detail?: string;
    }
  | {
      type: 'plan';
      plan: ResearchPlan;
    }
  | {
      type: 'search_progress';
      completedQueries: number;
      totalQueries: number;
      currentQuery: string;
      rawHitsSoFar: number;
    }
  | {
      type: 'sources_preview';
      rawCount: number;
      uniqueCount: number;
    }
  | {
      type: 'result';
      session: ResearchSession;
    }
  | {
      type: 'error';
      code: string;
      message: string;
      recoverable: boolean;
    };
