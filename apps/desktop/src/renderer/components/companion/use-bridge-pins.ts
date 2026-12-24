import { useEffect, useState } from 'react';
import type { DroneBridgeInfo, DroneBridgeSettings } from '../../../shared/dronebridge-types';

/** esp_chip_model as ESP-IDF numbers it. */
const CHIP_MODEL: Record<number, string> = { 1: 'ESP32', 2: 'ESP32-S2', 5: 'ESP32-C3', 9: 'ESP32-S3', 13: 'ESP32-C6' };
const POLL_MS = 3000;
/** It answers, waits 2 s and restarts. */
const RESTART_MS = 6000;

export interface PinsWanted { host: string; chip: string; tx: number; rx: number; baud: number }
export type PinsState = { state: 'off' | 'waiting' | 'setting' | 'failed' } | { state: 'done'; tx: number; rx: number };

/** Pins somebody already chose stay. Pins of another chip are never written: they can be the flash's own. */
export function pinsStep(info: Pick<DroneBridgeInfo, 'esp_chip_model' | 'firmware'>, now: Pick<DroneBridgeSettings, 'gpio_tx' | 'gpio_rx'>, want: Pick<PinsWanted, 'chip'>): 'done' | 'set' | 'manual' {
  if (info.firmware) return 'manual';
  if (now.gpio_tx !== now.gpio_rx) return 'done';
  return CHIP_MODEL[info.esp_chip_model] === want.chip ? 'set' : 'manual';
}

/** Gives a DroneBridge without pins the ones of the picked board, as soon as it can be reached. */
export function useBridgePins(want: PinsWanted | null): PinsState {
  const [state, setState] = useState<PinsState>({ state: want ? 'waiting' : 'off' });
  const { host, chip, tx, rx, baud } = want ?? { host: '', chip: '', tx: 0, rx: 0, baud: 0 };
  useEffect(() => {
    if (!host) { setState({ state: 'off' }); return; }
    let alive = true;
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const api = window.electronAPI;
    setState({ state: 'waiting' });
    void (async () => {
      let sent = false;
      while (alive) {
        const info = await api.dronebridgeGetInfo(host).catch(() => null);
        const now = info && await api.dronebridgeGetSettings(host).catch(() => null);
        if (!alive) return;
        if (info && now) {
          const step = pinsStep(info, now, { chip });
          if (step === 'done') { setState({ state: 'done', tx: now.gpio_tx, rx: now.gpio_rx }); return; }
          if (step === 'manual' || sent) { setState({ state: 'failed' }); return; }
          setState({ state: 'setting' });
          const reply = await api.dronebridgeUpdateSettings(host, { gpio_tx: tx, gpio_rx: rx, baud }).catch(() => null);
          if (!alive) return;
          if (reply?.status !== 'success') { setState({ state: 'failed' }); return; }
          sent = true;
          await wait(RESTART_MS);
        } else await wait(POLL_MS);
      }
    })();
    return () => { alive = false; };
  }, [host, chip, tx, rx, baud]);
  return state;
}
