import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { loadProjectJson, ProjectFormatError } from '../../../apps/web/src/core/project/migrate';
import type { Project } from '../../../apps/web/src/core/types';

/**
 * Filesystem adapters for the VidLyrics agent tools.
 *
 * Everything here is deliberately thin: validation, migration and format
 * handling belong to the shared core in `apps/web/src/core`, exactly as the
 * studio uses them. The plugin never invents a second project reader.
 */

export class AgentToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AgentToolError';
  }
}

export function readTextFile(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    throw new AgentToolError(`Could not read ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Read a text file, or stdin contents when path is "-" or omitted by the caller. */
export function readText(pathOrStdin: string, stdin: string): string {
  if (pathOrStdin === '-' || pathOrStdin === '') return stdin;
  return readTextFile(pathOrStdin);
}

export function writeTextFile(path: string, contents: string): string {
  const absolute = resolve(path);
  try {
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, contents, 'utf8');
  } catch (error) {
    throw new AgentToolError(`Could not write ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  return absolute;
}

export function parseJson(text: string, label: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new AgentToolError(`${label} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Load any VidLyrics project JSON (bare project or `.vidlyricsbundle` payload
 * entry) through the studio's migration pipeline, so older files open exactly
 * the way they do in the app.
 */
export function loadProjectFromFile(path: string): { project: Project; report: ReturnType<typeof loadProjectJson>['report'] } {
  const raw = parseJson(readTextFile(path), path);
  try {
    return loadProjectJson(raw);
  } catch (error) {
    if (error instanceof ProjectFormatError) throw new AgentToolError(`${path}: ${error.message}`);
    throw error;
  }
}
