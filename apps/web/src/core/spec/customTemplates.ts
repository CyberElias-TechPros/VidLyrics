import { newId } from '../project/factory';
import { videoSpecSchema, type VideoSpec } from './schema';
import type { VideoTemplate } from './templates';

/**
 * User-defined custom templates.
 *
 * The built-in `VIDEO_TEMPLATES` cover the common content types; this module
 * lets any user define their own reusable preset — "save this spec as a
 * template I can reuse" — so the app adapts to the work each creator actually
 * does. Templates are stored locally (localStorage), never uploaded: the same
 * local-first rule as projects and media.
 *
 * A custom template is exactly a `VideoTemplate` plus a timestamp. The spec is
 * re-validated through the same schema on save, so a corrupt entry can never
 * load into the editor.
 */

export interface StoredCustomTemplate extends VideoTemplate {
  createdAt: number;
  updatedAt: number;
}

const STORAGE_KEY = 'vidlyrics:custom-templates';
const MAX_CUSTOM = 50;

/** Read all stored custom templates, decoding defensively (corrupt entries skipped). */
export function listCustomTemplates(): StoredCustomTemplate[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is StoredCustomTemplate => {
        if (!item || typeof item !== 'object') return false;
        const tpl = item as Partial<StoredCustomTemplate>;
        return typeof tpl.id === 'string' && typeof tpl.name === 'string' && typeof tpl.spec === 'object';
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

/** Validate a spec object before it is stored; returns the parsed spec or null. */
function validateSpec(spec: unknown): VideoSpec | null {
  const result = videoSpecSchema.safeParse(spec);
  return result.success ? result.data : null;
}

export interface SaveCustomTemplateInput {
  name: string;
  badge?: string;
  blurb?: string;
  spec: VideoSpec | unknown;
  /** Reuse an existing id to update in place; otherwise a new id is minted. */
  id?: string;
}

export interface SaveCustomTemplateResult {
  ok: boolean;
  template?: StoredCustomTemplate;
  error?: string;
}

/**
 * Validate and persist a custom template. Rejects invalid specs (the same
 * schema every other spec path uses) and blank names, so only usable
 * presets can be stored.
 */
export function saveCustomTemplate(input: SaveCustomTemplateInput): SaveCustomTemplateResult {
  const name = input.name.trim();
  if (!name) {
    return { ok: false, error: 'Template name is required.' };
  }
  const spec = validateSpec(input.spec);
  if (!spec) {
    return { ok: false, error: 'The spec did not pass validation and cannot be saved as a template.' };
  }

  const existing = input.id ? listCustomTemplates().find((t) => t.id === input.id) : null;
  const now = Date.now();
  const template: StoredCustomTemplate = {
    id: existing?.id ?? newId('tpl'),
    name,
    badge: input.badge?.trim() || (existing?.badge ?? 'Custom'),
    blurb: input.blurb?.trim() || (existing?.blurb ?? 'A template you saved from your own spec.'),
    spec,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now
  };

  const all = listCustomTemplates().filter((t) => t.id !== template.id);
  if (all.length >= MAX_CUSTOM) {
    return { ok: false, error: `You can save up to ${MAX_CUSTOM} custom templates.` };
  }
  all.push(template);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    return { ok: false, error: 'Browser storage is unavailable, so the template could not be saved.' };
  }
  return { ok: true, template };
}

/** Remove a custom template by id. Returns whether anything was removed. */
export function deleteCustomTemplate(id: string): boolean {
  try {
    const remaining = listCustomTemplates().filter((t) => t.id !== id);
    if (remaining.length === listCustomTemplates().length) return false;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(remaining));
    return true;
  } catch {
    return false;
  }
}

/** Fetch a single custom template by id. */
export function getCustomTemplate(id: string): StoredCustomTemplate | undefined {
  return listCustomTemplates().find((t) => t.id === id);
}

/** The storage key, exposed for tests and the support page. */
export const CUSTOM_TEMPLATE_STORAGE_KEY = STORAGE_KEY;
