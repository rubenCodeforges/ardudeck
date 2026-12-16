import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { rcFunctionsFromParams, usePseudoTxStore } from '../../stores/pseudo-tx-store';
import { configOf, drawingOf, isIdentified, type ControllerProfile, type PartConfig } from '../../input/controller-config';
import { isSwitch, positionOf, readControl } from '../../input/input-engine';
import { isRadio, isRoverController } from '../../input/input-catalog';
import { useParameterStore } from '../../stores/parameter-store';
import { controlName } from '../../input/control-names';
import { functionLabel } from '../../input/function-names';
import { loadArt, poseArt, splitLabels, uncross } from './controller-art';

const HOT_MS = 700;
const MAX_REORDERS = 12;
const NO_INPUT = { axes: [], buttons: [] };
/** Where a label line starts, its elbow, and how drawing units map to the figure. */
interface Wire { x: number; y: number; elbow: number; sx: number; ox: number; sy: number; oy: number }

interface StageProps {
  deviceKey: string;
  profile: ControllerProfile;
  selected: string;
  /** The control the pilot is being asked to move. */
  asking: string | null;
  onPick: (id: string) => void;
  /** A control was moved on the real thing. */
  onMoved: (id: string) => void;
}

/** The drawing with its labels. It follows the real controller outside React, once per screen refresh. */
export function ControllerStage({ deviceKey, profile, selected, asking, onPick, onMoved }: StageProps): JSX.Element {
  const { t } = useTranslation();
  const drawing = useMemo(() => drawingOf(profile), [profile]);
  const cfg = configOf(profile);
  const rover = isRoverController(profile.layout);
  const [svg, setSvg] = useState('');
  const [order, setOrder] = useState<[string[], string[]]>([[], []]);
  const [size, setSize] = useState(0);
  const figRef = useRef<HTMLDivElement>(null);
  const artRef = useRef<HTMLDivElement>(null);
  const leadRef = useRef<SVGSVGElement>(null);
  const labels = useRef(new Map<string, HTMLButtonElement>());
  const tries = useRef({ key: '', n: 0 });
  const wires = useRef(new Map<string, { path: Element; geo: Wire }>());
  const els = useRef(new Map<string, Element>());
  const now = useRef({ profile, selected, asking, onMoved });
  now.current = { profile, selected, asking, onMoved };
  const shapeKey = `${profile.layout}|${JSON.stringify(profile.shape)}|${profile.name}`;

  useEffect(() => {
    let live = true;
    void loadArt(drawing, profile.layout, t).then((s) => {
      if (!live) return;
      setOrder(splitLabels(drawing.parts));
      setSvg(s);
    });
    return () => { live = false; };
    // Assignments do not change the picture, only the model and its shape do.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shapeKey, t]);

  useEffect(() => {
    const fig = figRef.current;
    if (!fig) return;
    const ro = new ResizeObserver(() => setSize((n) => n + 1));
    ro.observe(fig);
    return () => ro.disconnect();
  }, []);

  const art = useMemo(() => ({ __html: svg }), [svg]);

  // Label lines: put the labels in an order where no two lines cross, then draw them.
  useLayoutEffect(() => {
    const root = artRef.current?.querySelector('svg');
    const fig = figRef.current?.getBoundingClientRect();
    const lead = leadRef.current;
    const m = root?.getScreenCTM();
    els.current.clear();
    root?.querySelectorAll<SVGElement>('.ctl').forEach((e) => {
      for (const id of (e.dataset['p'] ?? e.dataset['s'] ?? '').split(' ')) if (id) els.current.set(id, e);
    });
    wires.current.clear();
    if (!lead) return;
    lead.replaceChildren();
    if (!root || !m || !fig?.width || getComputedStyle(lead).display === 'none') return;
    const part = new Map(drawing.parts.map((p) => [p.id, p]));
    const ids = order.flat();
    const slots = order.flatMap((col, side) => col.flatMap((id): Array<[number, number]> => {
      const b = labels.current.get(id)?.getBoundingClientRect();
      return b ? [[side === 0 ? b.right + 12 : b.left - 12, b.top + b.height / 2]] : [];
    }));
    const ready = slots.length === ids.length && ids.every((id) => part.has(id));
    const sorted = ready ? uncross(ids, slots, (id) => [part.get(id)!.x * m.a + m.e, part.get(id)!.y * m.d + m.f]) : ids;
    const arranged: [string[], string[]] = [sorted.slice(0, order[0].length), sorted.slice(order[0].length)];
    // Swapping labels of different heights moves the rest, so it could go back and forth for ever.
    const key = `${size}|${svg.length}`;
    if (tries.current.key !== key) tries.current = { key, n: 0 };
    if (tries.current.n < MAX_REORDERS && arranged.some((col, i) => col.join() !== order[i]!.join())) {
      tries.current.n++;
      setOrder(arranged);
      return;
    }
    order.forEach((col, side) => col.forEach((id) => {
      const p = part.get(id);
      const b = labels.current.get(id)?.getBoundingClientRect();
      if (!p || !b) return;
      const x = (side === 0 ? b.right : b.left) - fig.left;
      const geo: Wire = { x, y: b.top + b.height / 2 - fig.top, elbow: x + (side === 0 ? 12 : -12), sx: m.a, ox: m.e - fig.left, sy: m.d, oy: m.f - fig.top };
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', wirePath(geo, p.x, p.y));
      lead.append(path);
      wires.current.set(id, { path, geo });
    }));
  }, [svg, order, size, drawing]);

  useEffect(() => {
    let raf = 0;
    const hot = new Map<string, number>();
    const base = new Map<string, number>();
    const last = new Map<string, number>();
    const frame = (time: number) => {
      raf = requestAnimationFrame(frame);
      const root = artRef.current?.querySelector('svg');
      if (!root) return;
      const { profile: p, selected: sel, asking: ask, onMoved: moved } = now.current;
      const raw = usePseudoTxStore.getState().devices.find((d) => d.key === deviceKey) ?? NO_INPUT;
      const c = configOf(p);
      const d = drawingOf(p);
      const values = new Map<string, number>();
      let top: string | null = null;
      let best = 0;
      for (const q of d.parts) {
        const bind = c[q.id];
        const v = bind ? readControl(bind.bind, raw, deviceKey, bind.rest) : null;
        if (v === null) continue;
        values.set(q.id, v);
        const from = base.get(q.id);
        if (from === undefined) {
          base.set(q.id, v);
          last.set(q.id, v);
          continue;
        }
        if (isSwitch(q.kind) || q.kind === 'bt') {
          if (positionOf(q.kind, v) !== positionOf(q.kind, last.get(q.id)!)) {
            hot.set(q.id, time + HOT_MS);
            if (v > 0.5 || q.kind !== 'bt') { top = q.id; best = 9; }
          } else if (q.kind === 'bt' && v > 0.5) hot.set(q.id, time + 250);
        } else if (Math.abs(v - from) > 0.22) {
          hot.set(q.id, time + HOT_MS);
          if (Math.abs(v - from) > best) { best = Math.abs(v - from); top = q.id; }
          base.set(q.id, v);
        } else if (Math.abs(v) < 0.05 && !((hot.get(q.id) ?? 0) > time)) base.set(q.id, v);
        last.set(q.id, v);
      }
      if (top) moved(top);

      const rest = new Map(d.parts.map((q) => [q.id, isSwitch(q.kind) && q.kind !== 'gr' ? -1 : 0]));
      const turn = isRadio(p.layout) ? stickSigns(c) : null;
      const follow = poseArt(root, d, p.layout, els.current, (id) => (values.get(id) ?? rest.get(id) ?? 0) * (turn?.get(id) ?? 1));
      for (const q of d.parts) {
        const w = wires.current.get(q.id);
        if (follow && q.rot && w) {
          const [x, y] = follow(q);
          w.path.setAttribute('d', wirePath(w.geo, x, y));
        }
        const isHot = (hot.get(q.id) ?? 0) > time;
        for (const e of [labels.current.get(q.id), w?.path]) {
          e?.classList.toggle('hot', isHot);
          e?.classList.toggle('sel', q.id === sel);
        }
      }
      for (const e of new Set(els.current.values())) {
        const ids = ((e as SVGElement).dataset['p'] ?? (e as SVGElement).dataset['s'] ?? '').split(' ');
        e.classList.toggle('hot', ids.some((i) => (hot.get(i) ?? 0) > time));
        e.classList.toggle('sel', ids.includes(sel));
        e.classList.toggle('ask', ask !== null && ids.includes(ask));
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [deviceKey, svg]);

  const parts = new Map(drawing.parts.map((p) => [p.id, p]));
  const column = (ids: string[]) => (
    <div className="cu-col">
      {ids.map((id) => {
        const p = parts.get(id);
        const c = cfg[id];
        if (!p || !c) return null;
        const known = isIdentified(c);
        const name = controlName(p.name, t);
        return (
          <button
            key={id}
            type="button"
            ref={(e) => rememberLabel(labels, id, e)}
            className={`cu-lab ${c.fn ? 'set' : ''} ${known ? '' : 'unk'}`}
            aria-pressed={id === selected}
            onClick={() => onPick(id)}
          >
            <span>{name}</span>
            <span className="f">{!known ? t('input:ctrl.identify') : c.fn ? functionLabel(c, rover, t) : '–'}</span>
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="cu-fig" ref={figRef}>
      <svg className="cu-lead" ref={leadRef} aria-hidden="true" />
      {column(order[0])}
      <div
        ref={artRef}
        className={`cu-art ${profile.layout === 'cr' ? '' : 'real'}`}
        role="img"
        aria-label={t('input:ctrl.drawing', { name: profile.name })}
        onClick={(e) => {
          const g = (e.target as Element).closest<SVGElement>('.ctl');
          const id = (g?.dataset['p'] ?? g?.dataset['s'])?.split(' ')[0];
          if (id) onPick(id);
        }}
        // Our own drawing files, never anything from a device or the network.
        dangerouslySetInnerHTML={art}
      />
      {column(order[1])}
    </div>
  );
}

function wirePath(g: Wire, x: number, y: number): string {
  return `M${g.x} ${g.y}H${g.elbow}L${(x * g.sx + g.ox).toFixed(1)} ${(y * g.sy + g.oy).toFixed(1)}`;
}

/**
 * A radio sends whatever its model is set to, so its sticks are drawn by what the vehicle gets: nose down is drawn as forward.
 * A stick drawn the wrong way round means the vehicle would get it the wrong way round too, and Reverse fixes both.
 */
function stickSigns(cfg: Record<string, PartConfig>): Map<string, number> {
  const roles = rcFunctionsFromParams();
  const params = useParameterStore.getState().parameters;
  const signs = new Map<string, number>();
  for (const [id, c] of Object.entries(cfg)) {
    if (c.fn !== 'roll' && c.fn !== 'pitch' && c.fn !== 'throttle' && c.fn !== 'yaw') continue;
    const vehicle = params.get(`RC${roles[c.fn]}_REVERSED`)?.value === 1 ? -1 : 1;
    signs.set(id, (c.rev ? -1 : 1) * vehicle * (c.fn === 'pitch' ? -1 : 1));
  }
  return signs;
}

function rememberLabel(map: MutableRefObject<Map<string, HTMLButtonElement>>, id: string, e: HTMLButtonElement | null): void {
  if (e) map.current.set(id, e);
  else map.current.delete(id);
}
