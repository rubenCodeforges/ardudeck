import { useTranslation } from 'react-i18next';
import { Trash2 } from 'lucide-react';
import { useCockpitStore } from '../../stores/cockpit-store';
import { useInstrumentDisplayStore, type DisplaySetup } from '../../stores/instrument-display-store';
import { ESP32_BOARDS } from '../companion/esp32-boards';
import type { UsbBoard } from '../../stores/usb-board-store';
import { parseSent } from '../cockpit/BoardCard';
import { boardConfig, sameWiring } from '../cockpit/cockpit-model';
import { chipLabel, mounted } from '../cockpit/display-modules';
import { Face, useScreenLabel } from '../cockpit/parts';

/** The display saved in the setup that is not a round one and is still to be wired, changed or flashed. */
export function PlannedScreen({ usb }: { usb?: UsbBoard }): JSX.Element | null {
  const { t } = useTranslation(); const inch = useScreenLabel();
  const plan = useCockpitStore((s) => s.single); const kit = useCockpitStore((s) => s.kit); const sent = useCockpitStore((s) => s.sent); const link = useCockpitStore((s) => s.board);
  const screen = plan?.screens[0];
  if (!plan || !screen) return null;
  const on = mounted(screen); const was = parseSent(sent);
  const flashed = !!was && sameWiring(was, boardConfig({ ...kit, ...plan, hud: null }, '', link?.chip));
  const open = (at: DisplaySetup['at']) => useInstrumentDisplayStore.getState().openSetup({ ...(usb ? { port: usb.port, chip: usb.chip ?? '', mac: usb.mac ?? '', usbSerial: usb.serial } : {}), at });
  const board = ESP32_BOARDS.find((b) => b.id === plan.board)?.name;
  const button = 'rounded-lg border border-subtle px-3 py-1.5 text-sm text-content hover:bg-surface-raised';
  return (
    <div className="flex max-w-[560px] items-center gap-4 rounded-2xl border border-subtle bg-surface p-4">
      <span className="flex h-[104px] w-[130px] shrink-0 items-center justify-center"><Face type={on} face={screen.face} areas={screen.areas} width={Math.min(130, (104 * on.w) / on.h)} /></span>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold text-content">{inch(on.module)} <span className="font-normal text-content-secondary">{chipLabel(on.module)}</span></div>
        {board && <div className="text-xs text-content-secondary">{t('displays:settings.plannedFor', 'Planned for: {{board}}', { board })}</div>}
        {!flashed && !usb && <div className="mt-1.5 text-xs font-medium text-amber-600 dark:text-amber-400">{t('companion:cockpit.setup.plugToFlash')}</div>}
        <div className="mt-3 flex flex-wrap gap-2">
          {usb && <button type="button" onClick={() => open('flash')} className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-500">{t('displays:setup.step.flash')}</button>}
          <button type="button" onClick={() => open('wiring')} className={button}>{t('housings:wiring.title')}</button>
          <button type="button" onClick={() => open('instruments')} className={button}>{t('common:edit')}</button>
        </div>
      </div>
      <button type="button" onClick={() => useCockpitStore.getState().setSingle(null)} title={t('displays:settings.forget')} aria-label={t('displays:settings.forget')} className="self-start rounded-lg p-2 text-content-secondary hover:bg-surface-raised hover:text-content"><Trash2 className="h-4 w-4" /></button>
    </div>
  );
}
