import { memo, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useGuideStore } from '../../../stores/guide-store';
import { useRoiTargetStore } from '../../../stores/roi-target-store';
import { bearingDeg, haversineMeters } from '../../../utils/osd/live-telemetry';
import { useTelemetryStore } from '../../../stores/telemetry-store';
import { useHudStore } from '../../../stores/hud-store';
import { useTerrainSampler } from '../hud3d/use-terrain-sampler';
import {
  AREA_CAUTION_M,
  VERTICAL_CUE_M,
  GP_FULL_SCALE_DEG,
  LOC_FULL_SCALE_DEG,
  XTK_FULL_SCALE_M,
  approachNav,
  areaLevel,
  areaNav,
  isRunway,
  lineNav,
  runwayEnds,
} from '../hud3d/guide-nav';
import { ACTIVE_NAV_COLOR } from '../hud3d/guide-paths';
import { useApproachContext } from '../hud3d/use-approach-context';
import { COMPACT_BELOW_PX, overlayScale, useBoxSize } from './use-box-size';

// Avionics palette: magenta active source, white values, grey labels, green on course, amber caution, red warning.
const WHITE = '#ffffff';
const LABEL = '#cbd5e1';
const GREEN = '#22c55e';
const AMBER = '#f59e0b';
const RED = '#ef4444';
/** Half-length of a deviation scale, px: the second dot, full deflection. */
const SCALE_PX = 72;
const SCALE_LABEL = { color: ACTIVE_NAV_COLOR, fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 12, fontWeight: 700, textShadow: '0 0 3px rgba(0,0,0,0.95)' } as const;
const SHADOW = '0 0 3px rgba(0,0,0,0.95), 0 0 6px rgba(0,0,0,0.7)';

function fmtDist(m: number, imperial: boolean): string {
  if (imperial) {
    const ft = m * 3.28084;
    return ft >= 5280 ? `${(ft / 5280).toFixed(1)} mi` : `${Math.round(ft)} ft`;
  }
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
}

function fmtHeight(m: number, imperial: boolean): string {
  const v = imperial ? m * 3.28084 : m;
  return `${v >= 0 ? '+' : ''}${Math.round(v)} ${imperial ? 'ft' : 'm'}`;
}

function fmtTime(s: number): string {
  if (!Number.isFinite(s) || s <= 0 || s > 99 * 60) return '--:--';
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.round(s % 60)).padStart(2, '0')}`;
}

function fmtBrg(d: number): string {
  return `${String(Math.round(d) % 360).padStart(3, '0')}°`;
}

/** Two dots each side and a centre mark; the diamond sits at `frac` of full scale (-1..1). */
function DeviationScale({ vertical, frac, color }: { vertical?: boolean; frac: number; color: string }) {
  const f = Math.max(-1, Math.min(1, frac));
  const pinned = Math.abs(frac) >= 1;
  const len = SCALE_PX * 2 + 16;
  const c = len / 2;
  const pos = c + f * SCALE_PX;
  const dot = (d: number) =>
    vertical ? <circle key={d} cx={12} cy={c + d} r={3.5} fill="none" stroke={WHITE} strokeWidth={1.5} /> : <circle key={d} cx={c + d} cy={12} r={3.5} fill="none" stroke={WHITE} strokeWidth={1.5} />;
  const diamond = vertical
    ? `M 12 ${pos - 9} L 21 ${pos} L 12 ${pos + 9} L 3 ${pos} Z`
    : `M ${pos - 9} 12 L ${pos} 3 L ${pos + 9} 12 L ${pos} 21 Z`;
  return (
    <svg width={vertical ? 24 : len} height={vertical ? len : 24} aria-hidden="true" style={{ overflow: 'visible', filter: 'drop-shadow(0 0 2px rgba(0,0,0,0.9))' }}>
      {[-SCALE_PX, -SCALE_PX / 2, SCALE_PX / 2, SCALE_PX].map(dot)}
      {vertical ? <line x1={2} y1={c} x2={22} y2={c} stroke={WHITE} strokeWidth={2} /> : <line x1={c} y1={2} x2={c} y2={22} stroke={WHITE} strokeWidth={2} />}
      <path d={diamond} fill={pinned ? 'none' : color} stroke={color} strokeWidth={2} />
    </svg>
  );
}

/** Top-down hover target: the landing spot relative to the nose, rings at 10, 20 and 30 m. */
function HoverTarget({ fwdM, rightM, over }: { fwdM: number; rightM: number; over: boolean }) {
  const R = 64;
  const FULL_M = 30;
  const d = Math.hypot(fwdM, rightM);
  const k = d > FULL_M ? FULL_M / d : 1;
  const x = R + (rightM * k * R) / FULL_M;
  const y = R - (fwdM * k * R) / FULL_M;
  const color = over ? GREEN : ACTIVE_NAV_COLOR;
  return (
    <svg width={R * 2} height={R * 2} aria-hidden="true" style={{ overflow: 'visible', filter: 'drop-shadow(0 0 2px rgba(0,0,0,0.9))' }}>
      {[1, 2, 3].map((i) => <circle key={i} cx={R} cy={R} r={(R * i) / 3} fill="none" stroke={WHITE} strokeOpacity={0.6} strokeWidth={1.2} />)}
      <line x1={R} y1={R - 8} x2={R} y2={R + 8} stroke={WHITE} strokeWidth={1.5} />
      <line x1={R - 8} y1={R} x2={R + 8} y2={R} stroke={WHITE} strokeWidth={1.5} />
      <path d={`M ${R} 2 L ${R - 5} 10 L ${R + 5} 10 Z`} fill={WHITE} />
      <circle cx={x} cy={y} r={7} fill={d > FULL_M ? 'none' : color} stroke={color} strokeWidth={2} />
    </svg>
  );
}

function Row({ label, value, color = WHITE }: { label: string; value: string; color?: string }) {
  return (
    <div style={{ display: 'flex', gap: 10, justifyContent: 'space-between' }}>
      <span style={{ color: LABEL }}>{label}</span>
      <span style={{ color }}>{value}</span>
    </div>
  );
}

export const GuideNavHud = memo(function GuideNavHud() {
  const { t } = useTranslation();
  const guide = useGuideStore((s) => s.guides.find((g) => g.activeGuide && g.visible));
  const lat = useTelemetryStore((s) => s.position.lat);
  const lon = useTelemetryStore((s) => s.position.lon);
  const altMsl = useTelemetryStore((s) => s.position.alt);
  const relAlt = useTelemetryStore((s) => s.position.relativeAlt);
  const gs = useTelemetryStore((s) => s.vfrHud.groundspeed);
  const headingDeg = useTelemetryStore((s) => s.vfrHud.heading);
  const climb = useTelemetryStore((s) => s.vfrHud.climb);
  const approach = useApproachContext();
  const imperial = useHudStore((s) => s.config.units === 'imperial');
  const enabled = useHudStore((s) => s.config.overlays.guidePanel);
  const [boxRef, size] = useBoxSize();
  const short = Math.min(size.w, size.h);
  const compact = short > 0 && short < COMPACT_BELOW_PX;
  const k = overlayScale(short || 420);
  const runway = guide ? isRunway(guide) : false;
  const thr = guide && runway ? runwayEnds(guide).threshold : null;
  const sampler = useTerrainSampler(thr?.lat ?? 0, thr?.lng ?? 0, runway);
  const hasFix = lat !== 0 || lon !== 0;

  const view = useMemo(() => {
    if (!guide || !hasFix) return null;
    const veh = { lat, lon, altMsl };
    const kind = guide.kind ?? 'polygon';
    if (runway && thr) {
      const ground = sampler?.(thr.lat, thr.lng);
      const thrMsl = ground != null && Number.isFinite(ground) ? ground : altMsl - relAlt;
      const ctx = approach(guide);
      const nav = approachNav(guide, { ...veh, headingDeg }, thrMsl, ctx.hoverM);
      return { type: 'approach' as const, nav, ctx };
    }
    if (kind === 'line' && guide.polygon.length >= 2) return { type: 'line' as const, nav: lineNav(guide, veh) };
    if (kind === 'polygon' && guide.polygon.length >= 3) {
      const nav = areaNav(guide, veh);
      return { type: 'area' as const, nav, level: areaLevel(nav, guide.role === 'nofly') };
    }
    return null;
  }, [guide, hasFix, lat, lon, altMsl, relAlt, runway, thr, sampler, approach, headingDeg]);

  if (!enabled || !guide || !view) return <div ref={boxRef} className="pointer-events-none absolute inset-0" />;

  const box = (border: string, children: ReactNode, line: string) =>
    compact ? (
      <div
        style={{
          position: 'absolute',
          left: 6,
          bottom: 6,
          maxWidth: 'calc(100% - 12px)',
          padding: '1px 6px',
          border: `1px solid ${border}`,
          borderRadius: 4,
          background: 'rgba(0,0,0,0.55)',
          fontFamily: 'ui-monospace, Menlo, monospace',
          fontSize: 10,
          fontWeight: 700,
          lineHeight: '14px',
          color: WHITE,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          textShadow: SHADOW,
        }}
        data-testid="guide-nav-compact"
      >
        {line}
      </div>
    ) : (
      <div
        data-guide-box
        style={{
          position: 'absolute',
          right: '27%',
          top: '13.5%',
          minWidth: 170,
          padding: '6px 10px',
          border: `1px solid ${border}`,
          borderRadius: 6,
          background: 'rgba(0,0,0,0.5)',
          fontFamily: 'ui-monospace, Menlo, monospace',
          fontSize: 13,
          fontWeight: 700,
          lineHeight: '19px',
          textShadow: SHADOW,
          transform: `scale(${k})`,
          transformOrigin: 'top right',
        }}
      >
        {children}
      </div>
    );

  if (view.type === 'approach' && view.ctx.profile !== 'glide' && (view.ctx.profile === 'vertical' || view.nav.distM < VERTICAL_CUE_M)) {
    const { nav, ctx } = view;
    const drift = Math.hypot(nav.spotFwdM, nav.spotRightM);
    const over = drift < 2;
    return (
      <div ref={boxRef} className="pointer-events-none absolute inset-0" data-testid="guide-nav-hud">
        {box(
          ACTIVE_NAV_COLOR,
          <>
            <div style={{ color: ACTIVE_NAV_COLOR }}>{t('camera:guideNav.landingSpot', { n: nav.designator })}</div>
            {guide.name && <div style={{ color: LABEL, fontSize: 11, fontWeight: 600 }}>{guide.name.slice(0, 22)}</div>}
            <Row label={t('camera:guideNav.hgt')} value={fmtDist(Math.max(0, nav.heightAboveM), imperial)} color={ctx.profile === 'vtol' && nav.heightAboveM > ctx.hoverM + 10 ? AMBER : WHITE} />
            <Row label={t('camera:guideNav.drift')} value={fmtDist(drift, imperial)} color={over ? GREEN : drift > 10 ? AMBER : WHITE} />
            <Row label={t('camera:guideNav.brg')} value={fmtBrg(nav.bearingToSpotDeg)} />
            <Row label={t('camera:guideNav.vs')} value={`${climb >= 0 ? '+' : ''}${(imperial ? climb * 196.85 : climb).toFixed(imperial ? 0 : 1)} ${imperial ? 'fpm' : 'm/s'}`} />
          </>,
          `${t('camera:guideNav.landingSpot', { n: nav.designator })} · ${t('camera:guideNav.hgt')} ${fmtDist(Math.max(0, nav.heightAboveM), imperial)} · ${t('camera:guideNav.drift')} ${fmtDist(drift, imperial)}`,
        )}
        {!compact && (
          <div style={{ position: 'absolute', left: '50%', top: '78%', transform: `translate(-50%, -50%) scale(${k})` }}>
            <HoverTarget fwdM={nav.spotFwdM} rightM={nav.spotRightM} over={over} />
          </div>
        )}
      </div>
    );
  }

  if (view.type === 'approach') {
    const { nav } = view;
    const locFrac = nav.locDevDeg / LOC_FULL_SCALE_DEG;
    const gpFrac = -nav.gpDevDeg / GP_FULL_SCALE_DEG;
    const onCourse = Math.abs(locFrac) < 0.25 && Math.abs(gpFrac) < 0.25;
    const eta = gs > 1 ? nav.distM / gs : NaN;
    return (
      <div ref={boxRef} className="pointer-events-none absolute inset-0" data-testid="guide-nav-hud">
        {box(
          ACTIVE_NAV_COLOR,
          <>
            <div style={{ color: ACTIVE_NAV_COLOR }}>{t('camera:guideNav.approach', { n: nav.designator })}</div>
            {guide.name && <div style={{ color: LABEL, fontSize: 11, fontWeight: 600 }}>{guide.name.slice(0, 22)}</div>}
            <Row label={t('camera:guideNav.threshold')} value={`${fmtDist(nav.distM, imperial)} · ${fmtTime(eta)}`} />
            {nav.onApproach ? (
              <Row label={t('camera:guideNav.glidePath', { deg: nav.glidePathDeg.toFixed(1) })} value={fmtHeight(nav.heightDevM, imperial)} color={onCourse ? GREEN : WHITE} />
            ) : (
              <div style={{ color: AMBER }}>{t('camera:guideNav.offApproach')}</div>
            )}
            {view.ctx.profile === 'vtol' && <Row label={t('camera:guideNav.hover')} value={fmtDist(view.ctx.hoverM, imperial)} />}
          </>,
          `${t('camera:guideNav.approach', { n: nav.designator })} · ${fmtDist(nav.distM, imperial)} · ${fmtTime(eta)}${nav.onApproach ? '' : ` · ${t('camera:guideNav.offApproach')}`}`,
        )}
        {nav.onApproach && !compact && (
          <>
            <div style={{ position: 'absolute', left: '50%', top: '81%', transform: `translate(-50%, -50%) scale(${k})`, display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ ...SCALE_LABEL, order: -1 }}>{t('camera:guideNav.loc')}</span>
              <DeviationScale frac={-locFrac} color={ACTIVE_NAV_COLOR} />
            </div>
            <div style={{ position: 'absolute', left: '76%', top: '50%', transform: `translate(-50%, -50%) scale(${k})`, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
              <span style={SCALE_LABEL}>{t('camera:guideNav.gp')}</span>
              <DeviationScale vertical frac={gpFrac} color={ACTIVE_NAV_COLOR} />
            </div>
          </>
        )}
      </div>
    );
  }

  if (view.type === 'line') {
    const { nav } = view;
    const frac = nav.xtkM / XTK_FULL_SCALE_M;
    const eta = gs > 1 ? nav.toGoM / gs : NaN;
    const side = nav.xtkM >= 0 ? t('camera:guideNav.right') : t('camera:guideNav.left');
    return (
      <div ref={boxRef} className="pointer-events-none absolute inset-0" data-testid="guide-nav-hud">
        {box(
          ACTIVE_NAV_COLOR,
          <>
            <div style={{ color: ACTIVE_NAV_COLOR }}>{guide.name.slice(0, 18)}</div>
            <Row label={t('camera:guideNav.xtk')} value={`${fmtDist(Math.abs(nav.xtkM), imperial)} ${side}`} color={Math.abs(frac) < 0.25 ? GREEN : WHITE} />
            <Row label={t('camera:guideNav.dtg')} value={fmtDist(nav.toGoM, imperial)} />
            <Row label={t('camera:guideNav.brg')} value={fmtBrg(nav.bearingToEndDeg)} />
            <Row label={t('camera:guideNav.eta')} value={fmtTime(eta)} />
          </>,
          `${guide.name.slice(0, 18)} · ${t('camera:guideNav.xtk')} ${fmtDist(Math.abs(nav.xtkM), imperial)} ${side} · ${t('camera:guideNav.dtg')} ${fmtDist(nav.toGoM, imperial)}`,
        )}
        {!compact && (
          <div style={{ position: 'absolute', left: '50%', top: '81%', transform: `translate(-50%, -50%) scale(${k})` }}>
            <DeviationScale frac={-frac} color={ACTIVE_NAV_COLOR} />
          </div>
        )}
      </div>
    );
  }

  const { nav, level } = view;
  const color = level === 'warning' ? RED : level === 'caution' ? AMBER : ACTIVE_NAV_COLOR;
  const nofly = guide.role === 'nofly';
  const state = nofly && nav.inside
    ? t('camera:guideNav.inNofly')
    : nav.edgeM < 5
      ? t('camera:guideNav.crossing')
      : nav.inside
        ? t('camera:guideNav.inside')
        : t('camera:guideNav.outside');
  return (
    <div ref={boxRef} className="pointer-events-none absolute inset-0" data-testid="guide-nav-hud">
      {box(
        color,
        <>
          <div style={{ color: ACTIVE_NAV_COLOR }}>{guide.name.slice(0, 18)}</div>
          <div style={{ color: level === 'normal' ? WHITE : color }}>{state}</div>
          <Row label={t('camera:guideNav.edge')} value={fmtDist(nav.edgeM, imperial)} color={nav.edgeM < AREA_CAUTION_M ? color : WHITE} />
          <Row label={t('camera:guideNav.brg')} value={fmtBrg(nav.edgeBearingDeg)} />
        </>,
        `${guide.name.slice(0, 18)} · ${state} · ${t('camera:guideNav.edge')} ${fmtDist(nav.edgeM, imperial)}`,
      )}
    </div>
  );
});

/** Active ROI (SPI) readout; sits under the guide box when a guide is active. */
export const RoiNavHud = memo(function RoiNavHud() {
  const { t } = useTranslation();
  const roi = useRoiTargetStore((s) => s.target);
  const guideActive = useGuideStore((s) => s.guides.some((g) => g.activeGuide && g.visible));
  // Subscribed only so that switching the guide box off re-measures.
  useHudStore((s) => s.config.overlays.guidePanel);
  const cardRef = useRef<HTMLDivElement>(null);
  const [underGuide, setUnderGuide] = useState<number | null>(null);
  const lat = useTelemetryStore((s) => s.position.lat);
  const lon = useTelemetryStore((s) => s.position.lon);
  const gs = useTelemetryStore((s) => s.vfrHud.groundspeed);
  const imperial = useHudStore((s) => s.config.units === 'imperial');
  const enabled = useHudStore((s) => s.config.overlays.roiPanel);
  const [boxRef, size] = useBoxSize();
  const short = Math.min(size.w, size.h);
  const compact = short > 0 && short < COMPACT_BELOW_PX;
  const k = overlayScale(short || 420);
  // The guide box grows and shrinks with its kind, so sit under whatever it measures now.
  useLayoutEffect(() => {
    const guideBox = cardRef.current?.parentElement?.parentElement?.querySelector<HTMLElement>('[data-guide-box]');
    const next = guideBox ? guideBox.offsetTop + guideBox.offsetHeight * k + 6 : null;
    if (next !== underGuide) setUnderGuide(next);
  });
  if (!enabled || !roi || (lat === 0 && lon === 0)) return <div ref={boxRef} className="pointer-events-none absolute inset-0" />;
  const distM = haversineMeters(lat, lon, roi.lat, roi.lon);
  const eta = gs > 1 ? distM / gs : NaN;
  return (
    <div ref={boxRef} className="pointer-events-none absolute inset-0" data-testid="roi-nav-hud">
      {compact ? (
        <div
          style={{
            position: 'absolute',
            left: 6,
            bottom: guideActive ? 26 : 6,
            maxWidth: 'calc(100% - 12px)',
            padding: '1px 6px',
            border: `1px solid ${ACTIVE_NAV_COLOR}`,
            borderRadius: 4,
            background: 'rgba(0,0,0,0.55)',
            fontFamily: 'ui-monospace, Menlo, monospace',
            fontSize: 10,
            fontWeight: 700,
            lineHeight: '14px',
            color: WHITE,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            textShadow: SHADOW,
          }}
          data-testid="roi-nav-compact"
        >
          {`${t('camera:guideNav.roi')} · ${fmtDist(distM, imperial)} · ${fmtTime(eta)}`}
        </div>
      ) : (
      <div
        ref={cardRef}
        style={{
          position: 'absolute',
          right: '27%',
          top: underGuide ?? '13.5%',
          minWidth: 170,
          padding: '6px 10px',
          border: `1px solid ${ACTIVE_NAV_COLOR}`,
          borderRadius: 6,
          background: 'rgba(0,0,0,0.5)',
          fontFamily: 'ui-monospace, Menlo, monospace',
          fontSize: 13,
          fontWeight: 700,
          lineHeight: '19px',
          textShadow: SHADOW,
          transform: `scale(${k})`,
          transformOrigin: 'top right',
        }}
      >
        <div style={{ color: ACTIVE_NAV_COLOR }}>{t('camera:guideNav.roi')}</div>
        <Row label={t('camera:guideNav.dist')} value={fmtDist(distM, imperial)} />
        <Row label={t('camera:guideNav.brg')} value={fmtBrg(bearingDeg(lat, lon, roi.lat, roi.lon))} />
        <Row label={t('camera:guideNav.eta')} value={fmtTime(eta)} />
      </div>
      )}
    </div>
  );
});
