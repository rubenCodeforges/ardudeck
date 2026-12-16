import { createContext, useContext, useEffect, useState } from 'react';
import { useTelemetryStore } from '../../stores/telemetry-store';
import { useConnectionStore } from '../../stores/connection-store';
import { useMissionStore } from '../../stores/mission-store';
import { useMapHomeStore } from '../map/instruments/registry';
import { haversineMeters, bearingDeg } from '../map/traffic/proximity';

// Drawn like hardware/esp32-display/src/main.cpp draws each page, so the face text stays English like on the device. i18n-exempt
const FACE = '#12141a';
const DIM = '#8b9099';
const GREEN = '#28be5a';
const AMBER = '#f0aa1e';
const RED = '#e13232';
const CELL = '#21242c';

const rad = (d: number) => (d * Math.PI) / 180;
const pt = (r: number, a: number): [number, number] => [120 + Math.sin(rad(a)) * r, 120 - Math.cos(rad(a)) * r];

/** Pages this component draws; the first seven stay in RoundPreview. */
export const EXTRA_FACES = new Set(['home', 'wind', 'flight-mode', 'link', 'ekf', 'mission', 'flight-data', 'flight-timer', 'annunciator', 'rtk', 'messages', 'battery-pack', 'rangefinder', 'proximity', 'tilt', 'steer', 'xtrack', 'survey', ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `battery${n}`)]);

function T({ x = 120, y, s = 14, c = '#fff', a = 'middle', w = 400, children }: { x?: number; y: number; s?: number; c?: string; a?: 'start' | 'middle' | 'end'; w?: number; children: React.ReactNode }): JSX.Element {
  return <text x={x} y={y} fill={c} fontSize={s} textAnchor={a} dominantBaseline="middle" fontWeight={w}>{children}</text>;
}

// The firmware's fonts: 1 small, 2 normal, 4 large, 7 the big seven-segment.
const F1 = 9;
const F2 = 14;
const F4 = 24;
const F7 = 46;

/** No telemetry for this long is NO DATA, on the board and here. */
export const NO_DATA_MS = 5000;
/** True where the preview stands for a real board. It keeps the last values and NO DATA once the vehicle is gone; elsewhere the demo comes back. */
export const BoardPreview = createContext(false);
type FaceData = ReturnType<typeof useLiveFaceData>;
let lastFace: FaceData | null = null;

export function useFaceData(): FaceData {
  const board = useContext(BoardPreview);
  const face = useLiveFaceData();
  const fresh = face.live && face.hbMs !== null && face.hbMs < NO_DATA_MS;
  if (fresh) lastFace = face;
  if (fresh || !lastFace || (!face.live && !board)) return face;
  return { ...lastFace, hbMs: face.live && face.hbMs !== null ? face.hbMs : Infinity };
}

function useLiveFaceData() {
  const connected = useConnectionStore((s) => s.connectionState.isConnected);
  const s = useTelemetryStore();
  const home = useMapHomeStore((h) => h.home);
  const cur = useMissionStore((m) => m.currentSeq);
  const total = useMissionStore((m) => m.missionItems?.length ?? 0);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, []);
  if (!connected) {
    const t = now / 1000;
    return {
      live: false, hdg: (t * 14) % 360, homeDist: 492 as number | null, homeBrg: 234, windSpd: 5.4, windDir: 250, mode: 'LOITER', armed: true, rssi: 87 as number | null, hbMs: 180,
      ekf: [0.12, 0.2, 0.08, 0.31, 0] as number[] | null, missionCur: 7, missionTotal: 22, wpDist: 340 as number | null, wpBrg: 118, xtrack: 2.4 as number | null,
      alt: 412, rel: 120, spd: 17.4, flightS: 754, batt: 64, volt: 23.8, amps: 18.4, packId: 0, fix: 6, sats: 18, fix2: 3, sats2: 12, hasGps2: true, hdop: 0.7,
      roll: 12 * Math.sin(t * 0.7), pitch: 4, range: { d: 3.2, min: 0.2, max: 12 } as { d: number; min: number; max: number } | null,
      prox: [420, 900, null, 260, 1200, null, 140, 800] as (number | null)[], steer: 22, thr: 40, photos: 214, message: 'EKF3 IMU0 is using GPS', sev: 6,
    };
  }
  const p = s.position;
  const hasPos = p.lat !== 0 || p.lon !== 0;
  const nav = s.navController;
  const pack = s.primaryBatteryId ?? 0;
  return {
    live: true, hdg: s.vfrHud.heading, homeDist: home && hasPos ? haversineMeters(p.lat, p.lon, home[0], home[1]) : null,
    homeBrg: home && hasPos ? bearingDeg(p.lat, p.lon, home[0], home[1]) : 0, windSpd: s.wind.speed, windDir: ((s.wind.direction % 360) + 360) % 360,
    mode: s.flight.mode.toUpperCase(), armed: s.flight.armed, rssi: s.rcChannels.rssi > 0 && s.rcChannels.rssi < 255 ? Math.round((s.rcChannels.rssi / 254) * 100) : null,
    hbMs: s.lastHeartbeat ? now - s.lastHeartbeat : null,
    ekf: s.ekf ? [s.ekf.velocity, s.ekf.posHoriz, s.ekf.posVert, s.ekf.compass, s.ekf.terrain] : null,
    missionCur: cur ?? 0, missionTotal: total, wpDist: nav ? nav.wpDist : null, wpBrg: nav ? nav.targetBearing : 0, xtrack: nav ? nav.xtrackError : null,
    alt: s.vfrHud.alt, rel: p.relativeAlt, spd: s.vfrHud.groundspeed, flightS: s.armedAt ? Math.floor((now - s.armedAt) / 1000) : 0,
    batt: s.battery.remaining, volt: s.battery.voltage, amps: s.battery.current, packId: pack,
    fix: s.gps.fixType, sats: s.gps.satellites, fix2: s.gps2?.fixType ?? 0, sats2: s.gps2?.satellites ?? 0, hasGps2: !!s.gps2, hdop: s.gps.hdop,
    roll: s.attitude.roll, pitch: s.attitude.pitch, range: s.rangefinder ? { d: s.rangefinder.distance, min: s.rangefinder.min, max: s.rangefinder.max } : null,
    prox: [null, null, null, null, null, null, null, null] as (number | null)[], steer: null as number | null, thr: 0, photos: 0, message: '', sev: 6,
  };
}

const fixName = (f: number) => (f >= 6 ? (f >= 7 ? 'RTK FIX' : 'RTK FLOAT') : f === 5 ? 'DGPS' : f >= 3 ? '3D FIX' : f === 2 ? '2D FIX' : 'NO FIX');
const clock = (s: number) => [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, '0')).join(':');

function Bar({ x, y, w, h, frac, c }: { x: number; y: number; w: number; h: number; frac: number; c: string }): JSX.Element {
  return <><rect x={x} y={y} width={w} height={h} rx={h / 2.5} fill="none" stroke={DIM} />{frac > 0 && <rect x={x + 2} y={y + 2} width={(w - 4) * Math.min(1, frac)} height={h - 4} rx={(h - 4) / 2.5} fill={c} />}</>;
}

/** One display page drawn as the firmware draws it. */
export function DisplayFace({ page }: { page: string }): JSX.Element {
  const d = useFaceData();
  const packN = /^battery\d$/.test(page) ? Number(page.slice(7)) - 1 : -1;
  const packLive = usePack(packN);
  const title = (s: string) => <T y={42} s={F2} c={DIM}>{s}</T>;
  const body = (() => {
    if (page === 'home') {
      const on = d.homeDist !== null;
      const rel = on ? d.homeBrg - d.hdg : 0;
      const [a, b, c] = [pt(100, rel), pt(80, rel - 12), pt(80, rel + 12)];
      return (
        <>
          {Array.from({ length: 24 }, (_, i) => { const deg = i * 15; const [x1, y1] = pt(deg % 45 === 0 ? 96 : 102, deg); const [x2, y2] = pt(109, deg); return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={deg % 45 === 0 ? '#fff' : DIM} strokeWidth={2} />; })}
          <polygon points={`${a} ${b} ${c}`} fill={on ? GREEN : DIM} />
          <T y={70} s={F2} c={DIM}>HOME</T>
          <T y={162} s={F4} c={on ? '#fff' : DIM} w={700}>{on ? (d.homeDist! < 1000 ? `${Math.round(d.homeDist!)} m` : `${(d.homeDist! / 1000).toFixed(2)} km`) : '--'}</T>
          <T y={188} s={F2} c={DIM}>{on ? `BRG ${String(Math.round(d.homeBrg) % 360).padStart(3, '0')}` : 'NO HOME'}</T>
        </>
      );
    }
    if (page === 'wind') {
      const rel = d.windDir - d.hdg;
      const calm = d.windSpd < 0.5;
      const [a, b, c] = [pt(76, rel), pt(100, rel - 7), pt(100, rel + 7)];
      return (
        <>
          {Array.from({ length: 12 }, (_, i) => { const deg = i * 30; const [x1, y1] = pt(deg % 90 === 0 ? 96 : 101, deg); const [x2, y2] = pt(108, deg); return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={deg % 90 === 0 ? '#fff' : DIM} strokeWidth={2} />; })}
          <polygon points={`${a} ${b} ${c}`} fill={calm ? DIM : GREEN} />
          <T y={55} s={F2} c={DIM}>WIND</T>
          {calm ? <T y={128} s={F4} w={700}>CALM</T> : (
            <>
              <T y={126} s={F4} w={700}>{d.windSpd.toFixed(1)}</T>
              <T y={151} s={F2} c={DIM}>m/s</T>
              <T y={177} s={F2}>{`FROM ${String(Math.round(d.windDir) % 360).padStart(3, '0')}`}</T>
            </>
          )}
        </>
      );
    }
    if (page === 'flight-mode') {
      const m = d.mode;
      const col = ['AUTO', 'RTL', 'LOITER', 'QLOITER', 'QAUTO'].includes(m) ? GREEN : ['LAND', 'QLAND', 'QRTL'].includes(m) ? RED : ['GUIDED', 'ALT HOLD', 'FBWA', 'FBWB', 'QHOVER', 'STABILIZE'].includes(m) ? AMBER : '#fff';
      const st = d.armed ? RED : DIM;
      return (
        <>
          <rect x={34} y={78} width={7} height={82} rx={3} fill={col} />
          <T y={55} s={F2} c={DIM}>FLIGHT MODE</T>
          <T x={131} y={116} s={m.length > 9 ? F2 : F4} c={col} w={700}>{m}</T>
          <rect x={77} y={164} width={86} height={27} rx={7} fill="none" stroke={st} />
          <T y={178} s={F2} c={st}>{d.armed ? 'ARMED' : 'DISARMED'}</T>
        </>
      );
    }
    if (page === 'link') {
      const age = d.hbMs ?? 99999;
      const st = age >= 3000 ? RED : age >= 1500 ? AMBER : GREEN;
      return (
        <>
          <circle cx={120} cy={45} r={7} fill={st} />
          <T y={68} s={F2} c={DIM}>LINK</T>
          <T y={118} s={F7} c={age < 5000 ? '#fff' : DIM} w={700}>{d.rssi === null ? '--' : d.rssi}</T>
          {d.rssi !== null && <T y={160} s={F2} c={DIM}>%</T>}
          <T y={184} s={F2} c={d.rssi === null ? DIM : '#fff'}>{d.rssi === null ? 'RSSI OFF' : 'RC RSSI'}</T>
          {d.hbMs !== null && <T y={203} s={F1} c={st}>{`HB ${d.hbMs} ms`}</T>}
        </>
      );
    }
    if (page === 'ekf') {
      const v = d.ekf ?? [0, 0, 0, 0, 0];
      const worst = Math.max(...v);
      const wi = v.indexOf(worst);
      const col = (x: number) => (x >= 0.8 ? RED : x >= 0.5 ? AMBER : GREEN);
      const sector = (a0: number, a1: number) => {
        const [x0, y0] = pt(111, a0); const [x1, y1] = pt(111, a1); const [x2, y2] = pt(94, a1); const [x3, y3] = pt(94, a0);
        return `M${x0} ${y0} A111 111 0 0 1 ${x1} ${y1} L${x2} ${y2} A94 94 0 0 0 ${x3} ${y3} Z`;
      };
      const status = col(worst);
      return (
        <>
          {['VEL', 'POS H', 'POS V', 'MAG', 'TERR'].map((n, i) => {
            const a = -144 + i * 72;
            const side = i === 1 || i === 3;
            const [lx, ly] = pt(side ? 98 : 78, i === 1 ? -108 : i === 3 ? 108 : a);
            const c = d.ekf ? col(v[i]!) : DIM;
            return (
              <g key={n}>
                <path d={sector(a - 25, a + 25)} fill={c} />
                <T x={lx} y={ly} s={F2} c={c}>{n}</T>
              </g>
            );
          })}
          <T y={d.ekf ? 91 : 120} s={d.ekf ? F4 * 2 : F4} c={d.ekf ? status : DIM}>{!d.ekf ? 'NO DATA' : worst >= 0.8 ? 'BAD' : worst >= 0.5 ? 'WARN' : 'OK'}</T>
          {d.ekf && worst >= 0.5 && <T y={139} s={F4} c={status}>{['VELOCITY', 'POSITION H', 'POSITION V', 'MAGNETIC', 'TERRAIN'][wi]}</T>}
        </>
      );
    }
    if (page === 'mission') {
      const has = d.missionTotal > 0;
      return (
        <>
          {title('MISSION')}
          {!has ? <T y={115} s={F2} c={DIM}>NO MISSION DATA</T> : (
            <>
              <T y={104} s={F4} w={700}>{`WP ${d.missionCur}`}</T>
              <T y={132} s={F2} c={DIM}>{`OF ${d.missionTotal}`}</T>
              <Bar x={44} y={158} w={152} h={9} frac={d.missionCur / Math.max(1, d.missionTotal)} c={GREEN} />
              {d.wpDist !== null && <><T y={188} s={F2}>{`${Math.round(d.wpDist)} m TO WP`}</T><T y={210} s={F1} c={DIM}>{`BRG ${String(Math.round(d.wpBrg + 360) % 360).padStart(3, '0')}`}</T></>}
            </>
          )}
        </>
      );
    }
    if (page === 'flight-data') {
      const rows: [string, string][] = [['MSL', `${Math.round(d.alt)} m`], ['REL', `${Math.round(d.rel)} m`], ['SPD', `${d.spd.toFixed(1)} m/s`], ['HDG', `${String(Math.round(d.hdg) % 360).padStart(3, '0')} deg`], ['HOME', d.homeDist === null ? '--' : d.homeDist < 1000 ? `${Math.round(d.homeDist)} m` : `${(d.homeDist / 1000).toFixed(1)} km`]];
      return (
        <>
          {title('FLIGHT DATA')}
          {rows.map(([n, v], i) => { const y = 74 + i * 29; return <g key={n}><T x={28} y={y} s={F1} c={DIM} a="start">{n}</T><T x={212} y={y} s={F2} a="end">{v}</T><line x1={28} x2={212} y1={y + 11} y2={y + 11} stroke="#2d3038" /></g>; })}
        </>
      );
    }
    if (page === 'flight-timer') {
      const c = d.armed ? GREEN : DIM;
      return (
        <>
          {title('FLIGHT TIMER')}
          <T y={105} s={F4} c={c} w={700}>{clock(d.flightS)}</T>
          <rect x={64} y={143} width={112} height={28} rx={6} fill="none" stroke={c} />
          <T y={157} s={F2} c={c}>{d.armed ? 'ARMED' : 'DISARMED'}</T>
          <T y={192} s={F2} c={DIM}>{`BATTERY ${Math.round(d.batt)}%`}</T>
        </>
      );
    }
    if (page === 'annunciator') {
      const cell = (x: number, y: number, n: string, st: number) => (
        <g key={n}>
          <rect x={x} y={y} width={62} height={34} rx={6} fill={CELL} />
          <circle cx={x + 9} cy={y + 17} r={4} fill={st === 2 ? GREEN : st === 1 ? AMBER : st === 0 ? RED : DIM} />
          <T x={x + 18} y={y + 17} s={F1} c={st < 0 ? DIM : '#fff'} a="start">{n}</T>
        </g>
      );
      const ekfSt = !d.ekf ? -1 : Math.max(...d.ekf) < 0.5 ? 2 : 1;
      return (
        <>
          {title('ANNUNCIATOR')}
          {cell(42, 77, 'LINK', (d.hbMs ?? 99999) < 5000 ? 2 : 0)}
          {cell(136, 77, 'GPS', d.fix >= 3 ? 2 : d.fix >= 2 ? 1 : 0)}
          {cell(42, 123, 'BATT', d.batt <= 15 ? 0 : d.batt <= 30 ? 1 : 2)}
          {cell(136, 123, 'EKF', ekfSt)}
          {cell(42, 169, 'ARM', d.armed ? 1 : 2)}
          {cell(136, 169, 'CAM', d.photos > 0 ? 2 : -1)}
        </>
      );
    }
    if (page === 'rtk') {
      const c1 = d.fix >= 7 ? GREEN : d.fix >= 3 ? AMBER : RED;
      const c2 = d.fix2 >= 7 ? GREEN : d.fix2 >= 3 ? AMBER : RED;
      return (
        <>
          {title('RTK / GPS')}
          <T x={73} y={83} s={F2} c={DIM}>GPS 1</T><T x={73} y={108} s={F2} c={c1}>{fixName(d.fix)}</T><T x={73} y={135} s={F4} w={700}>{d.sats}</T><T x={73} y={160} s={F1} c={DIM}>SAT</T>
          <line x1={120} x2={120} y1={76} y2={174} stroke={DIM} />
          <T x={166} y={83} s={F2} c={DIM}>GPS 2</T><T x={166} y={108} s={F2} c={d.hasGps2 ? c2 : DIM}>{d.hasGps2 ? fixName(d.fix2) : 'NO DATA'}</T><T x={166} y={135} s={F4} w={700}>{d.hasGps2 ? d.sats2 : 0}</T><T x={166} y={160} s={F1} c={DIM}>SAT</T>
          <T y={194} s={F2} c={DIM}>{`HDOP ${d.hdop.toFixed(1)}`}</T>
        </>
      );
    }
    if (page === 'messages') {
      const lines = d.message ? d.message.match(/.{1,25}/g)!.slice(0, 5) : [];
      const c = d.sev <= 3 ? RED : d.sev === 4 ? AMBER : d.sev <= 6 ? '#fff' : DIM;
      return (
        <>
          {title('LATEST MESSAGE')}
          {lines.length === 0 ? <T y={120} s={F2} c={DIM}>NO MESSAGES</T> : lines.map((l, i) => <T key={i} x={28} y={84 + i * 24} s={F2} c={c} a="start">{l}</T>)}
        </>
      );
    }
    if (page === 'battery-pack' || /^battery\d$/.test(page)) {
      const n = page === 'battery-pack' ? d.packId : Number(page.slice(7)) - 1;
      const pack = page === 'battery-pack' ? { volt: d.volt, pct: d.batt, amps: d.amps } : null;
      const s = pack ?? packLive;
      const c = !s ? DIM : s.pct > 40 ? GREEN : s.pct > 20 ? AMBER : RED;
      return (
        <>
          {title('BATTERY PACK')}
          <T y={69} s={F2} c={s ? '#fff' : DIM}>{`BATT ${n + 1}`}</T>
          <T y={103} s={F4} c={s ? '#fff' : DIM} w={700}>{s ? `${s.volt.toFixed(1)} V` : '-- V'}</T>
          <T y={143} s={F4} c={c} w={700}>{s ? `${Math.round(s.pct)}%` : '--%'}</T>
          <T y={178} s={F2} c={DIM}>{s ? `${s.amps.toFixed(1)} A` : 'NO PACK DATA'}</T>
          <Bar x={49} y={197} w={142} h={10} frac={s ? s.pct / 100 : 0} c={c} />
        </>
      );
    }
    if (page === 'rangefinder') {
      const r = d.range;
      const out = !!r && r.d >= r.max;
      const close = !!r && r.d <= r.min;
      const c = !r || out ? DIM : close ? AMBER : GREEN;
      return (
        <>
          {title('RANGEFINDER')}
          <T y={112} s={F7} c={c} w={700}>{!r ? '--' : out ? `>${r.max.toFixed(1)}` : r.d.toFixed(1)}</T>
          <T y={151} s={F2} c={DIM}>m AGL</T>
          <Bar x={38} y={178} w={164} h={10} frac={r && !out ? (r.d - r.min) / (r.max - r.min) : 0} c={c} />
          <T y={204} s={F1} c={c}>{!r ? 'NO SENSOR' : out ? 'NO TARGET' : close ? 'TOO CLOSE' : 'AGL'}</T>
        </>
      );
    }
    if (page === 'proximity') {
      const seen = d.prox.filter((v): v is number => v !== null);
      const near = seen.length ? Math.min(...seen) : null;
      const col = (cm: number) => (cm < 150 ? RED : cm < 400 ? AMBER : GREEN);
      return (
        <>
          {title('PROXIMITY')}
          {d.prox.map((cm, i) => { const a = i * 45; const r = cm === null ? 95 : 48 + 47 * Math.min(1, cm / 1500); const [x1, y1] = pt(48, a); const [x2, y2] = pt(r, a); const c = cm === null ? DIM : col(cm); return <g key={i}><line x1={x1} y1={y1} x2={x2} y2={y2} stroke={c} strokeWidth={1.5} />{cm !== null && <circle cx={x2} cy={y2} r={4} fill={c} />}</g>; })}
          <T y={133} s={F4} c={near === null ? DIM : col(near)} w={700}>{near === null ? '--' : `${(near / 100).toFixed(1)} m`}</T>
          <T y={157} s={F1} c={DIM}>NEAREST</T>
        </>
      );
    }
    if (page === 'tilt') {
      const lean = Math.max(Math.abs(d.roll), Math.abs(d.pitch));
      const c = lean >= 30 ? RED : lean >= 20 ? AMBER : GREEN;
      const a = rad(Math.max(-45, Math.min(45, d.roll)));
      return (
        <>
          {title('TILT')}
          <line x1={38} x2={202} y1={120} y2={120} stroke={DIM} />
          <line x1={120 - Math.cos(a) * 66} y1={120 - Math.sin(a) * 66} x2={120 + Math.cos(a) * 66} y2={120 + Math.sin(a) * 66} stroke={c} strokeWidth={2} />
          <circle cx={120} cy={120} r={4} fill="#fff" />
          <T y={174} s={F4} c={c} w={700}>{`${d.roll >= 0 ? '+' : ''}${Math.round(d.roll)} deg`}</T>
          <T y={201} s={F1} c={DIM}>{`PITCH ${d.pitch >= 0 ? '+' : ''}${Math.round(d.pitch)}`}</T>
        </>
      );
    }
    if (page === 'steer') {
      const v = d.steer;
      const m = Math.abs(v ?? 0);
      const c = m > 70 ? RED : m > 40 ? AMBER : GREEN;
      const w = m * 0.86;
      return (
        <>
          {title('STEERING')}
          <rect x={30} y={112} width={180} height={16} rx={5} fill="none" stroke={DIM} />
          <line x1={120} x2={120} y1={108} y2={132} stroke="#fff" />
          {v !== null && m > 1 && <rect x={v < 0 ? 120 - w : 120} y={114} width={w} height={12} rx={4} fill={c} />}
          <T y={155} s={F4} c={v === null ? DIM : c} w={700}>{v === null ? '--' : m < 1 ? 'CENTER' : `${v < 0 ? 'LEFT' : 'RIGHT'} ${Math.round(m)}%`}</T>
          <T y={187} s={F2} c={DIM}>{v === null ? 'NO SERVO DATA' : `THR ${d.thr >= 0 ? '+' : ''}${Math.round(d.thr)}%`}</T>
        </>
      );
    }
    if (page === 'xtrack') {
      const e = d.xtrack;
      const m = Math.abs(e ?? 0);
      const c = m > 5 ? AMBER : GREEN;
      const text = e === null ? '--' : m < 0.5 ? 'ON LINE' : `${e < 0 ? 'LEFT' : 'RIGHT'} ${m.toFixed(1)} m`;
      const x = 120 + Math.max(-75, Math.min(75, (e ?? 0) * 5));
      return (
        <>
          {title('CROSS TRACK')}
          <T y={109} s={text.length > 12 ? F2 : F4} c={e === null ? DIM : c} w={700}>{text}</T>
          <line x1={36} x2={204} y1={151} y2={151} stroke={DIM} /><line x1={120} x2={120} y1={142} y2={161} stroke="#fff" />
          {e !== null && m >= 0.5 && <polygon points={`${x},137 ${x - 7},129 ${x + 7},129`} fill={c} />}
          <T y={184} s={F2} c={DIM}>{e === null ? 'NO ACTIVE LEG' : `WP ${Math.round(d.wpDist ?? 0)} m`}</T>
        </>
      );
    }
    if (page === 'survey') {
      const active = d.missionTotal > 0;
      const pct = active ? Math.round((100 * d.missionCur) / d.missionTotal) : 0;
      return (
        <>
          {title('SURVEY')}
          <T y={99} s={F4} c={active ? GREEN : DIM} w={700}>{active ? `${pct}%` : 'IDLE'}</T>
          <Bar x={38} y={132} w={164} h={12} frac={pct / 100} c={GREEN} />
          <T y={169} s={F2}>{`${d.photos} PHOTOS`}</T>
          <T y={193} s={F1} c={d.photos > 0 ? GREEN : DIM}>{d.photos > 0 ? 'CAMERA ACTIVE' : 'WAITING FOR CAMERA'}</T>
        </>
      );
    }
    return null;
  })();
  return <><rect width={240} height={240} fill={FACE} />{body}</>;
}

function usePack(n: number): { volt: number; pct: number; amps: number } | null {
  const connected = useConnectionStore((s) => s.connectionState.isConnected);
  const b = useTelemetryStore((s) => s.batteries[n]);
  if (!connected) return n < 2 ? { volt: n === 0 ? 23.8 : 24.1, pct: n === 0 ? 64 : 71, amps: n === 0 ? 18.4 : 17.9 } : null;
  return b ? { volt: b.voltage, pct: b.remaining, amps: b.current } : null;
}
