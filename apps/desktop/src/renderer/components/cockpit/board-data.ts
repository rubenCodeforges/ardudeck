import { useEffect, useState } from 'react';
import type { CockpitHello } from '../../../shared/cockpit-types';
import { useConnectionStore } from '../../stores/connection-store';
import { useFlashGuard } from '../../stores/flash-guard-store';
import { askCockpit, feedCockpit, portsReady, restartCockpit } from './cockpit-api';

/** Where the board gets its data. 'silent': it does not answer. 'none': it runs and hears nobody. Undefined: not asked yet. */
export type BoardData = 'usb' | 'fc' | 'bridge' | 'net' | 'none' | 'silent';
export const dataOf = (hello: CockpitHello | null): BoardData => (hello ? hello.live ?? 'none' : 'silent');
const ASK_MS = 2000; const MISSES = 2; const RESTART_AGAIN_MS = 60_000;

/** Keeps telemetry on USB going to a plugged-in cockpit board and says what it does with it. One that stops answering is started again. */
export function useBoardData(port: string | undefined, paused: boolean): { data?: BoardData; hello: CockpitHello | null; restart: () => void } {
  const [state, setState] = useState<{ port: string; hello: CockpitHello | null; data: BoardData } | null>(null); const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!port || paused || !portsReady()) return;
    let alive = true; let misses = 0; let restartedAt = again ? Date.now() : -Infinity;
    void (async () => {
      if (again) await restartCockpit(port);
      while (alive) {
        if (!useFlashGuard.getState().running && (await feedCockpit(port, true))) {
          const hello = await askCockpit(port, 'open'); if (!alive) return;
          misses = hello ? 0 : misses + 1;
          if (hello || misses >= MISSES) setState({ port, hello, data: dataOf(hello) });
          if (misses >= MISSES && Date.now() - restartedAt > RESTART_AGAIN_MS) { restartedAt = Date.now(); misses = 0; await restartCockpit(port); }
        }
        await new Promise((r) => setTimeout(r, ASK_MS));
      }
    })();
    return () => { alive = false; };
  }, [port, paused, again]);
  const mine = state?.port === port ? state : null;
  return { data: port ? mine?.data : undefined, hello: mine?.hello ?? null, restart: () => setAgain((n) => n + 1) };
}
export const useVehicleHere = (): boolean => useConnectionStore((s) => s.connectionState.isConnected);
