import { Fragment, useRef, useState, type ReactElement } from 'react';
import L from 'leaflet';
import { Marker, Polygon, Polyline, useMap, useMapEvents } from 'react-leaflet';
import {
  MAP_LINE_COLORS,
  SMART_LINE_COLORS,
  isLineOn,
  lineLength,
  type MapLineId,
  type MapLineLength,
  type MapLinesMode,
} from '../../stores/map-lines-store';

type LL = [number, number];

const EARTH_R = 6371000;
/** Lines start just outside the vehicle icon, never at its centre. */
const RING_GAP_PX = 34;
const HEADING_SHORT_PX = 36;
const MOTION_MIN_SPEED = 0.8;
const CLASSIC_MIN_SPEED = 0.5;
const DRIFT_MIN_DEG = 6;
const WP_RADIUS_PX = 16;
const NAV_SMART_PX = 120;
const CLASSIC_MIN_PX = 90;
const CLASSIC_SHORT_S = 5;
const EDGE_FADE_STEPS = 10;
const TICK_HALF_PX = 5;
const CHEVRON_PX = 7;
const MOTION_SECONDS: Record<Exclude<MapLineLength, 'edge'>, number> = { short: 15, speed: 30 };
const TICK_EVERY_S: Record<MapLineLength, number> = { short: 5, speed: 10, edge: 15 };
const HALO = 'rgba(0,0,0,0.4)';

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
const wrap180 = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

function destination([lat, lon]: LL, bearing: number, meters: number): LL {
  const d = meters / EARTH_R;
  const b = rad(bearing);
  const p1 = rad(lat);
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = rad(lon) + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return [deg(p2), deg(l2)];
}

function metersPerPixel(lat: number, zoom: number): number {
  return (156543.03392 * Math.cos(rad(lat))) / Math.pow(2, zoom);
}

function lerp(a: LL, b: LL, t: number): LL {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

const labelIcons = new Map<string, L.DivIcon>();
function labelIcon(text: string, dy: number): L.DivIcon {
  const key = `${text}|${dy}`;
  let icon = labelIcons.get(key);
  if (!icon) {
    icon = L.divIcon({
      className: '',
      iconSize: [0, 0],
      html: `<div style="transform:translate(-50%,${dy}px);white-space:nowrap;pointer-events:none;font:600 11px ui-monospace,SFMono-Regular,Menlo,monospace;color:#fff;text-shadow:0 0 3px #000,0 0 2px #000,0 0 1px #000">${text}</div>`,
    });
    if (labelIcons.size > 200) labelIcons.clear();
    labelIcons.set(key, icon);
  }
  return icon;
}

interface StrokeProps {
  points: LL[];
  color: string;
  weight: number;
  dash?: string;
  fade?: boolean;
  halo?: string;
  haloWeight?: number;
  haloOpacity?: number;
}

/** A line with a soft halo under it; `fade` thins it out toward the tip for long rays. */
function Stroke({ points, color, weight, dash, fade, halo = HALO, haloWeight, haloOpacity = 1 }: StrokeProps): ReactElement {
  const hw = haloWeight ?? weight + 2.5;
  if (!fade || points.length !== 2) {
    return (
      <>
        <Polyline positions={points} interactive={false} pathOptions={{ color: halo, weight: hw, opacity: haloOpacity, dashArray: dash, lineCap: 'round' }} />
        <Polyline positions={points} interactive={false} pathOptions={{ color, weight, opacity: 0.95, dashArray: dash, lineCap: 'round' }} />
      </>
    );
  }
  const [a, b] = points as [LL, LL];
  const segs = Array.from({ length: EDGE_FADE_STEPS }, (_, i) => {
    const t = i / (EDGE_FADE_STEPS - 1);
    return { pts: [lerp(a, b, i / EDGE_FADE_STEPS), lerp(a, b, (i + 1) / EDGE_FADE_STEPS)], o: 0.95 - 0.8 * t };
  });
  return (
    <>
      {segs.map((s, i) => (
        <Fragment key={i}>
          <Polyline positions={s.pts} interactive={false} pathOptions={{ color: halo, weight: hw, opacity: s.o * haloOpacity, dashArray: dash, lineCap: 'butt' }} />
          <Polyline positions={s.pts} interactive={false} pathOptions={{ color, weight, opacity: s.o, dashArray: dash, lineCap: 'butt' }} />
        </Fragment>
      ))}
    </>
  );
}

export interface VehicleVectorLinesProps {
  position: LL;
  /** Nose direction, degrees. */
  heading: number;
  groundspeed: number;
  /** Course over ground, degrees. */
  course: number;
  /** Course change rate, degrees per second (positive = turning right). */
  turnRate: number;
  nav: { navBearing: number; targetBearing: number; wpDist: number } | null;
  mode: MapLinesMode;
  visible: Partial<Record<MapLineId, boolean>>;
  lengths: Partial<Record<MapLineId, MapLineLength>>;
  formatDistance: (meters: number) => string;
}

export function VehicleVectorLines(p: VehicleVectorLinesProps): ReactElement {
  const map = useMap();
  const [, setView] = useState(0);
  useMapEvents({
    zoomend: () => setView((v) => v + 1),
    moveend: () => setView((v) => v + 1),
    resize: () => setView((v) => v + 1),
  });

  const mpp = metersPerPixel(p.position[0], map.getZoom());
  const at = (bearing: number, px: number, from: LL = p.position): LL => destination(from, bearing, px * mpp);

  const edgePx = (bearing: number): number => {
    const size = map.getSize();
    const c = map.latLngToContainerPoint(p.position);
    const dx = Math.sin(rad(bearing));
    const dy = -Math.cos(rad(bearing));
    let t = Infinity;
    if (dx > 1e-6) t = Math.min(t, (size.x - c.x) / dx);
    if (dx < -1e-6) t = Math.min(t, -c.x / dx);
    if (dy > 1e-6) t = Math.min(t, (size.y - c.y) / dy);
    if (dy < -1e-6) t = Math.min(t, -c.y / dy);
    return Math.max(RING_GAP_PX + HEADING_SHORT_PX, Number.isFinite(t) ? t : 0);
  };

  const hasTarget = !!p.nav && p.nav.wpDist > 0;
  const out: ReactElement[] = [];

  if (p.mode === 'classic') {
    const trackLen = lineLength(p.lengths, 'gpsTrack');
    const headLen = lineLength(p.lengths, 'heading');
    const pxFor = (len: MapLineLength, bearing: number): number => {
      if (len === 'edge') return edgePx(bearing);
      const secs = len === 'speed' ? 30 : CLASSIC_SHORT_S;
      return RING_GAP_PX + Math.max(CLASSIC_MIN_PX, (p.groundspeed * secs) / mpp);
    };
    const classic = (id: MapLineId, bearing: number, len: MapLineLength, halo?: { color: string; weight: number; opacity: number }) => {
      const endPx = pxFor(len, bearing);
      const tip = at(bearing, endPx);
      const color = MAP_LINE_COLORS[id];
      out.push(
        <Fragment key={id}>
          <Stroke
            points={[at(bearing, RING_GAP_PX), tip]}
            color={color}
            weight={2}
            fade={len === 'edge'}
            halo={halo?.color}
            haloWeight={halo?.weight}
            haloOpacity={halo?.opacity ?? 0.6}
          />
          {len !== 'edge' && [150, -150].map((a) => (
            <Polyline key={a} positions={[tip, at(bearing + a, CHEVRON_PX, tip)]} interactive={false} pathOptions={{ color, weight: 2, opacity: 0.95, lineCap: 'round' }} />
          ))}
        </Fragment>,
      );
    };
    if (isLineOn(p.visible, 'navBearing') && hasTarget) classic('navBearing', p.nav!.navBearing, trackLen);
    if (isLineOn(p.visible, 'targetBearing') && hasTarget) classic('targetBearing', p.nav!.targetBearing, trackLen);
    if (isLineOn(p.visible, 'gpsTrack') && p.groundspeed >= CLASSIC_MIN_SPEED) {
      classic('gpsTrack', p.course, trackLen, { color: '#ffffff', weight: 5.5, opacity: 0.7 });
    }
    if (isLineOn(p.visible, 'heading')) classic('heading', p.heading, headLen);
    return <>{out}</>;
  }

  const moving = p.groundspeed >= MOTION_MIN_SPEED;

  if (isLineOn(p.visible, 'navBearing') && hasTarget) {
    const b = p.nav!.navBearing;
    out.push(
      <Stroke key="nav" points={[at(b, RING_GAP_PX), at(b, RING_GAP_PX + NAV_SMART_PX)]} color={SMART_LINE_COLORS.navBearing} weight={1.5} dash="6 6" />,
    );
  }

  if (isLineOn(p.visible, 'targetBearing') && hasTarget) {
    const { targetBearing: b, wpDist } = p.nav!;
    const endPx = wpDist / mpp - WP_RADIUS_PX;
    if (endPx > RING_GAP_PX) {
      out.push(
        <Stroke key="target" points={[at(b, RING_GAP_PX), at(b, endPx)]} color={SMART_LINE_COLORS.targetBearing} weight={1.5} dash="6 6" />,
      );
    }
    const wp = destination(p.position, b, wpDist);
    const eta = p.groundspeed >= MOTION_MIN_SPEED ? wpDist / p.groundspeed : null;
    const etaS = eta !== null ? Math.round(eta) : null;
    const etaText = etaS !== null && etaS < 6000 ? `${Math.floor(etaS / 60)}:${String(etaS % 60).padStart(2, '0')}&nbsp;&nbsp;` : '';
    out.push(<Marker key="eta" position={wp} interactive={false} keyboard={false} icon={labelIcon(`${etaText}${p.formatDistance(wpDist)}`, 20)} />);
  }

  if (isLineOn(p.visible, 'heading')) {
    const len = lineLength(p.lengths, 'heading');
    const endPx = len === 'edge' ? edgePx(p.heading) : RING_GAP_PX + HEADING_SHORT_PX;
    out.push(
      <Stroke key="heading" points={[at(p.heading, RING_GAP_PX), at(p.heading, endPx)]} color={SMART_LINE_COLORS.heading} weight={1.5} fade={len === 'edge'} haloOpacity={0.9} />,
    );
    const drift = wrap180(p.course - p.heading);
    if (moving && Math.abs(drift) >= DRIFT_MIN_DEG) {
      const r = RING_GAP_PX + HEADING_SHORT_PX;
      const steps = Math.max(4, Math.ceil(Math.abs(drift) / 4));
      const arc = (px: number) => Array.from({ length: steps + 1 }, (_, i) => at(p.heading + (drift * i) / steps, px));
      const outer = arc(r);
      out.push(
        <Fragment key="drift">
          <Polygon positions={[...outer, ...arc(RING_GAP_PX).reverse()]} interactive={false} pathOptions={{ stroke: false, fillColor: '#ffffff', fillOpacity: 0.14 }} />
          <Polyline positions={outer} interactive={false} pathOptions={{ color: '#ffffff', weight: 1, opacity: 0.8 }} />
          <Marker position={at(p.heading + drift / 2, r + 14)} interactive={false} keyboard={false} icon={labelIcon(`${Math.round(Math.abs(drift))}&deg;`, -7)} />
        </Fragment>,
      );
    }
  }

  if (isLineOn(p.visible, 'gpsTrack') && moving) {
    const len = lineLength(p.lengths, 'gpsTrack');
    const color = SMART_LINE_COLORS.gpsTrack;
    const tickEvery = TICK_EVERY_S[len];
    const ticks: { at: LL; h: number }[] = [];
    let points: LL[];
    let fade = false;
    if (len === 'edge') {
      const endPx = edgePx(p.course);
      points = [at(p.course, RING_GAP_PX), at(p.course, endPx)];
      fade = true;
      const stepPx = (p.groundspeed * tickEvery) / mpp;
      for (let px = RING_GAP_PX + stepPx; stepPx > 8 && px < endPx - 6; px += stepPx) ticks.push({ at: at(p.course, px), h: p.course });
    } else {
      const total = MOTION_SECONDS[len];
      const dt = 0.25;
      let pos = at(p.course, RING_GAP_PX);
      let h = p.course;
      points = [pos];
      for (let s = dt; s <= total + 1e-6; s += dt) {
        h += p.turnRate * dt;
        pos = destination(pos, h, p.groundspeed * dt);
        points.push(pos);
        const whole = Math.round(s / dt) * dt;
        if (whole < total && Math.abs(whole % tickEvery) < 1e-6) ticks.push({ at: pos, h });
      }
    }
    out.push(
      <Fragment key="motion">
        <Stroke points={points} color={color} weight={2} fade={fade} haloWeight={5} />
        {ticks.map((t, i) => {
          const seg: LL[] = [at(t.h + 90, TICK_HALF_PX, t.at), at(t.h - 90, TICK_HALF_PX, t.at)];
          return (
            <Fragment key={i}>
              <Polyline positions={seg} interactive={false} pathOptions={{ color: HALO, weight: 4, lineCap: 'round' }} />
              <Polyline positions={seg} interactive={false} pathOptions={{ color, weight: 2, lineCap: 'round' }} />
            </Fragment>
          );
        })}
      </Fragment>,
    );
  }

  return <>{out}</>;
}

/** Smoothed course change rate from successive course samples, degrees per second. */
export function useTurnRate(course: number, moving: boolean): number {
  const state = useRef({ course: NaN, t: 0, rate: 0 }).current;
  if (!moving) {
    state.course = NaN;
    state.rate = 0;
    return 0;
  }
  const now = performance.now() / 1000;
  if (Number.isFinite(state.course)) {
    const dt = now - state.t;
    if (dt > 0.05 && dt < 3) {
      const raw = wrap180(course - state.course) / dt;
      state.rate = state.rate * 0.7 + Math.max(-30, Math.min(30, raw)) * 0.3;
      state.course = course;
      state.t = now;
    } else if (dt >= 3) {
      state.course = course;
      state.t = now;
    }
  } else {
    state.course = course;
    state.t = now;
  }
  return Math.abs(state.rate) < 0.5 ? 0 : state.rate;
}
