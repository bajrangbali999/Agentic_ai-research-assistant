import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Globe,
  RotateCcw,
} from 'lucide-react';
import type { ResearchSession } from '../types/research';
import { formatSessionAsText } from '../utils/formatReportText';
import { CitedText } from './CitedText';

interface ResearchResultsViewProps {
  session: ResearchSession;
  onNewSearch: () => void;
}

function isSafeExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export const ResearchResultsView: React.FC<ResearchResultsViewProps> = ({
  session,
  onNewSearch,
}) => {
  const [copied, setCopied] = useState(false);
  const [highlightedSource, setHighlightedSource] = useState<number | null>(null);
  const sourceRefs = useRef<Record<number, HTMLLIElement | null>>({});

  useEffect(() => {
    setCopied(false);
    setHighlightedSource(null);
  }, [session.id]);

  const handleCopyAnswer = async () => {
    const text = formatSessionAsText(session);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback copy method if clipboard API is restricted
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleSelectCitation = (sourceIndex: number) => {
    const el = sourceRefs.current[sourceIndex];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      setHighlightedSource(sourceIndex);
      window.setTimeout(() => {
        setHighlightedSource((curr) => (curr === sourceIndex ? null : curr));
      }, 2200);
    }
  };

  const formattedDate = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(session.createdAt));

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Main Research Synthesis Column */}
      <article className="xl:col-span-7 bg-white border border-slate-200 rounded-lg">
        <header className="px-6 py-5 border-b border-slate-200">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <p className="text-xs text-slate-500 mb-1.5">
                Research Synthesis
                <span className="mx-1.5 text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span className="tabular-nums">{formattedDate}</span>
                <span className="mx-1.5 text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span className="tabular-nums">
                  {session.sources.length} verified{' '}
                  {session.sources.length === 1 ? 'source' : 'sources'}
                </span>
                <span className="mx-1.5 text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span className="tabular-nums">
                  {session.stats.queriesExecuted}{' '}
                  {session.stats.queriesExecuted === 1 ? 'query' : 'queries'}
                </span>
              </p>
              <h1 className="text-xl sm:text-2xl font-semibold text-navy-950 tracking-tight leading-snug text-balance">
                {session.report.title}
              </h1>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopyAnswer}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-navy-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                    <span>Copy Answer</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={onNewSearch}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>New Search</span>
              </button>
            </div>
          </div>

          <p className="mt-3 text-sm text-slate-600">
            <span className="font-medium text-slate-800">Query:</span>{' '}
            {session.query}
          </p>
        </header>

        <div className="px-6 py-6 space-y-7">
          {/* Executive Summary */}
          <section aria-labelledby="exec-summary-heading">
            <h2
              id="exec-summary-heading"
              className="text-sm font-semibold text-navy-900 mb-2"
            >
              Executive Summary
            </h2>
            <p className="text-[15px] leading-7 text-slate-700">
              <CitedText
                text={session.report.executiveSummary}
                maxSourceIndex={session.sources.length}
                onSelectCitation={handleSelectCitation}
              />
            </p>
          </section>

          {/* Thematic Findings Sections */}
          {session.report.sections.map((section, secIdx) => (
            <section
              key={`${secIdx}-${section.heading}`}
              className="pt-6 border-t border-slate-100"
            >
              <h2 className="text-base font-semibold text-navy-900 mb-2">
                {section.heading}
              </h2>
              {section.summary && (
                <p className="text-[15px] leading-7 text-slate-700 mb-3">
                  <CitedText
                    text={section.summary}
                    maxSourceIndex={session.sources.length}
                    onSelectCitation={handleSelectCitation}
                  />
                </p>
              )}
              {section.bullets.length > 0 && (
                <ul className="space-y-2.5 pl-4 list-disc marker:text-blue-600">
                  {section.bullets.map((bullet, bIdx) => (
                    <li
                      key={bIdx}
                      className="text-[15px] leading-relaxed text-slate-700 pl-1"
                    >
                      <CitedText
                        text={bullet}
                        maxSourceIndex={session.sources.length}
                        onSelectCitation={handleSelectCitation}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}

          {/* Key Takeaways */}
          {session.report.keyTakeaways.length > 0 && (
            <section className="pt-6 border-t border-slate-200">
              <h2 className="text-sm font-semibold text-navy-900 mb-3">
                Key Takeaways
              </h2>
              <ul className="space-y-2.5">
                {session.report.keyTakeaways.map((takeaway, idx) => (
                  <li
                    key={idx}
                    className="flex items-start gap-3 text-[15px] leading-relaxed text-slate-800"
                  >
                    <span className="mt-0.5 text-xs font-mono tabular-nums font-medium text-blue-700 shrink-0">
                      0{idx + 1}.
                    </span>
                    <span>
                      <CitedText
                        text={takeaway}
                        maxSourceIndex={session.sources.length}
                        onSelectCitation={handleSelectCitation}
                      />
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Coverage Note */}
          {session.report.limitationsNote && (
            <section className="pt-5 border-t border-slate-100">
              <h3 className="text-xs font-semibold text-slate-700 mb-1">
                Source Coverage Note
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                <CitedText
                  text={session.report.limitationsNote}
                  maxSourceIndex={session.sources.length}
                  onSelectCitation={handleSelectCitation}
                />
              </p>
            </section>
          )}
        </div>
      </article>

      {/* Verified Source Citations Column */}
      <aside
        aria-label="Verified Source Citations"
        className="xl:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-navy-900">
              Source Citations
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {session.sources.length} verified sources retrieved via Tavily
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {session.stats.rawResultsFound} scanned
          </span>
        </div>

        <ol className="divide-y divide-slate-200">
          {session.sources.map((source) => {
            const safeUrl = isSafeExternalUrl(source.url) ? source.url : undefined;
            const isHighlighted = highlightedSource === source.index;

            return (
              <li
                key={source.index}
                ref={(el) => {
                  sourceRefs.current[source.index] = el;
                }}
                className={`p-5 transition-colors duration-200 ${
                  isHighlighted ? 'bg-blue-50/70' : 'bg-white'
                }`}
              >
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 text-xs font-mono font-semibold tabular-nums text-blue-700 shrink-0">
                    [{source.index}]
                  </span>
                  <div className="min-w-0 flex-1">
                    {safeUrl ? (
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="group inline-flex items-start gap-1.5 text-sm font-semibold text-navy-900 hover:text-blue-700 transition-colors leading-snug"
                      >
                        <span>{source.title}</span>
                        <ExternalLink
                          className="w-3.5 h-3.5 mt-0.5 shrink-0 text-slate-400 group-hover:text-blue-600"
                          aria-hidden="true"
                        />
                      </a>
                    ) : (
                      <h3 className="text-sm font-semibold text-navy-900 leading-snug">
                        {source.title}
                      </h3>
                    )}

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                        <Globe className="w-3 h-3 text-slate-400" aria-hidden="true" />
                        {source.websiteName}
                      </span>
                      {source.publishedDate && (
                        <>
                          <span className="text-slate-300" aria-hidden="true">
                            ·
                          </span>
                          <span className="tabular-nums">{source.publishedDate}</span>
                        </>
                      )}
                    </div>

                    {safeUrl && (
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-1 block text-xs font-mono text-blue-700 hover:underline truncate"
                      >
                        {safeUrl}
                      </a>
                    )}

                    <div className="mt-3 pt-2.5 border-t border-slate-100">
                      <p className="text-xs font-medium text-slate-500 mb-1">
                        Relevant Information Used
                      </p>
                      <p className="text-xs text-slate-700 leading-relaxed">
                        {source.relevantInfo}
                      </p>
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </aside>
    </div>
  );
};
