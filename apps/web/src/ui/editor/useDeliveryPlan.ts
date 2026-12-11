import { useEffect, useMemo, useState } from 'react';
import { planVideoFrames } from '../../core/export/frames';
import type { ExportSettings, Project } from '../../core/types';
import { probeDelivery, type DeliveryPlan } from '../../media/export/delivery';

type DeliveryResult = { plan: DeliveryPlan | null; error: string | null };

export function useDeliveryPlan(project: Project, settings: ExportSettings, enabled: boolean, proofFrame?: number) {
  const frames = useMemo(() => planVideoFrames(settings, proofFrame), [settings, proofFrame]);
  const key = useMemo(() => ({ project, settings, frames, enabled }), [project, settings, frames, enabled]);
  const [resolved, setResolved] = useState<{ key: typeof key; result: DeliveryResult } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const timer = setTimeout(() => {
      void probeDelivery(project, settings, frames).then(plan => {
        if (alive) setResolved({ key, result: { plan, error: null } });
      }, error => {
        if (alive) setResolved({ key, result: { plan: null, error: error instanceof Error ? error.message : String(error) } });
      });
    }, 70);
    return () => { alive = false; clearTimeout(timer); };
  }, [key, project, settings, frames, enabled]);
  return { frames, delivery: enabled && resolved?.key === key ? resolved.result : null };
}
