import type { AudioBusMap, AudioCueRole } from '../types';

/** Mute remains authoritative; one or more soloed buses isolate their roles. */
export function isAudioBusAudible(buses: AudioBusMap, role: AudioCueRole): boolean {
  const soloActive = Object.values(buses).some(bus => bus.solo);
  const bus = buses[role];
  return !bus.muted && (!soloActive || bus.solo);
}

/** Combine a track and role-bus gain under the mixer's 0..2 layer-gain limit. */
export function effectiveAudioBusGain(trackGain: number, busGain: number): number {
  if (!Number.isFinite(trackGain) || !Number.isFinite(busGain)) return 0;
  return Math.max(0, Math.min(2, trackGain * busGain));
}
