import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { BrowserWindow, app, shell } from 'electron';
import { IPC_CHANNELS } from '../../shared/ipc-channels.js';
import { WEB_TRAINER_URL, type TrainerSwarmState } from '../../shared/trainer-types.js';
import { t } from '../../shared/i18n/index.js';
import type { TrainerSwarmFormation, TrainerSwarmWorkerData, TrainerSwarmWorkerIn, TrainerSwarmWorkerOut } from './trainer-swarm-worker.js';

/** Long enough for a reload or a change of map. */
const PAGE_GONE_MS = 45_000;
/** Nobody opened the page, or the browser refused the link. */
const NEVER_CAME_MS = 180_000;
/** Open ground, so a formation of any size has room. */
const MAP = 'greenfield';

/** The running SITL swarm, shown in the browser Trainer. The pilot's own drone belongs to the Trainer. */
class TrainerSwarm {
  private formation: () => TrainerSwarmFormation | null = () => null;
  private worker: Worker | null = null;
  private state: TrainerSwarmState = { phase: 'off' };
  private timer: ReturnType<typeof setTimeout> | null = null;

  setup(formation: () => TrainerSwarmFormation | null): void {
    this.formation = formation;
  }

  current(): TrainerSwarmState {
    return this.state;
  }

  async open(): Promise<{ ok: boolean; error?: string }> {
    if (!this.formation()) return { ok: false, error: t('trainer:swarm.notHere') };
    this.close();
    const token = randomBytes(24).toString('base64url');
    const workerData: TrainerSwarmWorkerData = {
      token,
      origins: [new URL(WEB_TRAINER_URL).origin],
      allowLocalPages: !app.isPackaged,
    };
    const worker = new Worker(join(dirname(fileURLToPath(import.meta.url)), 'trainer-swarm-worker.js'), { workerData });
    this.worker = worker;
    const port = await new Promise<number | null>((resolve) => {
      worker.once('error', () => resolve(null));
      worker.once('exit', () => resolve(null));
      worker.on('message', (msg: TrainerSwarmWorkerOut) => {
        if (msg.t === 'listening') resolve(msg.port);
        else if (this.worker === worker) this.onWorker(msg);
      });
    });
    if (port === null || this.worker !== worker) {
      if (this.worker === worker) this.close();
      return { ok: false, error: t('trainer:link.networkFailed') };
    }
    worker.on('exit', () => {
      if (this.worker === worker) this.close(t('trainer:link.networkFailed'));
    });
    this.changed();
    const address = new URL(WEB_TRAINER_URL);
    address.searchParams.set('map', MAP);
    // The part after # stays in the browser; it is never sent to the website.
    address.hash = `swarm=${port}.${token}`;
    this.set({ phase: 'waiting', link: address.href });
    this.wait(NEVER_CAME_MS, () => this.close(t('trainer:link.neverCame')));
    try {
      await shell.openExternal(address.href);
    } catch {
      this.close();
      return { ok: false, error: t('trainer:link.browserFailed') };
    }
    return { ok: true };
  }

  /** The swarm started, ended, or a drone came or went. */
  changed(): void {
    if (!this.worker) return;
    const formation = this.formation();
    this.worker.postMessage({ t: 'swarm', formation } satisfies TrainerSwarmWorkerIn);
    // With a page there, the next swarm shows up in it by itself.
    if (!formation && (this.state.phase === 'waiting' || this.state.phase === 'lost')) this.close();
  }

  /** Follow the pilot in the Trainer; with `form` only the shape or distance changes and nobody takes off. */
  follow(cmd: 'follow' | 'form', shape: string, spacing: number): void {
    if (!this.worker) return;
    this.set({ ...this.state, refused: undefined });
    this.worker.postMessage({ t: cmd, shape, spacing } satisfies TrainerSwarmWorkerIn);
  }

  /** ArduDeck's own formation takes over. */
  stopFollow(): void {
    this.worker?.postMessage({ t: 'stopFollow' } satisfies TrainerSwarmWorkerIn);
  }

  close(reason?: string): void {
    const worker = this.worker;
    this.worker = null;
    this.clearWait();
    worker?.postMessage({ t: 'close' } satisfies TrainerSwarmWorkerIn);
    if (this.state.phase !== 'off') this.set({ phase: 'off', error: reason });
  }

  private onWorker(msg: TrainerSwarmWorkerOut): void {
    if (msg.t === 'failed') return this.close(t(msg.reason === 'version' ? 'trainer:link.version' : 'trainer:link.networkFailed'));
    if (msg.t === 'following') return this.set({ ...this.state, following: msg.on });
    if (msg.t === 'status') return this.set({ ...this.state, pilot: msg.pilot, follow: msg.follow, waiting: msg.waiting, lifting: msg.lifting, sensors: msg.sensors });
    if (msg.t === 'refused') return this.set({ ...this.state, refused: { why: msg.why, text: msg.text } });
    if (msg.t !== 'page') return;
    if (msg.connected) {
      this.clearWait();
      this.set({ ...this.state, phase: 'shown', link: undefined, error: undefined });
    } else if (this.formation()) {
      this.set({ ...this.state, phase: 'lost' });
      this.wait(PAGE_GONE_MS, () => this.close());
    } else this.close();
  }

  private wait(ms: number, then: () => void): void {
    this.clearWait();
    this.timer = setTimeout(then, ms);
  }

  private clearWait(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private set(state: TrainerSwarmState): void {
    this.state = state;
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send(IPC_CHANNELS.TRAINER_SWARM_STATE, state);
    }
  }
}

export const trainerSwarm = new TrainerSwarm();
