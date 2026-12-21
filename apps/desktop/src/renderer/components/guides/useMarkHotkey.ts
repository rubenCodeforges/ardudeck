import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '../../stores/settings-store';
import { dropMarkerAtVehicle, isRemoteDeck } from './marker-actions';

/** M drops a marker under the vehicle, the way a pilot calls out "mark" over the radio. */
export function useMarkHotkey(notify: (text: string) => void, warn: (text: string) => void): void {
  const { t } = useTranslation();
  useEffect(() => {
    if (isRemoteDeck()) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'm' && e.key !== 'M') return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      const g = dropMarkerAtVehicle();
      if (!g) {
        warn(t('map:markers.noFix'));
        return;
      }
      if (!useSettingsStore.getState().telemShowGuides) useSettingsStore.getState().setTelemShowGuides(true);
      notify(t('map:markers.dropped', { name: g.name }));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [notify, warn, t]);
}
