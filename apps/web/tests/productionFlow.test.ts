import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { useEditor } from '../src/state/store';
import { createLine, createProject } from '../src/core/project/factory';
import { loadProjectJson } from '../src/core/project/migrate';
import { planShots, applyShots } from '../src/core/director/plan';
import { importLines } from '../src/core/lyrics/importLines';
import { parseLyrics } from '../src/core/lyrics/parse';
import { confirmWord, pendingWords } from '../src/core/timing/review';
import { matchTranscript } from '../src/core/timing/transcriptMatch';
import { voiceoverSourceSignature } from '../src/core/audio/voiceover';
import { reviewSceneBoundaries } from '../src/core/lyrics/sceneBoundaries';
import { repairWordCueBounds } from '../src/core/lyrics/repairCues';
import { compileVideoSpec } from '../src/core/spec/compiler';
import { parseVideoSpecJson } from '../src/core/spec/schema';
import { toEnhancedLrc } from '../src/core/export/subtitles';

describe('timed media production', () => {
  it('adds, edits and removes independent audio cues through undoable commands', () => {
    useEditor.getState().newProject();
    const cue = {
      id: 'cue-flow', assetId: 'aud-flow', fileName: 'bell.wav', role: 'sfx' as const,
      startUs: 2_000_000, durationUs: 1_000_000, sourceInUs: 0, sourceOutUs: 1_000_000,
      gain: 1, fadeInUs: 0, fadeOutUs: 0, loop: false, enabled: true
    };
    useEditor.getState().addAudioCue(cue);
    expect(useEditor.getState().project.audioCues).toEqual([cue]);
    useEditor.getState().updateAudioCue(cue.id, { startUs: 3_000_000, gain: 0.5 });
    expect(useEditor.getState().project.audioCues[0]).toMatchObject({ startUs: 3_000_000, gain: 0.5 });
    useEditor.getState().undo();
    expect(useEditor.getState().project.audioCues[0]).toEqual(cue);
    useEditor.getState().redo();
    expect(useEditor.getState().project.audioCues[0]).toMatchObject({ startUs: 3_000_000, gain: 0.5 });
    useEditor.getState().removeAudioCue(cue.id);
    expect(useEditor.getState().project.audioCues).toEqual([]);
    useEditor.getState().undo();
    expect(useEditor.getState().project.audioCues[0]).toMatchObject({ id: cue.id, assetId: cue.assetId });

    useEditor.getState().updateAudioBus('music', { gain: 0.4, solo: true });
    expect(useEditor.getState().project.audioBuses.music).toMatchObject({ gain: 0.4, solo: true, muted: false });
    useEditor.getState().undo();
    expect(useEditor.getState().project.audioBuses.music).toMatchObject({ gain: 1, solo: false, muted: false });
    useEditor.getState().redo();
    expect(useEditor.getState().project.audioBuses.music).toMatchObject({ gain: 0.4, solo: true });
  });

  it('offers a deletion-specific undo action that cannot undo a newer edit', () => {
    const store = useEditor.getState();
    store.newProject();
    const project = useEditor.getState().project;
    const line = createLine('Undoable shot', { start: 0, end: 1_000_000, source: 'human', scene: { layout: 'caption' } });
    store.replaceProject({ ...project, lyrics: { ...project.lyrics, lines: [line] } });
    useEditor.getState().deleteLines([line.id]);
    const deletionNotice = useEditor.getState().notices.find(notice => notice.undoCommand);
    expect(deletionNotice?.title).toBe('1 scene deleted');
    expect(useEditor.getState().project.lyrics.lines).toHaveLength(0);
    useEditor.getState().undoIfCurrentCommand(deletionNotice!.undoCommand!);
    expect(useEditor.getState().project.lyrics.lines.map(item => item.id)).toEqual([line.id]);

    useEditor.getState().deleteLines([line.id]);
    const staleNotice = useEditor.getState().notices.filter(notice => notice.undoCommand).at(-1)!;
    useEditor.getState().setMeta({ title: 'A newer edit' });
    useEditor.getState().undoIfCurrentCommand(staleNotice.undoCommand!);
    expect(useEditor.getState().project.meta.title).toBe('A newer edit');
    expect(useEditor.getState().project.lyrics.lines).toHaveLength(0);
  });

  it('adds a timed title scene as an undoable storyboard edit', () => {
    const store = useEditor.getState();
    store.newProject();
    const id = store.addScene();
    let line = useEditor.getState().project.lyrics.lines.find(item => item.id === id)!;
    expect(line).toMatchObject({ text: 'New scene', start: 0, end: 3_000_000, scene: { layout: 'title' } });
    expect(useEditor.getState().selectedIds).toEqual([id]);
    expect(line.words.every(word => word.start >= line.start && word.end <= line.end && word.end > word.start)).toBe(true);

    store.addScene();
    line = useEditor.getState().project.lyrics.lines.find(item => item.id === id)!;
    const second = [...useEditor.getState().project.lyrics.lines].sort((a, b) => a.start - b.start)[1]!;
    expect(second.start).toBe(line.end + 200_000);
    useEditor.getState().undo();
    expect(useEditor.getState().project.lyrics.lines).toHaveLength(1);
  });

  it('reviews pauses, requires explicit transitions for overlaps, and catches out-of-scene word cues', () => {
    const first = createLine('First', { start: 0, end: 1_000_000, source: 'human' });
    const overlap = createLine('Overlap', { start: 800_000, end: 2_000_000, source: 'human' });
    const pause = createLine('Pause after overlap', { start: 3_000_000, end: 4_000_000, source: 'human' });
    const transitioned = createLine('Transitioned overlap', {
      start: 3_800_000,
      end: 5_000_000,
      source: 'human',
      scene: { transition: 'wipe' }
    });
    const invalidCue = createLine('Invalid cue', { start: 5_000_000, end: 6_000_000, source: 'human' });
    invalidCue.words = [{ ...invalidCue.words[0]!, start: 5_900_000, end: 6_100_000 }];

    const review = reviewSceneBoundaries([transitioned, invalidCue, pause, overlap, first]);
    expect(review.untransitionedOverlaps.map(pair => pair.after.id)).toEqual([overlap.id]);
    expect(review.transitionedOverlaps.map(pair => pair.after.id)).toEqual([transitioned.id]);
    expect(review.pauses).toEqual([{ before: overlap, after: pause, durationUs: 1_000_000 }]);
    expect(review.invalidSceneTimingLineIds).toEqual([]);
    expect(review.invalidWordCueLineIds).toEqual([invalidCue.id]);
  });

  it('repairs only out-of-scene word cues, preserves valid timings, respects locks, and supports undo', () => {
    const store = useEditor.getState();
    store.newProject();
    const scene = createLine('Keep cue', { start: 0, end: 1_000_000, source: 'human' });
    const validFirst = { ...scene.words[0]!, start: 0, end: 200_000, source: 'human' as const, confidence: 0.95 };
    const invalidLast = { ...scene.words[scene.words.length - 1]!, start: 900_000, end: 1_100_000, source: 'human' as const, confidence: 0.9 };
    scene.words = [validFirst, invalidLast];
    store.commit('Create cue repair fixture', project => ({ ...project, lyrics: { ...project.lyrics, lines: [scene] } }));

    const result = repairWordCueBounds(scene);
    expect(result.repairedCount).toBe(1);
    expect(result.lockedCount).toBe(0);
    expect(result.line.words[0]).toEqual(validFirst);
    expect(result.line.words[1]).toMatchObject({ start: 900_000, end: 1_000_000, source: 'estimate', confidence: 0.3 });
    expect(reviewSceneBoundaries([result.line]).invalidWordCueLineIds).toHaveLength(0);

    store.commit('Repair cue bounds', project => ({
      ...project,
      lyrics: { ...project.lyrics, lines: project.lyrics.lines.map(line => line.id === scene.id ? repairWordCueBounds(line).line : line) }
    }));
    expect(useEditor.getState().project.lyrics.lines[0]?.words[1]?.end).toBe(1_000_000);
    useEditor.getState().undo();
    expect(useEditor.getState().project.lyrics.lines[0]?.words[1]?.end).toBe(1_100_000);

    const lockedLine = { ...scene, words: [validFirst, { ...invalidLast, locked: true }] };
    expect(repairWordCueBounds(lockedLine)).toMatchObject({ line: lockedLine, repairedCount: 0, lockedCount: 1 });
  });

  it('checks the 500ms pause heuristic against a generated story and imported subtitle cues', () => {
    const rawSpec = readFileSync(new URL('../../../examples/the-sin-cycle.spec.json', import.meta.url), 'utf8');
    const parsedSpec = parseVideoSpecJson(rawSpec);
    expect(parsedSpec.ok).toBe(true);
    expect(parsedSpec.spec).toBeDefined();
    const generatedStory = compileVideoSpec(parsedSpec.spec!);
    const storyReview = reviewSceneBoundaries(generatedStory.lyrics.lines);
    expect(storyReview.pauses).toHaveLength(0); // The sample's authored default pause is 300ms.
    expect(storyReview.untransitionedOverlaps).toHaveLength(0);
    expect(storyReview.invalidSceneTimingLineIds).toHaveLength(0);
    expect(storyReview.invalidWordCueLineIds).toHaveLength(0);

    const subtitlesAt = (secondStartMs: number) => importLines(parseLyrics(
      `1\n00:00:00,000 --> 00:00:01,000\nFirst lyric\n\n2\n00:00:0${Math.floor(secondStartMs / 1000)},${String(secondStartMs % 1000).padStart(3, '0')} --> 00:00:02,000\nSecond lyric`,
      'pause-check.srt'
    ), 3_000_000);
    expect(reviewSceneBoundaries(subtitlesAt(1_499)).pauses).toHaveLength(0);
    expect(reviewSceneBoundaries(subtitlesAt(1_500)).pauses.map(pair => pair.durationUs)).toEqual([500_000]);
  });

  it('handles exact adjacency, pause-threshold boundaries, cue endpoints, and malformed timing deterministically', () => {
    const exactBefore = createLine('Exact before', { start: 0, end: 1_000_000, source: 'human' });
    const exactAfter = createLine('Exact after', { start: 1_000_000, end: 2_000_000, source: 'human' });
    const shortPause = createLine('Short pause', { start: 2_499_999, end: 3_000_000, source: 'human' });
    const thresholdPause = createLine('Threshold pause', { start: 3_500_000, end: 4_000_000, source: 'human' });
    const endpointCue = createLine('Cue at bounds', { start: 4_000_000, end: 5_000_000, source: 'human' });
    endpointCue.words = [{ ...endpointCue.words[0]!, start: 4_000_000, end: 5_000_000 }];
    const zeroDuration = createLine('Zero duration', { start: 5_000_000, end: 5_000_000, source: 'human' });
    const nonFiniteScene = createLine('Non finite timing', { start: Number.NaN, end: 7_000_000, source: 'human' });
    const nonFiniteCue = createLine('Non finite cue', { start: 7_000_000, end: 8_000_000, source: 'human' });
    nonFiniteCue.words = [{ ...nonFiniteCue.words[0]!, start: Number.NaN, end: 7_500_000 }];

    const review = reviewSceneBoundaries([
      nonFiniteCue, zeroDuration, thresholdPause, shortPause, exactAfter, endpointCue, nonFiniteScene, exactBefore
    ]);
    expect(review.pauses.map(pair => [pair.before.id, pair.after.id, pair.durationUs])).toEqual([
      [shortPause.id, thresholdPause.id, 500_000]
    ]);
    expect(review.untransitionedOverlaps).toEqual([]);
    expect(review.transitionedOverlaps).toEqual([]);
    expect(review.invalidSceneTimingLineIds).toEqual([zeroDuration.id, nonFiniteScene.id].sort((a, b) => a.localeCompare(b)));
    expect(review.invalidWordCueLineIds).toEqual([nonFiniteCue.id]);
  });

  it('edits a storyboard duration and transition as undoable scene operations', () => {
    const store = useEditor.getState();
    store.newProject();
    const scene = createLine('A timed scene', { start: 2_000_000, end: 4_000_000, source: 'human' });
    store.commit('Create duration fixture', project => ({ ...project, lyrics: { ...project.lyrics, lines: [scene] } }));
    const originalRangeEnd = useEditor.getState().project.export.rangeEndUs;

    store.setLineTime(scene.id, 'end', 7_000_000);
    const lengthened = useEditor.getState().project.lyrics.lines[0]!;
    expect([lengthened.start, lengthened.end]).toEqual([2_000_000, 7_000_000]);
    expect(useEditor.getState().project.export.rangeEndUs).toBeGreaterThanOrEqual(7_000_000);
    expect(lengthened.words.every(word => word.start >= lengthened.start && word.end <= lengthened.end && word.end > word.start)).toBe(true);
    store.setLineScene(scene.id, { transition: 'wipe' });
    expect(useEditor.getState().project.lyrics.lines[0]?.scene?.transition).toBe('wipe');

    useEditor.getState().undo();
    expect(useEditor.getState().project.lyrics.lines[0]?.scene?.transition).not.toBe('wipe');
    useEditor.getState().undo();
    expect(useEditor.getState().project.lyrics.lines[0]?.end).toBe(4_000_000);
    expect(useEditor.getState().project.export.rangeEndUs).toBe(originalRangeEnd);
  });

  it('keeps boundary analysis consistent through duration edits, transitions, undo, and export offset', () => {
    const store = useEditor.getState();
    store.newProject();
    const first = createLine('First frame', { start: 0, end: 1_000_000, source: 'human' });
    const second = createLine('Second frame', { start: 1_000_000, end: 2_000_000, source: 'human' });
    store.commit('Create boundary interaction fixture', project => ({
      ...project,
      lyrics: { ...project.lyrics, source: 'spec', lines: [first, second] },
      export: { ...project.export, rangeEndUs: 2_000_000 }
    }));

    const initial = reviewSceneBoundaries(useEditor.getState().project.lyrics.lines);
    expect(initial.untransitionedOverlaps).toHaveLength(0);
    store.setExport({ globalOffsetUs: 4_000_000 });
    expect(reviewSceneBoundaries(useEditor.getState().project.lyrics.lines)).toEqual(initial);

    store.setLineTime(first.id, 'end', 3_000_000);
    let lines = useEditor.getState().project.lyrics.lines;
    expect(reviewSceneBoundaries(lines).untransitionedOverlaps.map(pair => pair.durationUs)).toEqual([2_000_000]);
    expect(lines[0]?.words.every(word => word.start >= lines[0]!.start && word.end <= lines[0]!.end && word.end > word.start)).toBe(true);
    expect(useEditor.getState().project.export.rangeEndUs).toBe(3_000_000);

    store.setLineScene(second.id, { transition: 'fade' });
    expect(reviewSceneBoundaries(useEditor.getState().project.lyrics.lines).transitionedOverlaps.map(pair => pair.after.id)).toEqual([second.id]);
    useEditor.getState().undo();
    expect(reviewSceneBoundaries(useEditor.getState().project.lyrics.lines).untransitionedOverlaps.map(pair => pair.after.id)).toEqual([second.id]);
    useEditor.getState().undo();
    lines = useEditor.getState().project.lyrics.lines;
    expect(reviewSceneBoundaries(lines).untransitionedOverlaps).toHaveLength(0);
    expect([lines[0]?.start, lines[0]?.end]).toEqual([0, 1_000_000]);
    expect(useEditor.getState().project.export.rangeEndUs).toBe(2_000_000);
    expect(useEditor.getState().project.export.globalOffsetUs).toBe(4_000_000);
  });

  it('creates named scene starters with their visual presets and durations', () => {
    const store = useEditor.getState();
    store.newProject();
    const openingId = store.addScene('establishing');
    const opening = useEditor.getState().project.lyrics.lines.find(line => line.id === openingId)!;
    expect(opening).toMatchObject({ text: 'Establishing shot', start: 0, end: 4_000_000, scene: { layout: 'caption', kicker: 'ESTABLISHING', background: { kind: 'horizon' }, transition: 'fade' } });

    const outroId = useEditor.getState().addScene('outro');
    const outro = useEditor.getState().project.lyrics.lines.find(line => line.id === outroId)!;
    expect(outro).toMatchObject({ text: 'Thanks for watching', start: 4_200_000, end: 8_200_000, scene: { layout: 'title', kicker: 'THE END' } });
    expect(useEditor.getState().project.export.rangeEndUs).toBeGreaterThanOrEqual(8_450_000);
    useEditor.getState().undo();
    expect(useEditor.getState().project.lyrics.lines.map(line => line.id)).toEqual([openingId]);
  });

  it('authors a per-scene background override as an undoable visual edit', () => {
    const store = useEditor.getState();
    store.newProject();
    const scene = createLine('A different location', { start: 0, end: 3_000_000, source: 'human', scene: { layout: 'title' } });
    store.commit('Create background fixture', project => ({ ...project, lyrics: { ...project.lyrics, lines: [scene] } }));

    store.setLineScene(scene.id, { background: { kind: 'horizon', motion: 0.4, scrim: 0.3 }, transition: 'wipe' });
    expect(useEditor.getState().project.lyrics.lines[0]?.scene).toMatchObject({
      background: { kind: 'horizon', motion: 0.4, scrim: 0.3 },
      transition: 'wipe'
    });
    useEditor.getState().undo();
    expect(useEditor.getState().project.lyrics.lines[0]?.scene).toEqual(scene.scene);
  });

  it('duplicates a storyboard scene with its visual data and extends the export range undoably', () => {
    const store = useEditor.getState();
    store.newProject();
    const original = createLine('Reusable shot', {
      start: 1_000_000,
      end: 2_000_000,
      source: 'human',
      scene: { layout: 'title', transition: 'wipe' }
    });
    store.commit('Create duplicate fixture', project => ({ ...project, lyrics: { ...project.lyrics, lines: [original] } }));
    const oldRangeEnd = useEditor.getState().project.export.rangeEndUs;

    store.duplicateLines([original.id]);
    const copy = useEditor.getState().project.lyrics.lines.find(line => line.id !== original.id)!;
    expect(copy).toMatchObject({ text: original.text, start: 2_200_000, end: 3_200_000, scene: original.scene });
    expect(useEditor.getState().selectedIds).toEqual([copy.id]);
    expect(useEditor.getState().project.export.rangeEndUs).toBeGreaterThanOrEqual(copy.end);

    useEditor.getState().undo();
    expect(useEditor.getState().project.lyrics.lines.map(line => line.id)).toEqual([original.id]);
    expect(useEditor.getState().project.export.rangeEndUs).toBe(oldRangeEnd);
  });

  it('reorders storyboard scenes through an undoable project command', () => {
    const store = useEditor.getState();
    store.newProject();
    const first = createLine('First', { start: 0, end: 2_000_000, source: 'human' });
    const second = createLine('Second', { start: 2_000_000, end: 5_000_000, source: 'human' });
    const third = createLine('Third', { start: 5_000_000, end: 6_000_000, source: 'human' });
    store.commit('Create storyboard fixture', project => ({ ...project, lyrics: { ...project.lyrics, lines: [first, second, third] } }));

    store.moveLine(third.id, -1);
    const moved = [...useEditor.getState().project.lyrics.lines].sort((a, b) => a.start - b.start);
    expect(moved.map(line => line.text)).toEqual(['First', 'Third', 'Second']);
    expect(moved.map(line => [line.start, line.end])).toEqual([[0, 2_000_000], [2_000_000, 3_000_000], [3_000_000, 6_000_000]]);

    useEditor.getState().undo();
    const restored = [...useEditor.getState().project.lyrics.lines].sort((a, b) => a.start - b.start);
    expect(restored.map(line => line.text)).toEqual(['First', 'Second', 'Third']);
    expect(restored[1]?.end).toBe(5_000_000);
  });

  it('imports repeated LRC cues/word occurrences without showing timestamps as text', () => {
    const input='[offset:20]\n[00:00.22][00:01.22]<00:00.22>Go <00:00.56>go';
    const lines=importLines(parseLyrics(input,'song.lrc'),2e6);
    expect(lines.map(l=>[l.text,l.start,l.end])).toEqual([['Go go',200000,1200000],['Go go',1200000,2000000]]);
    expect(lines.map(l=>l.words.map(w=>w.start))).toEqual([[200000,540000],[1200000,1540000]]);
    const p=createProject();p.lyrics.lines=lines;
    const again=importLines(parseLyrics(toEnhancedLrc(p,{offsetUs:100000}),'again.lrc'),2e6);
    expect(again.map(l=>[l.text,l.start,l.words[1]?.start])).toEqual([['Go go',300000,640000],['Go go',1300000,1640000]]);
  });
  it('preserves explicit SRT ranges, does not destroy a project on malformed import and supports undo',()=>{
    const store=useEditor.getState();store.newProject();store.setLyricsFromText('Before','user');
    expect(store.setLyricsFromText('1\n00:00:01,123 --> 00:00:01,299\nAfter','file','cues.srt')).toBe(true);
    const after=useEditor.getState().project;
    expect(after.lyrics.lines[0]).toMatchObject({text:'After',start:1123000,end:1299000});
    expect(store.setLyricsFromText('garbage','file','bad.vtt')).toBe(false);
    expect(useEditor.getState().project).toBe(after);store.undo();expect(useEditor.getState().project.lyrics.lines[0]?.text).toBe('Before');
  });
  it('matches repeated phrases monotonically while preserving a human anchor',()=>{
    const lines=['go now','hold','go now'].map(s=>createLine(s));lines[1]={...lines[1]!,source:'human',start:2e6,end:3e6};
    const result=matchTranscript(lines,[{text:'Go now',startUs:0,endUs:1e6},{text:'hold',startUs:2e6,endUs:3e6},{text:'go now',startUs:3.2e6,endUs:5e6}]);
    expect(result.size).toBe(2);expect(result.get(lines[2]!.id)?.start).toBe(3.2e6);
    expect(result.has(lines[1]!.id)).toBe(false);
    expect(matchTranscript(lines,[{text:'go now',startUs:2e6,endUs:4e6}]).size).toBe(0);
  });
  it('reviews one occurrence and enforces neighbouring confirmed boundaries',()=>{
    const [line]=importLines(parseLyrics('Echo echo'),4e6); const second=line!.words[1]!;
    const confirmed=confirmWord(line!,second.id,second.start-1000,second.end);
    expect(confirmed.words[0]!.end).toBe(second.start-1000);
    expect(pendingWords([confirmed]).map(w=>w.word.id)).toEqual([line!.words[0]!.id]);
    expect(()=>confirmWord(confirmed,confirmed.words[0]!.id,line!.start,second.end)).toThrow();
  });
  it('plans repeatably and applies styling without rewriting speech, times, images or locked content',()=>{
    const p=createProject();p.lyrics.lines=[createLine('Same',{locked:true,scene:{narration:'Speak this.',background:{kind:'image',assetId:'pic'}}}),createLine('Same')];
    const before=voiceoverSourceSignature(p.lyrics.lines),shots=planShots(p,null,'afterglow',false);
    expect(shots).toEqual(planShots(p,null,'afterglow',false));const next=applyShots(p,shots);
    expect(voiceoverSourceSignature(next.lyrics.lines)).toBe(before);expect(next.lyrics.lines[0]!.scene?.background?.assetId).toBe('pic');expect(next.lyrics.lines[0]!.words).toBe(p.lyrics.lines[0]!.words);
    expect(loadProjectJson(next).project.lyrics.lines[1]?.scene?.background?.kind).toBe('horizon');
    expect(applyShots(p,[shots[1]!]).lyrics.lines[0]).toBe(p.lyrics.lines[0]);
  });
});

import { focusCentre } from '../src/core/audio/vocalFocus';
it('vocal focus preserves centred tones and attenuates a wide tone without changing sample timing',()=>{
  const tone=Float32Array.from({length:16000},(_,i)=>0.4*Math.sin(i*2*Math.PI*330/16000));
  const centred=focusCentre(tone,new Float32Array(tone.length)),wide=focusCentre(tone,tone);
  expect(centred).toHaveLength(tone.length);expect(Math.max(...centred.map((x,i)=>Math.abs(x-tone[i]!)))).toBeLessThan(.0001);
  expect(Math.max(...wide)).toBeLessThan(.08);
});

it('keeps confirmed occurrences fixed across auto-time reruns and restores estimates on undo',()=>{
  const store=useEditor.getState();store.newProject();store.setLyricsFromText('Same again\nSame again\nSame again','user');
  const before=useEditor.getState().project.lyrics.lines;
  const middle=before[1]!,word=middle.words[0]!;
  const anchor=confirmWord(middle,word.id,word.start,word.end-10000);
  store.commit('Confirm',p=>({...p,lyrics:{...p.lyrics,lines:[before[0]!,anchor,before[2]!]}}));
  store.generateTimings();const edited=useEditor.getState().project.lyrics.lines;
  expect(edited[1]).toBe(anchor);expect(edited[0]!.end).toBeLessThanOrEqual(anchor.start);expect(edited[2]!.start).toBeGreaterThanOrEqual(anchor.end);
  store.undo();expect(useEditor.getState().project.lyrics.lines[0]).toBe(before[0]);
});

import { applyPreset, readPresets, savePreset } from '../src/core/design/savedPresets';
it('round-trips resolved user styles without sharing mutations, title, media or layout size',()=>{
  const a=createProject(),b=createProject();a.design.motion.enter='rise';a.design.typography.weight=800;
  const items=savePreset([],' Golden ',a.design);a.design.typography.weight=400;
  expect(()=>savePreset(items,'GOLDEN',a.design)).toThrow();
  const [item]=readPresets(JSON.stringify({version:1,presets:items})); const applied=applyPreset(b.design,item!);
  expect(applied.typography.weight).toBe(800);expect(applied.motion.enter).toBe('rise');expect(applied.background).toBe(b.design.background);
  expect(()=>readPresets('{"version":99,"presets":[]}')).toThrow();
});

import { suggestEnergyMap } from '../src/core/audio/energyMap';
it('separates dynamic changes without inventing a chorus during silence',()=>{
  const env={frameUs:1e6,frameCount:6,bands:Uint8Array.of(0,0,30,30,100,100),bandMeans:new Float32Array(1),fftSize:1024,sampleRate:48000};
  expect(suggestEnergyMap(env,6e6)).toEqual([{start:0,level:'quiet'},{start:2e6,level:'steady'},{start:4e6,level:'lift'}]);
  expect(suggestEnergyMap({...env,bands:new Uint8Array(6)},6e6)).toEqual([{start:0,level:'quiet'}]);
});
