import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Check, Loader2, X } from 'lucide-react';
import { leaveUnlessFlashing, whileFlashing } from '../../stores/flash-guard-store';
import { useInstrumentDisplayStore } from '../../stores/instrument-display-store';
import { BoardArt } from '../instrument-displays/BoardArt';
import { FlashBar, FlashLog, FlashStages, SetupSteps } from '../instrument-displays/FlashParts';
import type { CompanionTemplate } from './companion-templates';
import { BoardGrid } from './BoardGrid';
import { usePickedBoards } from './esp32-boards';
import { GuideStep, useGuide, type BoardInfo, type GuideStepId } from './LinkGuide';
import { Esp32PortPicker } from './Esp32PortPicker';
import { samePort, type TemplateStage } from './template-flash';
import { useEsp32Board } from './use-esp32-board';
import { useTemplateFlash } from './use-template-flash';

type Step = 'board' | 'flash' | GuideStepId;
const stepLabel = (s: Step) => (s === 'board' || s === 'flash' ? `companion:flashSetup.step.${s}` : `companion:wire.step.${s}`);

export function TemplateSetupDialog({ template, seen, onClose, onDone }: { template: CompanionTemplate; /** The board this was opened for. */ seen?: { port: string; chip?: string }; onClose: () => void; onDone: (apIp?: string) => void }): JSX.Element {
  const { t } = useTranslation();
  const droneBridge = template.id.startsWith('dronebridge');
  // Both report their network and pins over USB after the flash.
  const bridge = droneBridge || template.id === 'esp32-mavlink-bridge';
  const stages: TemplateStage[] = bridge ? ['download', 'erase', 'write', 'verify', 'info'] : ['download', 'erase', 'write', 'verify'];
  const [step, setStep] = useState<Step>('board');
  const board = useEsp32Board(template.boardVariants, step === 'board', seen);
  const { port, detect, variant } = board;
  const guide = useGuide(template, variant)!;
  const steps: Step[] = ['board', 'flash', ...guide.steps];
  const { flash, progress, log, error, run } = useTemplateFlash();
  const [info, setInfo] = useState<BoardInfo>({});
  const display = useInstrumentDisplayStore((s) => s.displays.find((d) => samePort(d.port, port)));

  const runFlash = () => {
    setStep('flash');
    return run({ templateId: template.id, port, detectedChip: variant }, (result) => {
      const s = result.serialInfo?.settings as { wifi_pass?: string; gpio_tx?: number; gpio_rx?: number; baud?: number } | null | undefined;
      setInfo({ ssid: result.serialInfo?.ssid ?? undefined, apIp: result.serialInfo?.apIp ?? undefined, pass: s?.wifi_pass, tx: s?.gpio_tx, rx: s?.gpio_rx, baud: s?.baud });
      if (display) useInstrumentDisplayStore.getState().patchDisplay(display.id, { port: undefined });
    });
  };

  const index = steps.indexOf(step);
  const next = steps[index + 1];
  const pickChip = detect.state === 'found' ? detect.variant : null;

  return createPortal(
    <div className="fixed inset-0 z-[3000] flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div role="dialog" aria-modal="true" aria-label={t('companion:flashSetup.title', { name: t(template.nameKey) })} className="mx-4 flex max-h-[92vh] w-full max-w-[920px] flex-col overflow-hidden rounded-2xl border border-subtle bg-surface-solid shadow-2xl">
        <div className="flex items-center gap-6 border-b border-subtle px-6 py-4">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-sm font-semibold text-content">{t('companion:flashSetup.title', { name: t(template.nameKey) })}</h2>
            <p className="mt-0.5 truncate text-[11px] text-content-secondary">{port ? t('companion:flashSetup.subtitle', { chip: detect.state === 'found' ? detect.chip : variant, port }) : t('companion:flashSetup.plug')}</p>
          </div>
          <SetupSteps labels={steps.map((s) => t(stepLabel(s)))} index={index} />
          <button type="button" onClick={() => leaveUnlessFlashing(onClose)} aria-label={t('common:close')} className="rounded-lg p-1.5 text-content-secondary hover:bg-surface hover:text-content"><X className="h-4 w-4" /></button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          {step === 'board' && (
            <div className="space-y-4">
              <Esp32PortPicker board={board} variants={template.boardVariants} />
              <BoardGrid chips={template.boardVariants} value={guide.boardId} detected={pickChip} onPick={(id, chip) => { usePickedBoards.getState().pick(id); board.setVariant(chip); }} />
              <p className={`text-[11px] ${display ? 'text-amber-600 dark:text-amber-400' : 'text-content-tertiary'}`}>
                {display ? t('companion:flashSetup.erasesDisplay', { name: display.config.name }) : t('companion:flashSetup.erases')}
              </p>
            </div>
          )}

          {step === 'flash' && (
            <div className="grid grid-cols-[1fr_220px] gap-6">
              <div className="space-y-3">
                <FlashStages labels={stages.map((s) => t(`companion:flashSetup.stage.${s}`))} writeIndex={stages.indexOf('write')} percent={progress.percent}
                  active={flash === 'done' ? stages.length : flash === 'error' ? -1 : Math.min(stages.indexOf(progress.stage) === -1 ? stages.length - 1 : stages.indexOf(progress.stage), stages.length - 1)} />
                <FlashBar percent={flash === 'done' ? 100 : progress.percent} />
                <FlashLog lines={log} open={flash === 'error'} startOpen />
                {flash === 'error' && (
                  <div role="alert" className="flex items-center gap-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">
                    <span className="flex-1 whitespace-pre-line">{error}</span>
                    <button type="button" onClick={() => void whileFlashing(runFlash)} className="rounded-md border border-red-500/40 px-2 py-0.5">{t('companion:flashSetup.retry')}</button>
                  </div>
                )}
              </div>
              <div className="flex flex-col items-center gap-3 text-center">
                <div className="flex h-[180px] w-[180px] flex-col items-center justify-center gap-4 rounded-2xl border border-subtle bg-surface">
                  <BoardArt id={guide.boardId} scale={2.4} />
                  {flash === 'running' ? <Loader2 className="h-5 w-5 animate-spin text-blue-500" /> : flash === 'done' ? <Check className="h-5 w-5 text-green-500" /> : <X className="h-5 w-5 text-red-500" />}
                </div>
                <div className="text-sm font-semibold text-content">{guide.boardName}</div>
                <p className="text-[11px] text-content-secondary">{t(`companion:flashSetup.${flash === 'running' ? 'keepOpen' : flash === 'done' ? 'done' : 'failedHint'}`)}</p>
              </div>
            </div>
          )}

          {step !== 'board' && step !== 'flash' && <GuideStep guide={guide} step={step} info={info} />}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-subtle px-6 py-3">
          {step === 'board' && <button type="button" onClick={onClose} className="rounded-lg bg-surface px-4 py-1.5 text-sm text-content hover:bg-surface-raised">{t('common:cancel')}</button>}
          {(step === 'flash' ? flash === 'error' : step !== 'board') && (
            <button type="button" onClick={() => setStep(steps[index - 1]!)} className="rounded-lg bg-surface px-4 py-1.5 text-sm text-content hover:bg-surface-raised">{t('common:back')}</button>
          )}
          <button type="button" disabled={step === 'board' ? !board.ready : step === 'flash' && flash !== 'done'}
            onClick={() => (step === 'board' ? void whileFlashing(runFlash) : next ? setStep(next) : onDone(info.apIp))}
            className="rounded-lg bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-40">
            {t(next === 'flash' ? 'companion:flashSetup.next.flash' : next ? `companion:wire.next.${next}` : `companion:flashSetup.${droneBridge ? 'openBridge' : bridge ? 'bridge.open' : 'finish'}`)}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
