import React from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Loader2,
  Search,
} from 'lucide-react';
import type { AgentStageState, ResearchPlan } from '../types/research';

interface AgentActivityPanelProps {
  stages: AgentStageState[];
  plan: ResearchPlan | null;
  searchProgress: {
    completedQueries: number;
    totalQueries: number;
    currentQuery: string;
    rawHitsSoFar: number;
  } | null;
  isRunning: boolean;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
}

export const AgentActivityPanel: React.FC<AgentActivityPanelProps> = ({
  stages,
  plan,
  searchProgress,
  isRunning,
  isCollapsed,
  onToggleCollapse,
}) => {
  const completedCount = stages.filter((s) => s.status === 'completed').length;
  const activeStage = stages.find((s) => s.status === 'active');
  const hasError = stages.some((s) => s.status === 'error');

  return (
    <section
      aria-label="Agent Activity"
      className="bg-white border border-slate-200 rounded-lg overflow-hidden"
    >
      <div className="px-5 py-3.5 flex items-center justify-between gap-4 border-b border-slate-200 bg-slate-50/70">
        <div className="min-w-0 flex items-center gap-3">
          <h2 className="text-sm font-semibold text-navy-900 whitespace-nowrap">
            Agent Activity
          </h2>
          <span className="text-slate-300" aria-hidden="true">
            ·
          </span>
          <p className="text-xs text-slate-600 truncate font-mono tabular-nums">
            {isRunning && activeStage
              ? `${activeStage.label} (${completedCount}/${stages.length})`
              : hasError
                ? 'Workflow interrupted'
                : `${completedCount}/${stages.length} stages completed`}
          </p>
        </div>

        <button
          type="button"
          onClick={onToggleCollapse}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-navy-900 rounded-md hover:bg-slate-200/60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <span>{isCollapsed ? 'Show steps' : 'Hide steps'}</span>
          {isCollapsed ? (
            <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
          )}
        </button>
      </div>

      {!isCollapsed && (
        <div className="p-5 space-y-5">
          <ol className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-4">
            {stages.map((stage, idx) => {
              const isActive = stage.status === 'active';
              const isCompleted = stage.status === 'completed';
              const isError = stage.status === 'error';

              return (
                <li key={stage.id} className="flex items-start gap-3 min-w-0">
                  <div className="mt-0.5 shrink-0">
                    {isCompleted && (
                      <CheckCircle2
                        className="w-4 h-4 text-emerald-600"
                        aria-label="Completed"
                      />
                    )}
                    {isActive && (
                      <Loader2
                        className="w-4 h-4 text-blue-600 animate-spin"
                        aria-label="In progress"
                      />
                    )}
                    {isError && (
                      <AlertCircle
                        className="w-4 h-4 text-red-600"
                        aria-label="Error"
                      />
                    )}
                    {stage.status === 'pending' && (
                      <Circle
                        className="w-4 h-4 text-slate-300"
                        aria-label="Pending"
                      />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-mono tabular-nums text-slate-400">
                        0{idx + 1}.
                      </span>
                      <span
                        className={`font-medium truncate ${
                          isActive
                            ? 'text-blue-700'
                            : isCompleted
                              ? 'text-navy-900'
                              : isError
                                ? 'text-red-700'
                                : 'text-slate-500'
                        }`}
                      >
                        {stage.label}
                      </span>
                    </div>
                    {stage.detail && (
                      <p className="mt-1 text-xs text-slate-500 leading-relaxed line-clamp-2">
                        {stage.detail}
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>

          {plan && (
            <div className="pt-4 border-t border-slate-100">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <h3 className="text-xs font-semibold text-navy-900">
                  Planned Search Queries
                </h3>
                {searchProgress && (
                  <span className="text-xs text-slate-500 font-mono tabular-nums">
                    {searchProgress.completedQueries}/{searchProgress.totalQueries} queries
                    {' · '}
                    {searchProgress.rawHitsSoFar} raw hits
                  </span>
                )}
              </div>
              <ul className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {plan.subQueries.map((subQuery, idx) => {
                  const isCurrent =
                    isRunning &&
                    searchProgress &&
                    searchProgress.currentQuery === subQuery &&
                    searchProgress.completedQueries < searchProgress.totalQueries;
                  return (
                    <li
                      key={`${idx}-${subQuery}`}
                      className={`flex items-center gap-2.5 px-3 py-2 rounded-md border text-xs ${
                        isCurrent
                          ? 'border-blue-200 bg-blue-50/60 text-navy-900'
                          : 'border-slate-200 bg-slate-50/60 text-slate-700'
                      }`}
                    >
                      <Search
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isCurrent ? 'text-blue-600' : 'text-slate-400'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{subQuery}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
