import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Gamepad2, Keyboard, Loader2, Volume2, VolumeX, X } from 'lucide-react';
import type { FlashProgress } from '../../../../shared/firmware-types';
import { DOOM_IMAGES } from '../../../../shared/doom-types';
import type { DoomError, DoomFrame, DoomGameData, DoomPrepareStep } from '../../../../shared/doom-types';
import { useInstrumentDisplayStore, type InstrumentDisplay } from '../../../stores/instrument-display-store';
import { leaveUnlessFlashing, useFlashGuard, whileFlashing } from '../../../stores/flash-guard-store';
import { useConnectionStore } from '../../../stores/connection-store';
import { useUsbBoards } from '../../../stores/usb-board-store';
import { chipId, findBoard, looksLikeEsp32Port } from '../catalog';
import { firmwarePath, sendConfig, syncUsbFeed } from '../display-api';
import { doomApi, setDoomPlaying } from './doom-api';
import { subscribeUsbChanges } from '../usb-events';
import { DoomSound, readWadLumps } from './doom-sound';
import { DOOM_RELEASE_KEY, firstPad, startDoomInput } from './doom-input';

const ON_BOARD_KEY = 'ardudeck.doom.onBoard';
const SOUND_KEY = 'ardudeck.doom.sound';

type Step = 'flash' | 'data' | 'play' | 'restore';
const STEPS: Exclude<Step, 'restore'>[] = ['flash', 'data', 'play'];
type Source = 'file' | 'shareware';
type RowState = { percent: number; done: boolean };

/** Key cap, what it does, and the Doom keys that light it up. */
const KEYBOARD_ROWS: [string, string, string[]][] = [
  ['W / S', 'move', ['UP', 'DOWN']], ['A / D', 'strafe', ['STRAFE_L', 'STRAFE_R']],
  ['← / →', 'turn', ['LEFT', 'RIGHT']], ['Space', 'fire', ['FIRE']],
  ['E', 'use', ['USE']], ['Shift', 'run', ['RUN']],
  ['1 – 7', 'weapon', ['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7']], ['M / Esc', 'mapMenu', ['MAP', 'ESC']],
];
const PAD_ROWS: [string, string, string[]][] = [
  ['L stick', 'moveStrafe', []], ['R stick', 'turn', []], ['RT', 'fire', ['FIRE']], ['A', 'use', ['USE']],
  ['LB / RB', 'weaponCycle', ['WPREV', 'WNEXT']], ['LT', 'run', ['RUN']], ['Start', 'menu', ['ESC']], ['Back', 'map', ['MAP']],
];

function useOnBoard(): [string | null, (id: string | null) => void] {
  const [id, setId] = useState<string | null>(() => localStorage.getItem(ON_BOARD_KEY));
  const set = (v: string | null) => {
    if (v) localStorage.setItem(ON_BOARD_KEY, v);
    else localStorage.removeItem(ON_BOARD_KEY);
    setId(v);
  };
  return [id, set];
}

function Bar({ label, row }: { label: string; row: RowState | undefined }): JSX.Element {
  const pct = row?.percent ?? 0;
  return (
    <div className="flex items-center gap-3">
      <span className={`w-32 text-xs ${row?.done ? 'text-content-secondary' : row ? 'text-content' : 'text-content-tertiary'}`}>{label}</span>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-raised">
        <div className={`h-full transition-all ${row?.done ? 'bg-green-600' : 'bg-red-600'}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="w-10 text-right font-mono text-[11px] text-content-tertiary">{row ? `${pct}%` : ''}</span>
    </div>
  );
}

/** ESP32 USB ports, polled while the tile is on screen, so any plugged board can play. */
function useEsp32Ports(): { path: string; serial?: string }[] {
  const [ports, setPorts] = useState<{ path: string; serial?: string }[]>([]);
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      const list = await window.electronAPI.listPorts().catch(() => null);
      if (!alive || !list) return;
      const next = list.filter((p) => looksLikeEsp32Port(p.vendorId, p.productId)).map((p) => ({ path: p.path, serial: p.serialNumber }));
      setPorts((prev) => (prev.map((p) => p.path).join() === next.map((p) => p.path).join() ? prev : next));
    };
    void poll();
    let id: ReturnType<typeof setInterval> | undefined;
    let off = () => undefined as void;
    void subscribeUsbChanges(() => void poll()).then((sub) => {
      if (!alive) { sub.off(); return; }
      off = sub.off;
      if (!sub.events) id = setInterval(() => void poll(), 2000);
    });
    return () => { alive = false; off(); if (id) clearInterval(id); };
  }, []);
  return ports;
}

const runsDoom = (chip: string) => (chipId(chip) ?? '') in DOOM_IMAGES;

export interface DoomTarget { port: string; name: string; display: InstrumentDisplay | null }

export function DoomCard(): JSX.Element | null {
  const { t } = useTranslation();
  const displays = useInstrumentDisplayStore((s) => s.displays);
  const vehiclePort = useConnectionStore((s) => s.connectionState.portPath);
  const ports = useEsp32Ports();
  const [onBoard, setOnBoard] = useOnBoard();
  const [open, setOpen] = useState<Step | null>(null);
  const api = doomApi();
  const picture = useWadPicture(open === null);

  // A saved display on USB first (its settings come back after), else any ESP32 on USB. Doom checks the chip before flashing.
  const usable = ports.filter((p) => p.path !== vehiclePort);
  const ownerOf = (p: { path: string; serial?: string }) => displays.find((d) => !d.pending && (d.port === p.path || (p.serial && d.usbSerial === p.serial))) ?? null;
  const boards = useUsbBoards((s) => s.boards);
  /** The chip where it is known and cannot run Doom. */
  const unfitOf = (p: { path: string; serial?: string }) => { const chip = boards.find((b) => b.port === p.path)?.chip ?? ownerOf(p)?.chip; return chip && !runsDoom(chip) ? chip.toUpperCase().replace(/^ESP32(?=[A-Z])/, 'ESP32-') : null; };
  const able = usable.filter((p) => !unfitOf(p));
  const pick = able.find((p) => ownerOf(p)?.id === onBoard) ?? able.find((p) => ownerOf(p)) ?? able[0] ?? usable[0] ?? null;
  const unfit = pick && unfitOf(pick);
  const owner = pick ? ownerOf(pick) : null;
  const target: DoomTarget | null = pick ? { port: pick.path, name: owner?.config.name ?? 'ESP32', display: owner } : null;
  // Flashed with something else since, from this page or another.
  const runsNow = useUsbBoards((s) => s.boards.find((b) => b.port === pick?.path)?.fw);
  const running = !!target && !!onBoard && (target.display?.id ?? target.port) === onBoard && (!runsNow || runsNow === 'doom');
  // The dialog has the serial link to itself.
  useEffect(() => { useUsbBoards.setState({ held: open !== null }); return () => useUsbBoards.setState({ held: false }); }, [open]);

  return (
    <>
      <div className="flex items-center gap-4 rounded-2xl border border-subtle bg-surface px-4 py-3">
        <DoomScreen size={56} picture={picture} />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-content">{t('displays:doom.title', 'Yes, it runs Doom')}</div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-content-secondary">
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${unfit ? 'bg-amber-500' : target ? 'bg-green-500' : 'bg-content-tertiary'}`} />
            <span className="truncate">
              {!api ? t('displays:doom.restart', 'Available after ArduDeck restarts.')
                : unfit ? t('displays:doom.err.notDevkit', { chip: unfit })
                : running ? t('displays:doom.running', { name: target!.name, defaultValue: '{{name}} runs Doom' })
                : target ? t('displays:doom.ready', { name: target.name, defaultValue: '{{name}} on USB' })
                : t('displays:doom.plug', 'Plug an ESP32, ESP32-C3 or ESP32-S3 display into USB to play')}
            </span>
          </div>
          <div className="mt-0.5 text-[10px] text-content-tertiary">{t('displays:doom.license', 'Doom engine: GPL. Game data stays on this computer and the board.')}</div>
        </div>
        {running && (
          <button type="button" onClick={() => setOpen('restore')} className="rounded-lg border border-subtle px-3 py-1.5 text-xs text-content hover:bg-surface-raised">
            {t('displays:doom.back', 'Back to instruments')}
          </button>
        )}
        <button type="button" disabled={!target || !api || !!unfit} onClick={() => setOpen(running ? 'play' : 'flash')}
          className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-40">
          {t('displays:doom.play', 'Play Doom')}
        </button>
      </div>
      {open && target && api && (
        <DoomDialog target={target} start={open} onBoard={running}
          onFlashed={() => setOnBoard(target.display?.id ?? target.port)} onRestored={() => setOnBoard(null)} onClose={() => setOpen(null)} />
      )}
    </>
  );
}

/** Round display: the title picture from the user's own WAD once converted, else a plain wordmark. */
function DoomScreen({ size, picture }: { size: number; picture?: string | null }): JSX.Element {
  return (
    <div className="relative shrink-0 overflow-hidden rounded-full border-[3px] border-neutral-800 bg-neutral-950 shadow-inner dark:border-neutral-700"
      style={{ width: size, height: size }}>
      {picture ? (
        <img src={picture} alt="" className="h-full w-full object-cover" style={{ imageRendering: 'pixelated' }} />
      ) : (
        <div className="flex h-full w-full items-center justify-center">
          <span className="font-black tracking-[0.12em] text-red-600" style={{ fontSize: size * 0.2 }}>DOOM</span>
        </div>
      )}
    </div>
  );
}

/** Draws TITLEPIC (patch format) with PLAYPAL from the WAD into a square data URL. */
export function wadTitlePicture(wad: Uint8Array): string | null {
  const lumps = readWadLumps(wad);
  const pic = lumps.get('TITLEPIC');
  const pal = lumps.get('PLAYPAL');
  if (!pic || !pal || pic.length < 8 || pal.length < 768) return null;
  const v = new DataView(pic.buffer, pic.byteOffset, pic.byteLength);
  const w = v.getUint16(0, true);
  const h = v.getUint16(2, true);
  if (!w || !h || w > 1024 || h > 1024 || 8 + w * 4 > pic.length) return null;
  const canvas = document.createElement('canvas');
  canvas.width = h;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const img = ctx.createImageData(h, h);
  const left = Math.floor((w - h) / 2);
  for (let x = 0; x < h; x++) {
    const col = x + left;
    if (col < 0 || col >= w) continue;
    let at = v.getUint32(8 + col * 4, true);
    while (at < pic.length && pic[at] !== 0xff) {
      const top = pic[at]!;
      const len = pic[at + 1]!;
      for (let i = 0; i < len; i++) {
        const y = top + i;
        const c = pic[at + 3 + i];
        if (c === undefined || y >= h) continue;
        const o = (y * h + x) * 4;
        img.data[o] = pal[c * 3]!;
        img.data[o + 1] = pal[c * 3 + 1]!;
        img.data[o + 2] = pal[c * 3 + 2]!;
        img.data[o + 3] = 255;
      }
      at += len + 4;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL();
}

function useWadPicture(enabled: boolean): string | null {
  const [picture, setPicture] = useState<string | null>(null);
  useEffect(() => {
    const api = doomApi();
    if (!enabled || !api) return;
    let alive = true;
    void api.doomGameData().then((d) => (d ? api.doomWad() : null)).then((wad) => {
      if (alive && wad) setPicture(wadTitlePicture(wad));
    });
    return () => { alive = false; };
  }, [enabled]);
  return picture;
}

interface Player { health: number; armor: number; ammo: number; weapon: number; demo: boolean }

function DoomDialog({ target, start, onBoard, onFlashed, onRestored, onClose }: {
  target: DoomTarget; start: Step; onBoard: boolean; onFlashed: () => void; onRestored: () => void; onClose: () => void;
}): JSX.Element {
  const { t } = useTranslation();
  const api = doomApi()!;
  const port = target.port;
  const display = target.display;
  const [step, setStep] = useState<Step>(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flashPct, setFlashPct] = useState(0);
  const [flashMsg, setFlashMsg] = useState('');
  const flashing = useFlashGuard((s) => s.running > 0);
  const [source, setSource] = useState<Source>('shareware');
  const [kept, setKept] = useState<DoomGameData | null>(null);
  const [rows, setRows] = useState<Partial<Record<DoomPrepareStep | 'send', RowState>>>({});
  const [dataSent, setDataSent] = useState(false);
  const [pad, setPad] = useState(() => firstPad() != null);
  const [linked, setLinked] = useState(false);
  const [player, setPlayer] = useState<Player | null>(null);
  const [captured, setCaptured] = useState(false);
  const capturedRef = useRef(false);
  const [held, setHeld] = useState<Set<string>>(new Set());
  const capture = (on: boolean) => {
    capturedRef.current = on;
    setCaptured(on);
    if (on) (document.activeElement as HTMLElement | null)?.blur();
  };
  const [sound, setSound] = useState<{ volume: number; muted: boolean }>(() => {
    try { return JSON.parse(localStorage.getItem(SOUND_KEY) ?? '') as { volume: number; muted: boolean }; } catch { return { volume: 70, muted: false }; }
  });
  const soundRef = useRef<DoomSound | null>(null);
  const [picture, setPicture] = useState<string | null>(null);
  const started = useRef(false);
  const chipRef = useRef<string>();

  const errorText = (e: DoomError | string | undefined) => {
    const known: Record<string, string> = {
      'not-a-wad': t('displays:doom.err.notWad', 'That file is not a Doom WAD.'),
      'download-failed': t('displays:doom.err.download', 'The download failed. Check the internet connection or pick your own doom1.wad.'),
      checksum: t('displays:doom.err.checksum', 'The downloaded file is not the shareware doom1.wad. Nothing was used.'),
      'convert-failed': t('displays:doom.err.convert', 'This WAD could not be converted. Use doom1.wad.'),
      'too-large': t('displays:doom.err.tooLarge', 'This WAD does not fit on the board. Use doom1.wad.'),
      'no-firmware': t('displays:doom.err.noFirmware', 'The Doom firmware is not in this ArduDeck build.'),
      'no-data': t('displays:doom.err.noData', 'Get the game data first.'),
    };
    return (e && known[e]) || e || t('displays:flash.failed');
  };

  useEffect(() => {
    setDoomPlaying(true);
    return () => setDoomPlaying(false);
  }, []);

  useEffect(() => {
    void api.doomGameData().then(setKept);
    return api.onDoomProgress((p) => {
      if (p.step === 'done') return;
      setRows((r) => ({ ...r, [p.step]: { percent: p.percent, done: false } }));
    });
  }, []);

  const withFlashProgress = async (fn: () => Promise<{ success: boolean; error?: string; settingsKept?: boolean }>, onPct: (p: number) => void) => {
    setFlashMsg('');
    const off = window.electronAPI.onFlashProgress((p: FlashProgress) => { onPct(Math.round(p.progress)); if (p.message) setFlashMsg(p.message); });
    try { return await whileFlashing(fn); } finally { off(); }
  };

  const flashDoom = async () => {
    if (started.current) return;
    started.current = true;
    setBusy(true);
    setError(null);
    setFlashPct(0);
    const chip = await window.electronAPI.esp32Detect(port, true).catch(() => null);
    chipRef.current = chip?.chip;
    if (chip && !runsDoom(chip.chip)) {
      setBusy(false);
      started.current = false;
      setError(t('displays:doom.err.notDevkit', { chip: chip.chip, defaultValue: 'Doom needs an ESP32, ESP32-C3 or ESP32-S3. This board is an {{chip}}.' }));
      return;
    }
    const r = await withFlashProgress(() => api.doomFlash(port, 'firmware', chipRef.current), setFlashPct);
    setBusy(false);
    started.current = false;
    if (!r.success) { setError(errorText(r.error)); return; }
    onFlashed();
    setStep('data');
  };

  const sendData = async (use: Source | 'kept') => {
    setBusy(true);
    setError(null);
    setDataSent(false);
    const first: DoomPrepareStep = use === 'shareware' ? 'download' : 'read';
    setRows({});
    if (use !== 'kept') {
      const r = await api.doomPrepare(use);
      if (!r.ok) {
        setBusy(false);
        setRows({});
        if (r.error !== 'cancelled') setError(errorText(r.error) + (r.detail ? ` (${r.detail})` : ''));
        return;
      }
      setKept(r.data);
    }
    setRows({ [first]: { percent: 100, done: true }, convert: { percent: 100, done: true }, send: { percent: 0, done: false } });
    const f = await withFlashProgress(() => api.doomFlash(port, 'data', chipRef.current),
      (pct) => setRows((x) => ({ ...x, send: { percent: pct, done: false } })));
    setBusy(false);
    if (!f.success) { setError(errorText(f.error)); return; }
    setRows((x) => ({ ...x, send: { percent: 100, done: true } }));
    setDataSent(true);
  };

  const restoreStarted = useRef(false);
  useEffect(() => {
    if (step === 'flash' && !onBoard) void flashDoom();
    // "Back to instruments" on the card opens the dialog on this step: start the flash right away.
    if (step === 'restore' && !restoreStarted.current) { restoreStarted.current = true; void restore(); }
  }, []);

  useEffect(() => {
    if (step !== 'play') return;
    let alive = true;
    const sfx = new DoomSound();
    sfx.setVolume(sound.volume / 100, sound.muted);
    soundRef.current = sfx;
    void api.doomWad().then((wad) => { if (alive && wad) { sfx.load(wad); setPicture(wadTitlePicture(wad)); } });
    const offFrame = api.onDoomFrame((f: DoomFrame) => {
      const n = (i: number) => Number(f.fields[i] ?? 0);
      if (f.type === 'HELLO') setLinked(true);
      else if (f.type === 'CLOSED') setLinked(false);
      else if (f.type === 'SFX') sfx.play(f.fields[1] ?? '', n(2), n(3), n(4));
      else if (f.type === 'SFXUPD') sfx.update(n(0), n(1), n(2));
      else if (f.type === 'SFXSTOP') sfx.stop(n(0));
      else if (f.type === 'PL') setPlayer({ health: n(3), armor: n(4), weapon: n(5), ammo: n(6), demo: f.fields[7] === '1' });
    });
    void api.doomOpen(port).then((ok) => { if (alive) setLinked(ok); });
    const stopInput = startDoomInput((body) => { void api.doomSend(body); }, {
      captured: () => capturedRef.current, onPad: setPad, onHeld: setHeld, onRelease: () => capture(false),
    });
    return () => {
      alive = false;
      stopInput();
      offFrame();
      sfx.close();
      soundRef.current = null;
      void api.doomClose();
      capture(false);
    };
  }, [step]);

  useEffect(() => {
    soundRef.current?.setVolume(sound.volume / 100, sound.muted);
    localStorage.setItem(SOUND_KEY, JSON.stringify(sound));
  }, [sound]);

  const restore = async () => {
    await api.doomClose();
    if (!display) {
      // No saved display on this board: the setup wizard flashes the instruments and asks for the settings.
      setBusy(true);
      const chip = await window.electronAPI.esp32Detect(port, true).catch(() => null);
      setBusy(false);
      onRestored();
      onClose();
      useInstrumentDisplayStore.getState().openSetup({ port, chip: chip?.chip ?? 'ESP32', mac: chip?.mac ?? '' });
      return;
    }
    setStep('restore');
    setBusy(true);
    setError(null);
    setFlashPct(0);
    const board = findBoard(display.config.screen.board);
    const image = await firmwarePath(board?.firmware ?? 'esp32');
    if (!image) { setBusy(false); setError(t('displays:flash.noImage')); return; }
    const r = await withFlashProgress(
      () => window.electronAPI.esp32Flash({ port, chip: display.chip || 'esp32', firmwarePath: image, flashOffset: '0x0', eraseAll: true, displaySettings: 'restore', mac: /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(display.id) ? display.id : undefined }), setFlashPct);
    if (!r.success) { setBusy(false); setError(errorText(r.error)); return; }
    const { screen, ...rest } = display.config;
    await sendConfig({ port }, r.settingsKept ? rest : { ...rest, screen });
    await syncUsbFeed({ ...display, port });
    setBusy(false);
    onRestored();
    onClose();
  };

  const index = step === 'restore' ? -1 : STEPS.indexOf(step);
  const rowsFor: (DoomPrepareStep | 'send')[] = [source === 'shareware' ? 'download' : 'read', 'convert', 'send'];

  return (
    <div className="fixed inset-0 z-[3000] flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="mx-4 flex max-h-[92vh] w-full max-w-[880px] flex-col overflow-hidden rounded-2xl border border-subtle bg-surface-solid shadow-2xl">
        <div className="flex items-center gap-6 border-b border-subtle px-6 py-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold text-content">{t('displays:doom.dialogTitle', { name: target.name, defaultValue: 'Play Doom on {{name}}' })}</h2>
            <p className="mt-0.5 truncate text-[11px] text-content-secondary">{t('displays:doom.dialogSub', { port, defaultValue: 'ESP32 on {{port}}' })}</p>
          </div>
          {step !== 'restore' && (
            <div className="flex items-center gap-2">
              {STEPS.map((s, i) => (
                <div key={s} className="flex items-center gap-2">
                  <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-semibold ${i < index ? 'bg-green-600 text-white' : i === index ? 'bg-red-600 text-white' : 'border border-subtle text-content-tertiary'}`}>
                    {i < index ? <Check className="h-3 w-3" /> : i + 1}
                  </span>
                  <span className={`text-xs ${i === index ? 'font-semibold text-content' : 'text-content-secondary'}`}>{t(`displays:doom.step.${s}`, { flash: 'Flash Doom', data: 'Game data', play: 'Play' }[s]) /* i18n-exempt: English fallback, keys in displays.json */}</span>
                </div>
              ))}
            </div>
          )}
          <button type="button" disabled={busy && !flashing} onClick={() => leaveUnlessFlashing(onClose)} aria-label={t('common:close')} className="rounded-lg p-1.5 text-content-secondary hover:bg-surface hover:text-content disabled:opacity-30"><X className="h-4 w-4" /></button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          {(step === 'flash' || step === 'restore') && (
            <div className="space-y-4">
              <p className="text-sm text-content">
                {step === 'flash' ? t('displays:doom.flashing', 'Flashing Doom. Your instrument settings are kept for later.')
                  : t('displays:doom.restoring', 'Flashing the instrument firmware back. Pages, inputs and alerts are restored.')}
              </p>
              <div className="flex items-center gap-3">
                {busy && <Loader2 className="h-4 w-4 animate-spin text-content-secondary" />}
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-raised">
                  <div className={`h-full transition-all ${step === 'restore' ? 'bg-blue-600' : 'bg-red-600'}`} style={{ width: `${flashPct}%` }} />
                </div>
                <span className="w-10 text-right font-mono text-[11px] text-content-tertiary">{flashPct}%</span>
              </div>
              {busy && (
                <p className="text-[11px] text-content-secondary">
                  {flashMsg || t('displays:flash.startingTool', 'Starting the flash tool and erasing the board. This can take up to a minute.')}
                  {flashPct === 0 && ` ${t('displays:flash.keepOpen', 'Keep ArduDeck open and the board plugged in, about one minute in total.')}`}
                </p>
              )}
            </div>
          )}

          {step === 'data' && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-xs text-green-500"><Check className="h-4 w-4" />{t('displays:doom.flashed', 'Doom firmware flashed. Your instrument settings are kept for later.')}</div>
              <div className="text-sm font-semibold text-content">{t('displays:doom.gameData', 'Game data')}</div>
              <div className="grid grid-cols-2 gap-3">
                {(['file', 'shareware'] as const).map((s) => (
                  <button key={s} type="button" disabled={busy} onClick={() => setSource(s)}
                    className={`flex flex-col gap-1.5 rounded-xl border-[1.5px] p-4 text-left transition-colors disabled:opacity-60 ${source === s ? 'border-red-500/70 bg-red-600/10' : 'border-subtle bg-surface hover:bg-surface-raised'}`}>
                    <span className="text-sm font-semibold text-content">{s === 'file' ? t('displays:doom.ownTitle', 'I have a WAD file') : t('displays:doom.sharewareTitle', 'Get the shareware episode')}</span>
                    <span className="text-xs text-content-secondary">{s === 'file' ? t('displays:doom.ownText', 'Pick your doom1.wad. Other WADs are not tested yet.') : t('displays:doom.sharewareText', 'ArduDeck downloads the free first episode to this computer.')}</span>
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-3">
                <button type="button" disabled={busy} onClick={() => void sendData(source)}
                  className="flex items-center gap-2 rounded-lg bg-red-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-red-500 disabled:opacity-40">
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {source === 'file' ? t('displays:doom.choose', 'Choose file...') : t('displays:doom.download', 'Download and convert')}
                </button>
                {kept && !busy && !dataSent && (
                  <button type="button" onClick={() => void sendData('kept')} className="text-xs text-blue-500 hover:text-blue-400">
                    {t('displays:doom.useKept', { name: kept.name, defaultValue: 'Use {{name}} from last time' })}
                  </button>
                )}
              </div>
              {Object.keys(rows).length > 0 && (
                <div className="space-y-2.5 rounded-xl border border-subtle bg-surface p-4">
                  {rowsFor.map((r) => (
                    <Bar key={r} row={rows[r]} label={{
                      read: t('displays:doom.rowRead', 'Read file'), download: t('displays:doom.rowDownload', 'Download'),
                      convert: t('displays:doom.rowConvert', 'Convert'), send: t('displays:doom.rowSend', 'Send to board'), done: '',
                    }[r]} />
                  ))}
                </div>
              )}
              <p className="text-[11px] text-content-tertiary">{t('displays:doom.privacy', 'Nothing is uploaded. The game data is converted on this computer and sent to the board over USB. Sound plays on this computer from the same file.')}</p>
            </div>
          )}

          {step === 'play' && (
            <div className="flex gap-8">
              <div className="flex w-56 shrink-0 flex-col items-center gap-3">
                <DoomScreen size={200} picture={picture} />
                <div className="flex flex-wrap justify-center gap-1.5 text-[11px]">
                  <span className={`rounded-full px-2.5 py-0.5 ${linked ? 'bg-green-500/15 text-green-500' : 'bg-amber-500/15 text-amber-500'}`}>
                    {linked ? t('displays:doom.linked', 'Board connected') : t('displays:doom.linking', 'Connecting to the board...')}
                  </span>
                  {kept && <span className="rounded-full bg-surface-raised px-2.5 py-0.5 text-content-secondary">{kept.shareware ? t('displays:doom.shareware', 'Shareware episode') : kept.name}</span>}
                </div>
                {player && !player.demo && (
                  <div className="grid w-full grid-cols-3 gap-1 text-center">
                    {([
                      [t('displays:doom.health', 'Health'), `${player.health}%`, 'text-red-500'],
                      [t('displays:doom.armor', 'Armor'), `${player.armor}%`, 'text-green-500'],
                      [t('displays:doom.ammo', 'Ammo'), player.ammo < 0 ? '-' : String(player.ammo), 'text-amber-500'],
                    ] as const).map(([label, value, tone]) => (
                      <div key={label} className="rounded bg-surface-raised py-1">
                        <div className="text-[9px] uppercase tracking-wide text-content-tertiary">{label}</div>
                        <div className={`font-mono text-xs font-semibold ${tone}`}>{value}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-4">
                {captured ? (
                  <div className="flex items-center gap-3 rounded-xl border border-red-500/50 bg-red-600/10 px-4 py-2.5">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
                    <span className="flex-1 text-sm font-medium text-content">{t('displays:doom.playing', 'Playing: your keys go to the board')}</span>
                    <span className="text-xs text-content-secondary">{t('displays:doom.releaseHint', { key: DOOM_RELEASE_KEY, defaultValue: '{{key}} gives the keyboard back' })}</span>
                  </div>
                ) : (
                  <button type="button" onClick={() => capture(true)}
                    className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-red-500/60 px-4 py-3 text-sm font-semibold text-red-600 hover:bg-red-600/10 dark:text-red-400">
                    <Keyboard className="h-4 w-4" />
                    {t('displays:doom.clickToPlay', 'Click to play with the keyboard')}
                  </button>
                )}
                <div className="flex items-center gap-2 text-sm">
                  {pad ? <Gamepad2 className="h-4 w-4 text-green-500" /> : <Keyboard className="h-4 w-4 text-amber-500" />}
                  <span className="text-content">{pad ? t('displays:doom.pad', 'Controller connected') : t('displays:doom.keyboard', 'No controller: play with the keyboard. A controller works as soon as you plug it in.')}</span>
                </div>
                <div className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-xl border border-subtle bg-surface p-4">
                  {(pad ? PAD_ROWS : KEYBOARD_ROWS).map(([key, does, lights]) => (
                    <div key={key} className="flex items-center gap-3">
                      <span className={`min-w-[84px] rounded-md px-2 py-1 text-center font-mono text-[11px] transition-colors ${lights.some((k) => held.has(k)) ? 'bg-red-600 text-white' : 'bg-surface-raised text-content'}`}>{key}</span>
                      <span className="text-xs text-content-secondary">{t(`displays:doom.does.${does}`, DOES[does] ?? does)}</span>
                    </div>
                  ))}
                </div>
                <div className="flex items-center gap-3 rounded-xl border border-subtle bg-surface px-4 py-2.5">
                  <button type="button" onClick={() => setSound((s) => ({ ...s, muted: !s.muted }))}
                    aria-label={sound.muted ? t('displays:doom.unmute', 'Sound on') : t('displays:doom.mute', 'Mute')}
                    className="rounded-lg bg-surface-raised p-2 hover:bg-surface">
                    {sound.muted ? <VolumeX className="h-4 w-4 text-red-500" /> : <Volume2 className="h-4 w-4 text-content" />}
                  </button>
                  <label className="flex flex-1 items-center gap-3 text-xs text-content-secondary">
                    {t('displays:doom.volume', 'Volume')}
                    <input type="range" min={0} max={100} value={sound.volume} onChange={(e) => setSound({ volume: Number(e.target.value), muted: false })} className="flex-1 accent-red-600" />
                    <span className="w-9 text-right font-mono text-[11px] text-content-tertiary">{sound.muted ? t('displays:doom.off', 'off') : `${sound.volume}%`}</span>
                  </label>
                  <span className="text-[11px] text-content-tertiary">{t('displays:doom.soundHere', 'Plays on this computer')}</span>
                </div>
              </div>
            </div>
          )}

          {error && (
            <div className="mt-4 flex items-center gap-3 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-500">
              <span className="flex-1">{error}</span>
              {step === 'flash' && <button type="button" onClick={() => void flashDoom()} className="rounded-md border border-red-500/40 px-2 py-0.5">{t('displays:flash.retry')}</button>}
              {step === 'restore' && <button type="button" onClick={() => void restore()} className="rounded-md border border-red-500/40 px-2 py-0.5">{t('displays:flash.retry')}</button>}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-subtle px-6 py-3">
          {(step === 'data' || step === 'play') && (
            <button type="button" disabled={busy} onClick={() => void restore()} className="rounded-lg bg-surface px-4 py-1.5 text-sm text-content hover:bg-surface-raised disabled:opacity-40">
              {t('displays:doom.back', 'Back to instruments')}
            </button>
          )}
          {step === 'data' && (
            <button type="button" disabled={busy || !dataSent} onClick={() => setStep('play')}
              className="rounded-lg bg-red-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-red-500 disabled:opacity-40">
              {t('displays:doom.start', 'Start playing')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

const DOES: Record<string, string> = {
  move: 'Move forward and back', turn: 'Turn', fire: 'Fire', use: 'Use, open doors', run: 'Run', // i18n-exempt: English fallback, keys in displays.json
  strafe: 'Strafe left and right', mapMenu: 'Map / menu', weapon: 'Pick a weapon', menuMap: 'Menu / map', moveStrafe: 'Move and strafe', // i18n-exempt: English fallback, keys in displays.json
  weaponCycle: 'Previous or next weapon', menu: 'Menu', map: 'Map', // i18n-exempt: English fallback, keys in displays.json
};
