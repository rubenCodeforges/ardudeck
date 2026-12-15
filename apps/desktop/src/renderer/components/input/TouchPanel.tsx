import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { usePseudoTxStore } from '../../stores/pseudo-tx-store';
import type { TouchSettings } from '../../input/input-settings';

interface PenState { type: string; pressure: number; tiltX: number; tiltY: number; x: number; y: number; down: boolean }

export function TouchPanel(): JSX.Element {
  const { t } = useTranslation();
  const touch = usePseudoTxStore((s) => s.settings.touch);
  const set = (p: Partial<TouchSettings>) => usePseudoTxStore.getState().updateSettings({ touch: { ...touch, ...p } });
  const [pen, setPen] = useState<PenState | null>(null);
  const [palmBlocked, setPalmBlocked] = useState(false);
  const padRef = useRef<HTMLDivElement>(null);

  const read = (e: ReactPointerEvent, down: boolean) => {
    const r = padRef.current?.getBoundingClientRect();
    if (!r) return;
    if (touch.palmRejection && e.pointerType === 'touch' && ((pen?.down && pen.type === 'pen') || e.width > 40)) { setPalmBlocked(true); return; }
    setPalmBlocked(false);
    setPen({ type: e.pointerType, pressure: e.pressure, tiltX: e.tiltX, tiltY: e.tiltY, x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, down });
  };
  const size = touch.size === 'small' ? 120 : touch.size === 'large' ? 180 : 150;
  const isPen = pen?.type === 'pen';
  const clamp = (v: number) => Math.max(-1, Math.min(1, v));
  const rx = pen ? (isPen && touch.penTilt === 'rollPitch' ? clamp(pen.tiltX / 45) : clamp(pen.x * 2 - 1)) : 0;
  const ry = pen ? (isPen && touch.penTilt === 'rollPitch' ? clamp(pen.tiltY / 45) : clamp(pen.y * 2 - 1)) : 0;
  const pressure = isPen && pen ? Math.round(pen.pressure * 100) : 0;
  const thr = isPen && pen && touch.penPressure === 'throttle' ? 1 - 2 * pen.pressure : touch.throttleSpring ? 0 : 1;

  const toggle = (key: 'throttleSpring' | 'palmRejection' | 'penLiftIdle') => (
    <label className="cu-chk">
      <input type="checkbox" checked={touch[key]} onChange={(e) => set({ [key]: e.target.checked })} />
      <span>{t(`input:touch.${key}`)}<small>{t(`input:touch.${key}Hint`)}</small></span>
    </label>
  );
  const knob = (x: number, y: number, color: string, glow: boolean) => (
    <span className="absolute h-[30px] w-[30px] rounded-full transition-[left,top] duration-75" style={{ left: `calc(${(x + 1) * 50}% - 15px)`, top: `calc(${(y + 1) * 50}% - 15px)`, background: color, boxShadow: glow ? `0 0 0 6px ${color}40` : undefined }} />
  );

  return (
    <div className="cu-touch">
      <section>
        <h3>{t('input:touch.sticks')}</h3>
        <label className="cu-fld">{t('input:touch.size')}
          <select value={touch.size} onChange={(e) => set({ size: e.target.value as TouchSettings['size'] })}>
            {(['small', 'medium', 'large'] as const).map((s) => <option key={s} value={s}>{t(`input:touch.sizes.${s}`)}</option>)}
          </select>
        </label>
        {toggle('throttleSpring')}
      </section>
      <section>
        <h3>{t('input:touch.penTitle')}</h3>
        <label className="cu-fld">{t('input:touch.penPressure')}
          <select value={touch.penPressure} onChange={(e) => set({ penPressure: e.target.value as TouchSettings['penPressure'] })}>
            <option value="none">{t('input:touch.off')}</option><option value="throttle">{t('input:touch.pressureThrottle')}</option>
          </select>
        </label>
        <label className="cu-fld">{t('input:touch.penTilt')}
          <select value={touch.penTilt} onChange={(e) => set({ penTilt: e.target.value as TouchSettings['penTilt'] })}>
            <option value="none">{t('input:touch.off')}</option><option value="rollPitch">{t('input:touch.tiltRollPitch')}</option>
          </select>
        </label>
        {toggle('palmRejection')}
        {toggle('penLiftIdle')}
      </section>
      <section className="wide">
        <h3>{t('input:touch.preview')}</h3>
        <div
          ref={padRef}
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); read(e, true); }}
          onPointerMove={(e) => { if (pen?.down || e.pointerType === 'pen') read(e, pen?.down ?? false); }}
          onPointerUp={(e) => { if (touch.penLiftIdle || e.pointerType !== 'pen') setPen(null); else read(e, false); }}
          className="relative h-[340px] touch-none select-none overflow-hidden rounded-[10px] border border-subtle"
          style={{ background: 'var(--bg-inset)' }}
        >
          <div className="absolute bottom-12 left-6 rounded-full border-2 border-default bg-surface-raised/50" style={{ width: size, height: size }}>
            <span className="absolute left-1/2 top-0 h-full w-px bg-subtle" /><span className="absolute left-0 top-1/2 h-px w-full bg-subtle" />
            {knob(0, thr, '#10b981', false)}
            <span className="absolute -bottom-9 -left-6 -right-6 text-center text-[11px] text-content-secondary">{touch.throttleSpring ? t('input:touch.leftSpring') : t('input:touch.leftStays')}</span>
          </div>
          <div className="absolute bottom-12 right-6 rounded-full border-2 border-blue-500 bg-blue-500/10" style={{ width: size, height: size }}>
            <span className="absolute left-1/2 top-0 h-full w-px bg-subtle" /><span className="absolute left-0 top-1/2 h-px w-full bg-subtle" />
            {knob(rx, ry, '#3b82f6', !!pen?.down)}
            <span className="absolute -bottom-9 -left-6 -right-6 text-center text-[11px] text-content-secondary">{touch.penTilt === 'rollPitch' ? t('input:touch.rightTilt') : t('input:touch.rightDrag')}</span>
          </div>
          <div className="absolute left-1/2 top-5 flex -translate-x-1/2 items-center gap-2 rounded-full border border-default bg-surface-solid px-3 py-1 text-xs text-content-secondary">
            <span className={`h-2 w-2 rounded-full ${palmBlocked ? 'bg-amber-400' : pen?.down ? 'bg-blue-500' : 'bg-content-tertiary'}`} />
            {palmBlocked ? t('input:touch.palmIgnored') : pen?.down ? t('input:touch.down', { type: pen.type }) : t('input:touch.tryHere')}
          </div>
          {touch.penPressure === 'throttle' && (
            <div className="absolute bottom-10 left-1/2 flex w-[200px] -translate-x-1/2 flex-col items-center gap-1">
              <span className="text-[11px] text-content-secondary">{t('input:touch.pressureValue', { n: pressure })}</span>
              <span className="relative block h-2 w-full rounded bg-surface-raised"><span className="absolute inset-y-0 left-0 rounded bg-amber-400 transition-[width] duration-75" style={{ width: `${pressure}%` }} /></span>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
