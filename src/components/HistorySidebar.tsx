import React, { useState } from 'react';
import {
  BookOpen,
  History,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { ResearchSession } from '../types/research';

interface HistorySidebarProps {
  history: ResearchSession[];
  activeSessionId: string | null;
  onSelectSession: (session: ResearchSession) => void;
  onDeleteSession: (id: string) => void;
  onClearHistory: () => void;
  onNewSearch: () => void;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
}

export const HistorySidebar: React.FC<HistorySidebarProps> = ({
  history,
  activeSessionId,
  onSelectSession,
  onDeleteSession,
  onClearHistory,
  onNewSearch,
  isOpenMobile,
  onCloseMobile,
}) => {
  const [confirmClear, setConfirmClear] = useState(false);

  const formatShortDate = (iso: string) => {
    try {
      return new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: 'numeric',
      }).format(new Date(iso));
    } catch {
      return '';
    }
  };

  const sidebarBody = (
    <div className="flex flex-col h-full bg-navy-900 text-slate-100 select-none">
      {/* Brand Lockup */}
      <div className="px-5 h-16 flex items-center justify-between border-b border-navy-800 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-md bg-blue-600 flex items-center justify-center shrink-0">
            <BookOpen className="w-4 h-4 text-white" aria-hidden="true" />
          </div>
          <span className="text-sm font-semibold text-white tracking-tight truncate">
            AI Research Assistant
          </span>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 rounded-md text-slate-300 hover:text-white hover:bg-navy-800 cursor-pointer"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* Primary Action */}
      <div className="p-4 border-b border-navy-800 shrink-0">
        <button
          type="button"
          onClick={() => {
            onNewSearch();
            onCloseMobile();
          }}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-white"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          <span>New Search</span>
        </button>
      </div>

      {/* History List */}
      <div className="flex-1 overflow-y-auto px-3 py-4">
        <div className="px-2 mb-2.5 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
            <History className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            <span>Research History</span>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-400">
            {history.length}
          </span>
        </div>

        {history.length === 0 ? (
          <div className="px-2 py-6 text-xs text-slate-400 leading-relaxed">
            Completed research reports are saved locally in your browser so you can revisit them anytime.
          </div>
        ) : (
          <ul className="space-y-1">
            {history.map((item) => {
              const isActive = item.id === activeSessionId;
              return (
                <li key={item.id} className="group relative flex items-center">
                  <button
                    type="button"
                    onClick={() => {
                      onSelectSession(item);
                      onCloseMobile();
                    }}
                    className={`w-full text-left px-3 py-2.5 pr-8 rounded-md transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-navy-800 text-white'
                        : 'text-slate-300 hover:bg-navy-800/60 hover:text-white'
                    }`}
                  >
                    <p className="text-xs font-medium leading-snug line-clamp-2">
                      {item.query}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-400 tabular-nums">
                      {formatShortDate(item.createdAt)}
                      <span className="mx-1.5" aria-hidden="true">
                        ·
                      </span>
                      {item.sources.length}{' '}
                      {item.sources.length === 1 ? 'source' : 'sources'}
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteSession(item.id);
                    }}
                    aria-label={`Remove "${item.query}" from history`}
                    className="absolute right-1.5 top-2.5 p-1 rounded text-slate-400 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-red-300 hover:bg-navy-700 transition-opacity cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Clear History Footer */}
      {history.length > 0 && (
        <div className="p-4 border-t border-navy-800 shrink-0">
          {!confirmClear ? (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-md border border-navy-700 text-xs font-medium text-slate-300 hover:text-white hover:bg-navy-800 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Clear History</span>
            </button>
          ) : (
            <div className="space-y-2">
              <p className="text-xs text-slate-300 text-center">
                Remove all {history.length} saved searches?
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onClearHistory();
                    setConfirmClear(false);
                  }}
                  className="px-3 py-1.5 rounded-md bg-red-600 hover:bg-red-500 text-white text-xs font-medium transition-colors cursor-pointer"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="px-3 py-1.5 rounded-md border border-navy-700 text-slate-300 hover:text-white hover:bg-navy-800 text-xs font-medium transition-colors cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <>
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[272px] shrink-0 border-r border-navy-800 h-screen sticky top-0">
        {sidebarBody}
      </aside>

      {/* Mobile Drawer */}
      {isOpenMobile && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-navy-950/60"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative w-[280px] max-w-[85vw] h-full z-10 shadow-xl">
            {sidebarBody}
          </aside>
        </div>
      )}
    </>
  );
};
