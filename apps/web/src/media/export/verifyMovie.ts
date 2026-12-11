/** Inspect only the MP4 header and sample tables, not the media payload. */
export async function verifyMovie(blob: Blob, expected: {
  video: 'h264' | 'vp9' | 'av1'; audio: 'aac' | 'opus' | null;
  width: number; height: number; frames: number; fps: number; durationUs: number;
  sampleRate: number; channels: number;
}): Promise<void> {
  let moov: ArrayBuffer | null = null, ftyp: ArrayBuffer | null = null;
  const mediaRanges: { start: number; end: number }[] = [];
  for (let at = 0; at < blob.size;) {
    const header = new DataView(await blob.slice(at, at + 16).arrayBuffer());
    if (header.byteLength < 8) throw new Error('Incomplete MP4 box header.');
    const name = String.fromCharCode(...new Uint8Array(header.buffer, 4, 4));
    const small = header.getUint32(0);
    const size = small === 1 && header.byteLength >= 16 ? Number(header.getBigUint64(8)) : small || blob.size - at;
    if (!Number.isSafeInteger(size) || size < (small === 1 ? 16 : 8) || at + size > blob.size) throw new Error('Invalid MP4 box length.');
    if (name === 'ftyp' && size < 4096) ftyp = await blob.slice(at, at + size).arrayBuffer();
    if (name === 'mdat' && size > 16) mediaRanges.push({ start: at + (small === 1 ? 16 : 8), end: at + size });
    if (name === 'moov') {
      if (size > 16 * 1024 * 1024) throw new Error('MP4 track table exceeds the local verification limit.');
      moov = await blob.slice(at, at + size).arrayBuffer();
    }
    at += size;
  }
  if (!moov || !mediaRanges.length || !ftyp) throw new Error('The MP4 is not complete.');
  const { createFile, MP4BoxBuffer } = await import('mp4box');
  const parser = createFile(false);
  let checked = false;
  parser.onError = (_name, message) => { throw new Error(`MP4 verification failed: ${message}`); };
  parser.onReady = info => {
    const video = info.videoTracks[0];
    const codecPrefix = { h264: 'avc1', vp9: 'vp09', av1: 'av01' }[expected.video];
    const duration = expected.durationUs / 1_000_000;
    if (!video || info.videoTracks.length !== 1 || !video.codec.startsWith(codecPrefix) ||
        video.video?.width !== expected.width || video.video?.height !== expected.height || video.nb_samples !== expected.frames ||
        !(Math.abs(video.duration / video.timescale - duration) <= 1 / expected.fps + .003)) {
      throw new Error('The finished MP4 does not match the planned video codec, dimensions, frame count or duration.');
    }
    const audio = info.audioTracks[0];
    if (!expected.audio) {
      if (info.audioTracks.length) throw new Error('The video-only file unexpectedly contains an audio track.');
    } else if (info.audioTracks.length !== 1 || !audio || audio.nb_samples <= 0 ||
      !(expected.audio === 'aac' ? audio.codec.toLowerCase().startsWith('mp4a.40') : audio.codec.toLowerCase().startsWith('opus')) ||
      audio.audio?.sample_rate !== expected.sampleRate || audio.audio?.channel_count !== expected.channels ||
      !(Math.abs(audio.duration / audio.timescale - duration) <= .12)) {
      throw new Error('The finished MP4 does not contain the planned audio codec, channels or duration.');
    }
    // Offsets in the sample tables are absolute positions in the original file,
    // even though the parser sees only ftyp and moov. Do not accept a valid
    // index pointing at missing payload (e.g. an incomplete positional write).
    for (const track of info.tracks) {
      const samples = parser.getTrackSamplesInfo(track.id);
      if (!samples || samples.length !== track.nb_samples || samples.some(sample =>
        sample.size <= 0 || !(sample.duration > 0) || !mediaRanges.some(range =>
          sample.offset >= range.start && sample.offset + sample.size <= range.end))) {
        throw new Error('The finished MP4 contains incomplete media samples.');
      }
    }
    checked = true;
  };
  parser.appendBuffer(MP4BoxBuffer.fromArrayBuffer(ftyp, 0));
  parser.appendBuffer(MP4BoxBuffer.fromArrayBuffer(moov, ftyp.byteLength));
  parser.flush();
  if (!checked) throw new Error('The finished MP4 could not be verified.');
}
