import type { ResearchSession } from '../types/research';

export function formatSessionAsText(session: ResearchSession): string {
  const lines: string[] = [];
  lines.push(session.report.title);
  lines.push(`Research Question: ${session.query}`);
  lines.push('');
  lines.push('Executive Summary');
  lines.push(session.report.executiveSummary);
  lines.push('');

  for (const section of session.report.sections) {
    lines.push(section.heading);
    if (section.summary) {
      lines.push(section.summary);
    }
    for (const bullet of section.bullets) {
      lines.push(`- ${bullet}`);
    }
    lines.push('');
  }

  if (session.report.keyTakeaways.length > 0) {
    lines.push('Key Takeaways');
    for (const takeaway of session.report.keyTakeaways) {
      lines.push(`- ${takeaway}`);
    }
    lines.push('');
  }

  if (session.report.limitationsNote) {
    lines.push(`Note on Coverage: ${session.report.limitationsNote}`);
    lines.push('');
  }

  lines.push('Sources Cited');
  for (const source of session.sources) {
    lines.push(`[${source.index}] ${source.title} (${source.websiteName})`);
    lines.push(`    URL: ${source.url}`);
    lines.push(`    Relevant Information: ${source.relevantInfo}`);
  }

  return lines.join('\n');
}
