import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDownToLine, ArrowUpFromLine, ChevronDown, Gamepad2, Hand, HelpCircle, Keyboard, Loader2, Minus, Plane, Play, Plus, Radar, Square, Users } from 'lucide-react';
import type { SwarmFormation } from '../../../shared/ipc-channels';
import { useArduPilotSitlStore } from '../../stores/ardupilot-sitl-store';
import { useConnectionStore } from '../../stores/connection-store';
import { useActiveVehicleStore } from '../../stores/active-vehicle-store';
import { formationConfigOf, useFormationStore } from '../../stores/formation-store';
import { useInputWatch, usePseudoTxStore } from '../../stores/pseudo-tx-store';
import { canFollowClass, useSimPilotStore } from '../../stores/sim-pilot-store';
import { useOrchestrationStore } from '../../stores/orchestration-store';
import { useSwarmSitlStore } from '../../stores/swarm-sitl-store';
import { useTrainerLinkStore } from '../../stores/trainer-link-store';
import { useTrainerSwarmStore } from '../../stores/trainer-swarm-store';
import { selectActiveVehicle, useFleetVehicles, type FleetVehicle } from '../../hooks/useFleet';
import { useHandoverCheck } from '../../hooks/useHandoverCheck';
import { dragStick, fliesWith } from '../../input/keyboard-sticks';
import { useSimVehicleKeys } from '../../lib/sim-vehicles';
import { AHEAD_SHAPE, FormationGlyph, SHAPE_OPTIONS, type ShapeDef } from '../fleet/FormationGlyphs';
import { useControllerState, useTakeControl } from '../input/take-control';
import { Pad } from '../map/instruments/SticksInstrument';
import { TrainerSwarmRow } from './TrainerSwarmRow';
import { ui } from '../ui/ui-hooks';

const START_SHAPES: { value: SwarmFormation; labelKey: string }[] = [
  { value: 'grid', labelKey: 'sitl:ardupilot.formationGrid' },
  { value: 'line', labelKey: 'sitl:ardupilot.formationLine' },
  { value: 'circle', labelKey: 'sitl:ardupilot.formationCircle' },
];
const FOLLOW_SHAPES = SHAPE_OPTIONS.filter((s) => s.value !== 'survey');
const SWARM_MIN = 2;
const SWARM_MAX = 20;
const SPACINGS = [5, 10, 20, 40];
const AIRBORNE_M = 2;
/** Ahead first: from the cockpit nobody sees a drone that follows behind. */
const PICK_SETTLES_MS = 1500;
const TRAINER_SHAPES = [AHEAD_SHAPE, ...FOLLOW_SHAPES];

const PRIMARY = 'inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white transition-colors disabled:cursor-not-allowed disabled:opacity-50';
const SECONDARY = 'inline-flex items-center justify-center gap-2 rounded-lg border border-subtle bg-surface px-3 py-2 text-sm font-medium text-content transition-colors hover:bg-surface-raised disabled:cursor-not-allowed disabled:opacity-50';
const CHIP_ON = 'border-blue-500/40 bg-blue-600/15 text-blue-600 dark:text-blue-400';
const CHIP_OFF = 'border-subtle bg-surface text-content-secondary hover:text-content';

interface DeckProps {
  mode: 'single' | 'swarm';
  onMode: (mode: 'single' | 'swarm') => void;
  /** Launch settings and download state, owned by the tab. */
  fields: React.ReactNode;
  binary: React.ReactNode;
}

/** The run card: start one vehicle or a swarm, then fly any of them and let the rest follow. */
export function SimulatorDeck(props: DeckProps): JSX.Element {
  const single = useArduPilotSitlStore((s) => s.isRunning);
  const swarm = useSwarmSitlStore((s) => s.isRunning);
  const trainer = useTrainerLinkStore((s) => s.phase !== 'off');
  return (single || swarm) && !trainer ? <RunningDeck swarm={swarm} /> : <StartDeck {...props} />;
}

function StartDeck({ mode, onMode, fields, binary }: DeckProps): JSX.Element {
  const { t } = useTranslation();
  const { isStarting, isDownloading, downloadProgress, platformSupported } = useArduPilotSitlStore();
  const { count, setCount, formation, setFormation, isStarting: swarmStarting, lastError: swarmError } = useSwarmSitlStore();
  const { busy, error, startSingle, startSwarm } = useSimPilotStore();
  const connected = useConnectionStore((s) => s.connectionState.isConnected);
  const trainer = useTrainerLinkStore((s) => s.phase !== 'off');
  const working = busy || isStarting || swarmStarting || isDownloading;
  const blocked = working || connected || trainer || !platformSupported;
  const swarm = mode === 'swarm';
  const start = working
    ? isDownloading ? t('sitl:deck.downloading', { percent: Math.round(downloadProgress?.progress ?? 0) }) : t('sitl:tab.starting')
    : swarm ? t('sitl:deck.swarmStart', { count }) : t('common:start');

  return (
    <section className="rounded-xl border border-subtle bg-surface-input p-5">
      <div className="flex flex-wrap items-center gap-3">
        <div {...ui('segmented')} className="flex gap-1.5">
          {(['single', 'swarm'] as const).map((m) => (
            <button {...ui('segment', { active: mode === m })} key={m} type="button" aria-pressed={mode === m} disabled={working} onClick={() => onMode(m)}
              className={`flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium disabled:opacity-50 ${mode === m ? CHIP_ON : CHIP_OFF}`}>
              {m === 'single' ? <Plane className="h-4 w-4" /> : <Users className="h-4 w-4" />}{t(m === 'single' ? 'sitl:deck.oneTitle' : 'sitl:deck.swarmTitle')}
            </button>
          ))}
        </div>
        <p className="min-w-[12rem] flex-1 text-xs text-content-secondary">{t(swarm ? 'sitl:deck.swarmText' : 'sitl:deck.oneText')}</p>
        {!swarm && (
          <button {...ui('button', { variant: 'secondary' })} type="button" disabled={blocked} onClick={() => void startSingle(true)} className={SECONDARY}><Hand className="h-4 w-4" />{t('sitl:deck.oneStart')}</button>
        )}
        <button {...ui('button', { variant: 'primary' })} type="button" disabled={blocked} onClick={() => void (swarm ? startSwarm() : startSingle(false))} className={`${PRIMARY} bg-green-600 px-5 py-2 hover:bg-green-500`}>
          {working ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}{start}
        </button>
      </div>

      <div className="mt-4 flex flex-wrap items-end gap-4">
        {swarm && (
          <>
            <div>
              <span className="mb-1 block text-xs text-content-secondary">{t('sitl:ardupilot.vehicles')}</span>
              <div className="flex items-center rounded-lg border border-subtle bg-surface">
                <button {...ui('icon-button')} type="button" aria-label={t('sitl:deck.fewer')} disabled={working || count <= SWARM_MIN} onClick={() => setCount(count - 1)} className="p-2 text-content-secondary hover:text-content disabled:opacity-40"><Minus className="h-4 w-4" /></button>
                <span className="w-8 text-center text-sm font-semibold tabular-nums text-content">{count}</span>
                <button {...ui('icon-button')} type="button" aria-label={t('sitl:deck.more')} disabled={working || count >= SWARM_MAX} onClick={() => setCount(count + 1)} className="p-2 text-content-secondary hover:text-content disabled:opacity-40"><Plus className="h-4 w-4" /></button>
              </div>
            </div>
            <div>
              <span className="mb-1 block text-xs text-content-secondary">{t('sitl:ardupilot.formation')}</span>
              <div {...ui('segmented')} className="flex gap-1.5">
                {START_SHAPES.map((f) => (
                  <button {...ui('segment', { active: formation === f.value })} key={f.value} type="button" aria-pressed={formation === f.value} disabled={working} onClick={() => setFormation(f.value)}
                    className={`rounded-lg border px-3 py-2 text-xs font-medium disabled:opacity-50 ${formation === f.value ? CHIP_ON : CHIP_OFF}`}>{t(f.labelKey)}</button>
                ))}
              </div>
            </div>
          </>
        )}
        {fields}
      </div>
      <div className="mt-4">{binary}</div>
      {connected && !trainer && !working && <p className="mt-3 text-sm text-amber-600 dark:text-amber-400">{t('sitl:deck.disconnectFirst')}</p>}
      {(error ?? swarmError) && <p role="alert" className="mt-3 text-sm text-red-500">{error ?? swarmError}</p>}
    </section>
  );
}

function RunningDeck({ swarm }: { swarm: boolean }): JSX.Element {
  const { t } = useTranslation();
  const keys = useSimVehicleKeys();
  const fleet = useFleetVehicles();
  const sims = keys.map((k) => fleet.find((v) => v.key === k)).filter((v): v is FleetVehicle => !!v);
  const expected = useSwarmSitlStore((s) => s.instances.filter((i) => i.state !== 'exited' && i.state !== 'error').length);
  const failed = useSwarmSitlStore((s) => s.instances.filter((i) => i.state === 'error'));
  const singleStopping = useArduPilotSitlStore((s) => s.isStopping);
  const swarmStopping = useSwarmSitlStore((s) => s.isStopping);
  const stopping = singleStopping || swarmStopping;
  const { error, lifting, takeOff, land, stopAll } = useSimPilotStore();
  const missing = swarm ? Math.max(0, expected - sims.length) : 0;
  const up = sims.filter((v) => v.armed && v.altitudeAgl > AIRBORNE_M).length;
  const anyUp = sims.some((v) => v.armed);

  return (
    <section className="overflow-hidden rounded-xl border border-subtle bg-surface-input">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-subtle p-4">
        {swarm && <SwarmStatus connected={sims.length} up={up} failed={failed.length} sims={sims} />}
        <span className="flex-1" />
        {/* Always here, also with the Trainer open or frozen: the way to get everybody down. */}
        <button {...ui('button', { variant: 'secondary' })} type="button" disabled={!anyUp} onClick={() => void land(sims.map((v) => v.key))} className={SECONDARY}>
          <ArrowDownToLine className="h-4 w-4" />{t(swarm ? 'sitl:deck.landAll' : 'sitl:deck.land')}
        </button>
        <button {...ui('button', { variant: 'danger' })} type="button" disabled={stopping} onClick={() => void stopAll()} className={`${PRIMARY} bg-red-600 py-2 hover:bg-red-500`}>
          {stopping ? <Loader2 className="h-4 w-4 animate-spin" /> : <Square className="h-3.5 w-3.5" />}{t(swarm ? 'sitl:deck.stopSwarm' : 'common:stop')}
        </button>
      </div>
      <div className="flex flex-col gap-3 p-4">
        {swarm && <ObstacleSensorHint />}
        {error && <p role="alert" className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-600 dark:text-red-400">{error}</p>}
        <SwarmControls sims={sims} swarm={swarm}>
          <button {...ui('button', { variant: 'secondary' })} type="button" disabled={sims.every((v) => v.armed) || lifting.length > 0} onClick={() => void takeOff(sims.map((v) => v.key))} className={SECONDARY}>
            {lifting.length > 0 ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUpFromLine className="h-4 w-4" />}{t(swarm ? 'sitl:deck.takeOffAll' : 'sitl:deck.takeOff')}
          </button>
          {swarm && <ObstacleSensorButton anyUp={anyUp} />}
        </SwarmControls>
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {sims.map((v, i) => <VehicleRow key={v.key} v={v} n={i + 1} />)}
          {missing > 0 && <li className="flex items-center gap-2 px-3 py-2 text-sm text-content-secondary"><Loader2 className="h-4 w-4 animate-spin" />{t('sitl:deck.starting', { count: missing })}</li>}
          {!swarm && sims.length === 0 && <li className="flex items-center gap-2 px-3 py-2 text-sm text-content-secondary"><Loader2 className="h-4 w-4 animate-spin" />{t('sitl:deck.connecting')}</li>}
          {failed.map((f) => <li key={f.index} className="px-3 py-1.5 text-sm text-red-600 dark:text-red-400">{t('sitl:deck.droneN', { n: f.index + 1 })}: {f.error ?? t('sitl:ardupilot.stateError')}</li>)}
        </ul>
        {swarm && <TrainerSwarmRow />}
      </div>
      <PilotBar sims={sims} />
    </section>
  );
}

/** Who leads the swarm from ArduDeck, or null. */
function useFleetLeader(sims: FleetVehicle[]): string | null {
  const formations = useActiveVehicleStore((s) => s.formations);
  return sims.find((v) => (formations[v.key]?.length ?? 0) > 1)?.key ?? null;
}

function useFollowers(sims: FleetVehicle[], leaderKey: string | null): FleetVehicle[] {
  const formations = useActiveVehicleStore((s) => s.formations);
  return leaderKey ? sims.filter((v) => v.key !== leaderKey && formations[leaderKey]!.includes(v.key)) : [];
}

function SwarmStatus({ connected, up, failed, sims }: { connected: number; up: number; failed: number; sims: FleetVehicle[] }): JSX.Element {
  const { t } = useTranslation();
  const trainer = useTrainerSwarmStore((s) => (s.following ? s.follow?.flying ?? 0 : null));
  const here = useFollowers(sims, useFleetLeader(sims)).filter((v) => v.armed && v.altitudeAgl > AIRBORNE_M).length;
  const items = [
    { key: 'connected', n: connected, tone: 'text-content' },
    { key: 'inAir', n: up, tone: up ? 'text-emerald-600 dark:text-emerald-400' : 'text-content' },
    { key: 'following', n: trainer ?? here, tone: 'text-content' },
    { key: 'failed', n: failed, tone: failed ? 'text-red-600 dark:text-red-400' : 'text-content' },
  ] as const;
  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-1">
      {items.map((i) => (
        <div key={i.key} className="flex items-baseline gap-1.5">
          <dd className={`text-lg font-semibold tabular-nums ${i.tone}`}>{i.n}</dd>
          <dt className="text-xs text-content-secondary">{t(`sitl:deck.count.${i.key}`)}</dt>
        </div>
      ))}
    </dl>
  );
}

/** One toolbar, whoever the swarm follows: the pilot in the Trainer, or a drone flown from here. */
function SwarmControls({ sims, swarm, children }: { sims: FleetVehicle[]; swarm: boolean; children: React.ReactNode }): JSX.Element {
  const { t } = useTranslation();
  const flying = useSimPilotStore((s) => s.flying !== null);
  const { phase, following } = useTrainerSwarmStore();
  const leaderKey = useFleetLeader(sims);
  const byTrainer = following || (phase !== 'off' && !flying && !leaderKey);
  return (
    <div className="rounded-xl border border-subtle bg-surface p-3">
      {phase === 'shown' && <p className="mb-2 text-xs font-medium text-purple-600 dark:text-purple-300">{t('sitl:deck.shared')}</p>}
      <div className="flex flex-wrap items-center gap-2">{children}</div>
      {swarm && sims.length > 1 && <div className="mt-3 border-t border-subtle pt-3">{byTrainer ? <TrainerFollow /> : <FleetFollow sims={sims} leaderKey={leaderKey} />}</div>}
    </div>
  );
}

/** The sensor is fitted when a drone starts, so switching it restarts the swarm. */
function ObstacleSensorButton({ anyUp }: { anyUp: boolean }): JSX.Element | null {
  const { t } = useTranslation();
  const { obstacleSensor, setObstacleSensor, isStarting, isStopping } = useSwarmSitlStore();
  const copter = useArduPilotSitlStore((s) => s.vehicleType === 'copter');
  const { busy, startSwarm, stopAll } = useSimPilotStore();
  const [switching, setSwitching] = useState(false);
  if (!copter) return null;
  const flip = async (): Promise<void> => {
    if (anyUp && !window.confirm(t('sitl:deck.obstacleConfirm'))) return;
    setSwitching(true);
    try {
      await stopAll();
      setObstacleSensor(!obstacleSensor);
      await startSwarm();
    } finally {
      setSwitching(false);
    }
  };
  const waiting = switching || busy || isStarting || isStopping;
  return (
    <button {...ui('button', { variant: 'secondary' })} type="button" aria-pressed={obstacleSensor} disabled={waiting} data-tip={t('sitl:deck.obstacleTip')} onClick={() => void flip()} className={`${SECONDARY} ${obstacleSensor ? 'border-emerald-500/50 bg-emerald-500/10' : ''}`}>
      {waiting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Radar className="h-4 w-4" />}{t(obstacleSensor ? 'sitl:deck.obstacleOn' : 'sitl:deck.obstacleOff')}
    </button>
  );
}

/** Without distances ArduPilot refuses to arm, and only the Trainer has something to measure. */
function ObstacleSensorHint(): JSX.Element | null {
  const { t } = useTranslation();
  const on = useSwarmSitlStore((s) => s.obstacleSensor);
  const copter = useArduPilotSitlStore((s) => s.vehicleType === 'copter');
  const seen = useTrainerSwarmStore((s) => s.phase === 'shown');
  if (!on || !copter || seen) return null;
  return <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-content">{t('sitl:deck.obstacleNeedsTrainer')}</p>;
}

function VehicleRow({ v, n }: { v: FleetVehicle; n: number }): JSX.Element {
  const { t } = useTranslation();
  const flying = useSimPilotStore((s) => s.flying === v.key);
  const port = useSwarmSitlStore((s) => (s.isRunning ? s.instances.find((i) => i.sysid === v.sysid)?.tcpPort : undefined));
  const inAir = useSimPilotStore((s) => s.flying !== null);
  const lifting = useSimPilotStore((s) => s.lifting.includes(v.key));
  const { fly, letGo } = useSimPilotStore();
  const formations = useActiveVehicleStore((s) => s.formations);
  const follows = Object.entries(formations).some(([leader, members]) => leader !== v.key && members.includes(v.key));
  return (
    <li className={`flex items-center gap-3 rounded-lg border px-3 py-2 ${flying ? 'border-emerald-500/50 bg-emerald-500/10' : v.isActive ? 'border-blue-500/40 bg-surface-input' : 'border-subtle bg-surface-input'}`}>
      <button type="button" disabled={inAir} onClick={() => selectActiveVehicle(v.key, v.transportId)} data-tip={inAir ? undefined : t('sitl:deck.watchTip')} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <span className={`h-2 w-2 shrink-0 rounded-full ${v.armed ? 'bg-emerald-500' : lifting ? 'animate-pulse bg-amber-500' : 'bg-content-tertiary'}`} />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-content">{t('sitl:deck.droneN', { n })} <span className="font-normal text-content-tertiary">SYS {v.sysid}{port ? ` · ${t('sitl:deck.port', { port })}` : ''}</span></span>
          <span className="block truncate text-xs tabular-nums text-content-secondary">
            {flying ? `${t('sitl:deck.inYourHands')} · ` : ''}{v.mode} · {v.altitudeAgl.toFixed(0)} m · {v.groundspeed.toFixed(1)} m/s{follows ? ` · ${t('sitl:deck.follows')}` : ''}
          </span>
        </span>
      </button>
      {flying
        ? <button {...ui('button', { variant: 'secondary' })} type="button" onClick={() => void letGo()} className={`${SECONDARY} shrink-0 px-3 py-1.5`}>{t('sitl:deck.letGo')}</button>
        : <button {...ui('button', { variant: 'primary' })} type="button" onClick={() => void fly(v.key)} className={`${PRIMARY} shrink-0 bg-blue-600 px-3 py-1.5 hover:bg-blue-500`}>{t('sitl:deck.fly')}</button>}
    </li>
  );
}

/** The rest of the swarm keeps formation on the drone being flown, or on the selected one. */
function FleetFollow({ sims, leaderKey }: { sims: FleetVehicle[]; leaderKey: string | null }): JSX.Element {
  const { t } = useTranslation();
  const { flying, follow, stopFollow } = useSimPilotStore();
  const { byFleet, defaults } = useFormationStore();
  const target = sims.find((v) => v.key === (leaderKey ?? flying)) ?? sims.find((v) => v.isActive) ?? sims[0]!;
  const n = sims.indexOf(target) + 1;
  const cfg = formationConfigOf(byFleet, defaults, leaderKey);
  const [wanted, setWanted] = useState({ shape: cfg.shape as string, spacing: cfg.spacing });
  const now = leaderKey ? cfg : wanted;
  const can = canFollowClass(target.key);
  const members = useFollowers(sims, leaderKey);
  const refusal = useOrchestrationStore((s) => {
    const c = s.servers[target.transportId]?.lastControl;
    return c && (c.type === 'error' || c.state === 'failed') ? c.message ?? t('fleet:fleetCoordination.engineError') : null;
  });
  const joined = members.filter((v) => v.armed && v.altitudeAgl > AIRBORNE_M).length;
  return (
    <>
      <div className="flex items-center gap-3">
        <Users className="h-5 w-5 shrink-0 text-purple-500" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-content">{t(leaderKey ? 'sitl:deck.followOn' : 'sitl:deck.follow', { n })}</p>
          <p className="text-xs text-content-secondary">{leaderKey ? t('sitl:deck.followCount', { joined, count: members.length }) : t(can ? 'sitl:deck.followHint' : 'sitl:deck.followAirOnly')}</p>
        </div>
        {leaderKey
          ? <button {...ui('button', { variant: 'secondary' })} type="button" onClick={() => void stopFollow()} className={`${SECONDARY} shrink-0 px-3 py-1.5`}>{t('sitl:deck.followStop')}</button>
          : <button {...ui('button', { variant: 'primary' })} type="button" disabled={!can} onClick={() => void follow(target.key, wanted)} className={`${PRIMARY} shrink-0 bg-purple-600 px-3 py-1.5 hover:bg-purple-500`}>{t('sitl:deck.followStart')}</button>}
      </div>
      {leaderKey && refusal && <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">{refusal}</p>}
      <ShapeChoice shapes={FOLLOW_SHAPES} shape={now.shape} spacing={now.spacing} onPick={(patch) => { if (leaderKey) void follow(leaderKey, patch); else setWanted((w) => ({ ...w, ...patch })); }} />
    </>
  );
}

function ShapeChoice({ shapes, shape, spacing, onPick }: { shapes: ShapeDef[]; shape: string; spacing: number; onPick: (patch: { shape?: string; spacing?: number }) => void }): JSX.Element {
  const { t } = useTranslation();
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2">
      <div className="flex flex-wrap gap-1.5">
        {shapes.map((s) => (
          <button {...ui('option', { active: shape === s.value })} key={s.value} type="button" aria-pressed={shape === s.value} data-tip={t(s.labelKey)} aria-label={t(s.labelKey)} onClick={() => onPick({ shape: s.value })}
            className={`grid h-10 w-10 place-items-center rounded-lg border ${shape === s.value ? CHIP_ON : CHIP_OFF}`}>
            <FormationGlyph shape={s.value} size={20} />
          </button>
        ))}
      </div>
      <div className="flex items-center gap-1.5">
        <span className="mr-1 text-xs text-content-secondary">{t('sitl:deck.apart')}</span>
        {[...new Set([...SPACINGS, spacing])].sort((a, b) => a - b).map((m) => (
          <button {...ui('chip', { active: spacing === m })} key={m} type="button" aria-pressed={spacing === m} onClick={() => onPick({ spacing: m })}
            className={`rounded-lg border px-3 py-1 text-xs tabular-nums ${spacing === m ? CHIP_ON : CHIP_OFF}`}>{m} m</button>
        ))}
      </div>
    </div>
  );
}

/** With the Trainer open, "Follow me" means the pilot there. */
function TrainerFollow(): JSX.Element {
  const { t } = useTranslation();
  const { pilot, following, follow, waiting, lifting, sensors, refused } = useTrainerSwarmStore();
  const followTrainer = useSimPilotStore((s) => s.followTrainer);
  const [wanted, setWanted] = useState({ shape: AHEAD_SHAPE.value, spacing: 10 });
  // The drones report back a moment later; a second click before that builds on the first one.
  const picked = useRef({ ...wanted, at: 0 });
  const now = follow ?? wanted;
  const pick = (patch: { shape?: string; spacing?: number }): void => {
    const from = Date.now() - picked.current.at < PICK_SETTLES_MS ? picked.current : now;
    const next = { shape: from.shape, spacing: from.spacing, ...patch };
    picked.current = { ...next, at: Date.now() };
    setWanted(next);
    if (following) void window.electronAPI.trainerSwarmFollow('form', next.shape, next.spacing);
  };
  const hint = waiting ? `${t('sitl:deck.meWaiting', { ready: waiting.ready, count: waiting.total })} ${waiting.text}`.trim() : following && lifting ? t('sitl:deck.stepClimbing') : following && follow ? t('sitl:deck.meCount', { joined: follow.joined, count: follow.total }) : t(pilot ? 'sitl:deck.meHint' : 'sitl:deck.meNoPilot');
  return (
    <>
      <div className="flex items-center gap-3">
        <Users className="h-5 w-5 shrink-0 text-purple-500" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-content">{t(following ? 'sitl:deck.meOn' : 'sitl:deck.me')}</p>
          <p className="text-xs text-content-secondary">{hint}</p>
        </div>
        {following
          ? <button {...ui('button', { variant: 'secondary' })} type="button" onClick={() => void window.electronAPI.trainerSwarmStopFollow()} className={`${SECONDARY} shrink-0 px-3 py-1.5`}>{t(waiting ? 'common:cancel' : 'sitl:deck.followStop')}</button>
          : <button {...ui('button', { variant: 'primary' })} type="button" disabled={!pilot} onClick={() => void followTrainer(wanted.shape, wanted.spacing)} className={`${PRIMARY} shrink-0 bg-purple-600 px-3 py-1.5 hover:bg-purple-500`}>{t('sitl:deck.followStart')}</button>}
      </div>
      {refused && <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">{t(refused.why === 'cannot' ? 'sitl:deck.followAirOnly' : refused.why === 'noPilot' ? 'sitl:deck.meNoPilot' : 'sitl:deck.meRefused')}{refused.text ? ` ${refused.text}` : ''}</p>}
      {!!sensors?.on && <p className="mt-2 text-xs text-content-secondary">{t('sitl:deck.sensorsOn', { count: sensors.on })}</p>}
      {!!sensors?.idle && <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">{t('sitl:deck.sensorsIdle', { count: sensors.idle })}</p>}
      <ShapeChoice shapes={TRAINER_SHAPES} shape={now.shape} spacing={now.spacing} onPick={pick} />
    </>
  );
}

function PilotBar({ sims }: { sims: FleetVehicle[] }): JSX.Element {
  const { t } = useTranslation();
  useInputWatch();
  const { input, setInput, step, flying, fly, letGo } = useSimPilotStore();
  const controller = useControllerState();
  const hasController = controller.state !== 'none' && controller.name !== '' && !(flying && input === 'keys');
  const [picked, setPicked] = useState(false);
  // A controller that is ready wins until the pilot picks for themselves.
  useEffect(() => { if (!picked && !flying) setInput(controller.state === 'ready' && hasController ? 'controller' : 'keys'); }, [picked, flying, controller.state, hasController, setInput]);
  const target = sims.find((v) => v.key === flying) ?? sims.find((v) => v.isActive) ?? sims[0];
  const n = target ? sims.indexOf(target) + 1 : 0;
  const pick = (to: 'keys' | 'controller'): void => { setPicked(true); setInput(to); };
  const inTrainer = useTrainerSwarmStore((s) => s.phase === 'shown' && s.pilot === true);
  const [open, setOpen] = useState(false);
  useEffect(() => { if (flying) setOpen(true); }, [flying]);
  const device = input === 'keys' ? t('sitl:deck.keys') : controller.name || t('sitl:deck.controller');
  const who = flying ? t('sitl:deck.pilotHere', { n, device }) : inTrainer ? t('sitl:deck.pilotTrainer') : t('sitl:deck.pilotNobody');
  const help = input === 'keys' ? t('sitl:deck.keysHint') : t('sitl:deck.controllerHint', { name: controller.name });
  const doing = step === 'arming' ? t('sitl:deck.stepArming') : step === 'climbing' ? t('sitl:deck.stepClimbing')
    : step === 'sticks' ? t('sitl:deck.stepSticks') : step === 'connecting' ? t('sitl:deck.connecting') : null;

  return (
    <div className="border-t border-subtle p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className={`h-2 w-2 shrink-0 rounded-full ${step === 'flying' ? 'bg-emerald-500' : inTrainer ? 'bg-purple-500' : 'bg-content-tertiary'}`} />
        <div className="min-w-[12rem] flex-1">
          <p className="text-xs text-content-secondary">{t('sitl:deck.pilot')}</p>
          <p className="text-sm font-semibold text-content">{who}{doing ? ` · ${doing}` : ''}</p>
        </div>
        <button {...ui('button', { variant: 'secondary' })} type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={SECONDARY}>
          <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />{t('sitl:deck.manual')}
        </button>
        {flying
          ? <button {...ui('button', { variant: 'secondary' })} type="button" onClick={() => void letGo()} className={SECONDARY}>{t(step !== 'flying' ? 'common:cancel' : inTrainer ? 'sitl:deck.backToTrainer' : 'sitl:deck.letGo')}</button>
          : <button {...ui('button', { variant: 'primary' })} type="button" disabled={!target || step === 'connecting'} onClick={() => { if (target) void fly(target.key); }} className={`${PRIMARY} bg-blue-600 py-2 hover:bg-blue-500`}><Hand className="h-4 w-4" />{t('sitl:deck.takeOver', { n })}</button>}
      </div>
      {open && (
        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3">
          <div className="min-w-[14rem] flex-1">
            {step === 'sticks' && <ControllerHandover />}
            <div className="flex flex-wrap items-center gap-1.5">
              <div {...ui('segmented')} className="flex flex-wrap gap-1.5">
                <button {...ui('segment', { active: input === 'keys' })} type="button" aria-pressed={input === 'keys'} disabled={!!flying} onClick={() => pick('keys')} className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium disabled:opacity-60 ${input === 'keys' ? CHIP_ON : CHIP_OFF}`}>
                  <Keyboard className="h-3.5 w-3.5" />{t('sitl:deck.keys')}
                </button>
                <button {...ui('segment', { active: input === 'controller' })} type="button" aria-pressed={input === 'controller'} disabled={!!flying || controller.state !== 'ready'} onClick={() => pick('controller')}
                  data-tip={controller.state === 'ready' ? undefined : t('sitl:deck.noController')} className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium disabled:opacity-60 ${input === 'controller' ? CHIP_ON : CHIP_OFF}`}>
                  <Gamepad2 className="h-3.5 w-3.5" />{t('sitl:deck.controller')}
                </button>
              </div>
              <span tabIndex={0} role="img" aria-label={help} data-tip={help} className="rounded-full p-1 text-content-secondary hover:text-content"><HelpCircle className="h-4 w-4" /></span>
            </div>
          </div>
          <LiveSticks drag={input === 'keys' && step === 'flying'} live={step === 'flying'} />
        </div>
      )}
    </div>
  );
}

const unit = (pwm: number | undefined): number => Math.max(-1, Math.min(1, ((pwm ?? 1500) - 1500) / 500));

/** Both sticks as they go to the vehicle; with the keyboard they can be dragged too. */
function LiveSticks({ drag, live }: { drag: boolean; live: boolean }): JSX.Element {
  const { t } = useTranslation();
  const axes = usePseudoTxStore((s) => s.virtualAxes);
  const ch = usePseudoTxStore((s) => s.channels);
  const left = !live ? { x: 0, y: 0 } : axes ? { x: axes[0] ?? 0, y: axes[1] ?? 0 } : { x: unit(ch[3]), y: -unit(ch[2]) };
  const right = !live ? { x: 0, y: 0 } : axes ? { x: axes[2] ?? 0, y: axes[3] ?? 0 } : { x: unit(ch[0]), y: unit(ch[1]) };
  const pen = { pressure: false, tilt: false, palm: true };
  return (
    <div className="flex shrink-0 gap-3">
      <Pad value={left} size={92} enabled={drag} live={live} label={t('map:sticksInstrument.left')} pen={pen} onChange={(p) => dragStick('left', p)} onRelease={() => dragStick('left', null)} />
      <Pad value={right} size={92} enabled={drag} live={live} label={t('map:sticksInstrument.right')} pen={pen} onChange={(p) => dragStick('right', p)} onRelease={() => dragStick('right', null)} />
    </div>
  );
}

/** Takes the controller by itself the moment its sticks are where they do no harm, and says what is missing until then. */
function ControllerHandover(): JSX.Element {
  const check = useHandoverCheck();
  const { take, problems } = useTakeControl();
  const took = useSimPilotStore((s) => s.controllerTook);
  useEffect(() => { if (check.ok && take()) void took(); }, [check.ok]); // eslint-disable-line react-hooks/exhaustive-deps
  const { t } = useTranslation();
  const keys = useSimPilotStore((s) => s.keysTook);
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => { if (fliesWith(e)) { e.preventDefault(); void keys(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [keys]);
  const open = check.ok ? problems ?? [] : check.problems;
  return (
    <div className="mb-2 text-xs">
      <ul className="space-y-0.5 text-amber-600 dark:text-amber-400">{open.map((p) => <li key={p}>{p}</li>)}</ul>
      <p className="mt-1 text-content-secondary">{t('sitl:deck.orKeys')}</p>
    </div>
  );
}
