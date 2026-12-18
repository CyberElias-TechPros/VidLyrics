import type { EffectInstance } from '../../types';
import type { SpectrumEnvelope } from '../../audio/spectrum';
import type { BeatGrid } from '../../audio/beats';
import { applyBinding, type ReactiveContext } from '../../audio/reactive';
import { sampleKeyframes } from '../keyframes';
import { BUILTIN_EFFECTS } from './builtin';
import type {
  EffectDefinition,
  EffectParams,
  EffectParamValue,
  ResolvedEffect
} from './types';

export type { ResolvedEffect } from './types';

/**
 * Everything the resolver needs beyond the timestamp: the precomputed audio
 * data, the music-clock position for bindings, and the reduced-motion flag.
 * Omit it and bindings simply do not modulate (static resolution).
 */
export interface EffectResolveContext extends ReactiveContext {
  musicTimeUs: number;
}

/**
 * The effect registry.
 *
 * One catalogue drives four surfaces at once: project/spec validation, the
 * editor's effects panel, parameter defaults/clamping, and the paint loop in
 * `renderFrame`. Adding an effect means registering it here — no renderer
 * changes, no second paint path.
 */

export const EFFECT_DEFINITIONS: readonly EffectDefinition[] = BUILTIN_EFFECTS;

export function getEffectDefinition(effectId: string): EffectDefinition | undefined {
  return EFFECT_DEFINITIONS.find((definition) => definition.id === effectId);
}

export function defaultEffectParams(definition: EffectDefinition): EffectParams {
  const params: EffectParams = {};
  for (const def of definition.params) params[def.key] = def.default;
  return params;
}

/**
 * Coerce one stored value into the parameter's declared type and range.
 * Projects are validated on import, but rendering clamps defensively anyway:
 * a tampered value must degrade to a sane picture, never to a thrown frame.
 */
export function clampEffectParam(
  definition: EffectDefinition,
  key: string,
  value: EffectParamValue
): EffectParamValue {
  const declared = definition.params.find((param) => param.key === key);
  if (!declared) return value;
  if (declared.kind === 'number') {
    const numeric = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(numeric)) return declared.default;
    const min = declared.min ?? Number.NEGATIVE_INFINITY;
    const max = declared.max ?? Number.POSITIVE_INFINITY;
    return Math.min(max, Math.max(min, numeric));
  }
  if (declared.kind === 'boolean') {
    return typeof value === 'boolean' ? value : value === 'true';
  }
  return typeof value === 'string' && value.length > 0 && value.length <= 64
    ? value
    : declared.default;
}

/**
 * Resolve one instance at an exact timestamp: defaults ← stored params ←
 * sampled keyframe tracks ← audio bindings, each clamped to the declared
 * range. Returns null for instances that do not render (unknown registry id,
 * disabled), which callers skip silently — the data itself is preserved in
 * the project.
 */
export function resolveEffectInstance(
  instance: EffectInstance,
  timeUs: number,
  ctx?: EffectResolveContext
): ResolvedEffect | null {
  if (!instance || instance.enabled === false) return null;
  const definition = getEffectDefinition(instance.effectId);
  if (!definition) return null;

  const params = defaultEffectParams(definition);
  const stored = instance.params ?? {};
  for (const [key, value] of Object.entries(stored)) {
    if (!definition.params.some((param) => param.key === key)) continue;
    params[key] = clampEffectParam(definition, key, value);
  }

  for (const track of instance.keyframes ?? []) {
    const declared = definition.params.find((param) => param.key === track.param);
    if (!declared || declared.kind !== 'number') continue;
    const base = typeof params[declared.key] === 'number' ? (params[declared.key] as number) : (declared.default as number);
    params[declared.key] = clampEffectParam(
      definition,
      declared.key,
      sampleKeyframes(track.keys, timeUs, base)
    );
  }

  // Audio bindings last: they modulate the (already keyframed) value. Without
  // a resolve context — or under reduced motion — the base value stands.
  if (ctx && !ctx.reduceMotion) {
    for (const binding of instance.audio ?? []) {
      const declared = definition.params.find((param) => param.key === binding?.param);
      if (!declared || declared.kind !== 'number') continue;
      const base = typeof params[declared.key] === 'number' ? (params[declared.key] as number) : (declared.default as number);
      params[declared.key] = applyBinding(base, binding, ctx, ctx.musicTimeUs, {
        min: declared.min ?? Number.NEGATIVE_INFINITY,
        max: declared.max ?? Number.POSITIVE_INFINITY
      });
    }
  }

  return { id: instance.id, effectId: instance.effectId, params };
}

/** Resolve the whole stack in project order; empty/missing stacks are free. */
export function resolveEffects(
  instances: readonly EffectInstance[] | undefined | null,
  timeUs: number,
  ctx?: EffectResolveContext
): ResolvedEffect[] {
  if (!instances || instances.length === 0) return [];
  const resolved: ResolvedEffect[] = [];
  for (const instance of instances) {
    if (!instance) continue;
    const effect = resolveEffectInstance(instance, timeUs, ctx);
    if (effect) resolved.push(effect);
  }
  return resolved;
}

/**
 * Authoring-time validation for specs: registry membership plus per-parameter
 * ranges, reported as issue messages with the caller's path prefix. Unknown
 * ids are an error in a hand-authored spec (the version gate already refuses
 * specs from a newer app), while project files preserve-and-skip instead.
 */
export function effectInstanceIssues(
  instance: EffectInstance,
  path: string
): string[] {
  const issues: string[] = [];
  const definition = getEffectDefinition(instance.effectId);
  if (!definition) {
    const known = EFFECT_DEFINITIONS.map((item) => item.id).join(', ');
    issues.push(`${path}.effectId: unknown effect "${instance.effectId}". Registered effects: ${known}.`);
    return issues;
  }
  for (const [key, value] of Object.entries(instance.params ?? {})) {
    const declared = definition.params.find((param) => param.key === key);
    if (!declared) {
      issues.push(`${path}.params.${key}: "${definition.label}" has no such parameter.`);
      continue;
    }
    if (declared.kind === 'number') {
      const numeric = typeof value === 'number' ? value : Number(value);
      if (!Number.isFinite(numeric)) {
        issues.push(`${path}.params.${key}: expected a finite number.`);
        continue;
      }
      if ((declared.min !== undefined && numeric < declared.min) ||
          (declared.max !== undefined && numeric > declared.max)) {
        issues.push(`${path}.params.${key}: must be between ${declared.min ?? '-∞'} and ${declared.max ?? '∞'}.`);
      }
    }
  }
  for (const [index, track] of (instance.keyframes ?? []).entries()) {
    const declared = definition.params.find((param) => param.key === track.param);
    if (!declared) {
      issues.push(`${path}.keyframes[${index}].param: "${definition.label}" has no such parameter.`);
      continue;
    }
    if (declared.kind !== 'number') {
      issues.push(`${path}.keyframes[${index}].param: only numeric parameters can be keyframed.`);
      continue;
    }
    let previous = Number.NEGATIVE_INFINITY;
    for (const [keyIndex, key] of track.keys.entries()) {
      if (key.t < previous) {
        issues.push(`${path}.keyframes[${index}].keys[${keyIndex}].t: keyframes must be ordered by time.`);
        break;
      }
      previous = key.t;
    }
  }
  const signals = ['bass', 'mid', 'treble', 'volume', 'beat'];
  for (const [index, binding] of (instance.audio ?? []).entries()) {
    if (!binding || !signals.includes(binding.signal)) {
      issues.push(`${path}.audio[${index}].signal: expected one of ${signals.join(', ')}.`);
      continue;
    }
    const declared = definition.params.find((param) => param.key === binding.param);
    if (!declared || declared.kind !== 'number') {
      issues.push(`${path}.audio[${index}].param: "${definition.label}" has no such numeric parameter.`);
      continue;
    }
    if (!Number.isFinite(binding.gain)) {
      issues.push(`${path}.audio[${index}].gain: expected a finite number.`);
    }
    if (!Number.isFinite(binding.threshold) || binding.threshold < 0 || binding.threshold > 1) {
      issues.push(`${path}.audio[${index}].threshold: must be between 0 and 1.`);
    }
    if (!Number.isFinite(binding.smoothingUs) || binding.smoothingUs < 0 || binding.smoothingUs > 10_000_000) {
      issues.push(`${path}.audio[${index}].smoothingUs: must be between 0 and 10000000.`);
    }
  }
  return issues;
}
