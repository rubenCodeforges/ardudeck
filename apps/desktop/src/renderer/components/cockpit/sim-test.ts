import { create } from 'zustand';
import { useArduPilotSitlStore } from '../../stores/ardupilot-sitl-store';
import { useConnectionStore } from '../../stores/connection-store';
import { useCockpitStore } from '../../stores/cockpit-store';
import { dropForward, ensureForward } from '../instrument-displays/display-api';
import type { Cockpit } from './cockpit-model';

const SITL_LINK = { type: 'tcp', host: '127.0.0.1', tcpPort: 5760, protocol: 'mavlink' } as const;
/** Where ArduDeck's bridge takes a simulator's MAVLink; it goes to its cockpits only. */
const BRIDGE_SIM_PORT = 14552;
const TRIES = 15; const TRY_MS = 1500;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isConnected = () => useConnectionStore.getState().connectionState.isConnected;

interface SimTestState { state: 'off' | 'starting' | 'connecting' | 'on' | 'failed'; error: string; /** What this test started, and so has to end. */ own: { sitl: boolean; link: boolean }; /** The bridge that gets the data too; null when none was found. */ bridge?: string | null }
/** The cockpit fed with the connected vehicle over USB, or with the simulator when nothing is connected. */
export const useSimTest = create<SimTestState>(() => ({ state: 'off', error: '', own: { sitl: false, link: false } }));

let run = 0;
export async function startSimTest(): Promise<void> {
  const { state } = useSimTest.getState(); if (state === 'starting' || state === 'connecting' || state === 'on') return;
  const mine = ++run; const over = () => mine !== run; const own = { sitl: false, link: false }; const fail = (error: string) => { if (!over()) { useSimTest.setState({ error }); void endSimTest('failed'); } };
  if (isConnected()) { useSimTest.setState({ state: 'on', error: '', own }); await overBridge(); return; }
  useSimTest.setState({ state: 'starting', error: '', own });
  const sitl = useArduPilotSitlStore;
  try {
    await sitl.getState().checkStatus();
    if (!sitl.getState().isRunning && !sitl.getState().isStarting) {
      await sitl.getState().checkBinary();
      if (!sitl.getState().binaryInfo?.exists && !(await sitl.getState().download())) { fail(sitl.getState().lastError ?? ''); return; }
      if (over()) return;
      if (!(await sitl.getState().start())) { fail(sitl.getState().lastError ?? ''); return; }
      if (over()) { await sitl.getState().stop(); return; }
      own.sitl = true; useSimTest.setState({ own: { ...own } });
    }
    useSimTest.setState({ state: 'connecting' });
    for (let i = 0; i < TRIES && !isConnected(); i++) {
      if (i || own.sitl) await wait(TRY_MS);
      if (over()) return;
      if (!isConnected() && (await useConnectionStore.getState().connect(SITL_LINK))) own.link = true;
    }
    if (over()) { if (own.link && isConnected()) await useConnectionStore.getState().disconnect(); return; }
    if (!isConnected()) { fail(''); return; }
    useSimTest.setState({ state: 'on', own: { ...own } }); await overBridge();
  } catch (e) { fail(e instanceof Error ? e.message : String(e)); }
}
/** With a bridge on board, the data also goes the way it will go in flight. */
async function overBridge(): Promise<void> {
  const mine = run; if (useCockpitStore.getState().kit.source !== 'bridge') return;
  const found = await window.electronAPI.dronebridgeDetect().catch(() => null); if (mine !== run || useSimTest.getState().state !== 'on' || useCockpitStore.getState().kit.source !== 'bridge') return;
  const ip = found && (await ensureForward(found.ip, BRIDGE_SIM_PORT)) ? found.ip : null; useSimTest.setState({ bridge: ip });
}
async function leaveBridge(): Promise<void> { const { bridge } = useSimTest.getState(); useSimTest.setState({ bridge: undefined }); if (bridge) await dropForward(bridge); }
useCockpitStore.subscribe((s, was) => { if (s.kit.source !== was.kit.source && useSimTest.getState().state === 'on') void leaveBridge().then(overBridge); });

async function endSimTest(to: 'off' | 'failed'): Promise<void> {
  const { own } = useSimTest.getState(); useSimTest.setState({ state: to, own: { sitl: false, link: false } }); await leaveBridge();
  if (own.link && isConnected()) await useConnectionStore.getState().disconnect();
  if (own.sitl && useArduPilotSitlStore.getState().isRunning) await useArduPilotSitlStore.getState().stop();
}
/** Ends only what the test itself started. */
export function stopSimTest(): Promise<void> { run++; return endSimTest('off'); }
useConnectionStore.subscribe((s, was) => { if (was.connectionState.isConnected && !s.connectionState.isConnected && useSimTest.getState().state === 'on') void stopSimTest(); });

/** Where the board looks first during the test. One on Wi-Fi or a bridge keeps that, so the way it will fly with is tested too. */
export const testedSource = (kit: Cockpit, testing: boolean): Cockpit => (testing && kit.source === 'fc' ? { ...kit, source: 'usb' } : kit);
