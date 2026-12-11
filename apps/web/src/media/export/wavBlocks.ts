/** PCM16 WAV fallback in bounded chunks; never allocate a second whole-cut float mix. */
export async function encodeWavBlocks(reader: { frames: number; read: (count: number) => Float32Array }, rate: number, channels: number, signal?: AbortSignal): Promise<Blob> {
  const bytes = reader.frames * channels * 2;
  if (bytes > 128 * 1024 * 1024) throw new RangeError('The separate WAV exceeds the 128 MiB memory limit. Render a shorter range.');
  const header = new Uint8Array(44);
  const view = new DataView(header.buffer);
  for (const [text, offset] of [['RIFF', 0], ['WAVEfmt ', 8], ['data', 36]] as const) {
    for (let n = 0; n < text.length; n++) header[offset + n] = text.charCodeAt(n);
  }
  view.setUint32(4, 36 + bytes, true); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, channels, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * channels * 2, true);
  view.setUint16(32, channels * 2, true); view.setUint16(34, 16, true); view.setUint32(40, bytes, true);
  const parts: BlobPart[] = [header];
  for (let start = 0; start < reader.frames; start += 8192) {
    signal?.throwIfAborted();
    const samples = reader.read(Math.min(8192, reader.frames - start));
    const pcm = new DataView(new ArrayBuffer(samples.length * 2));
    for (let i = 0; i < samples.length; i++) {
      const value = Math.max(-1, Math.min(1, samples[i]!));
      pcm.setInt16(i * 2, value * (value < 0 ? 0x8000 : 0x7fff), true);
    }
    parts.push(pcm.buffer);
    if (start % 65536 === 0) await new Promise(resolve => setTimeout(resolve, 0));
  }
  signal?.throwIfAborted();
  return new Blob(parts, { type: 'audio/wav' });
}
