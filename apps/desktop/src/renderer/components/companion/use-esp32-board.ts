import { useCallback, useEffect, useRef, useState } from 'react';
import { looksLikeEsp32Port } from '../../../shared/esp32-usb';
import { useConnectionStore } from '../../stores/connection-store';
import { samePort, variantForChip } from './template-flash';

export interface BoardPort { path: string; esp: boolean; serial?: string }
export type BoardDetect = { state: 'idle' | 'tool' | 'reading' } | { state: 'found'; chip: string; mac?: string; variant: string | null } | { state: 'none' | 'noTool' | 'vehicle' };

export interface Esp32Board {
  ports: BoardPort[]; port: string; detect: BoardDetect; variant: string; busy: boolean;
  /** A port is chosen and the chip on it, if it answered, is the chosen one. */
  ready: boolean;
  setVariant: (v: string) => void; choosePort: (path: string) => void; readAgain: () => void; freePort: () => void;
}

const PORT_POLL_MS = 2000;

/** Finds the ESP32 plugged into this computer and reads its chip, while `active`. */
export function useEsp32Board(variants: string[], active: boolean, /** A board shown before the dialog opened; with its chip known it is not read again. */ seen?: { port: string; chip?: string }): Esp32Board {
  const vehiclePort = useConnectionStore((s) => (s.connectionState.isConnected ? s.connectionState.portPath : undefined));
  const [ports, setPorts] = useState<BoardPort[]>([]);
  const [port, setPort] = useState('');
  const [variant, setVariant] = useState(variants[0] ?? '');
  const [detect, setDetect] = useState<BoardDetect>({ state: 'idle' });
  const asked = useRef('');
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const read = async (path: string) => {
    asked.current = path;
    const current = () => alive.current && asked.current === path;
    setDetect({ state: 'reading' });
    const found = await window.electronAPI.esp32Detect(path, true).catch(() => null);
    if (!current()) return;
    if (!found) { setDetect({ state: 'none' }); return; }
    const match = variantForChip(variants, found.chip);
    setDetect({ state: 'found', chip: found.chip, mac: found.mac, variant: match });
    if (match) setVariant(match);
  };

  const readChip = useCallback(async (path: string) => {
    asked.current = path;
    if (!path) { setDetect({ state: 'idle' }); return; }
    const current = () => alive.current && asked.current === path;
    if (samePort(path, vehiclePort)) { setDetect({ state: 'vehicle' }); return; }
    if (!(await window.electronAPI.esp32CheckEsptool().catch(() => false))) {
      if (current()) setDetect({ state: 'tool' });
      const got = await window.electronAPI.esp32DownloadEsptool().catch(() => false);
      if (!current()) return;
      if (!got) { setDetect({ state: 'noTool' }); return; }
    }
    if (current()) await read(path);
  }, [variants, vehiclePort]);

  const busy = detect.state === 'reading' || detect.state === 'tool';
  useEffect(() => {
    if (!active) return;
    const poll = async () => {
      const list = await window.electronAPI.listPorts().catch(() => null);
      if (!list || !alive.current) return;
      const next = list.map((p) => ({ path: p.path, esp: looksLikeEsp32Port(p.vendorId, p.productId), serial: p.serialNumber })).sort((a, b) => Number(b.esp) - Number(a.esp));
      setPorts((prev) => (prev.map((p) => p.path).join() === next.map((p) => p.path).join() ? prev : next));
    };
    void poll();
    const id = setInterval(() => void poll(), PORT_POLL_MS);
    return () => clearInterval(id);
  }, [active]);

  useEffect(() => {
    if (!active) return;
    if (port && !ports.some((p) => p.path === port)) {
      if (busy) return;
      asked.current = '';
      setPort('');
      setDetect({ state: 'idle' });
      return;
    }
    if (port) return;
    // Only a port with an ESP32 USB chip is read without asking, never the vehicle's.
    const only = ports.filter((p) => p.esp && !samePort(p.path, vehiclePort));
    const same = seen && only.find((p) => p.path === seen.port); const match = same && seen.chip ? variantForChip(variants, seen.chip) : null;
    if (same) { setPort(same.path); if (match) { asked.current = same.path; setVariant(match); setDetect({ state: 'found', chip: seen.chip!, variant: match }); } else void readChip(same.path); return; }
    if (only.length === 1) { setPort(only[0]!.path); void readChip(only[0]!.path); }
  }, [ports, port, active, busy]);

  const wrongChip = detect.state === 'found' && detect.variant !== variant;
  return {
    ports, port, detect, variant, busy, setVariant,
    ready: !!port && !busy && detect.state !== 'vehicle' && detect.state !== 'noTool' && !wrongChip,
    choosePort: (path) => { setPort(path); void readChip(path); },
    readAgain: () => void readChip(port),
    freePort: () => void window.electronAPI.disconnect().catch(() => undefined).then(() => read(port)),
  };
}
