import { create } from 'zustand';
import { t } from '../../shared/i18n/index.js';
import { getVehicleClass } from '../../shared/telemetry-types';
import { selectActiveVehicle } from '../hooks/useFleet';
import { startKeyboardSticks, stopKeyboardSticks } from '../input/keyboard-sticks';
import { connectToSitl } from '../lib/connect-sitl';
import { isSimVehicle } from '../lib/sim-vehicles';
import { useActiveVehicleStore } from './active-vehicle-store';
import { useArduPilotSitlStore } from './ardupilot-sitl-store';
import { useFleetTelemetryStore } from './fleet-telemetry-store';
import { formationConfigOf, useFormationStore, type FleetFormationConfig } from './formation-store';
import { usePseudoTxStore } from './pseudo-tx-store';
import { useSwarmSitlStore } from './swarm-sitl-store';

/** What each kind of vehicle does for "take off", "fly by hand", "hold still" and "land", as ArduPilot mode numbers. */
interface Manners { takeOff: 'guided' | 'mode' | null; takeOffMode: number; fly: number; hold: number; land: number }
const MANNERS: Record<string, Manners> = {
  copter: { takeOff: 'guided', takeOffMode: 4, fly: 5, hold: 4, land: 9 },
  // TAKEOFF, then FBWB: the middle of the throttle stick keeps height, as on a copter.
  plane: { takeOff: 'mode', takeOffMode: 13, fly: 6, hold: 12, land: 11 },
  vtol: { takeOff: 'guided', takeOffMode: 15, fly: 19, hold: 15, land: 20 },
  rover: { takeOff: null, takeOffMode: 0, fly: 0, hold: 4, land: 4 },
  sub: { takeOff: null, takeOffMode: 2, fly: 2, hold: 2, land: 9 },
};

export const TAKE_OFF_M = 10;
const AIRBORNE_M = 2;
/** High enough to take the sticks without sinking back onto the ground. */
const UP_M = TAKE_OFF_M * 0.8;
const LINK_WAIT_MS = 60_000;
/** A fresh simulator needs its position first, and refuses to arm until then. */
const ARM_WAIT_MS = 90_000;
const CLIMB_WAIT_MS = 60_000;
const LANDING_WAIT_MS = 8_000;
const FOLLOW_DEFAULTS: FleetFormationConfig = { shape: 'vee', spacing: 10, altStep: 2 };

export type PilotInput = 'keys' | 'controller';
/** `sticks`: up and waiting for the controller's sticks to be where they do no harm. */
export type PilotStep = 'idle' | 'connecting' | 'arming' | 'climbing' | 'sticks' | 'flying';

interface SimPilotStore {
  input: PilotInput;
  step: PilotStep;
  /** The vehicle being flown, or about to be. */
  flying: string | null;
  /** Vehicles told to take off that are not up yet. */
  lifting: string[];
  busy: boolean;
  error: string | null;

  setInput: (input: PilotInput) => void;
  /** Start and connect; with `thenFly` also take off and hand over the sticks. */
  startSingle: (thenFly: boolean) => Promise<void>;
  startSwarm: () => Promise<void>;
  stopAll: () => Promise<void>;
  /** Take off if needed, then hand the sticks of this vehicle to the pilot. */
  fly: (key: string) => Promise<void>;
  /** The controller passed its handover check and has the vehicle. */
  controllerTook: () => Promise<void>;
  /** A flight key was pressed while ArduDeck waited for the controller's sticks. */
  keysTook: () => Promise<void>;
  letGo: () => Promise<void>;
  takeOff: (keys: string[]) => Promise<void>;
  land: (keys: string[]) => Promise<void>;
  follow: (leaderKey: string, patch?: Partial<FleetFormationConfig>) => Promise<void>;
  stopFollow: () => Promise<void>;
  /** The whole swarm follows the drone flown in the Trainer. */
  followTrainer: (shape: string, spacing: number) => Promise<void>;
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function until(met: () => boolean, ms: number, wanted: () => boolean): Promise<boolean> {
  const end = Date.now() + ms;
  while (!met()) {
    if (Date.now() > end || !wanted()) return false;
    await wait(150);
  }
  return true;
}

const telemetryOf = (key: string) => useFleetTelemetryStore.getState().byVehicle[key];
const armed = (key: string): boolean => telemetryOf(key)?.flight?.armed ?? false;
const height = (key: string): number => telemetryOf(key)?.position?.relativeAlt ?? 0;
const airborne = (key: string): boolean => armed(key) && height(key) > AIRBORNE_M;

function classOf(key: string): string {
  const mavType = useActiveVehicleStore.getState().knownVehicles[key]?.mavType;
  return getVehicleClass(mavType, { sitlFrame: useArduPilotSitlStore.getState().model }) ?? 'copter';
}
const manners = (key: string): Manners => MANNERS[classOf(key)] ?? MANNERS['copter']!;

/** Following works on height, so it needs vehicles that fly. */
export const canFollowClass = (key: string): boolean => manners(key).takeOff !== null;

/** Nothing in here may ever reach a real vehicle. */
const simOnly = (keys: string[]): string[] => keys.filter(isSimVehicle);
const allSims = (): string[] => simOnly(Object.keys(useActiveVehicleStore.getState().knownVehicles));

const command = (key: string, cmd: Parameters<typeof window.electronAPI.vehicleCommand>[1]): Promise<boolean> =>
  isSimVehicle(key) ? window.electronAPI.vehicleCommand(key, cmd) : Promise.resolve(false);
const setMode = (key: string, customMode: number): Promise<boolean> => command(key, { kind: 'setmode', customMode });

/** Sticks go to whichever vehicle is selected, so they are tied to the one they were taken for. */
let stickTarget: string | null = null;
const selected = (key: string): boolean => useActiveVehicleStore.getState().activeVehicleKey === key;

/** Arm and lift one vehicle, asking again while the simulator is still finding its position. */
async function lift(key: string, wanted: () => boolean): Promise<boolean> {
  const m = manners(key);
  // Still landing: ArduPilot takes off from the ground only, so it finishes that first.
  if (m.takeOff === 'guided' && armed(key) && !airborne(key)) {
    await setMode(key, m.land);
    // Pushed sideways on the ground it leans on its motors and never notices that it has landed.
    if (!(await until(() => !armed(key), LANDING_WAIT_MS, wanted)) && wanted() && !airborne(key)) {
      await command(key, { kind: 'disarm', force: true });
      await until(() => !armed(key), 3000, wanted);
    }
  }
  const end = Date.now() + ARM_WAIT_MS;
  while (!armed(key)) {
    if (Date.now() > end || !wanted() || !isSimVehicle(key)) return false;
    await setMode(key, m.takeOff === 'mode' ? m.hold : m.takeOffMode);
    await wait(300);
    if (m.takeOff === 'mode') await setMode(key, m.takeOffMode);
    await command(key, { kind: 'arm' });
    await until(() => armed(key), 2000, wanted);
  }
  if (!m.takeOff || airborne(key)) return true;
  if (!wanted() || !isSimVehicle(key)) return false;
  if (m.takeOff === 'guided') {
    await setMode(key, m.takeOffMode);
    await wait(300);
    await command(key, { kind: 'takeoff', altitude: TAKE_OFF_M });
  }
  return true;
}

function followedBy(): { leaderKey: string; memberKeys: string[] } | null {
  const found = Object.entries(useActiveVehicleStore.getState().formations).find(([leader, members]) => members.length > 1 && isSimVehicle(leader));
  return found ? { leaderKey: found[0], memberKeys: found[1] } : null;
}

const sysidOf = (key: string): number | undefined => useActiveVehicleStore.getState().knownVehicles[key]?.sysid;

async function submit(leaderKey: string, kind: string, vehicleSysids: number[], payload: unknown): Promise<void> {
  const link = useActiveVehicleStore.getState().knownVehicles[leaderKey]?.transportId;
  if (link) await window.electronAPI.submitIntent(link, { kind, vehicleSysids, payload });
}

function takeKeys(key: string): string | null {
  if (!selected(key) || !isSimVehicle(key)) return t('sitl:deck.otherSelected');
  stickTarget = key;
  usePseudoTxStore.setState({ ownRadio: true });
  startKeyboardSticks();
  const tx = usePseudoTxStore.getState();
  tx.enable();
  // Control is refused until a frame has shown there are sticks at all.
  tx.poll();
  const r = tx.enableVehicleControl();
  if (r.ok) return null;
  stickTarget = null;
  stopKeyboardSticks();
  tx.setVirtualAxes(null);
  tx.disable();
  return r.reason ?? t('common:unknownError');
}

function dropSticks(): void {
  stickTarget = null;
  stopKeyboardSticks();
  const tx = usePseudoTxStore.getState();
  tx.disableVehicleControl(undefined, true);
  if (tx.virtualAxes) tx.setVirtualAxes(null);
  tx.disable();
}

export const useSimPilotStore = create<SimPilotStore>((set, get) => {
  /** Still the same flight: the pilot has not stopped, switched or ended the simulator meanwhile. */
  const stillFor = (key: string) => () => get().flying === key && isSimVehicle(key);
  const fail = (error: string): void => set({ step: 'idle', flying: null, error });

  const handOver = async (key: string): Promise<void> => {
    // The sticks reach the vehicle first, in the middle, so the new mode never sees an idle throttle.
    await wait(600);
    if (stillFor(key)()) await setMode(key, manners(key).fly);
  };

  return {
    input: 'keys',
    step: 'idle',
    flying: null,
    lifting: [],
    busy: false,
    error: null,

    setInput: (input) => { if (get().flying === null) set({ input }); },

    startSingle: async (thenFly) => {
      if (get().busy) return;
      set({ busy: true, error: null, step: 'connecting' });
      const sitl = useArduPilotSitlStore.getState;
      try {
        await sitl().checkBinary();
        if (!sitl().binaryInfo?.exists && !(await sitl().download())) return set({ step: 'idle' });
        if (!(await sitl().start())) return set({ step: 'idle' });
        const linked = await connectToSitl(() => sitl().isRunning);
        const found = linked && await until(() => allSims().length > 0, LINK_WAIT_MS, () => sitl().isRunning);
        const key = found ? allSims()[0] : undefined;
        if (!key) return set({ step: 'idle', error: sitl().isRunning ? t('sitl:deck.noLink') : null });
        set({ busy: false, step: 'idle' });
        if (thenFly) await get().fly(key);
      } finally {
        set({ busy: false });
      }
    },

    startSwarm: async () => {
      if (get().busy) return;
      set({ busy: true, error: null });
      const sitl = useArduPilotSitlStore.getState;
      try {
        await sitl().checkBinary();
        if (!sitl().binaryInfo?.exists && !(await sitl().download())) return;
        await useSwarmSitlStore.getState().start();
      } finally {
        set({ busy: false });
      }
    },

    stopAll: async () => {
      const had = get().flying !== null;
      set({ step: 'idle', flying: null, lifting: [], error: null });
      if (had) dropSticks();
      const group = followedBy();
      if (group) await get().stopFollow();
      if (useSwarmSitlStore.getState().isRunning) await useSwarmSitlStore.getState().stop();
      if (useArduPilotSitlStore.getState().isRunning) await useArduPilotSitlStore.getState().stop();
    },

    fly: async (key) => {
      if (!isSimVehicle(key) || get().flying === key) return;
      if (get().flying) await get().letGo();
      // Sticks taken elsewhere may be flying another vehicle; only the pilot ends that.
      if (usePseudoTxStore.getState().vehicleControl) return set({ error: t('sitl:deck.sticksBusy') });
      const vehicle = useActiveVehicleStore.getState().knownVehicles[key]!;
      const mine = stillFor(key);
      set({ flying: key, step: 'arming', error: null });
      selectActiveVehicle(key, vehicle.transportId);

      const group = followedBy();
      if (group && group.leaderKey !== key) await get().follow(key);

      const lifts = manners(key).takeOff !== null;
      if (!armed(key) || (lifts && !airborne(key))) {
        if (!(await lift(key, mine))) { if (mine()) fail(t('sitl:deck.noArm')); return; }
        if (lifts) {
          set({ step: 'climbing' });
          if (!(await until(() => height(key) > UP_M, CLIMB_WAIT_MS, mine))) { if (mine()) fail(t('sitl:deck.noClimb')); return; }
        }
      }
      if (!mine()) return;
      if (get().input === 'controller') return set({ step: 'sticks' });
      const refused = takeKeys(key);
      if (refused) return fail(refused);
      set({ step: 'flying' });
      await handOver(key);
    },

    controllerTook: async () => {
      const key = get().flying;
      if (!key || get().step !== 'sticks') return;
      if (!selected(key) || !isSimVehicle(key)) { dropSticks(); return fail(t('sitl:deck.otherSelected')); }
      stickTarget = key;
      set({ step: 'flying' });
      await handOver(key);
    },

    keysTook: async () => {
      const key = get().flying;
      if (!key || get().step !== 'sticks') return;
      const refused = takeKeys(key);
      if (refused) return fail(refused);
      set({ input: 'keys', step: 'flying' });
      await handOver(key);
    },

    letGo: async () => {
      const key = get().flying;
      if (!key) return;
      const hadSticks = get().step === 'flying';
      set({ step: 'idle', flying: null });
      if (hadSticks) {
        // Hold still first: without sticks the simulated radio rests at zero throttle.
        await setMode(key, manners(key).hold);
        await wait(400);
      }
      dropSticks();
    },

    takeOff: async (keys) => {
      const todo = simOnly(keys).filter((k) => !airborne(k) && !get().lifting.includes(k));
      if (todo.length === 0) return;
      set({ lifting: [...get().lifting, ...todo], error: null });
      const wanted = (k: string) => () => get().lifting.includes(k) && isSimVehicle(k);
      const results = await Promise.all(todo.map(async (k) => {
        const ok = await lift(k, wanted(k)) && (manners(k).takeOff === null || await until(() => airborne(k), CLIMB_WAIT_MS, wanted(k)));
        const asked = wanted(k)();
        set({ lifting: get().lifting.filter((x) => x !== k) });
        return ok || !asked;
      }));
      if (results.includes(false)) set({ error: t('sitl:deck.noArm') });
    },

    land: async (keys) => {
      const todo = simOnly(keys);
      set({ lifting: get().lifting.filter((k) => !todo.includes(k)) });
      const group = followedBy();
      if (group && todo.some((k) => group.memberKeys.includes(k))) await get().stopFollow();
      if (get().flying && todo.includes(get().flying!)) await get().letGo();
      // All of them: nobody may still be waiting to take off for the pilot in the Trainer.
      if (allSims().every((k) => todo.includes(k))) await window.electronAPI.trainerSwarmStopFollow();
      await Promise.all(todo.map((k) => setMode(k, manners(k).land)));
    },

    follow: async (leaderKey, patch) => {
      const members = [leaderKey, ...allSims().filter((k) => k !== leaderKey)];
      if (!isSimVehicle(leaderKey) || members.length < 2) return;
      set({ error: null });
      // One leader at a time: the pilot in the Trainer hands the swarm back.
      await window.electronAPI.trainerSwarmStopFollow();
      const before = followedBy();
      const forms = useFormationStore.getState();
      const base = before ? formationConfigOf(forms.byFleet, forms.defaults, before.leaderKey) : FOLLOW_DEFAULTS;
      const cfg = { ...base, ...patch };
      if (before && before.leaderKey !== leaderKey) {
        await submit(before.leaderKey, 'formation.stop', [sysidOf(before.leaderKey)!], null);
        useActiveVehicleStore.getState().removeFormation(before.leaderKey);
        forms.dropConfig(before.leaderKey);
      }
      forms.setConfig(leaderKey, cfg);
      useActiveVehicleStore.getState().setFormation(leaderKey, members);
      const sysids = members.map(sysidOf).filter((n): n is number => n !== undefined);
      await submit(leaderKey, 'follow.leader', sysids, { spacingM: cfg.spacing, altStepM: cfg.altStep, shape: cfg.shape });
      // They join in as soon as they are up; the one being flown takes care of itself. A new shape, distance or
      // leader launches nobody: whoever is on the ground by then was landed on purpose.
      if (!before) void get().takeOff(members.filter((k) => k !== get().flying));
    },

    followTrainer: async (shape, spacing) => {
      set({ error: null, lifting: [] });
      await get().stopFollow();
      await get().letGo();
      await window.electronAPI.trainerSwarmFollow('follow', shape, spacing);
    },

    stopFollow: async () => {
      const group = followedBy();
      if (!group) return;
      const sysid = sysidOf(group.leaderKey);
      if (sysid !== undefined) await submit(group.leaderKey, 'formation.stop', [sysid], null);
      useActiveVehicleStore.getState().removeFormation(group.leaderKey);
      useFormationStore.getState().dropConfig(group.leaderKey);
    },
  };
});

let started = false;

/** Main window only: sticks lost anywhere (link gone, controller unplugged, taken in another window) end the flight here too. */
export function initSimPilot(): void {
  if (started) return;
  started = true;
  usePseudoTxStore.subscribe((now, before) => {
    const { flying, step } = useSimPilotStore.getState();
    if (!before.vehicleControl || now.vehicleControl || !flying || step !== 'flying') return;
    stickTarget = null;
    stopKeyboardSticks();
    useSimPilotStore.setState({ flying: null, step: 'idle' });
    void setMode(flying, manners(flying).hold);
    if (now.virtualAxes) queueMicrotask(() => { usePseudoTxStore.getState().setVirtualAxes(null); usePseudoTxStore.getState().disable(); });
  });
  // Another vehicle selected, here or anywhere in the app: let go before a single frame of these sticks can reach it.
  useActiveVehicleStore.subscribe((now, before) => {
    if (now.activeVehicleKey === before.activeVehicleKey) return;
    const { flying } = useSimPilotStore.getState();
    const held = stickTarget;
    const key = held ?? flying;
    if (!key || now.activeVehicleKey === key) return;
    useSimPilotStore.setState({ flying: null, step: 'idle', ...(flying ? { error: t('sitl:deck.otherSelected') } : {}) });
    if (!held) return;
    dropSticks();
    void setMode(held, manners(held).hold);
  });
  // The swarm follows the pilot in the Trainer now, so nobody here leads or flies it.
  let trainerLeads = false;
  window.electronAPI.onTrainerSwarmState((now) => {
    const starts = now.following === true && !trainerLeads;
    trainerLeads = now.following === true;
    if (!starts) return;
    void useSimPilotStore.getState().stopFollow();
    void useSimPilotStore.getState().letGo();
  });
  // The simulator ended from somewhere else.
  const ended = (running: boolean, was: boolean): void => {
    if (running || !was || (!useSimPilotStore.getState().flying && !stickTarget)) return;
    useSimPilotStore.setState({ flying: null, step: 'idle', lifting: [] });
    dropSticks();
  };
  useArduPilotSitlStore.subscribe((s, p) => ended(s.isRunning, p.isRunning));
  useSwarmSitlStore.subscribe((s, p) => ended(s.isRunning, p.isRunning));
}
