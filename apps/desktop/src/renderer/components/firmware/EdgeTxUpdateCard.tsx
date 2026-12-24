import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ArrowRight, Check, Gamepad2, HardDrive, MoveHorizontal, Plug, Power, Save, Usb } from 'lucide-react';
import type { EdgeTxFirmwareInfo, EdgeTxPrepared, EdgeTxUpdateProgress } from '../../../shared/elrs-types';
import type { EdgeTxSdCard } from '../../../shared/edgetx-types';
import { useFlashGuard, whileFlashing } from '../../stores/flash-guard-store';
import { BigButton, CardHead, Fact, Steps } from './elrs-parts';

type Busy = 'prepare' | 'write' | 'card' | null;
const line = (v: string) => v.split('.').slice(0, 2).join('.');
const older = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true }) < 0;

/** Updates EdgeTX itself, then the content of its SD card. */
export function EdgeTxUpdateCard({ card, onChanged }: { card: EdgeTxSdCard | null; onChanged: () => void }) {
  const { t } = useTranslation();
  const [info, setInfo] = useState<EdgeTxFirmwareInfo | null>(null);
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [progress, setProgress] = useState<EdgeTxUpdateProgress | null>(null);
  const [prepared, setPrepared] = useState<EdgeTxPrepared | null>(null);
  const [written, setWritten] = useState(false);
  const [failure, setFailure] = useState<{ code: string; detail?: string } | null>(null);
  const running = card?.firmwareVersion?.replace(/^v/, '') ?? null;
  const onCard = card?.sdCardVersion?.replace(/^v/, '') ?? null;

  useEffect(() => window.electronAPI.onEdgetxFwProgress((p) => { setProgress(p); useFlashGuard.getState().sign(); }), []);
  useEffect(() => {
    let stale = false;
    void window.electronAPI.edgetxFwCheck(running).then((r) => {
      if (stale) return;
      setOffline(!r.ok);
      if (r.ok) setInfo(r.value);
    });
    return () => { stale = true; };
  }, [running]);
  // The radio is back with its card: the first half is over.
  useEffect(() => { if (written && running && running === info?.latest) { setWritten(false); setPrepared(null); } }, [written, running, info]);
  useEffect(() => {
    if (!written) return;
    const timer = setInterval(onChanged, 4000);
    return () => clearInterval(timer);
  }, [written, onChanged]);

  const run = async (kind: Exclude<Busy, null>, work: () => Promise<{ ok: true } | { ok: false; code: string; detail?: string }>) => {
    setBusy(kind); setFailure(null); setProgress(null);
    const r = await work().catch((err: unknown) => ({ ok: false as const, code: 'other', detail: err instanceof Error ? err.message : String(err) }));
    setBusy(null); setProgress(null);
    if (!r.ok && r.code !== 'cancelled') setFailure(r);
    return r.ok;
  };
  const write = () => run('write', () => whileFlashing(() => window.electronAPI.edgetxFwWrite())).then((ok) => { if (ok) setWritten(true); });
  const start = async () => {
    if (!card) return;
    let ready: EdgeTxPrepared | null = null;
    await run('prepare', async () => { const r = await window.electronAPI.edgetxFwPrepare(card.volumePath); if (r.ok) ready = r.value; return r; });
    setPrepared(ready);
    if ((ready as EdgeTxPrepared | null)?.kind === 'uf2') await write();
  };
  const updateCard = async () => {
    if (card && await run('card', () => whileFlashing(() => window.electronAPI.edgetxFwSdCard(card.volumePath)))) onChanged();
  };

  const firmwareOld = !!running && !!info && older(running, info.latest);
  const cardOld = !!running && !!info?.sdLatest && !firmwareOld && (!onCard || line(onCard) !== line(running) || older(onCard, info.sdLatest));
  // 3.0 and 3.0.0 are the same line, written differently.
  const cardDiffers = !!running && !!onCard && line(onCard) !== line(running);
  const testVersion = !!running && !!info && older(info.latest, running);
  const waiting = busy === 'write' && progress?.step !== 'write';
  const uf2Steps = [{ icon: Power, key: 'uf2.1' }, { icon: MoveHorizontal, key: 'uf2.2' }, { icon: Plug, key: 'uf2.3' }];
  const binSteps = [{ icon: Power, key: 'bin.1' }, { icon: MoveHorizontal, key: 'bin.2' }, { icon: Save, key: 'bin.3' }];
  const showSteps = !!prepared && (waiting || prepared.kind === 'bin' || (!busy && !written));

  if (!card && !prepared && !written) return null;
  const status = written ? t('firmware:edgetxUpdate.written')
    : progress ? t(`firmware:edgetxUpdate.step.${progress.step}`, { percent: progress.percent })
    : offline && !info ? t('firmware:edgetxUpdate.offline')
    : !running ? t('firmware:edgetxUpdate.unknown')
    : firmwareOld ? t('firmware:edgetxUpdate.newFirmware') : cardDiffers ? t('firmware:edgetxUpdate.cardDiffers', { sd: onCard, fw: running })
    : cardOld ? t('firmware:edgetxUpdate.newCard')
    : testVersion ? t('firmware:edgetxUpdate.testVersion', { latest: info?.latest }) : t('firmware:edgetxUpdate.upToDate');

  return (
    <section className="bg-surface border border-violet-500/30 rounded-2xl p-5">
      <CardHead icon={Gamepad2} tone="violet" title={t('firmware:edgetxUpdate.title')} sub={<span role="status">{status}</span>}>
        {running && info && (
          <div className="flex items-center gap-2 font-mono text-lg font-bold"><span className={firmwareOld ? 'text-amber-400' : 'text-emerald-400'}>{running}</span>{firmwareOld && <><ArrowRight className="w-4 h-4 text-content-secondary" aria-hidden /><span className="text-emerald-400">{info.latest}</span></>}</div>
        )}
      </CardHead>
      {progress && !waiting && <div className="mt-4 h-2 rounded bg-surface-input overflow-hidden"><div className="h-full bg-violet-500 transition-[width]" style={{ width: `${progress.percent}%` }} /></div>}
      {(showSteps || failure || firmwareOld || cardOld || cardDiffers || written) && (
        <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(280px,400px)] items-end">
          <div className="space-y-3">
            {failure && <Fact icon={AlertTriangle} tone="amber"><strong className="font-semibold">{t(`firmware:edgetxUpdate.error.${failure.code}`, { detail: failure.detail ?? '' })}</strong></Fact>}
            {showSteps
              ? <Steps tone="violet" steps={(prepared.kind === 'uf2' ? uf2Steps : binSteps).map(({ icon, key }) => ({ icon, text: t(`firmware:edgetxUpdate.${key}`, { file: prepared.file }) }))} />
              : written ? <Fact icon={HardDrive} tone="blue">{t('firmware:edgetxUpdate.afterWrite')}</Fact>
              : firmwareOld ? <><Fact icon={Save} tone="ok">{t('firmware:edgetxUpdate.modelsFirst')}</Fact><Fact icon={Usb} tone="amber">{t('firmware:edgetxUpdate.cable')}</Fact></>
              : cardOld ? <Fact icon={Save} tone="ok">{t('firmware:edgetxUpdate.cardKeeps')}</Fact>
              : cardDiffers && info ? <Fact icon={HardDrive} tone="amber">{t('firmware:edgetxUpdate.noCardPack')}</Fact> : null}
            {prepared && <Fact icon={Check} tone="ok">{t('firmware:edgetxUpdate.backupAt', { path: prepared.backup })}</Fact>}
          </div>
          <div className="space-y-2">
            {waiting
              ? <button type="button" onClick={() => void window.electronAPI.edgetxFwCancel()} className="w-full h-11 rounded-xl border border-subtle bg-surface-input text-sm font-semibold text-content hover:bg-surface">{t('common:cancel')}</button>
              : prepared?.kind === 'uf2' && !busy && !written
                ? <BigButton icon={Gamepad2} onClick={() => void write()}>{t('firmware:edgetxUpdate.tryAgain')}</BigButton>
                : firmwareOld && !prepared
                  ? <BigButton icon={Gamepad2} disabled={!!busy} onClick={() => void start()}>{t('firmware:edgetxUpdate.update')}</BigButton>
                  : cardOld && <BigButton icon={HardDrive} disabled={!!busy} onClick={() => void updateCard()}>{t('firmware:edgetxUpdate.updateCard')}</BigButton>}
          </div>
        </div>
      )}
    </section>
  );
}
