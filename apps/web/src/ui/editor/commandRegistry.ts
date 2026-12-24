/**
 * Command registry for the studio command palette (Ctrl/⌘ + K).
 *
 * Commands are plain data: every entry carries a stable id, a group, search
 * keywords and a `run` closure provided by the shell. The palette UI only
 * ranks and renders them. Keeping the registry decoupled from React makes the
 * search ranking — the part users actually feel — unit testable, and lets the
 * same list back future "quick add" menus without duplicating entries.
 */

export type CommandGroup =
  | 'Create'
  | 'Timing'
  | 'Design'
  | 'Preview'
  | 'Export'
  | 'Project'
  | 'View'
  | 'Help';

export interface CommandDef {
  id: string;
  group: CommandGroup;
  title: string;
  /** Longer explanation shown next to the title in the palette. */
  hint?: string;
  /** Extra search terms (synonyms, abbreviations, feature names). */
  keywords?: string[];
  /** Hidden from the palette when it returns false (e.g. mode restrictions). */
  enabled?: () => boolean;
  run: () => void | Promise<void>;
}

/** Ranking weights: prefix hits beat word hits beat loose substring hits. */
const SCORE_EXACT = 100;
const SCORE_PREFIX = 60;
const SCORE_WORD = 30;
const SCORE_SUBSTRING = 10;

function normalise(value: string): string {
  return value.toLowerCase().trim();
}

function scoreField(field: string, query: string): number {
  if (!field) return 0;
  const haystack = normalise(field);
  if (haystack === query) return SCORE_EXACT;
  if (haystack.startsWith(query)) return SCORE_PREFIX;
  // Word-boundary match ("export" inside "Open the export panel").
  const words = haystack.split(/[^\p{L}\p{N}]+/u);
  if (words.some((word) => word === query)) return SCORE_WORD;
  if (words.some((word) => word.startsWith(query))) return SCORE_WORD - 5;
  if (haystack.includes(query)) return SCORE_SUBSTRING;
  return 0;
}

/**
 * Rank commands for a query. An empty query returns the list in registry
 * order (filtered by `enabled`), which is what the palette shows before the
 * user types. Ties keep registry order so the list never jitters.
 */
export function searchCommands(commands: CommandDef[], rawQuery: string): CommandDef[] {
  const available = commands.filter((command) => command.enabled?.() !== false);
  const query = normalise(rawQuery);
  if (!query) return available;
  const scored = available.map((command, index) => {
    const titleScore = scoreField(command.title, query);
    const groupScore = scoreField(command.group, query) * 0.5;
    const keywordScore = Math.max(0, ...(command.keywords ?? []).map((keyword) => scoreField(keyword, query) * 0.8));
    const hintScore = scoreField(command.hint ?? '', query) * 0.3;
    return { command, index, score: Math.max(titleScore, groupScore, keywordScore, hintScore) };
  });
  return scored
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.command);
}

/** Group a ranked list for rendering while preserving rank order. */
export function groupCommands(commands: CommandDef[]): { group: CommandGroup; commands: CommandDef[] }[] {
  const groups: { group: CommandGroup; commands: CommandDef[] }[] = [];
  for (const command of commands) {
    const last = groups[groups.length - 1];
    if (last && last.group === command.group) last.commands.push(command);
    else groups.push({ group: command.group, commands: [command] });
  }
  return groups;
}
