import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Gamepad2, X } from 'lucide-react';
import './controller.css';
import { usePseudoTxStore } from '../../stores/pseudo-tx-store';
import { GENERIC_IDS } from '../../input/input-catalog';
import { countWord } from '../../input/function-names';
import { isChanged, questionsFor } from '../../input/controller-config';
import { ControllerAction, ControllerStateLine, useControllerState, useOpenInput } from './take-control';

const KNOWN_CLOSES_MS = 7000;

/** The controller's name in the top bar, only while one is plugged in. */
export function ControllerPill(): JSX.Element | null {
  const { t } = useTranslation();
  const { key, name, state } = useControllerState();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const openInput = useOpenInput();

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  useEffect(() => { if (!key) setOpen(false); }, [key]);

  if (!key) return null;
  const goToLayout = () => { setOpen(false); openInput(); };
  return (
    <div ref={ref} className="cu relative">
      <button type="button" className={`cu-pill ${state === 'flying' ? 'fly' : ''}`} aria-expanded={open} aria-haspopup="dialog"
        onClick={() => { if (!open) usePseudoTxStore.getState().dismissNotice(); setOpen(!open); }}>
        <Gamepad2 className="h-[18px] w-[18px] shrink-0" strokeWidth={1.7} />
        <span className="nm">{name}</span>
        <i className={`cu-dot ${state === 'flying' ? 'fly' : state === 'ready' ? 'ok' : ''}`} />
      </button>
      {open && (
        <div className="cu-pop" role="dialog" aria-label={name}>
          <ControllerStateLine />
          <div className="flex flex-wrap gap-2">
            <ControllerAction onOpen={goToLayout} />
            {state !== 'unknown' && <button type="button" className="cu-btn sm" onClick={goToLayout}>{t('input:notice.change')}</button>}
          </div>
        </div>
      )}
    </div>
  );
}

/** Says a controller turned up, on whatever screen is open. It never takes the vehicle. */
export function ControllerNotice(): JSX.Element | null {
  const { t } = useTranslation();
  const notice = usePseudoTxStore((s) => s.notice);
  const profile = usePseudoTxStore((s) => (s.notice ? s.settings.controllers[s.notice.key] : undefined));
  const openInput = useOpenInput();
  const dismiss = () => usePseudoTxStore.getState().dismissNotice();
  const at = notice?.kind === 'saved' ? notice.at : null;

  useEffect(() => {
    if (at === null) return;
    const id = setTimeout(() => usePseudoTxStore.getState().dismissNotice(), KNOWN_CLOSES_MS);
    return () => clearTimeout(id);
  }, [at]);

  if (!notice || !profile) return null;
  const unknown = notice.kind === 'unknown';
  const count = questionsFor(profile).length;
  const text = unknown
    ? t(GENERIC_IDS.has(profile.layout) ? 'input:notice.unknown' : 'input:notice.partly', { count, num: countWord(count, t) })
    : t(isChanged(profile) || profile.taught ? 'input:notice.saved' : 'input:notice.ready');
  const open = () => {
    usePseudoTxStore.getState().pickController(notice.key);
    dismiss();
    openInput();
  };
  return (
    <div key={notice.at} className={`cu cu-toast ${unknown ? '' : 'ok'}`} role="status">
      <div className="h">
        <Gamepad2 strokeWidth={1.7} />
        <div>
          <b>{t(unknown ? 'input:notice.unknownTitle' : 'input:notice.readyTitle', { name: profile.name })}</b>
          <p>{text}</p>
        </div>
        <button type="button" className="x" onClick={dismiss} aria-label={t('common:close')}><X className="h-4 w-4" /></button>
      </div>
      <div className="a">
        {notice.kind !== 'saved' && (
          <button type="button" className="q" onClick={() => usePseudoTxStore.getState().ignoreController(notice.key)}>{t('input:notice.ignore')}</button>
        )}
        {unknown
          ? <button type="button" className="cu-btn sm pri" onClick={open}>{t('common:start')}</button>
          : (
            <>
              <button type="button" className="cu-btn sm" onClick={open}>{t('input:notice.change')}</button>
              <button type="button" className="cu-btn sm pri" onClick={dismiss}>{t('input:notice.ok')}</button>
            </>
          )}
      </div>
    </div>
  );
}
