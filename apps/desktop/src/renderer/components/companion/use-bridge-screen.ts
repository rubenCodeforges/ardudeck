import { useEffect, useState } from 'react';
import { create } from 'zustand';
import type { DroneBridgeInfo, DroneBridgeSettings } from '../../../shared/dronebridge-types';
import { useConnectionStore } from '../../stores/connection-store';
import { useTelemetryStore } from '../../stores/telemetry-store';

const POLL_MS = 3000;
/** It answers, then restarts. */
const RESTART_MS = 6000;
const FIRMWARE = 'ardudeck-bridge';

/** The bridge whose screen the user has wired; kept here so it survives going to another step. */
export const useWiredScreen = create<{ host: string | null }>(() => ({ host: null }));
export const isArmed = (): boolean => useConnectionStore.getState().connectionState.isConnected && useTelemetryStore.getState().flight.armed;

export function screenStep(info: Pick<DroneBridgeInfo, 'firmware'>, now: { ardudeck?: Pick<NonNullable<DroneBridgeSettings['ardudeck']>, 'screen'> }): 'done' | 'set' | 'other' {
  if (info.firmware !== FIRMWARE || !now.ardudeck) return 'other';
  return now.ardudeck.screen ? 'done' : 'set';
}

export type ScreenState = 'off' | 'waiting' | 'setting' | 'armed' | 'failed' | 'done';
/** Turns the status screen on as soon as the bridge can be reached. Never while armed: the bridge restarts. */
export function useBridgeScreen(host: string | undefined): ScreenState {
  const wanted = useWiredScreen((s) => s.host); const [state, setState] = useState<ScreenState>('off');
  const on = !!host && wanted === host;
  useEffect(() => {
    if (!on || !host) { setState('off'); return; }
    let alive = true; let sent = false; const wait = (ms: number) => new Promise((r) => setTimeout(r, ms)); const api = window.electronAPI;
    setState('waiting');
    void (async () => {
      while (alive) {
        const info = await api.dronebridgeGetInfo(host).catch(() => null); const now = info && await api.dronebridgeGetSettings(host).catch(() => null);
        if (!alive) return;
        if (!info || !now) { if (!sent) setState('waiting'); await wait(POLL_MS); continue; }
        const step = screenStep(info, now);
        if (step === 'done') { setState('done'); return; }
        if (step === 'other' || sent) { setState('failed'); return; }
        if (isArmed()) { setState('armed'); await wait(POLL_MS); continue; }
        setState('setting');
        const reply = await api.dronebridgeUpdateSettings(host, { ardudeck: { screen: true } as NonNullable<DroneBridgeSettings['ardudeck']> }).catch(() => null);
        if (!alive) return;
        if (reply?.status !== 'success') { setState('failed'); return; }
        sent = true; await wait(RESTART_MS);
      }
    })();
    return () => { alive = false; };
  }, [on, host]);
  return state;
}
