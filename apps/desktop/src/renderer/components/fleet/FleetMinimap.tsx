/**
 * Fleet radar - a compact overview of the whole fleet, shown as the Fleet radar map instrument.
 * North up, distance rings around the vehicle in focus, its minimum-separation circle dashed red;
 * every vehicle is an identity-coloured blip (active = cyan ring, leader = amber ring, too close = red);
 * the dashed rectangle is the main map's current viewport. Click a blip to command that
 * vehicle. Self-gates to 2+ vehicles.
 */

import { useFleetVehicles, selectActiveVehicle, type FleetVehicle } from '../../hooks/useFleet';
import { useActiveVehicleStore } from '../../stores/active-vehicle-store';
import { useFormationStore } from '../../stores/formation-store';
import { useVehicleColor } from '../../stores/vehicle-appearance-store';
import { useTelemMapBoundsStore } from '../../stores/telem-map-bounds-store';
import { useSettingsStore } from '../../stores/settings-store';
import { useFleetSeparationStore } from '../map/instruments/FleetInstruments';
import { formatDistanceFromMeters } from '../../../shared/user-units.js';

const M_PER_DEG = 111320;

/** 1, 2 or 5 times a power of ten, the largest not above v. */
function niceStep(v: number): number {
  const p = 10 ** Math.floor(Math.log10(Math.max(v, 1e-6)));
  const m = v / p;
  return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * p;
}

const SIZE = 148;
const PAD = 14;

function MinimapBlip({ v, x, y, isActive, isLeader, tooClose }: { v: FleetVehicle; x: number; y: number; isActive: boolean; isLeader: boolean; tooClose: boolean }) {
  const color = useVehicleColor(v.key, v.sysid);
  return (
    <g
      className="cursor-pointer"
      onClick={(e) => { e.stopPropagation(); selectActiveVehicle(v.key, v.transportId); }}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); useFormationStore.getState().openContextMenu({ x: e.clientX, y: e.clientY, vehicleKey: v.key }); }}
      data-tip={`${v.label} - ${v.mode}`}
    >
      <circle cx={x} cy={y} r={8} fill="transparent" />
      {isLeader && <circle cx={x} cy={y} r={6.5} fill="none" stroke="#f59e0b" strokeWidth={1.4} />}
      {isActive && <circle cx={x} cy={y} r={6.5} fill="none" stroke="#06b6d4" strokeWidth={1.6} />}
      {tooClose && <circle cx={x} cy={y} r={6.5} fill="none" stroke="#ef4444" strokeWidth={1.8} />}
      <circle cx={x} cy={y} r={3.2} fill={color} stroke="var(--bg-surface, rgba(0,0,0,0.4))" strokeWidth={1} />
    </g>
  );
}

export function FleetRadar(): JSX.Element | null {
  const vehicles = useFleetVehicles();
  const activeKey = useActiveVehicleStore((s) => s.activeVehicleKey);
  const formations = useActiveVehicleStore((s) => s.formations);
  const mapBounds = useTelemMapBoundsStore((s) => s.bounds);
  const minM = useFleetSeparationStore((s) => s.minM);
  const distanceUnit = useSettingsStore((s) => s.unitPreferences.distance);

  if (vehicles.length < 2) return null;

  const positioned = vehicles.filter((v) => v.position);

  // Extent = every vehicle + the current viewport, so the rectangle always shows.
  const lats: number[] = [];
  const lons: number[] = [];
  positioned.forEach((v) => { lats.push(v.position![0]); lons.push(v.position![1]); });
  // With the whole fleet on screen the viewport frame would only shrink the fleet to one dot, so it scales to the fleet.
  const allOnScreen = !!mapBounds && positioned.length > 0 && positioned.every((v) => {
    const [la, lo] = v.position!;
    return la <= mapBounds.north && la >= mapBounds.south && lo <= mapBounds.east && lo >= mapBounds.west;
  });
  if (mapBounds && !allOnScreen) { lats.push(mapBounds.north, mapBounds.south); lons.push(mapBounds.east, mapBounds.west); }

  // Centred on the vehicle in focus, so its rings read as distance from it.
  const focusPos = positioned.find((v) => v.key === activeKey)?.position ?? null;
  const latMid = focusPos ? focusPos[0] : lats.length ? (Math.min(...lats) + Math.max(...lats)) / 2 : 0;
  const lonMid = focusPos ? focusPos[1] : lons.length ? (Math.min(...lons) + Math.max(...lons)) / 2 : 0;
  const cosLat = Math.max(0.01, Math.cos((latMid * Math.PI) / 180));
  const reach = Math.max(
    ...lats.map((la) => Math.abs(la - latMid)),
    ...lons.map((lo) => Math.abs(lo - lonMid) * cosLat),
    5e-5,
  );
  const span = reach * 2 * 1.15;
  const inner = SIZE - 2 * PAD;

  const project = (lat: number, lon: number) => ({
    x: SIZE / 2 + (((lon - lonMid) * cosLat) / span) * inner,
    y: SIZE / 2 - ((lat - latMid) / span) * inner,
  });

  const mPerPx = (span * M_PER_DEG) / inner;
  const focus = positioned.find((v) => v.key === activeKey) ?? null;
  const centre = focus ? project(focus.position![0], focus.position![1]) : { x: SIZE / 2, y: SIZE / 2 };
  const step = niceStep((inner / 2) * mPerPx / 2.2);
  const rings = [1, 2, 3, 4].map((n) => n * step).filter((m) => m / mPerPx <= SIZE * 0.75);
  const groundM = (a: [number, number], b: [number, number]): number =>
    Math.hypot((a[0] - b[0]) * M_PER_DEG, (a[1] - b[1]) * M_PER_DEG * Math.cos((a[0] * Math.PI) / 180));
  const tooClose = (v: FleetVehicle): boolean => !!focus && v.key !== focus.key && groundM(focus.position!, v.position!) < minM;

  const nw = mapBounds && !allOnScreen ? project(mapBounds.north, mapBounds.west) : null;
  const se = mapBounds && !allOnScreen ? project(mapBounds.south, mapBounds.east) : null;

  return (
    <div className="p-1.5 flex justify-center">
      <svg width={SIZE} height={SIZE} className="rounded overflow-hidden">
        {rings.map((m) => (
          <circle key={m} cx={centre.x} cy={centre.y} r={m / mPerPx} fill="none" stroke="rgba(120,170,200,0.28)" strokeWidth={1} />
        ))}
        <line x1={0} y1={centre.y} x2={SIZE} y2={centre.y} stroke="rgba(120,170,200,0.14)" strokeWidth={1} />
        <line x1={centre.x} y1={0} x2={centre.x} y2={SIZE} stroke="rgba(120,170,200,0.14)" strokeWidth={1} />
        {focus && minM > 0 && (
          <circle cx={centre.x} cy={centre.y} r={minM / mPerPx} fill="rgba(239,68,68,0.06)" stroke="rgba(239,68,68,0.7)" strokeWidth={1} strokeDasharray="3 2" />
        )}
        {rings.map((m) => {
          const r = m / mPerPx;
          const x = centre.x + r * 0.7071 + 2;
          const y = centre.y - r * 0.7071 - 2;
          if (x > SIZE - 18 || y < 8) return null;
          return (
            <text key={m} x={x} y={y} fontSize={8} fontFamily="ui-monospace,monospace" fill="var(--gauge-text-dim, rgba(148,163,184,0.9))">
              {formatDistanceFromMeters(m, distanceUnit)}
            </text>
          );
        })}
        <text x={SIZE - 8} y={11} fontSize={9} fontWeight={700} textAnchor="middle" fontFamily="ui-monospace,monospace" fill="var(--gauge-text-dim, rgba(148,163,184,0.9))">N</text>

        {nw && se && (
          <rect
            x={Math.min(nw.x, se.x)} y={Math.min(nw.y, se.y)}
            width={Math.abs(se.x - nw.x)} height={Math.abs(se.y - nw.y)}
            fill="rgba(6,182,212,0.08)" stroke="rgba(6,182,212,0.6)" strokeWidth={1} strokeDasharray="3 2"
          />
        )}

        {positioned.map((v) => {
          const p = project(v.position![0], v.position![1]);
          return <MinimapBlip key={v.key} v={v} x={p.x} y={p.y} isActive={v.key === activeKey} isLeader={v.key in formations} tooClose={tooClose(v)} />;
        })}
      </svg>
    </div>
  );
}
