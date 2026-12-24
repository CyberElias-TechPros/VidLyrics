import { describe, expect, it } from 'vitest';
import { estimateScriptPace } from '../src/core/lyrics/script';
import { usFromSeconds } from '../src/core/time';

describe('estimateScriptPace', () => {
  const script = 'The moon rises over the harbour. The city falls quiet. Dawn finds the boats.';

  it('returns null for empty or whitespace-only scripts', () => {
    expect(estimateScriptPace('')).toBeNull();
    expect(estimateScriptPace('   \n  ')).toBeNull();
  });

  it('counts scenes exactly as the sentence splitter would', () => {
    const estimate = estimateScriptPace(script, { mode: 'sentences', wordsPerMinute: 155 });
    expect(estimate).not.toBeNull();
    expect(estimate!.scenes).toBe(3);
    expect(estimate!.durationUs).toBeGreaterThan(0);
  });

  it('scales duration with pace: slower WPM means a longer cut', () => {
    const fast = estimateScriptPace(script, { mode: 'sentences', wordsPerMinute: 220 })!;
    const slow = estimateScriptPace(script, { mode: 'sentences', wordsPerMinute: 110 })!;
    expect(slow.durationUs).toBeGreaterThan(fast.durationUs);
  });

  it('reports no audio delta when no track is linked', () => {
    const estimate = estimateScriptPace(script, { mode: 'sentences' })!;
    expect(estimate.audioDeltaUs).toBeNull();
  });

  it('reports a positive delta when the script overruns the track', () => {
    const estimate = estimateScriptPace(script, {
      mode: 'sentences',
      wordsPerMinute: 80,
      audioDurationUs: usFromSeconds(1)
    })!;
    expect(estimate.audioDeltaUs).not.toBeNull();
    expect(estimate.audioDeltaUs!).toBeGreaterThan(0);
  });

  it('reports a negative delta when the script fits inside the track', () => {
    const estimate = estimateScriptPace(script, {
      mode: 'sentences',
      wordsPerMinute: 260,
      audioDurationUs: usFromSeconds(600)
    })!;
    expect(estimate.audioDeltaUs!).toBeLessThan(0);
  });

  it('honours line and paragraph split modes', () => {
    const lines = 'One line\nAnother line\nThird line';
    expect(estimateScriptPace(lines, { mode: 'lines' })!.scenes).toBe(3);
    expect(estimateScriptPace(lines, { mode: 'paragraphs' })!.scenes).toBe(1);
  });
});
