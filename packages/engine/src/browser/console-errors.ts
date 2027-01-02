import type { ConsoleEntry } from '@probe/contract';

const MAX_SIGNATURE_LENGTH = 120;

const IGNORED_ERROR_PATTERNS = [
  /^Failed to load resource:/i,
  /^Loading failed for the <(?:script|link|img)/i,
  /^Refused to (?:load|execute|connect|apply)/i,
  /\bERR_BLOCKED_BY_CLIENT\b/i,
  /\bnet::ERR_(?:ABORTED|BLOCKED_BY_CLIENT|FAILED)\b/i,
  /\b(?:chrome|moz|safari)-extension:\/\//i,
  /^ResizeObserver loop (?:limit exceeded|completed with undelivered notifications)/i,
];

/** An actionable runtime or framework console error with a normalized deduplication key. */
export interface ActionableConsoleError {
  key: string;
  message: string;
  isUncaught: boolean;
}

/** True when a console entry is an actionable error worth surfacing beyond network status noise. */
export function isActionableConsoleError(entry: Pick<ConsoleEntry, 'level' | 'message'>) {
  if (entry.level !== 'error') return false;
  const trimmed = entry.message.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('Uncaught ')) return true;
  return !IGNORED_ERROR_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/** Filters and deduplicates actionable console errors within a batch while preserving order. */
export function findActionableConsoleErrors(entries: Pick<ConsoleEntry, 'level' | 'message'>[]) {
  const unique = new Map<string, ActionableConsoleError>();
  for (const entry of entries) {
    if (!isActionableConsoleError(entry)) continue;
    const trimmed = entry.message.trim();
    const key = normalizeConsoleErrorKey(trimmed);
    if (!unique.has(key)) {
      unique.set(key, { key, message: trimmed, isUncaught: trimmed.startsWith('Uncaught ') });
    }
  }
  return [...unique.values()];
}

/** Produces a stable deduplication key by stripping volatile URLs, IDs and numbers. */
export function normalizeConsoleErrorKey(message: string) {
  return message
    .split('\n', 1)[0]!
    .replace(/https?:\/\/\S+/gi, '<url>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f-]{20,}\b/gi, '<uuid>')
    .replace(/\b[0-9a-f]{12,}\b/gi, '<hex>')
    .replace(/\b\d+(?:\.\d+)?\b/g, '<num>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_SIGNATURE_LENGTH);
}
