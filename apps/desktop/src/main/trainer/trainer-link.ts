import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { BrowserWindow, app, shell } from 'electron';
import { IPC_CHANNELS } from '../../shared/ipc-channels.js';
import { WEB_TRAINER_URL, type TrainerLinkState } from '../../shared/trainer-types.js';
import { t } from '../../shared/i18n/index.js';
import type { TrainerLinkWorkerData, TrainerLinkWorkerIn, TrainerLinkWorkerOut } from './trainer-link-worker.js';

/** How long SITL waits for a page that went away: long enough for a reload with a new map. */
const PAGE_GONE_MS = 45_000;
/** Nobody opened the page, or the browser refused the link. */
const NEVER_CAME_MS = 180_000;

export interface TrainerLinkDeps {
  physicsPort: number;
  /** Why no flight may start now, or null. */
  blocked: () => string | null;
  /** Stops ArduDeck's own physics so its port is free, and keeps ArduDeck's sticks quiet, or undoes the latter. */
  handOver: (toTrainer: boolean) => void;
  sitlRunning: () => boolean;
  restartSitl: () => Promise<{ ok: boolean; error?: string }>;
}

/** ArduPilot SITL flown in the browser Trainer. One flight at a time. */
class TrainerLink {
  private deps: TrainerLinkDeps | null = null;
  private worker: Worker | null = null;
  private state: TrainerLinkState = { phase: 'off' };
  private timer: ReturnType<typeof setTimeout> | null = null;
  private watch: ReturnType<typeof setInterval> | null = null;
  private restarting = false;
  private mode: string | null = null;
  private address = '';

  setup(deps: TrainerLinkDeps): void {
    this.deps = deps;
  }

  current(): TrainerLinkState {
    return this.state;
  }

  async open(): Promise<{ ok: boolean; error?: string }> {
    const reason = this.deps?.blocked() ?? null;
    if (!this.deps || reason) return { ok: false, error: reason ?? t('common:unknownError') };
    this.close();
    const token = randomBytes(24).toString('base64url');
    const workerData: TrainerLinkWorkerData = {
      token,
      origins: [new URL(WEB_TRAINER_URL).origin],
      allowLocalPages: !app.isPackaged,
      physicsPort: this.deps.physicsPort,
    };
    const worker = new Worker(join(dirname(fileURLToPath(import.meta.url)), 'trainer-link-worker.js'), { workerData });
    this.worker = worker;
    const port = await new Promise<number | null>((resolve) => {
      worker.once('error', () => resolve(null));
      worker.once('exit', () => resolve(null));
      worker.on('message', (msg: TrainerLinkWorkerOut) => {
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
    // The part after # stays in the browser; it is never sent to the website.
    this.address = `${WEB_TRAINER_URL}#link=${port}.${token}`;
    this.set({ phase: 'waiting', link: this.address });
    this.wait(NEVER_CAME_MS, () => this.close(t('trainer:link.neverCame')));
    try {
      await shell.openExternal(this.address);
    } catch {
      this.close();
      return { ok: false, error: t('trainer:link.browserFailed') };
    }
    return { ok: true };
  }

  /** The renderer's word on the SITL it was asked to start. */
  sitlStarted(result: { success: boolean; error?: string }): void {
    if (this.state.phase !== 'starting') return;
    if (!result.success) return this.close(result.error ?? t('common:unknownError'));
    this.watch = setInterval(() => {
      if (!this.restarting && !this.deps!.sitlRunning()) this.close(t('trainer:link.sitlStopped'));
    }, 1000);
  }

  /** The connected vehicle's flight mode, from every heartbeat. Only a change goes to the page. */
  flightMode(name: string): void {
    const { phase } = this.state;
    if (name === this.mode || (phase !== 'flying' && phase !== 'paused')) return;
    this.mode = name;
    this.worker?.postMessage({ t: 'mode', name } satisfies TrainerLinkWorkerIn);
  }

  close(reason?: string): void {
    const worker = this.worker;
    this.worker = null;
    if (this.timer) clearTimeout(this.timer);
    if (this.watch) clearInterval(this.watch);
    this.timer = this.watch = null;
    this.restarting = false;
    if (worker) {
      worker.postMessage({ t: 'sitl', state: 'stopped', reason: reason ?? t('trainer:link.ended') } satisfies TrainerLinkWorkerIn);
      worker.postMessage({ t: 'close' } satisfies TrainerLinkWorkerIn);
    }
    if (this.state.phase === 'off') return;
    this.deps?.handOver(false);
    this.set({ phase: 'off', error: reason });
  }

  private onWorker(msg: TrainerLinkWorkerOut): void {
    const { phase } = this.state;
    if (msg.t === 'ready' && phase === 'waiting') {
      const reason = this.deps!.blocked();
      if (reason) return this.close(reason);
      this.clearWait();
      this.deps!.handOver(true);
      this.worker?.postMessage({ t: 'bind' } satisfies TrainerLinkWorkerIn);
    } else if (msg.t === 'bound') {
      this.worker?.postMessage({ t: 'sitl', state: 'starting' } satisfies TrainerLinkWorkerIn);
      this.set({ phase: 'starting' });
    } else if (msg.t === 'flying') {
      this.set({ phase: 'flying' });
    } else if (msg.t === 'paused' && (phase === 'flying' || phase === 'paused')) {
      this.set({ phase: msg.on ? 'paused' : 'flying' });
    } else if (msg.t === 'restart' && (phase === 'flying' || phase === 'paused')) {
      void this.restart();
    } else if (msg.t === 'page' && phase === 'waiting') {
      // Connected, and the pilot is still picking a map.
      this.set({ phase, link: msg.connected ? undefined : this.address });
    } else if (msg.t === 'page') {
      if (msg.connected) {
        this.clearWait();
        if (phase === 'lost') this.set({ phase: 'flying' });
      } else {
        if (phase === 'flying' || phase === 'paused') this.set({ phase: 'lost' });
        this.wait(PAGE_GONE_MS, () => this.close(t('trainer:link.pageClosed')));
      }
    } else if (msg.t === 'failed') {
      this.close(t(msg.reason === 'port-in-use' ? 'trainer:link.portInUse' : msg.reason === 'version' ? 'trainer:link.version' : 'trainer:link.networkFailed'));
    }
  }

  private async restart(): Promise<void> {
    if (this.restarting) return;
    this.restarting = true;
    const worker = this.worker;
    worker?.postMessage({ t: 'sitl', state: 'starting' } satisfies TrainerLinkWorkerIn);
    this.set({ phase: 'starting' });
    const res = await this.deps!.restartSitl();
    if (this.worker !== worker) return;
    this.restarting = false;
    if (!res.ok) this.close(res.error ?? t('common:unknownError'));
  }

  private wait(ms: number, then: () => void): void {
    this.clearWait();
    this.timer = setTimeout(then, ms);
  }

  private clearWait(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private set(state: TrainerLinkState): void {
    if (state.phase === 'starting' || state.phase === 'off') this.mode = null;
    this.state = state;
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send(IPC_CHANNELS.TRAINER_LINK_STATE, state);
    }
  }
}

export const trainerLink = new TrainerLink();
