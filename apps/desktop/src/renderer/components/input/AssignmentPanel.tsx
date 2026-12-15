import { useTranslation } from 'react-i18next';
import { usePseudoTxStore } from '../../stores/pseudo-tx-store';
import { calibrateAxis } from '../../utils/pseudo-tx';
import { configOf, drawingOf, isIdentified, type ControllerProfile, type PartConfig } from '../../input/controller-config';
import type { Part } from '../../input/controllers/types';
import { positionOf, readControl, shaped } from '../../input/input-engine';
import { isRadio, isRoverController } from '../../input/input-catalog';
import { controlName } from '../../input/control-names';
import { bindText, functionName, functionOptions, gearName, threeWay, valueText } from '../../input/function-names';
import { modesToOffer } from '../../input/input-actions';

/** What the control reads right now, after calibration; null when its controller is not there. */
function useLiveValue(deviceKey: string, profile: ControllerProfile, c: PartConfig): number | null {
  return usePseudoTxStore((s) => {
    const d = s.devices.find((x) => x.key === deviceKey);
    const v = d ? readControl(c.bind, d, deviceKey, c.rest) : null;
    return v !== null && c.bind[0] === 'a' ? calibrateAxis(v, profile.calibration[String(c.bind[1])]) : v;
  });
}

function Meter({ part, v }: { part: Part; v: number | null }): JSX.Element {
  const { t } = useTranslation();
  const x = v ?? 0;
  const ax = part.kind === 'ax';
  const at = positionOf(part.kind, x);
  const n = ax || part.kind === 'tr' || part.kind === 'pd' ? x : part.kind === 'gr' ? x / 7 : part.kind === 's3' ? at / 2 : part.kind === 's6' ? (at + 1) / 6 : at;
  const bar = ax ? { left: `${n < 0 ? 50 + n * 50 : 50}%`, width: `${Math.abs(n) * 50}%` } : { left: 0, width: `${n * 100}%` };
  return (
    <div className="cu-mrow">
      <div className="cu-meter"><i style={bar} />{ax && <u />}</div>
      <b>{v === null ? '–' : valueText(part.kind, v, t)}</b>
    </div>
  );
}

function Curve({ c, v }: { c: PartConfig; v: number | null }): JSX.Element {
  const { t } = useTranslation();
  const line = Array.from({ length: 41 }, (_, i) => {
    const x = i / 20 - 1;
    return `${i ? 'L' : 'M'}${(50 + x * 47).toFixed(1)} ${(50 - shaped(x, c) * 47).toFixed(1)}`;
  }).join('');
  const x = v ?? 0;
  return (
    <svg viewBox="0 0 100 100" role="img" aria-label={t('input:axis.curve')}>
      <path d="M50 0V100M0 50H100" stroke="var(--cu-line2)" strokeWidth={0.7} />
      <path d={line} fill="none" stroke="var(--cu-acc)" strokeWidth={2.5} />
      <circle cx={50 + x * 47} cy={50 - shaped(x, c) * 47} r={4.5} fill="var(--cu-ink)" />
    </svg>
  );
}

interface PanelProps {
  deviceKey: string;
  profile: ControllerProfile;
  partId: string;
  learning: boolean;
  /** Said once under the buttons, such as where a channel was moved from. */
  message: string;
  locked: boolean;
  onFunction: (fn: string) => void;
  /** `smooth` marks a slider being dragged, which is one undo step. */
  onPatch: (patch: Partial<PartConfig>, smooth?: boolean) => void;
  onLearn: () => void;
}

export function AssignmentPanel({ deviceKey, profile, partId, learning, message, locked, onFunction, onPatch, onLearn }: PanelProps): JSX.Element | null {
  const { t } = useTranslation();
  const part = drawingOf(profile).parts.find((p) => p.id === partId);
  const c = configOf(profile)[partId];
  if (!part || !c) return null;
  return <Panel {...{ deviceKey, profile, partId, learning, message, locked, onFunction, onPatch, onLearn }} part={part} c={c} title={controlName(part.name, t)} />;
}

function Panel({ deviceKey, profile, part, c, title, learning, message, locked, onFunction, onPatch, onLearn }: PanelProps & { part: Part; c: PartConfig; title: string }): JSX.Element {
  const { t } = useTranslation();
  const v = useLiveValue(deviceKey, profile, c);
  const plugged = usePseudoTxStore((s) => s.devices.some((d) => d.key === deviceKey && d.awake));
  const rover = isRoverController(profile.layout);
  const known = isIdentified(c);
  const ax = part.kind === 'ax';
  // In its Classic joystick mode EdgeTX sends channels 9 and up as buttons, so a knob or 3-way switch up there loses its positions.
  const onOffOnly = isRadio(profile.layout) && (ax || part.kind === 's3' || part.kind === 's6') && c.bind[0] === 'b';
  const offered = functionOptions(part.kind, rover);
  const options = offered.includes(c.fn) ? offered : [...offered, c.fn];
  const modes = modesToOffer(rover).map((m) => m.name);
  const modeSelect = (value: string, label: string, onChange: (m: string) => void, key?: number) => (
    <label className="cu-fld" key={key}>{label}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {(modes.includes(value) ? modes : [value, ...modes]).map((m) => <option key={m} value={m}>{m}</option>)}
      </select>
    </label>
  );
  const positions = part.kind === 'gr' ? 7 : 3;

  return (
    <fieldset disabled={locked}>
      <div>
        <h3>{title}</h3>
        <p className={`cu-src ${known ? '' : 'unk'}`}>{bindText(c.bind, t)}</p>
      </div>
      {onOffOnly && <p className="cu-note">{t('input:ctrl.onOffOnly')}</p>}
      <Meter part={part} v={v !== null && ax && c.rev ? -v : v} />
      <label className="cu-fld">{t('input:ctrl.whatItDoes')}
        <select value={c.fn} onChange={(e) => onFunction(e.target.value)}>
          {options.map((f) => <option key={f} value={f}>{functionName(f, rover, t)}</option>)}
        </select>
      </label>
      {c.fn === 'mode' && modeSelect(c.mode, t('input:ctrl.mode'), (mode) => onPatch({ mode }))}
      {c.fn === 'modes' && Array.from({ length: positions }, (_, i) =>
        modeSelect(c.modes[i] ?? modes[0] ?? '', part.kind === 'gr' ? gearName(i, t) : threeWay(i, t), (m) => {
          const next = Array.from({ length: positions }, (_x, j) => c.modes[j] ?? modes[0] ?? '');
          next[i] = m;
          onPatch({ modes: next });
        }, i))}
      {c.fn === 'disarm' && <p className="cu-note">{t('input:ctrl.disarmHold')}</p>}
      {c.fn === 'arm' && <p className="cu-note">{t('input:ctrl.armChecks')}</p>}
      {ax && (
        <>
          <div className="cu-tune">
            <div>
              <label className="cu-fld"><span>{t('input:ctrl.deadband', { n: c.db })}</span>
                <input type="range" min={0} max={20} value={c.db} onChange={(e) => onPatch({ db: Number(e.target.value) }, true)} />
              </label>
              <label className="cu-fld"><span>{t('input:ctrl.expo', { n: c.ex })}</span>
                <input type="range" min={0} max={100} value={c.ex} onChange={(e) => onPatch({ ex: Number(e.target.value) }, true)} />
              </label>
            </div>
            <Curve c={c} v={v} />
          </div>
          <label className="cu-chk"><input type="checkbox" checked={c.rev} onChange={(e) => onPatch({ rev: e.target.checked })} />{t('common:reverse')}</label>
        </>
      )}
      {part.kind === 'bt' && c.fn.startsWith('ch') && (
        <label className="cu-chk"><input type="checkbox" checked={c.toggle} onChange={(e) => onPatch({ toggle: e.target.checked })} />{t('input:ctrl.staysOn')}</label>
      )}
      <div className="cu-acts">
        <button type="button" className={`cu-btn ${learning ? 'on' : ''}`} disabled={!plugged} onClick={onLearn}>{learning ? t('input:ctrl.moveNow') : t('input:ctrl.learn')}</button>
        <button type="button" className="cu-btn" disabled={!c.fn} onClick={() => onFunction('')}>{t('common:clear')}</button>
      </div>
      <p className="cu-note" role="status">{locked ? t('input:ctrl.locked') : message}</p>
    </fieldset>
  );
}
