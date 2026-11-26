import type { ResearchSession } from '../types/research';

const STORAGE_KEY = 'ai_research_assistant_history_v1';
const MAX_HISTORY_ITEMS = 30;

export function loadResearchHistory(): ResearchSession[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ResearchSession =>
        Boolean(
          item &&
            typeof item.id === 'string' &&
            typeof item.query === 'string' &&
            item.report &&
            Array.isArray(item.sources)
        )
    );
  } catch {
    return [];
  }
}

export function saveResearchHistory(sessions: ResearchSession[]): void {
  try {
    const trimmed = sessions.slice(0, MAX_HISTORY_ITEMS);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function clearResearchHistoryStorage(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors gracefully
  }
}
