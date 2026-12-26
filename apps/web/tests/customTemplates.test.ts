import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CUSTOM_TEMPLATE_STORAGE_KEY,
  deleteCustomTemplate,
  getCustomTemplate,
  listCustomTemplates,
  saveCustomTemplate,
  type StoredCustomTemplate
} from '../src/core/spec/customTemplates';
import { VIDEO_TEMPLATES } from '../src/core/spec/templates';

/** The node test environment has no localStorage — stub it for persistence checks. */
const stored = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => { stored.set(key, value); },
  removeItem: (key: string) => { stored.delete(key); },
  clear: () => { stored.clear(); }
};

beforeEach(() => { stored.clear(); });
afterEach(() => { stored.clear(); });

const validSpec = VIDEO_TEMPLATES[0]!.spec;

describe('custom template storage', () => {
  it('starts empty when nothing is stored', () => {
    expect(listCustomTemplates()).toEqual([]);
  });

  it('saves a valid spec and lists it', () => {
    const result = saveCustomTemplate({
      name: 'My Ad Cut',
      badge: '16:9 · Ad',
      blurb: 'My reusable ad layout',
      spec: validSpec
    });
    expect(result.ok).toBe(true);
    expect(result.template?.name).toBe('My Ad Cut');
    expect(result.template?.badge).toBe('16:9 · Ad');

    const list = listCustomTemplates();
    expect(list).toHaveLength(1);
    expect(list[0]!.name).toBe('My Ad Cut');
  });

  it('rejects a blank name', () => {
    const result = saveCustomTemplate({ name: '   ', spec: validSpec });
    expect(result.ok).toBe(false);
    expect(result.error).toBeTruthy();
    expect(listCustomTemplates()).toHaveLength(0);
  });

  it('rejects an invalid spec rather than storing it', () => {
    const result = saveCustomTemplate({ name: 'Bad', spec: { scenes: 'not-a-spec' } });
    expect(result.ok).toBe(false);
    expect(result.error).toBeTruthy();
    expect(listCustomTemplates()).toHaveLength(0);
  });

  it('updates an existing template in place when given an id', () => {
    const first = saveCustomTemplate({ name: 'Original', spec: validSpec })!;
    const id = first.template!.id;
    const second = saveCustomTemplate({ id, name: 'Renamed', spec: validSpec });
    expect(second.ok).toBe(true);
    expect(second.template?.id).toBe(id);
    expect(second.template?.name).toBe('Renamed');
    expect(second.template?.createdAt).toBe(first.template!.createdAt);
    expect(listCustomTemplates()).toHaveLength(1);
  });

  it('deletes a stored template', () => {
    const saved = saveCustomTemplate({ name: 'Temp', spec: validSpec })!;
    expect(getCustomTemplate(saved.template!.id)).toBeDefined();
    expect(deleteCustomTemplate(saved.template!.id)).toBe(true);
    expect(getCustomTemplate(saved.template!.id)).toBeUndefined();
    expect(listCustomTemplates()).toHaveLength(0);
  });

  it('returns false when deleting a template that does not exist', () => {
    expect(deleteCustomTemplate('nope')).toBe(false);
  });

  it('persists across reads by writing to the storage key', () => {
    saveCustomTemplate({ name: 'Persisted', spec: validSpec });
    expect(stored.get(CUSTOM_TEMPLATE_STORAGE_KEY)).toBeTruthy();
    // A fresh read (simulating a reload) returns the stored template.
    expect(listCustomTemplates()[0]?.name).toBe('Persisted');
  });

  it('skips corrupt entries when listing', () => {
    stored.set(CUSTOM_TEMPLATE_STORAGE_KEY, JSON.stringify([
      { id: 'good', name: 'Good', badge: 'x', blurb: 'y', spec: validSpec, createdAt: 1, updatedAt: 1 },
      { notATemplate: true }
    ]));
    const list = listCustomTemplates();
    expect(list).toHaveLength(1);
    expect(list[0]?.id).toBe('good');
  });

  it('defaults badge and blurb when omitted', () => {
    const result = saveCustomTemplate({ name: 'Minimal', spec: validSpec });
    expect(result.ok).toBe(true);
    expect(result.template?.badge).toBe('Custom');
    expect(result.template?.blurb).toBeTruthy();
  });

  it('enforces a maximum number of custom templates', () => {
    for (let i = 0; i < 50; i++) {
      saveCustomTemplate({ name: `T${i}`, spec: validSpec });
    }
    expect(listCustomTemplates()).toHaveLength(50);
    const extra = saveCustomTemplate({ name: 'Over', spec: validSpec });
    expect(extra.ok).toBe(false);
    expect(extra.error).toContain('50');
  });

  it('exposes stored templates as reusable VideoTemplate objects', () => {
    const saved = saveCustomTemplate({ name: 'Reusable', spec: validSpec })!;
    const loaded: StoredCustomTemplate = listCustomTemplates()[0]!;
    // The stored template keeps a valid spec that can be applied to a project.
    expect(loaded.spec.scenes.length).toBe(saved.template!.spec.scenes.length);
    expect(typeof loaded.name).toBe('string');
  });
});
