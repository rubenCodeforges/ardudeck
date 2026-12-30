import { useInstrumentDisplayStore } from '../../stores/instrument-display-store';
import { displayLinkReady, ensureForward, hello } from './display-api';

const RETRY_MS = 15000;

/**
 * The telemetry forward stops with ArduDeck, so a display that is only on Wi-Fi would stay without data after a restart
 * although it answers. Each one gets it back once it is reachable; after that a forward the user stops stays off.
 */
export function startWifiFeeds(): () => void {
  let alive = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const served = new Set<string>();
  const round = async () => {
    for (const d of displayLinkReady() ? useInstrumentDisplayStore.getState().displays : []) {
      if (!d.ip || d.port || d.pending || d.config.off.includes('net') || served.has(d.id)) continue;
      const reply = await hello({ ip: d.ip });
      if (!alive) return;
      if (reply?.mac?.toLowerCase() !== d.id.toLowerCase()) continue;
      if (await ensureForward(reply.ip ?? d.ip)) served.add(d.id);
      if (!alive) return;
    }
    timer = setTimeout(() => void round(), RETRY_MS);
  };
  void round();
  return () => { alive = false; clearTimeout(timer); };
}
