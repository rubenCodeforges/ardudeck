import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, MonitorSmartphone, X } from 'lucide-react';
import { useInstrumentDisplayStore } from '../../stores/instrument-display-store';
import { useConnectionStore } from '../../stores/connection-store';
import { useNavigationStore } from '../../stores/navigation-store';
import { looksLikeEsp32Port } from './catalog';
import { boardShows, ensureForward, hello, pushLater, syncUsbFeed } from './display-api';
import { DisplaySetupDialog } from './DisplaySetupDialog';
import { cockpitPluggedIn, isCockpitPort, noteCockpitGone } from '../cockpit/cockpit-api';
import { doomHello } from './doom/doom-api';
import { useUsbBoards } from '../../stores/usb-board-store';
import { readChip } from '../companion/plugged-boards';
import { subscribeUsbChanges } from './usb-events';
import { startWifiFeeds } from './wifi-feed';

const POLL_MS = 3000;
const POLL_COMPANION_MS = 1000;
/** With USB events the poll is only a safety net. */
const POLL_WITH_EVENTS_MS = 15000;
const BACK_CLOSES_MS = 6000;

/** Polls USB ports in the renderer, so it also runs while a vehicle is connected. */
function useDisplayPortWatcher(): void {
  const seen = useRef<Set<string> | null>(null);
  const probing = useRef(new Set<string>());

  useEffect(() => startWifiFeeds(), []);

  useEffect(() => {
    let alive = true;
    const probe = async (path: string, usbSerial: string | undefined, silent: boolean) => {
      if (probing.current.has(path)) return;
      probing.current.add(path);
      const { put, watching } = useUsbBoards.getState();
      // The page that is open shows the board already.
      const quiet = silent || watching;
      put(path, { state: 'reading' });
      try {
        const store = useInstrumentDisplayStore.getState();
        const known = store.displays.find((d) => (usbSerial && d.usbSerial === usbSerial) || d.port === path);
        const checkingAt = Date.now();
        // Show the popup at once; the chip fills in once it has been read.
        if (!known && !quiet && !store.setup) store.setNotice({ kind: 'found', port: path, chip: '', mac: '', usbSerial, at: checkingAt, ...({ checking: true } as object) });
        const dropChecking = () => {
          const n = useInstrumentDisplayStore.getState().notice;
          if (n?.kind === 'found' && n.at === checkingAt) useInstrumentDisplayStore.getState().setNotice(null);
        };
        if (known) store.patchDisplay(known.id, { port: path });
        const reply = await hello({ port: path });
        if (!alive) return;
        // Asked as a display, a board also tells when it runs something else now, whatever it was before.
        const cockpit = reply ? null : await cockpitPluggedIn(path, usbSerial);
        const other = reply || cockpit ? null : (await window.electronAPI.boardFirmware?.(path).catch(() => null)) ?? null;
        if (!alive) return;
        if (reply) put(path, { fw: 'display', ver: reply.ver, chip: reply.chip, mac: reply.mac, name: reply.name });
        else if (cockpit) put(path, { fw: 'cockpit', ver: cockpit.ver, chip: cockpit.chip, mac: cockpit.mac, name: cockpit.name, hello: cockpit });
        else if (other) put(path, other);
        // Cheap USB chips can share one serial number, so a board that says who it is counts as that one only.
        const match = reply?.mac ? store.displays.find((d) => d.id.toLowerCase() === reply.mac.toLowerCase()) : known;
        if (known && match !== known) store.patchDisplay(known.id, { port: undefined });
        if (match && !reply) {
          // Plugged in but not answering as a display: it may run Doom or the bridge now, which must not get its telemetry.
          store.patchDisplay(match.id, { port: path, usbSerial: usbSerial ?? match.usbSerial, silent: true });
          if (!cockpit && !other) put(path, { fw: null });
          return;
        }
        if (match) {
          await syncUsbFeed({ ...match, port: path });
          if (!alive) return;
          store.patchDisplay(match.id, { port: path, usbSerial: usbSerial ?? match.usbSerial, silent: false, lastSeen: Date.now(), ...(reply ? { fw: reply.ver, ip: reply.ip ?? match.ip, live: reply.live, fwPages: reply.pages, fwPageModes: reply.pageModes } : {}) });
          if (reply?.ip && !match.config.off.includes('net')) void ensureForward(reply.ip);
          pushLater(match.id);
          // A port that is there says nothing about the board: a frozen one keeps its port.
          if (!quiet && reply) store.setNotice({ kind: 'back', displayId: match.id, at: Date.now() });
          return;
        }
        if (cockpit) { dropChecking(); return; }
        if ((quiet && !watching) || useInstrumentDisplayStore.getState().setup) { dropChecking(); return; }
        if (reply) {
          if (!quiet) store.setNotice({ kind: 'found', port: path, chip: reply.chip, mac: reply.mac, usbSerial, at: Date.now() });
          return;
        }
        const doom = other ? other.fw === 'doom' : (await doomHello(path)) === true;
        if (!alive) return;
        if (!other) put(path, { fw: doom ? 'doom' : null });
        // The chip is read once the user sets it up: reading it restarts the board.
        if (quiet) dropChecking();
        else store.setNotice({ kind: 'found', port: path, chip: other?.chip ?? '', mac: other?.mac ?? '', usbSerial, at: Date.now(), ...({ doom } as object) });
      } finally {
        probing.current.delete(path);
        // Not asked to the end: a page that shows it asks again. Asked for a page without any answer: unknown.
        const open = useUsbBoards.getState().boards.find((b) => b.port === path)?.fw === undefined;
        if (open && (!watching || useInstrumentDisplayStore.getState().setup)) put(path, { state: 'new' });
        else put(path, open ? { state: 'read', fw: null } : { state: 'read' });
      }
    };

    const poll = async () => {
      const ports = await window.electronAPI.listPorts().catch(() => null);
      if (!alive || !ports) return;
      const store = useInstrumentDisplayStore.getState();
      const vehiclePort = useConnectionStore.getState().connectionState.portPath;
      const paths = new Set(ports.map((p) => p.path));
      for (const d of store.displays) {
        if (d.port && !paths.has(d.port)) store.patchDisplay(d.id, { port: undefined });
      }
      noteCockpitGone(paths);
      useUsbBoards.getState().sync(ports.filter((p) => p.path !== vehiclePort && looksLikeEsp32Port(p.vendorId, p.productId)));
      const first = seen.current === null;
      const before = seen.current ?? new Set<string>();
      seen.current = paths;
      for (const p of ports) {
        if (before.has(p.path) || p.path === vehiclePort) continue;
        if (!looksLikeEsp32Port(p.vendorId, p.productId)) continue;
        if (store.ignoredPorts.includes(p.serialNumber ?? p.path)) continue;
        const known = store.displays.some((d) => (p.serialNumber && d.usbSerial === p.serialNumber) || d.port === p.path) || isCockpitPort(p.path, p.serialNumber);
        // At start only known boards are probed, and silently: a board left plugged in is not news.
        if (first && !known) continue;
        void probe(p.path, p.serialNumber, first);
      }
    };

    let timer: ReturnType<typeof setTimeout> | undefined;
    let events = false;
    let offUsb = () => undefined as void;
    const loop = async () => {
      await poll();
      if (!alive) return;
      timer = setTimeout(() => void loop(), events ? POLL_WITH_EVENTS_MS : useNavigationStore.getState().currentView === 'companion' ? POLL_COMPANION_MS : POLL_MS);
    };
    void subscribeUsbChanges(() => void poll()).then((sub) => {
      if (!alive) { sub.off(); return; }
      events = sub.events;
      offUsb = sub.off;
    });
    useUsbBoards.setState({ ask: (path, serial) => void probe(path, serial, true) });
    void loop();
    return () => { alive = false; useUsbBoards.setState({ ask: null }); offUsb(); if (timer) clearTimeout(timer); };
  }, []);
}

export function DisplayNotice(): JSX.Element | null {
  const { t } = useTranslation();
  useDisplayPortWatcher();
  useEffect(() => window.electronAPI.onInstrumentDisplayPage?.(({ port, page }) => {
    const shown = useInstrumentDisplayStore.getState().displays.find((d) => d.port === port);
    if (shown) boardShows(shown.id, page ?? undefined);
  }), []);
  const notice = useInstrumentDisplayStore((s) => s.notice);
  const display = useInstrumentDisplayStore((s) => (s.notice?.kind === 'back' ? s.displays.find((d) => d.id === (s.notice as { displayId: string }).displayId) : undefined));
  const displays = useInstrumentDisplayStore((s) => s.displays);
  const waiting = displays.filter((d) => d.pending);
  const dismiss = () => useInstrumentDisplayStore.getState().setNotice(null);

  useEffect(() => {
    if (notice?.kind !== 'back') return;
    const id = setTimeout(dismiss, BACK_CLOSES_MS);
    return () => clearTimeout(id);
  }, [notice?.at]);

  const [reading, setReading] = useState(false);
  const setUp = async (asId?: string) => {
    if (notice?.kind !== 'found') return;
    let { chip, mac } = notice;
    if (!chip || !mac) {
      setReading(true);
      const found = await readChip(notice.port);
      setReading(false);
      if (!found) return;
      ({ chip, mac } = found);
    }
    useInstrumentDisplayStore.getState().openSetup({ port: notice.port, chip, mac, usbSerial: notice.usbSerial, ...(asId ? { asId } : {}) });
  };

  const checking = reading || notice?.kind === 'found' && !!(notice as { checking?: boolean }).checking;
  const toast = notice && (notice.kind === 'found' || display) ? (
    <div key={notice.at} role="status" className="absolute right-4 top-4 z-[2500] w-[340px] rounded-xl border border-subtle bg-surface-solid p-3.5 shadow-2xl">
      <div className="flex items-start gap-3">
        <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${notice.kind === 'found' ? 'bg-blue-600/15 text-blue-500' : 'bg-green-500/15 text-green-500'}`}>
          {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : <MonitorSmartphone className="h-4 w-4" />}
        </div>
        <div className="min-w-0 flex-1">
          <b className="block text-sm text-content">
            {notice.kind === 'found' ? t('displays:notice.foundTitle') : t('displays:notice.backTitle', { name: display?.config.name })}
          </b>
          <p className="mt-0.5 text-xs text-content-secondary">
            {notice.kind === 'found' && checking ? t('displays:notice.checking', 'Checking board...')
              : notice.kind === 'found'
              ? (notice as { doom?: boolean }).doom ? t('displays:notice.foundDoom', { chip: notice.chip || 'ESP32', defaultValue: 'This {{chip}} runs Doom. Set it up as an instrument display, or play from Companion boards, Displays.' })
              : t(waiting.length ? 'displays:notice.foundWaiting' : 'displays:notice.foundText', { chip: notice.chip || 'ESP32' })
              : t('displays:notice.backText')}
          </p>
        </div>
        <button type="button" onClick={dismiss} aria-label={t('common:close')} className="text-content-tertiary hover:text-content"><X className="h-4 w-4" /></button>
      </div>
      {notice.kind === 'found' && !checking && waiting.length > 0 && (
        <div className="mt-3 space-y-1.5">
          {waiting.slice(0, 3).map((d) => (
            <button key={d.id} type="button" disabled={reading} onClick={() => void setUp(d.id)}
              className="flex w-full items-center gap-2 rounded-lg bg-blue-600 px-3 py-1.5 text-left text-xs font-medium text-white hover:bg-blue-500">
              <MonitorSmartphone className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{t('displays:notice.flashAs', { name: d.config.name })}</span>
            </button>
          ))}
        </div>
      )}
      {notice.kind === 'found' && !checking && (
        <div className="mt-3 flex items-center justify-end gap-2">
          <button type="button" onClick={() => useInstrumentDisplayStore.getState().ignorePort(notice.usbSerial ?? notice.port)} className="mr-auto text-[11px] text-content-tertiary hover:text-content">{t('displays:notice.ignore')}</button>
          <button type="button" onClick={dismiss} className="rounded-lg bg-surface px-3 py-1 text-xs text-content hover:bg-surface-raised">{t('displays:notice.notNow')}</button>
          <button type="button" disabled={reading} onClick={() => void setUp()}
            className={waiting.length ? 'rounded-lg bg-surface px-3 py-1 text-xs text-content hover:bg-surface-raised' : 'rounded-lg bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-500'}>
            {t(waiting.length ? 'displays:notice.newDisplay' : 'displays:notice.setUp')}</button>
        </div>
      )}
      {notice.kind === 'back' && (
        <div className="mt-3 flex justify-end">
          <button type="button" onClick={() => { dismiss(); useNavigationStore.getState().setView('companion', 'displays'); }} className="rounded-lg bg-surface px-3 py-1 text-xs text-content hover:bg-surface-raised">{t('displays:notice.open')}</button>
        </div>
      )}
    </div>
  ) : null;

  return (
    <>
      {toast}
      <DisplaySetupDialog />
    </>
  );
}
