import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCompanionStore } from '../../../stores/companion-store';
import { PanelContainer, SectionTitle } from '../../panels/panel-utils';
import type { ArduDeckBridgeSettings } from '../../../../shared/dronebridge-types';
import { BAUD_RATES, FieldRow, NumberInput, SelectInput, TextInput, Toggle } from './DroneBridgeSettingsPanel';

const RETRY_MS = 3000;
/** `screenDc` is the status screen's DC pin, which on some boards is also the LED's. */
type Settings = ArduDeckBridgeSettings & { screenDc?: number };

/** Settings of the ArduDeck MAVLink Bridge: only what that firmware really has. */
export function ArduDeckBridgeSettingsPanel({ ip }: { ip: string }): JSX.Element {
  const { t } = useTranslation();
  const reached = useCompanionStore((s) => s.droneBridgeStats !== null);
  const [loaded, setLoaded] = useState<Settings | null>(null);
  const [form, setForm] = useState<Settings | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ text: string; ok: boolean } | null>(null);

  useEffect(() => {
    if (loaded) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;
    const load = async () => {
      const own = (await window.electronAPI.dronebridgeGetSettings(ip).catch(() => null))?.ardudeck;
      if (cancelled) return;
      if (own) { setLoaded(own); setForm(own); setNotice(null); } else timer = setTimeout(() => void load(), RETRY_MS);
    };
    void load();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [ip, loaded]);

  if (!form || !loaded) {
    return (
      <PanelContainer className="flex items-center justify-center">
        <p role="status" className="max-w-xs text-center text-sm text-content-secondary">
          {notice?.text ?? t(reached ? 'companion:dbSettings.loading' : 'companion:ownBridge.waiting')}
        </p>
      </PanelContainer>
    );
  }

  const set = <K extends keyof ArduDeckBridgeSettings>(key: K, value: ArduDeckBridgeSettings[K]) => {
    setForm({ ...form, [key]: value });
    setConfirming(false);
    setNotice(null);
  };
  const dirty = JSON.stringify(form) !== JSON.stringify(loaded);

  const save = async () => {
    setConfirming(false);
    setSaving(true);
    const result = await window.electronAPI.dronebridgeUpdateSettings(ip, { ardudeck: form }).catch(() => null);
    setSaving(false);
    if (!result || result.status === 'error') {
      setNotice({ ok: false, text: [t('companion:dbSettings.saveFailed'), result?.msg].filter(Boolean).join(': ') });
      return;
    }
    // Read back from the bridge once it is up again, which also clears the password fields.
    setNotice({ ok: true, text: t('companion:ownBridge.saved', { ssid: form.station ? form.staSsid : form.apSsid }) });
    setTimeout(() => setLoaded(null), RETRY_MS);
  };

  const bauds = [...new Set([0, ...BAUD_RATES, form.baud])].map((value) => ({ value, label: value ? String(value) : t('companion:ownBridge.baudAuto') }));

  return (
    <PanelContainer>
      <div className="space-y-5">
        {form.apDefaultPass && !form.apPass && (
          <p className="rounded border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-300">
            {t('companion:ownBridge.factoryPassword')}
          </p>
        )}

        <div>
          <SectionTitle>{t('companion:dbSettings.wifi')}</SectionTitle>
          <FieldRow label={t('common:mode')}>
            <SelectInput value={form.station ? 1 : 0} onChange={(v) => set('station', v === 1)}
              options={[{ value: 0, label: t('companion:ownBridge.modeOwn') }, { value: 1, label: t('companion:ownBridge.modeJoin') }]} />
          </FieldRow>
          {form.station && (
            <>
              <FieldRow label={t('companion:ownBridge.joinName')}><TextInput className="w-60" value={form.staSsid} onChange={(v) => set('staSsid', v)} /></FieldRow>
              <FieldRow label={t('companion:ownBridge.joinPassword')}>
                <TextInput type="password" value={form.staPass ?? ''} onChange={(v) => set('staPass', v)} placeholder={t('companion:ownBridge.keep')} />
              </FieldRow>
              <FieldRow label={t('companion:ownBridge.joinOpen')}><Toggle checked={form.staOpen ?? false} onChange={(v) => set('staOpen', v)} /></FieldRow>
              <p className="py-1 text-xs text-content-secondary">{t('companion:ownBridge.joinFallback')}</p>
            </>
          )}
          <FieldRow label={t('companion:ownBridge.ownName')}><TextInput className="w-60" value={form.apSsid} onChange={(v) => set('apSsid', v)} /></FieldRow>
          <FieldRow label={t('companion:ownBridge.ownPassword')}>
            <TextInput type="password" value={form.apPass ?? ''} onChange={(v) => set('apPass', v)} placeholder={t('companion:ownBridge.keep')} />
          </FieldRow>
          <FieldRow label={t('common:channel')}><NumberInput value={form.apChannel} onChange={(v) => set('apChannel', v)} min={1} max={13} /></FieldRow>
          <FieldRow label={t('companion:ownBridge.lowPower')}><Toggle checked={form.lowPower} onChange={(v) => set('lowPower', v)} /></FieldRow>
        </div>

        <div>
          <SectionTitle>{t('companion:link.fc')}</SectionTitle>
          <FieldRow label={t('companion:dbSettings.baudRate')}><SelectInput value={form.baud} onChange={(v) => set('baud', v)} options={bauds} /></FieldRow>
          {/* i18n-exempt */}
          <FieldRow label="RX GPIO"><NumberInput value={form.rx} onChange={(v) => set('rx', v)} min={0} /></FieldRow>
          {/* i18n-exempt */}
          <FieldRow label="TX GPIO"><NumberInput value={form.tx} onChange={(v) => set('tx', v)} min={0} /></FieldRow>
          <p className="py-1 text-xs text-content-secondary">{t('companion:link.crossed')}</p>
        </div>

        <div>
          <SectionTitle>{t('companion:ownBridge.board')}</SectionTitle>
          <FieldRow label={t('companion:ownBridge.led')}><NumberInput value={form.led} onChange={(v) => set('led', v)} min={-1} /></FieldRow>
          <FieldRow label={t('companion:ownBridge.ledLow')}><Toggle checked={form.ledLow} onChange={(v) => set('ledLow', v)} /></FieldRow>
          <FieldRow label={t('companion:ownBridge.screen')}><Toggle checked={form.screen} onChange={(v) => set('screen', v)} /></FieldRow>
          {form.screen && form.led === form.screenDc && <p className="py-1 text-xs text-content-secondary">{t('companion:ownBridge.ledOnScreen')}</p>}
        </div>

        <div className="space-y-2 border-t border-subtle pt-3">
          {notice && (
            <p role="status" className={`text-xs ${notice.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>{notice.text}</p>
          )}
          {confirming ? (
            <>
              <p className="text-xs text-content">{t('companion:ownBridge.confirm')}</p>
              <div className="flex gap-2">
                <button type="button" onClick={() => void save()} className="flex-1 rounded bg-blue-600 py-2 text-sm font-medium text-white hover:bg-blue-500">{t('companion:dbSettings.saveReboot')}</button>
                <button type="button" onClick={() => setConfirming(false)} className="rounded bg-surface-raised px-4 py-2 text-sm text-content">{t('common:cancel')}</button>
              </div>
            </>
          ) : (
            <button type="button" onClick={() => setConfirming(true)} disabled={!dirty || saving}
              className={`w-full rounded py-2 text-sm font-medium ${dirty && !saving ? 'bg-blue-600 text-white hover:bg-blue-500' : 'cursor-not-allowed bg-surface-raised text-content-tertiary'}`}>
              {saving ? t('common:saving') : t('companion:dbSettings.saveReboot')}
            </button>
          )}
        </div>
      </div>
    </PanelContainer>
  );
}
