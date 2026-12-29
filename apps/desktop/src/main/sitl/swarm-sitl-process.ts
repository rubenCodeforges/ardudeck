/**
 * Swarm SITL for the desktop app: resolves the downloaded firmware and frame
 * defaults, runs the shared launcher from @ardudeck/sitl, and reports each
 * instance to the renderer, which hands the instances to the orchestrator.
 */

import { app, BrowserWindow } from 'electron';
import { access } from 'node:fs/promises';
import path from 'node:path';
import { SwarmSitl, generateDefaultParams, withPathPrepended, type SwarmInstanceStatus } from '@ardudeck/sitl';
import type { SwarmSitlConfig, SwarmSitlStatus, ArduPilotVehicleType } from '../../shared/ipc-channels.js';
import { IPC_CHANNELS } from '../../shared/ipc-channels.js';
import { ardupilotSitlDownloader } from './ardupilot-sitl-downloader.js';
import { resolveDefaultsFile } from './frame-config.js';
import { bindToAppLifetime, reapOwnSitl } from './child-guard.js';

/** The simulator's own position and attitude and one gyro, as in the single-drone Trainer link. */
const QUICK_READY = [
  'GPS1_TYPE 100',
  'AHRS_EKF_TYPE 10',
  'EK3_IMU_MASK 1',
  'INS_USE2 0',
  'INS_USE3 0',
  // The inertial sensor check fails on that position. Newer firmware reads the first name, 4.6 the second.
  'ARMING_SKIPCHK 16',
  'ARMING_CHECK 1048558',
];
/**
 * MAVLink proximity sensor, and avoidance from the fence and that sensor. It does not arm until distances arrive.
 * Without AVOID_ACCEL_MAX 0 a copter in GUIDED takes one tiny step of each speed order while avoidance is active,
 * and sinks on into whatever it was told to climb over.
 */
const OBSTACLE_SENSOR = ['PRX1_TYPE 2', 'AVOID_ENABLE 3', 'AVOID_ACCEL_MAX 0'];
const DEFAULT_MODELS: Record<ArduPilotVehicleType, string> = {
  copter: 'quad',
  plane: 'plane',
  rover: 'rover',
  sub: 'vectored',
};

class SwarmSitlProcessManager {
  private mainWindow: BrowserWindow | null = null;
  private changed: (() => void) | null = null;
  private launched: { home: SwarmSitlConfig['homeLocation']; speedup: number } | null = null;
  private readonly swarm = new SwarmSitl({
    onInstance: (status) => {
      this.send(IPC_CHANNELS.SWARM_SITL_INSTANCE, status);
      this.changed?.();
    },
    onLog: (index, sysid, line, isError) => this.send(IPC_CHANNELS.SWARM_SITL_LOG, { index, sysid, isError, line }),
    onState: () => {
      this.send(IPC_CHANNELS.SWARM_SITL_STATE, this.getStatus());
      this.changed?.();
    },
  });

  get isRunning(): boolean {
    return this.swarm.isRunning;
  }

  setMainWindow(window: BrowserWindow): void {
    this.mainWindow = window;
  }

  onChange(listener: () => void): void {
    this.changed = listener;
  }

  /** The drones that are flying or about to, and the centre they started around. Null without a swarm. */
  formation(): { home: SwarmSitlConfig['homeLocation']; speedup: number; instances: SwarmInstanceStatus[] } | null {
    if (!this.swarm.isRunning || !this.launched) return null;
    return { ...this.launched, instances: this.swarm.snapshot().filter((i) => i.pid !== undefined && i.state !== 'exited') };
  }

  async start(config: SwarmSitlConfig): Promise<{ success: boolean; error?: string; instances?: SwarmInstanceStatus[] }> {
    const model = config.model || DEFAULT_MODELS[config.vehicleType];
    const binaryPath = ardupilotSitlDownloader.getBinaryPath(config.vehicleType, config.releaseTrack);
    try {
      await access(binaryPath);
    } catch {
      return { success: false, error: `SITL binary not found at ${binaryPath}. Download it on the SITL tab first.` };
    }

    const sitlData = path.join(app.getPath('userData'), 'ardupilot-sitl');
    await reapOwnSitl(sitlData);
    this.launched = { home: config.homeLocation, speedup: Math.max(1, config.speedup ?? 1) };
    try {
      const instances = await this.swarm.start({
        binaryPath,
        workDir: path.join(sitlData, 'swarm'),
        model,
        speedup: config.speedup,
        count: config.count,
        spacingM: config.spacingM,
        formation: config.formation,
        home: config.homeLocation,
        baseParams: [generateDefaultParams(config.vehicleType, model), ...(config.quickReady && config.vehicleType === 'copter' ? QUICK_READY : []), ...(config.obstacleSensor && config.vehicleType === 'copter' ? OBSTACLE_SENSOR : [])].join('\n'),
        upstreamDefaultsPath: await resolveDefaultsFile(config.vehicleType, model).catch(() => null),
        env: process.platform === 'win32' ? withPathPrepended(process.env, path.join(sitlData, 'cygwin')) : process.env,
      });
      for (const inst of instances) bindToAppLifetime(inst.pid);
      return { success: true, instances };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  stop(): void {
    this.swarm.stop();
  }

  getStatus(): SwarmSitlStatus {
    return { isRunning: this.swarm.isRunning, instances: this.swarm.snapshot() };
  }

  private send(channel: string, data: unknown): void {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send(channel, data);
    }
  }
}

export const swarmSitlProcess = new SwarmSitlProcessManager();
