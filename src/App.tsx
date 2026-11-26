import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Loader2,
  Menu,
  RotateCcw,
  Search,
  Square,
} from 'lucide-react';
import { AgentActivityPanel } from './components/AgentActivityPanel';
import { HistorySidebar } from './components/HistorySidebar';
import { ResearchResultsView } from './components/ResearchResultsView';
import type {
  AgentStageId,
  AgentStageState,
  ResearchPlan,
  ResearchSession,
  ResearchStreamEvent,
} from './types/research';
import {
  clearResearchHistoryStorage,
  loadResearchHistory,
  saveResearchHistory,
} from './utils/storage';

const INITIAL_STAGES: AgentStageState[] = [
  { id: 'understanding', label: 'Understanding query', status: 'pending' },
  { id: 'planning', label: 'Planning search', status: 'pending' },
  { id: 'searching', label: 'Searching web', status: 'pending' },
  { id: 'collecting', label: 'Collecting sources', status: 'pending' },
  { id: 'analyzing', label: 'Analyzing information', status: 'pending' },
  { id: 'generating', label: 'Generating final answer', status: 'pending' },
];

const SAMPLE_PROMPTS = [
  'How do solid-state batteries compare to lithium-ion batteries in energy density, safety, and manufacturing readiness?',
  'What are the primary economic drivers and policy responses to global semiconductor supply chain bottlenecks?',
  'How does CRISPR-Cas9 gene editing work, and what are its major clinical applications and ethical considerations?',
];

function createFreshStages(): AgentStageState[] {
  return INITIAL_STAGES.map((stage) => ({ ...stage }));
}

export default function App() {
  const [history, setHistory] = useState<ResearchSession[]>(() => loadResearchHistory());
  const [queryInput, setQueryInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [activeSession, setActiveSession] = useState<ResearchSession | null>(null);
  const [stages, setStages] = useState<AgentStageState[]>(createFreshStages);
  const [plan, setPlan] = useState<ResearchPlan | null>(null);
  const [searchProgress, setSearchProgress] = useState<{
    completedQueries: number;
    totalQueries: number;
    currentQuery: string;
    rawHitsSoFar: number;
  } | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [isActivityCollapsed, setIsActivityCollapsed] = useState(false);
  const [errorState, setErrorState] = useState<{
    message: string;
    recoverable: boolean;
  } | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const abortControllerRef = useRef<AbortController | null>(null);
  const searchInputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    saveResearchHistory(history);
  }, [history]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const updateStage = (
    stageId: AgentStageId,
    status: AgentStageState['status'],
    detail?: string
  ) => {
    setStages((prev) =>
      prev.map((stage) =>
        stage.id === stageId
          ? { ...stage, status, detail: detail ?? stage.detail }
          : stage
      )
    );
  };

  const resetToNewSearch = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsRunning(false);
    setActiveSession(null);
    setActiveQuery('');
    setQueryInput('');
    setStages(createFreshStages());
    setPlan(null);
    setSearchProgress(null);
    setErrorState(null);
    setIsActivityCollapsed(false);
    window.setTimeout(() => searchInputRef.current?.focus(), 50);
  };

  const cancelRunningSearch = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsRunning(false);
    setStages((prev) =>
      prev.map((s) =>
        s.status === 'active'
          ? { ...s, status: 'error', detail: 'Cancelled by user' }
          : s
      )
    );
  };

  const executeResearch = async (rawQuestion: string) => {
    const trimmed = rawQuestion.trim();
    if (trimmed.length < 3) {
      setErrorState({
        message: 'Please enter a research question of at least 3 characters.',
        recoverable: true,
      });
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setQueryInput(trimmed);
    setActiveQuery(trimmed);
    setActiveSession(null);
    setStages(createFreshStages());
    setPlan(null);
    setSearchProgress(null);
    setErrorState(null);
    setIsActivityCollapsed(false);
    setIsRunning(true);

    try {
      const response = await fetch('/api/research', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: trimmed }),
        signal: controller.signal,
      });

      if (!response.ok) {
        let errorMessage = 'The research request could not be processed. Please try again.';
        try {
          const errJson = (await response.json()) as { error?: string };
          if (errJson.error) errorMessage = errJson.error;
        } catch {
          // keep default message
        }
        setErrorState({ message: errorMessage, recoverable: true });
        setIsRunning(false);
        return;
      }

      if (!response.body) {
        setErrorState({
          message: 'Unable to read response stream from the research server.',
          recoverable: true,
        });
        setIsRunning(false);
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let receivedTerminalEvent = false;

      const processLine = (line: string) => {
        if (!line.trim()) return;
        const event = JSON.parse(line) as ResearchStreamEvent;

        if (event.type === 'stage') {
          updateStage(event.stage, event.status, event.detail);
        } else if (event.type === 'plan') {
          setPlan(event.plan);
        } else if (event.type === 'search_progress') {
          setSearchProgress({
            completedQueries: event.completedQueries,
            totalQueries: event.totalQueries,
            currentQuery: event.currentQuery,
            rawHitsSoFar: event.rawHitsSoFar,
          });
        } else if (event.type === 'result') {
          receivedTerminalEvent = true;
          setActiveSession(event.session);
          setHistory((prev) => [
            event.session,
            ...prev.filter((item) => item.id !== event.session.id),
          ]);
          setIsActivityCollapsed(true);
        } else if (event.type === 'error') {
          receivedTerminalEvent = true;
          setErrorState({
            message: event.message,
            recoverable: event.recoverable,
          });
          setStages((prev) =>
            prev.map((s) => (s.status === 'active' ? { ...s, status: 'error' } : s))
          );
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let newlineIndex = buffer.indexOf('\n');
        while (newlineIndex !== -1) {
          const line = buffer.slice(0, newlineIndex);
          buffer = buffer.slice(newlineIndex + 1);
          processLine(line);
          newlineIndex = buffer.indexOf('\n');
        }
      }

      if (buffer.trim()) {
        processLine(buffer);
      }

      if (!receivedTerminalEvent && !controller.signal.aborted) {
        setErrorState({
          message:
            'The research agent stream ended unexpectedly before finishing the report. Please retry your search.',
          recoverable: true,
        });
      }
    } catch (err) {
      if (controller.signal.aborted) {
        return;
      }
      setErrorState({
        message:
          'Unable to connect to the research server. Please check your network connection and try again.',
        recoverable: true,
      });
      setStages((prev) =>
        prev.map((s) => (s.status === 'active' ? { ...s, status: 'error' } : s))
      );
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        setIsRunning(false);
      }
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isRunning) {
      void executeResearch(queryInput);
    }
  };

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!isRunning && queryInput.trim().length >= 3) {
        void executeResearch(queryInput);
      }
    }
  };

  const handleSelectHistory = (session: ResearchSession) => {
    abortControllerRef.current?.abort();
    setIsRunning(false);
    setErrorState(null);
    setActiveQuery(session.query);
    setQueryInput(session.query);
    setActiveSession(session);
    setPlan(session.plan);
    setSearchProgress({
      completedQueries: session.stats.queriesExecuted,
      totalQueries: session.stats.queriesExecuted,
      currentQuery: '',
      rawHitsSoFar: session.stats.rawResultsFound,
    });
    setStages([
      {
        id: 'understanding',
        label: 'Understanding query',
        status: 'completed',
        detail: session.plan.intentSummary,
      },
      {
        id: 'planning',
        label: 'Planning search',
        status: 'completed',
        detail: `Planned ${session.plan.subQueries.length} targeted web search queries`,
      },
      {
        id: 'searching',
        label: 'Searching web',
        status: 'completed',
        detail: `Executed ${session.stats.queriesExecuted} web queries · ${session.stats.rawResultsFound} raw results retrieved`,
      },
      {
        id: 'collecting',
        label: 'Collecting sources',
        status: 'completed',
        detail: `Collected ${session.stats.uniqueSourcesCollected} unique candidate sources`,
      },
      {
        id: 'analyzing',
        label: 'Analyzing information',
        status: 'completed',
        detail: `Verified ${session.sources.length} relevant sources`,
      },
      {
        id: 'generating',
        label: 'Generating final answer',
        status: 'completed',
        detail: `Generated report citing ${session.sources.length} verified sources`,
      },
    ]);
    setIsActivityCollapsed(true);
  };

  const handleDeleteHistoryItem = (id: string) => {
    setHistory((prev) => prev.filter((item) => item.id !== id));
    if (activeSession?.id === id) {
      resetToNewSearch();
    }
  };

  const handleClearHistory = () => {
    setHistory([]);
    clearResearchHistoryStorage();
    if (activeSession) {
      resetToNewSearch();
    }
  };

  const showWorkspaceLanding = !isRunning && !activeSession && !errorState && !activeQuery;

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      <HistorySidebar
        history={history}
        activeSessionId={activeSession?.id ?? null}
        onSelectSession={handleSelectHistory}
        onDeleteSession={handleDeleteHistoryItem}
        onClearHistory={handleClearHistory}
        onNewSearch={resetToNewSearch}
        isOpenMobile={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Workspace Bar */}
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between gap-6 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open research history menu"
              className="lg:hidden p-2 -ml-2 rounded-md text-slate-600 hover:text-navy-900 hover:bg-slate-100 cursor-pointer"
            >
              <Menu className="w-5 h-5" aria-hidden="true" />
            </button>
            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm min-w-0">
              <span className="font-medium text-navy-900 whitespace-nowrap">
                Research Workspace
              </span>
              <span className="text-slate-300" aria-hidden="true">
                /
              </span>
              <span className="text-slate-500 truncate">
                {isRunning
                  ? 'Agent Running'
                  : activeSession
                    ? 'Synthesis Report'
                    : 'New Inquiry'}
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {!showWorkspaceLanding && (
              <button
                type="button"
                onClick={resetToNewSearch}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium text-white bg-navy-900 hover:bg-navy-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>New Search</span>
              </button>
            )}
          </div>
        </header>

        {/* Main Content Viewport */}
        <main className="flex-1 w-full max-w-[1200px] mx-auto px-4 sm:px-8 py-8">
          {showWorkspaceLanding ? (
            <div className="max-w-3xl mx-auto pt-4 sm:pt-8 space-y-10">
              {/* Hero / Search Header */}
              <div className="space-y-3">
                <p className="text-xs font-medium text-blue-700">
                  Agentic AI · Automated Information Search Agent
                </p>
                <h1 className="text-2xl sm:text-4xl font-semibold text-navy-950 tracking-tight leading-tight text-balance">
                  AI Research Assistant
                </h1>
                <p className="text-base text-slate-600 leading-relaxed max-w-2xl">
                  Enter any complex research question. The agent plans targeted web queries,
                  retrieves live multi-source evidence via Tavily, filters duplicate or irrelevant
                  pages, and synthesizes a cited academic summary with Groq.
                </p>
              </div>

              {/* Primary Search Interface */}
              <form
                onSubmit={handleFormSubmit}
                className="bg-white border border-slate-200 rounded-lg p-5 shadow-xs space-y-4"
              >
                <label
                  htmlFor="research-query-input"
                  className="block text-xs font-semibold text-navy-900"
                >
                  Research Question
                </label>
                <textarea
                  id="research-query-input"
                  ref={searchInputRef}
                  value={queryInput}
                  onChange={(e) => setQueryInput(e.target.value)}
                  onKeyDown={handleTextareaKeyDown}
                  rows={3}
                  maxLength={1000}
                  placeholder="Ask a multi-faceted research question (e.g., How do small modular nuclear reactors compare to utility-scale battery storage for grid decarbonization?)"
                  className="w-full resize-none rounded-md border border-slate-200 bg-slate-50/50 px-4 py-3 text-sm text-navy-950 placeholder:text-slate-400 focus:bg-white focus:border-blue-600 focus:outline-none transition-colors"
                />

                <div className="flex flex-wrap items-center justify-between gap-4">
                  <span className="text-xs text-slate-500 font-mono tabular-nums">
                    {queryInput.length}/1000 characters
                    <span className="mx-2 text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    Press Enter to search
                  </span>

                  <button
                    type="submit"
                    disabled={queryInput.trim().length < 3}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-blue-600"
                  >
                    <Search className="w-4 h-4" aria-hidden="true" />
                    <span>Run Research</span>
                  </button>
                </div>
              </form>

              {/* Sample Inquiries */}
              <section aria-labelledby="sample-prompts-heading" className="space-y-3">
                <h2
                  id="sample-prompts-heading"
                  className="text-xs font-semibold text-slate-600"
                >
                  Example Research Questions
                </h2>
                <div className="grid grid-cols-1 gap-2.5">
                  {SAMPLE_PROMPTS.map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      onClick={() => void executeResearch(sample)}
                      className="group text-left bg-white border border-slate-200 hover:border-blue-300 rounded-lg px-4 py-3.5 flex items-center justify-between gap-4 transition-colors cursor-pointer"
                    >
                      <span className="text-sm text-slate-700 group-hover:text-navy-950 leading-snug">
                        {sample}
                      </span>
                      <ArrowRight
                        className="w-4 h-4 text-slate-400 group-hover:text-blue-600 shrink-0 transition-transform group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    </button>
                  ))}
                </div>
              </section>

              {/* Workflow Architecture Overview */}
              <section
                aria-label="Agentic Workflow Architecture"
                className="pt-6 border-t border-slate-200 grid grid-cols-1 md:grid-cols-3 gap-6"
              >
                <div>
                  <p className="text-xs font-mono tabular-nums text-blue-700 mb-1">
                    01. Query Decomposition
                  </p>
                  <h3 className="text-sm font-semibold text-navy-900 mb-1">
                    Understand & Plan
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Breaks broad or multi-part questions into focused sub-queries to cover distinct facets of the topic.
                  </p>
                </div>
                <div>
                  <p className="text-xs font-mono tabular-nums text-blue-700 mb-1">
                    02. Live Information Retrieval
                  </p>
                  <h3 className="text-sm font-semibold text-navy-900 mb-1">
                    Search & Deduplicate
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Queries live web sources via Tavily, removes duplicate URLs and redundant snippets, and filters off-topic hits.
                  </p>
                </div>
                <div>
                  <p className="text-xs font-mono tabular-nums text-blue-700 mb-1">
                    03. Grounded Synthesis
                  </p>
                  <h3 className="text-sm font-semibold text-navy-900 mb-1">
                    Analyze & Cite
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Synthesizes verified findings into structured sections with clickable inline citations mapped to real URLs.
                  </p>
                </div>
              </section>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Compact Active Query Bar */}
              <form
                onSubmit={handleFormSubmit}
                className="bg-white border border-slate-200 rounded-lg p-3 sm:p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
              >
                <div className="relative flex-1 min-w-0">
                  <Search
                    className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={queryInput}
                    onChange={(e) => setQueryInput(e.target.value)}
                    disabled={isRunning}
                    maxLength={1000}
                    aria-label="Research question"
                    placeholder="Enter a research question..."
                    className="w-full pl-9 pr-3 py-2 text-sm text-navy-950 bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:border-blue-600 focus:outline-none disabled:opacity-70"
                  />
                </div>

                {isRunning ? (
                  <button
                    type="button"
                    onClick={cancelRunningSearch}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                    <span>Stop</span>
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={queryInput.trim().length < 3}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <Search className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Run Research</span>
                  </button>
                )}
              </form>

              {/* Agent Activity Tracker */}
              <AgentActivityPanel
                stages={stages}
                plan={plan}
                searchProgress={searchProgress}
                isRunning={isRunning}
                isCollapsed={isActivityCollapsed}
                onToggleCollapse={() => setIsActivityCollapsed((c) => !c)}
              />

              {/* Error State */}
              {errorState && (
                <section
                  role="alert"
                  className="bg-red-50 border border-red-200 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="flex items-start gap-3">
                    <AlertTriangle
                      className="w-5 h-5 text-red-600 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="space-y-1">
                      <h2 className="text-sm font-semibold text-red-900">
                        Research Could Not Be Completed
                      </h2>
                      <p className="text-sm text-red-800 leading-relaxed">
                        {errorState.message}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {errorState.recoverable && (
                      <button
                        type="button"
                        onClick={() => void executeResearch(activeQuery || queryInput)}
                        className="px-3.5 py-2 rounded-md bg-red-700 hover:bg-red-800 text-white text-xs font-medium whitespace-nowrap cursor-pointer"
                      >
                        Retry Search
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={resetToNewSearch}
                      className="px-3.5 py-2 rounded-md border border-red-300 bg-white hover:bg-red-50 text-red-900 text-xs font-medium whitespace-nowrap cursor-pointer"
                    >
                      New Search
                    </button>
                  </div>
                </section>
              )}

              {/* Loading Skeleton while waiting for final synthesis */}
              {isRunning && !activeSession && (
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
                  <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg p-6 space-y-5">
                    <div className="flex items-center gap-2.5 text-sm font-medium text-navy-900">
                      <Loader2 className="w-4 h-4 text-blue-600 animate-spin" aria-hidden="true" />
                      <span>Agent is researching "{activeQuery}"...</span>
                    </div>
                    <div className="space-y-3 animate-pulse">
                      <div className="h-5 bg-slate-100 rounded w-3/4" />
                      <div className="h-4 bg-slate-100 rounded w-full" />
                      <div className="h-4 bg-slate-100 rounded w-5/6" />
                      <div className="pt-4 h-4 bg-slate-100 rounded w-1/3" />
                      <div className="h-4 bg-slate-100 rounded w-full" />
                      <div className="h-4 bg-slate-100 rounded w-11/12" />
                    </div>
                  </div>
                  <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4 animate-pulse">
                    <div className="h-4 bg-slate-100 rounded w-1/2" />
                    <div className="h-20 bg-slate-100 rounded w-full" />
                    <div className="h-20 bg-slate-100 rounded w-full" />
                    <div className="h-20 bg-slate-100 rounded w-full" />
                  </div>
                </div>
              )}

              {/* Results Dashboard */}
              {activeSession && (
                <ResearchResultsView
                  session={activeSession}
                  onNewSearch={resetToNewSearch}
                />
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
