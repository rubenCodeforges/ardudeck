import { create } from 'zustand';
import type { TrainerLinkState } from '../../shared/trainer-types';
import { t } from '../../shared/i18n/index.js';
import { isPrimaryLinkUp } from '../lib/primary-link';
import { useArduPilotSitlStore } from './ardupilot-sitl-store';
import { useConnectionStore } from './connection-store';
import { usePseudoTxStore } from './pseudo-tx-store';

/**
 * The Trainer's drone, a 0.68 kg 5 inch 6S quad (`five_inch` in the trainer's web-sim), told to
 * ArduPilot. Frame, motor curve and battery must match it, or the controller flies another aircraft.
 */
const TRAINER_PARAMS: Record<string, number> = {
  FRAME_CLASS: 1,
  FRAME_TYPE: 1,
  // One physics step of the Trainer per packet.
  SIM_RATE_HZ: 500,
  // ArduPilot refuses to arm unless the gyro runs at 1.8 times its loop, and the gyro has 500 steps a second.
  SCHED_LOOP_RATE: 250,
  SIM_BATT_VOLTAGE: 25.2,
  BATT_CAPACITY: 1300,
  MOT_PWM_MIN: 1000,
  MOT_PWM_MAX: 2000,
  MOT_SPIN_ARM: 0.06,
  MOT_SPIN_MIN: 0.08,
  MOT_SPIN_MAX: 1,
  MOT_THST_EXPO: 0.55,
  MOT_THST_HOVER: 0.2,
  MOT_BAT_VOLT_MAX: 25.2,
  MOT_BAT_VOLT_MIN: 19.8,
  // Mode switch on channel 5, arm switch on channel 7.
  FLTMODE_CH: 5,
  FLTMODE1: 0,
  FLTMODE4: 2,
  FLTMODE6: 5,
  RC7_OPTION: 153,
  DISARM_DELAY: 0,
  ...Object.fromEntries([1, 2, 3, 4].flatMap((ch) => [[`RC${ch}_MIN`, 1000], [`RC${ch}_MAX`, 2000], [`RC${ch}_TRIM`, ch === 3 ? 1000 : 1500]])),
  // The simulator's own position, attitude and a single gyro: ready to arm in seconds, and no drift over a roof.
  GPS1_TYPE: 100,
  AHRS_EKF_TYPE: 10,
  EK3_IMU_MASK: 1,
  INS_USE2: 0,
  INS_USE3: 0,
  // The inertial sensor check fails on the simulated position above. Newer firmware reads the first name, 4.6 the second.
  ARMING_SKIPCHK: 16,
  ARMING_CHECK: 1048558,
  // Tuned on this drone. The defaults are for a much larger one.
  ATC_RAT_RLL_P: 0.05,
  ATC_RAT_RLL_I: 0.05,
  ATC_RAT_RLL_D: 0.001,
  ATC_RAT_PIT_P: 0.05,
  ATC_RAT_PIT_I: 0.05,
  ATC_RAT_PIT_D: 0.001,
  ATC_ANG_RLL_P: 9,
  ATC_ANG_PIT_P: 9,
  ATC_INPUT_TC: 0.1,
  // Same limits under their new and old names, in degrees and in centidegrees.
  ATC_ANGLE_MAX: 45,
  ANGLE_MAX: 4500,
  ATC_ACC_R_MAX: 1600,
  ATC_ACC_P_MAX: 1600,
  ATC_ACCEL_R_MAX: 160000,
  ATC_ACCEL_P_MAX: 160000,
};

interface TrainerLinkStore extends TrainerLinkState {
  /** Set while the simulator is being fetched and the browser opened. */
  busy: 'download' | 'open' | null;
  fly: () => Promise<void>;
  stop: () => Promise<void>;
}

export const useTrainerLinkStore = create<TrainerLinkStore>((set, get) => ({
  phase: 'off',
  busy: null,

  fly: async () => {
    if (get().busy) return;
    set({ busy: 'open', error: undefined });
    try {
      const { releaseTrack } = useArduPilotSitlStore.getState();
      const have = await window.electronAPI.ardupilotSitlCheckBinary('copter', releaseTrack);
      if (!have.exists) {
        set({ busy: 'download' });
        const got = await window.electronAPI.ardupilotSitlDownload('copter', releaseTrack);
        if (!got.success) return set({ error: got.error ?? t('common:unknownError') });
        set({ busy: 'open' });
      }
      // The same radio is about to fly in the browser.
      const tx = usePseudoTxStore.getState();
      if (tx.vehicleControl) tx.disableVehicleControl(t('input:release.trainer'));
      const res = await window.electronAPI.trainerLinkOpen();
      if (!res.ok) set({ error: res.error });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : t('common:unknownError') });
    } finally {
      set({ busy: null });
    }
  },

  stop: () => window.electronAPI.trainerLinkClose(),
}));

async function startSitl(): Promise<void> {
  const { disconnect } = useConnectionStore.getState();
  if (isPrimaryLinkUp(useConnectionStore.getState().connectionState)) await disconnect();
  const result = await useArduPilotSitlStore.getState().startExternal({
    vehicleType: 'copter',
    model: 'quad',
    physics: { kind: 'json', host: '127.0.0.1' },
    storage: 'trainer',
    extraParams: TRAINER_PARAMS,
  });
  await window.electronAPI.trainerLinkSitlStarted({ success: result.success, error: result.error });
  if (result.success) await connectToSitl();
}

/** The connection panel does this too, but it is not there while the sidebar is folded. */
async function connectToSitl(): Promise<void> {
  for (let attempt = 0; attempt < 30; attempt++) {
    await new Promise((r) => setTimeout(r, 1000));
    const link = useConnectionStore.getState();
    if (useTrainerLinkStore.getState().phase === 'off' || isPrimaryLinkUp(link.connectionState)) return;
    if (link.isConnecting) continue;
    if (await link.connect({ type: 'tcp', host: '127.0.0.1', tcpPort: 5760, protocol: 'mavlink' }).catch(() => false)) return;
  }
}

let started = false;

/** Main window only: it starts and stops the simulator for the link. */
export function initTrainerLink(): void {
  if (started || !window.electronAPI?.onTrainerLinkState) return;
  started = true;
  // A SITL restart inside a flight also reports "starting", so only the step out of "waiting" starts one.
  const apply = (next: TrainerLinkState): void => {
    const before = useTrainerLinkStore.getState().phase;
    useTrainerLinkStore.setState({ phase: next.phase, error: next.error });
    if (before === 'waiting' && next.phase === 'starting') void startSitl();
    if (before !== 'off' && before !== 'waiting' && next.phase === 'off') void useArduPilotSitlStore.getState().stop();
  };
  void window.electronAPI.trainerLinkGet().then((now) => useTrainerLinkStore.setState({ phase: now.phase, error: now.error }));
  window.electronAPI.onTrainerLinkState(apply);
}
