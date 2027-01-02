import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFcOsdStore } from '../../stores/fc-osd-store';
import { ui } from '../ui/ui-hooks';

const BAUDS = [115200, 230400, 460800, 921600, 57600];
const FIELD = 'w-full min-w-0 rounded border border-subtle bg-surface-input px-1.5 py-0.5 text-[11px] text-content disabled:opacity-60';

/** Where the flight controller's own OSD comes from, for drawing it over the synthetic view. */
export function FcOsdPicker() {
  const { t } = useTranslation();
  const s = useFcOsdStore();
  const [ports, setPorts] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const on = s.status.state !== 'off';

  useEffect(() => {
    void window.electronAPI.listPorts().then((list) => setPorts(list.map((p) => p.path))).catch(() => setPorts([]));
  }, []);

  const choices = s.port && !ports.includes(s.port) ? [s.port, ...ports] : ports;
  const ready = s.kind === 'serial' ? s.port !== '' : s.host.trim() !== '' && s.tcpPort > 0 && s.tcpPort < 65536;
  const toggle = async () => {
    setBusy(true);
    await (on ? s.stop() : s.start()).catch(() => {});
    setBusy(false);
  };

  return (
    <div className="mb-1 space-y-1 border-b border-subtle px-1.5 pb-2">
      <div className="pt-1 text-[10px] uppercase tracking-wide text-content-tertiary">{t('camera:fcOsd.title')}</div>
      <div {...ui('segmented')} className="flex overflow-hidden rounded-md border border-subtle">
        {(['serial', 'tcp'] as const).map((kind) => (
          <button
            {...ui('segment', { active: s.kind === kind })}
            key={kind}
            type="button"
            disabled={on}
            onClick={() => s.patch({ kind })}
            className={`flex-1 px-1.5 py-0.5 text-[11px] transition-colors disabled:opacity-60 ${s.kind === kind ? 'bg-surface-raised text-content' : 'text-content-secondary hover:bg-surface-raised'}`}
          >{t(`camera:fcOsd.${kind}`)}</button>
        ))}
      </div>
      {s.kind === 'serial' ? (
        <div className="grid grid-cols-[1fr_76px] gap-1">
          <select aria-label={t('camera:fcOsd.port')} className={FIELD} disabled={on} value={s.port} onChange={(e) => s.patch({ port: e.target.value })}>
            <option value="">{t('camera:fcOsd.choosePort')}</option>
            {choices.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          <select aria-label={t('camera:fcOsd.baud')} className={FIELD} disabled={on} value={s.baud} onChange={(e) => s.patch({ baud: Number(e.target.value) })}>
            {BAUDS.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
        </div>
      ) : (
        <div className="grid grid-cols-[1fr_76px] gap-1">
          <input aria-label={t('camera:fcOsd.host')} className={FIELD} disabled={on} value={s.host} onChange={(e) => s.patch({ host: e.target.value })} />
          <input aria-label={t('camera:fcOsd.port')} className={FIELD} disabled={on} type="number" min={1} max={65535} value={s.tcpPort} onChange={(e) => s.patch({ tcpPort: Number(e.target.value) })} />
        </div>
      )}
      <label className="flex cursor-pointer items-center gap-2 py-0.5 text-[11px] text-content">
        <input type="checkbox" checked={s.hideOwnHud} onChange={(e) => s.patch({ hideOwnHud: e.target.checked })} className="accent-blue-500" />
        {t('camera:fcOsd.hideOwnHud')}
      </label>
      <button
        {...ui('button', { variant: on ? 'ghost' : 'primary' })}
        type="button"
        disabled={busy || (!on && !ready)}
        onClick={() => void toggle()}
        className={`w-full rounded px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-50 ${on ? 'bg-surface-raised text-content' : 'bg-blue-600 text-white hover:bg-blue-500'}`}
      >{t(on ? 'camera:fcOsd.stop' : 'camera:fcOsd.start')}</button>
      {on && (
        <div className={`text-[10px] leading-snug ${s.status.state === 'live' ? 'text-emerald-400' : 'text-amber-400'}`}>
          {t(`camera:fcOsd.state.${s.status.state}`)}
          {s.status.error && <span className="block break-words text-content-tertiary">{s.status.error}</span>}
        </div>
      )}
      {s.status.state !== 'live' && <div className="text-[10px] leading-snug text-content-tertiary">{t('camera:fcOsd.hint')}</div>}
    </div>
  );
}
