import './fonts.css';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight } from 'lucide-react';
import { useCockpitStore } from '../../stores/cockpit-store';
import { useConnectionStore } from '../../stores/connection-store';
import { HUDS, boardConfig, hasExtra, sameWiring, sharesWithoutCs, type Cockpit, type PanelScreen } from './cockpit-model';
import { BoardCard, COCKPIT_PUSH, boardTooOld, hasData, parseSent } from './BoardCard';
import { LiveBadge, LiveToast } from '../instrument-displays/LiveOnBoard';
import { BoardPage } from '../companion/PluggedBoard';
import { SimTest } from './SimTest';
import { mounted } from './display-modules';
import { CaseRow } from '../instrument-displays/CaseRow';
import { CockpitSetupDialog } from './CockpitSetupDialog';
import { DisplayShelf } from './DisplayShelf';
import { ScreenWiring } from './ScreenWiring';
import { Chips, Face, Heading, Hud, Toggle, useScreenLabel } from './parts';
import { PanelEditor } from './PanelEditor';
import { StyleCards } from './StyleCards';
import { SchemePicker } from './SchemePicker';
import { Sources } from './ScreenDetail';
import { PagedDetail } from './PagedDetail';
import { usePreviewIsLive, usePreviewSource } from './use-flight';

/** Closer than this, two screens sit above each other rather than side by side. */
const SAME_COLUMN_MM = 12;
const SOURCES: Cockpit['source'][] = ['fc', 'bridge', 'usb', 'wifi'];

/** The plugged-in board shows this cockpit, or will in a moment. */
function useOnBoard(kit: Cockpit): boolean {
  const port = useCockpitStore((s) => s.board?.port); const sent = useCockpitStore((s) => s.sent); const areas = useCockpitStore((s) => s.board?.areas); const fed = useCockpitStore((s) => hasData(s.data)); const chip = useCockpitStore((s) => s.board?.chip); const was = parseSent(sent); const config = boardConfig(kit, '', chip);
  return !!port && fed && !!was && !boardTooOld(config, areas) && !sharesWithoutCs(kit) && sameWiring(was, config);
}

type StepId = 'displays' | 'screens' | 'panel';
const STEPS: StepId[] = ['displays', 'screens', 'panel'];

export function CockpitSettings(): JSX.Element {
  const { t } = useTranslation();
  const kit = useCockpitStore((s) => s.kit);
  const setKit = useCockpitStore((s) => s.setKit);
  const connected = useConnectionStore((s) => s.connectionState.isConnected);
  const live = usePreviewIsLive(); const onBoard = useOnBoard(kit); const plugged = useCockpitStore((s) => !!s.board?.port);
  const [picked, setPicked] = useState<number | 'hud'>(kit.screens.length === 3 ? 1 : 0);
  const [setup, setSetup] = useState<{ at: 'start' | 'data'; port?: string } | null>(null);
  const [step, setStep] = useState<StepId>('displays'); const at = STEPS.indexOf(step);
  const inch = useScreenLabel();
  const index = picked === 'hud' ? -1 : Math.min(picked, kit.screens.length - 1);
  const screen = kit.screens[index];
  const patch = (p: Partial<PanelScreen>) => setKit((k) => ({ ...k, screens: k.screens.map((s, i) => (i === index ? { ...s, ...p } : s)) }));
  const name = (i: number) => {
    const xs = kit.screens.map((q) => q.x); const n = xs.length; let at = i;
    if (xs.every((x): x is number => x !== undefined)) { if (xs.some((x, j) => j !== i && Math.abs(x - xs[i]!) < SAME_COLUMN_MM) || (n === 3 && xs.some((x, j) => xs.some((y, l) => l > j && Math.abs(x - y) < SAME_COLUMN_MM)))) return t('companion:cockpit.place.number', { n: i + 1 }); at = xs.filter((x) => x < xs[i]!).length; }
    return t(`companion:cockpit.place.${n === 1 ? 'centre' : n === 2 ? ['left', 'right'][at] : ['left', 'centre', 'right'][at]}`);
  };
  const tab = (on: boolean) => `flex items-center gap-2.5 rounded-lg border px-2.5 py-1.5 text-left ${on ? 'border-blue-500 bg-blue-600/10' : 'border-subtle bg-surface hover:bg-surface-raised'}`;

  return (
    <BoardPage title={t('companion:cockpit.title')} lead={t('companion:cockpit.lead')}>
      <BoardCard kit={kit} paused={!!setup} onSetup={(where, port) => setSetup({ at: where, port })} />

      <nav aria-label={t('companion:cockpit.title')} className="grid grid-cols-3 gap-2 rounded-xl border border-subtle bg-surface p-1.5">
        {STEPS.map((s, i) => (
          <button key={s} type="button" aria-current={s === step ? 'step' : undefined} onClick={() => setStep(s)} className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm ${s === step ? 'bg-blue-600/15 font-semibold text-content' : 'text-content-secondary hover:bg-surface-raised'}`}>
            <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${s === step ? 'bg-blue-600 text-white' : 'border border-subtle'}`}>{i + 1}</span>{t(`companion:cockpit.steps.${s}`)}
          </button>
        ))}
      </nav>
      <LiveToast />

      {step === 'displays' && <>
        <DisplayShelf kit={kit} setKit={setKit} onPicked={setPicked} />
        <ScreenWiring kit={kit} onExtras={(extras) => setKit((k) => ({ ...k, extras }))} />
        <StyleCards kit={kit} setKit={setKit} />
        <SchemePicker kit={kit} setKit={setKit} />
        <section className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start gap-6 rounded-2xl border border-subtle bg-surface p-4">
          <div className="space-y-2"><Heading>{t('companion:cockpit.dataFrom')}</Heading>
            <div role="radiogroup" aria-label={t('companion:cockpit.dataFrom')} className="grid grid-cols-4 gap-1 rounded-lg border border-subtle bg-surface-input p-0.5">
              {SOURCES.map((id) => <button key={id} type="button" role="radio" aria-checked={kit.source === id} onClick={() => setKit((k) => ({ ...k, source: id }))} className={`rounded-md px-2 py-1 text-xs ${kit.source === id ? 'bg-surface-raised font-medium text-content' : 'text-content-secondary hover:text-content'}`}>{t(`companion:cockpit.source.${id}`)}</button>)}
            </div>
            {kit.source === 'bridge' && <p className="text-xs text-content-secondary">{t('companion:cockpit.bridge.about')}</p>}
          </div>
          <div className="space-y-3 border-l border-subtle pl-6">
            <div className="flex items-center justify-between"><Heading>{t('companion:cockpit.hudOnGlass')}</Heading><Toggle on={!!kit.hud} label={t('companion:cockpit.hudOnGlass')} onChange={(on) => setKit((k) => ({ ...k, hud: on ? { style: k.cabin === 'apache' ? 'heliHud' : 'fighterHud', flipX: false, flipY: true } : null }))} /></div>
            <SimTest board={plugged} />
          </div>
        </section>
      </>}

      {step === 'screens' && <>
        <div className="flex items-center justify-between gap-4">
          <div role="tablist" className="flex flex-wrap gap-2">
            {kit.screens.map((s, i) => { const on = mounted(s); return (
              <button key={i} type="button" role="tab" aria-selected={index === i} onClick={() => setPicked(i)} className={tab(index === i)}>
                <span className="flex h-9 w-10 shrink-0 items-center justify-center"><Face type={on} face={s.face} areas={s.areas} width={Math.min(40, (36 * on.w) / on.h)} /></span>
                <span><span className="block text-sm font-medium text-content">{name(i)}</span><span className="flex items-center gap-1.5 text-xs text-content-secondary">{onBoard && <span className="h-1.5 w-1.5 rounded-full bg-green-500" />}{inch(on.module)}</span></span>
              </button>
            ); })}
            {kit.hud && <button type="button" role="tab" aria-selected={picked === 'hud'} onClick={() => setPicked('hud')} className={tab(picked === 'hud')}><span className="flex h-9 w-10 shrink-0 items-center justify-center"><Hud style={kit.hud.style} width={36} /></span><span><span className="block text-sm font-medium text-content">{t(`companion:cockpit.hud.${kit.hud.style}`)}</span><span className="block text-xs text-content-secondary">{t('companion:cockpit.inch', { size: '1.54' })}</span></span></button>}
          </div>
          <div className="w-[230px] shrink-0"><Chips label={t('companion:cockpit.preview.shows')} value={live ? 'aircraft' : 'sample'} onPick={(wanted) => usePreviewSource.setState({ wanted })} items={[{ id: 'aircraft', label: t('companion:cockpit.preview.aircraft'), disabled: !connected, title: connected ? undefined : t('companion:cockpit.preview.connect') }, { id: 'sample', label: t('companion:cockpit.preview.sample') }]} /></div>
        </div>
        {screen && <PagedDetail key={index} touch={index === 0 && !!kit.extras?.includes('touch') && hasExtra(kit, 'touch')} screen={screen} title={name(index)} badge={onBoard ? <LiveBadge board={COCKPIT_PUSH} /> : undefined} patch={patch} />}
      {picked === 'hud' && kit.hud && (
        <section className="rounded-2xl border border-subtle bg-surface p-5">
          <div className="flex items-start gap-8">
            {HUDS.map((h) => (
              <button key={h} type="button" aria-pressed={h === kit.hud!.style} onClick={() => setKit((k) => ({ ...k, hud: { ...k.hud!, style: h } }))} className="group flex flex-col items-center gap-2">
                <span className={`rounded-lg border-2 p-1 ${h === kit.hud!.style ? 'border-blue-500' : 'border-transparent group-hover:border-subtle'}`}><Hud style={h} width={176} /></span>
                <span className={`text-xs ${h === kit.hud!.style ? 'font-semibold text-content' : 'text-content-secondary'}`}>{t(`companion:cockpit.hud.${h}`)}</span>
              </button>
            ))}
            <div className="flex flex-1 items-center gap-6 border-l border-subtle pl-8">
              <GlassSketch />
              <div className="w-[210px] space-y-3">
                <div className="flex items-center justify-between text-sm text-content"><span>{t('companion:cockpit.flipV')}</span><Toggle label={t('companion:cockpit.flipV')} on={kit.hud.flipY} onChange={(flipY) => setKit((k) => ({ ...k, hud: { ...k.hud!, flipY } }))} /></div>
                <div className="flex items-center justify-between text-sm text-content"><span>{t('companion:cockpit.flipH')}</span><Toggle label={t('companion:cockpit.flipH')} on={kit.hud.flipX} onChange={(flipX) => setKit((k) => ({ ...k, hud: { ...k.hud!, flipX } }))} /></div>
                <div className="flex items-center gap-3"><Hud style={kit.hud.style} flipX={kit.hud.flipX} flipY={kit.hud.flipY} width={72} /><span className="text-xs text-content-secondary">{t('companion:cockpit.screenShows')}</span></div>
              </div>
            </div>
          </div>
          <div className="mt-5 max-w-[420px] space-y-3 border-t border-subtle pt-4"><Heading>{t('companion:cockpit.data.title')}</Heading><Sources face={kit.hud.style} on={{ w: 240, h: 240, round: false }} /></div>
        </section>
      )}
      </>}

      {step === 'panel' && <PanelEditor kit={kit} setKit={setKit} picked={index} onPick={setPicked} title={name} />}

      <div className="flex justify-between">
        {at > 0 ? <button type="button" onClick={() => setStep(STEPS[at - 1]!)} className="rounded-lg border border-subtle px-4 py-2 text-sm text-content hover:bg-surface-raised">{t('common:back')}</button> : <span />}
        {at < STEPS.length - 1 && <button type="button" onClick={() => setStep(STEPS[at + 1]!)} className="flex items-center gap-2 rounded-lg border border-subtle px-4 py-2 text-sm font-medium text-content hover:bg-surface-raised">{t(`companion:cockpit.steps.${STEPS[at + 1]!}`)}<ChevronRight className="h-4 w-4" /></button>}
      </div>
      <CaseRow what={{ kind: 'cockpit' }} />
      {setup && <CockpitSetupDialog kit={kit} at={setup.at} from={setup.port} onClose={() => setSetup(null)} />}
    </BoardPage>
  );
}

/** Screen lying flat, glass at 45 degrees, camera behind it. */
function GlassSketch(): JSX.Element {
  const { t } = useTranslation();
  return (
    <svg viewBox="0 0 244 150" className="w-[262px] text-content-secondary" role="img" aria-label={t('companion:cockpit.glass.about')}>
      <rect x="76" y="122" width="78" height="9" rx="2" fill="#2b3236" /><rect x="80" y="119.5" width="70" height="3.5" fill="#37ff5e" />
      <line x1="84" y1="32" x2="152" y2="108" stroke="#8fe8b4" strokeWidth="5" strokeLinecap="round" opacity=".8" />
      {[-14, 0, 14].map((d) => <polyline key={d} points={`${118 + d},119 ${118 + d},${70 + d * 1.12} 212,${70 + d * 1.12}`} fill="none" stroke="#37ff5e" strokeWidth="1.6" opacity=".75" />)}
      <rect x="205" y="54" width="20" height="32" rx="4" fill="#2b3236" /><circle cx="205" cy="70" r="7" fill="#11181b" stroke="#7d888e" strokeWidth="2" />
      <g fontSize="11" fill="currentColor"><text x="115" y="145" textAnchor="middle">{t('companion:cockpit.glass.screen')}</text><text x="66" y="30" textAnchor="middle">{t('companion:cockpit.glass.glass')}</text><text x="214" y="46" textAnchor="middle">{t('companion:cockpit.glass.camera')}</text></g>
    </svg>
  );
}
