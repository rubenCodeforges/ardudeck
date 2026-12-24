/**
 * Companion Board Store — full-page tab for browsing templates, flashing ESP32, and installing agent.
 * Reuses the same board/template selection flow as the old dialog, but as tab content.
 */
import { useState, useCallback } from 'react';
import {
  ArrowRight,
  ArrowLeft,
  Wifi,
  Radio,
  Video,
  Cpu,
  ExternalLink,
  Copy,
  Check,
  Usb,
  HardDrive,
  Terminal,
  type LucideIcon,
} from 'lucide-react';
import {
  COMPANION_TEMPLATES,
  BOARD_FAMILIES,
  CATEGORY_STYLE,
  CATEGORY_LABEL_KEY,
  FALLBACK_STYLE,
  type CompanionTemplate,
  type BoardFamily,
} from './companion-templates';
import { Trans, useTranslation } from 'react-i18next';
import { ui } from '../ui/ui-hooks';
import { ExperimentalBadge } from '../ui/ExperimentalBadge';
import { BoardArt } from '../instrument-displays/BoardArt';
import { LinkGuide } from './LinkGuide';
import { ESP32_BOARDS } from './esp32-boards';
import { TemplateSetupDialog } from './TemplateSetupDialog';

// ── Per-template icons ──────────────────────────────────────────

const TEMPLATE_ICON: Record<string, LucideIcon> = {
  'dronebridge-wifi': Wifi,
  'dronebridge-espnow': Radio,
  'esp32-mavlink-bridge': Wifi,
  'pi-telemetry-bridge': Wifi,
  'pi-video-telemetry': Video,
  'rpanion-server': Cpu,
  'blueos': HardDrive,
  'pi-mavsdk-autonomy': Terminal,
  'openhd-air': Video,
  'jetson-cv-companion': Cpu,
};

const FLASH_METHOD_LABEL: Record<string, { labelKey: string; icon: LucideIcon; descriptionKey: string }> = {
  serial: { labelKey: 'companion:store.flashSerial', icon: Usb, descriptionKey: 'companion:store.flashSerialDesc' },
  image: { labelKey: 'companion:store.flashImage', icon: HardDrive, descriptionKey: 'companion:store.flashImageDesc' },
  script: { labelKey: 'companion:store.flashScript', icon: Terminal, descriptionKey: 'companion:store.flashScriptDesc' },
};

// ── Board Selection View ────────────────────────────────────────

function BoardSelectionView({ onSelectBoard }: { onSelectBoard: (board: BoardFamily) => void }) {
  const { t } = useTranslation();
  const boardEntries = Object.entries(BOARD_FAMILIES) as [BoardFamily, typeof BOARD_FAMILIES[BoardFamily]][];
  const templateCounts = Object.fromEntries(
    boardEntries.map(([key]) => [key, COMPANION_TEMPLATES.filter((t) => t.board === key).length]),
  );

  return (
    <div className="p-8 space-y-6">
      <div className="text-center space-y-2">
        <h2 className="text-lg font-semibold text-content">{t('companion:store.boardTemplates')}</h2>
        <p className="text-xs text-content-secondary">
          {t('companion:store.selectBoard')}
        </p>
      </div>

      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,320px),1fr))] gap-4">
        {boardEntries.map(([key, board]) => (
          <button {...ui('option')}
            key={key}
            onClick={() => onSelectBoard(key)}
            disabled={templateCounts[key] === 0}
            className="group text-left rounded-xl border border-subtle bg-surface hover:bg-surface transition-all duration-200 hover:border hover:shadow-lg hover:shadow-black/20 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <div className="p-6">
              <div className="flex items-start gap-3 mb-3">
                <div className="w-10 h-10 rounded-lg bg-blue-500/10 flex items-center justify-center shrink-0">
                  <svg className="w-5 h-5 text-blue-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d={board.icon} />
                  </svg>
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm font-medium text-content group-hover:text-content transition-colors">{board.name}</div>
                  <div className="text-[11px] text-content-secondary leading-relaxed mt-1">{t(board.descriptionKey)}</div>
                </div>
              </div>
              <div className="flex items-center justify-between mt-3 pt-3 border-t border-subtle">
                <span className="text-[10px] text-content-tertiary">
                  {t('companion:store.templateCount', { count: templateCounts[key] })}
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-content-tertiary group-hover:text-content-secondary transition-colors" />
              </div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

// ── Template List View ──────────────────────────────────────────

function TemplateListView({
  board,
  onBack,
  onSelectTemplate,
}: {
  board: BoardFamily;
  onBack: () => void;
  onSelectTemplate: (template: CompanionTemplate) => void;
}) {
  const { t } = useTranslation();
  const boardInfo = BOARD_FAMILIES[board];
  const templates = COMPANION_TEMPLATES.filter((t) => t.board === board);
  const categories = [...new Set(templates.map((t) => t.category))];

  return (
    <div className="p-8 space-y-5">
      <button {...ui('button', { variant: 'ghost' })}
        onClick={onBack}
        className="flex items-center gap-1.5 text-xs text-content-secondary hover:text-content transition-colors"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        {t('companion:store.allBoards')}
      </button>

      <div className="flex items-center gap-3">
        <div className="w-8 h-8 rounded-lg bg-blue-500/10 flex items-center justify-center">
          <svg className="w-4 h-4 text-blue-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d={boardInfo.icon} />
          </svg>
        </div>
        <div>
          <div className="text-sm font-medium text-content">{boardInfo.name}</div>
          <div className="text-[10px] text-content-secondary">{t('companion:store.availableTemplates', { count: templates.length })}</div>
        </div>
      </div>

      {categories.map((cat) => {
        const style = CATEGORY_STYLE[cat] ?? FALLBACK_STYLE;
        return (
          <div key={cat}>
            <div className="flex items-center gap-2 mb-3">
              <span className={`text-[10px] font-semibold uppercase tracking-widest px-2 py-0.5 rounded border ${style.badge}`}>
                {CATEGORY_LABEL_KEY[cat] ? t(CATEGORY_LABEL_KEY[cat]) : cat}
              </span>
              <div className="flex-1 h-px bg-surface-raised" />
            </div>

            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,320px),1fr))] gap-3">
              {templates.filter((t) => t.category === cat).sort((a, b) => Number(!!b.maker?.ours) - Number(!!a.maker?.ours)).map((template) => {
                const Icon = TEMPLATE_ICON[template.id] ?? Cpu;
                const flash = FLASH_METHOD_LABEL[template.flashMethod];

                return (
                  <button {...ui('option')}
                    key={template.id}
                    onClick={() => onSelectTemplate(template)}
                    className={`group text-left rounded-xl border-t-2 border border-subtle bg-surface hover:bg-surface transition-all duration-200 hover:border hover:shadow-lg hover:shadow-black/20 ${style.accent}`}
                  >
                    <div className="p-4">
                      <div className="flex items-start gap-3 mb-2.5">
                        <div className={`w-9 h-9 rounded-lg ${style.bg} flex items-center justify-center shrink-0`}>
                          <Icon className={`w-4.5 h-4.5 ${style.text}`} />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-[13px] font-medium text-content group-hover:text-content transition-colors leading-tight">
                            {t(template.nameKey)}
                            {template.maker?.ours && <ExperimentalBadge />}
                          </div>
                          <Maker template={template} />
                          <div className="text-[11px] text-content-secondary leading-relaxed mt-1 line-clamp-2">
                            {t(template.descriptionKey)}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-3 mt-3 pt-3 border-t border-subtle">
                        {flash && (
                          <div className="flex items-center gap-1 text-[10px] text-content-tertiary">
                            <flash.icon className="w-3 h-3" />
                            <span>{t(flash.labelKey)}</span>
                          </div>
                        )}
                        <div className="text-[10px] text-content-tertiary">
                          {t('companion:store.boardCount', { count: template.boardVariants.length })}
                        </div>
                        <div className="flex-1" />
                        <ArrowRight className="w-3.5 h-3.5 text-content-tertiary group-hover:text-content-secondary transition-colors" />
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── Template Detail View ────────────────────────────────────────

function TemplateDetailView({ template, onBack, onFlashComplete }: { template: CompanionTemplate; onBack: () => void; onFlashComplete?: (templateId: string, apIp?: string) => void }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const [setup, setSetup] = useState(false);
  const style = CATEGORY_STYLE[template.category] ?? FALLBACK_STYLE;
  const Icon = TEMPLATE_ICON[template.id] ?? Cpu;
  const flash = FLASH_METHOD_LABEL[template.flashMethod];

  const handleCopy = useCallback((text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, []);

  return (
    <div className="p-8 space-y-5">
      <button {...ui('button', { variant: 'ghost' })}
        onClick={onBack}
        className="flex items-center gap-1.5 text-xs text-content-secondary hover:text-content transition-colors"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        {t('companion:store.backToTemplates')}
      </button>

      {/* Header */}
      <div className="flex items-start gap-4">
        <div className={`w-12 h-12 rounded-xl ${style.bg} flex items-center justify-center shrink-0`}>
          <Icon className={`w-6 h-6 ${style.text}`} />
        </div>
        <div>
          <h3 className="flex items-center gap-2 text-base font-semibold text-content">{t(template.nameKey)}{template.maker?.ours && <ExperimentalBadge />}</h3>
          <Maker template={template} />
          <p className="text-xs text-content-secondary mt-1">{t(template.descriptionKey)}</p>
          {template.projectName && (
            <div className="flex items-center gap-1.5 mt-2">
              <span className="text-[10px] text-content-tertiary">{t('companion:store.poweredBy')}</span>
              {template.projectUrl ? (
                <a
                  href={template.projectUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[10px] text-blue-400 hover:text-blue-300 flex items-center gap-0.5"
                  onClick={(e) => { e.preventDefault(); window.open(template.projectUrl, '_blank'); }}
                >
                  {template.projectName}
                  <ExternalLink className="w-2.5 h-2.5" />
                </a>
              ) : (
                <span className="text-[10px] text-content-secondary">{template.projectName}</span>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[clamp(300px,26vw,440px)_minmax(0,1fr)]">
      <div className="space-y-5">
      {/* Supported boards */}
      <div className="bg-surface rounded-xl border border-subtle p-4">
        <h4 className="text-xs font-medium text-content mb-2">{t('companion:store.supportedBoards')}</h4>
        <div className="flex flex-wrap gap-1.5">
          {template.boardVariants.map((variant) => (
            <span key={variant} className="px-2 py-0.5 bg-surface-raised rounded text-[11px] text-content-secondary">{variant}</span>
          ))}
        </div>
      </div>

      {/* Features */}
      <div className="bg-surface rounded-xl border border-subtle p-4">
        <h4 className="text-xs font-medium text-content mb-2">{t('companion:store.features')}</h4>
        <ul className="space-y-1.5">
          {template.featureKeys.map((feature) => (
            <li key={feature} className="flex items-start gap-2 text-[11px] text-content-secondary">
              <Check className="w-3 h-3 text-emerald-500 mt-0.5 shrink-0" />
              {t(feature)}
            </li>
          ))}
        </ul>
      </div>

      {/* Requirements */}
      <div className="bg-surface rounded-xl border border-subtle p-4">
        <h4 className="text-xs font-medium text-content mb-2">{t('companion:store.requirements')}</h4>
        <ul className="space-y-1.5">
          {template.requirementKeys.map((req) => (
            <li key={req} className="flex items-start gap-2 text-[11px] text-content-secondary">
              <span className="text-content-tertiary mt-0.5 shrink-0">-</span>
              {t(req)}
            </li>
          ))}
        </ul>
      </div>

      </div>

      <div className="space-y-5">
      {/* Setup / Flash */}
      <div className="bg-surface rounded-xl border border-subtle p-4 space-y-3">
        <div className="flex items-center gap-2">
          {flash && <flash.icon className="w-4 h-4 text-content-secondary" />}
          <h4 className="text-xs font-medium text-content">{flash ? t(flash.labelKey) : t('companion:store.setup')}: {flash ? t(flash.descriptionKey) : ''}</h4>
        </div>

        {template.flashMethod === 'serial' && (
          <div className="space-y-3">
            <div className="flex items-end justify-center gap-6 rounded-lg bg-surface-inset px-4 py-5">
              {template.boardVariants.map((v) => (
                <div key={v} className="flex flex-col items-center gap-2">
                  <BoardArt id={ESP32_BOARDS.find((b) => b.chip === v)?.id ?? ''} scale={1.6} />
                  <span className="text-[10px] text-content-secondary">{v}</span>
                </div>
              ))}
            </div>
            <button {...ui('button', { variant: 'primary' })}
              onClick={() => setSetup(true)}
              className="w-full py-2.5 bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2"
            >
              <Usb className="w-4 h-4" />
              {t('companion:flashSetup.open')}
            </button>
            <p className="text-[10px] text-content-tertiary text-center">
              {t('companion:store.autoDownload')}
            </p>
          </div>
        )}

        {template.flashMethod === 'image' && (
          <div className="space-y-4">
            {/* Download image button */}
            {template.imageUrl && (
              <a
                href={template.imageUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => { e.preventDefault(); window.open(template.imageUrl, '_blank'); }}
                className="flex items-center justify-center gap-2 w-full py-2.5 bg-blue-600/80 hover:bg-blue-500/80 text-white text-sm font-medium rounded-lg transition-colors"
              >
                <HardDrive className="w-4 h-4" />
                {t('companion:store.downloadImage')}
                <ExternalLink className="w-3 h-3 opacity-60" />
              </a>
            )}

            {/* Steps */}
            <div className="space-y-2">
              <div className="flex items-start gap-2.5">
                <div className="w-5 h-5 rounded-full bg-blue-500/15 text-blue-400 flex items-center justify-center text-[10px] font-medium shrink-0 mt-0.5">1</div>
                <p className="text-[11px] text-content-secondary">{t('companion:store.imageStep1')}</p>
              </div>
              <div className="flex items-start gap-2.5">
                <div className="w-5 h-5 rounded-full bg-blue-500/15 text-blue-400 flex items-center justify-center text-[10px] font-medium shrink-0 mt-0.5">2</div>
                <div className="text-[11px] text-content-secondary">
                  <Trans
                    i18nKey="companion:store.imageStep2"
                    components={{
                      imager: <a href="https://www.raspberrypi.com/software/" target="_blank" rel="noopener noreferrer"
                        onClick={(e) => { e.preventDefault(); window.open('https://www.raspberrypi.com/software/', '_blank'); }}
                        className="text-blue-400 hover:text-blue-300" />,
                      etcher: <a href="https://etcher.balena.io/" target="_blank" rel="noopener noreferrer"
                        onClick={(e) => { e.preventDefault(); window.open('https://etcher.balena.io/', '_blank'); }}
                        className="text-blue-400 hover:text-blue-300" />,
                    }}
                  />
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <div className="w-5 h-5 rounded-full bg-blue-500/15 text-blue-400 flex items-center justify-center text-[10px] font-medium shrink-0 mt-0.5">3</div>
                <p className="text-[11px] text-content-secondary">{t('companion:store.imageStep3')}</p>
              </div>
              <div className="flex items-start gap-2.5">
                <div className="w-5 h-5 rounded-full bg-blue-500/15 text-blue-400 flex items-center justify-center text-[10px] font-medium shrink-0 mt-0.5">4</div>
                <p className="text-[11px] text-content-secondary">{t('companion:store.imageStep4')}</p>
              </div>
            </div>

            {/* Alternative: install on existing OS */}
            {template.installCommand && (
              <div className="pt-2 border-t border-subtle">
                <p className="text-[10px] text-content-secondary mb-2">{t('companion:store.altInstall')}</p>
                <div className="relative">
                  <div className="bg-surface-input rounded-lg px-3 py-2 font-mono text-xs text-content-secondary pr-10 select-all overflow-x-auto">
                    {template.installCommand}
                  </div>
                  <button {...ui('icon-button')}
                    onClick={() => handleCopy(template.installCommand!)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded hover:bg-surface-raised text-content-tertiary hover:text-content-secondary transition-colors"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {template.flashMethod === 'script' && template.installCommand && (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <p className="text-[11px] text-content-secondary">{t('companion:store.scriptStep1', { board: BOARD_FAMILIES[template.board].name })}</p>
              <p className="text-[11px] text-content-secondary">{t('companion:store.scriptStep2')}</p>
              <p className="text-[11px] text-content-secondary">{t('companion:store.scriptStep3')}</p>
            </div>
            <div className="relative">
              <div className="bg-surface-input rounded-lg px-3 py-2 font-mono text-xs text-content-secondary pr-10 select-all overflow-x-auto">
                {template.installCommand}
              </div>
              <button {...ui('icon-button')}
                onClick={() => handleCopy(template.installCommand!)}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded hover:bg-surface-raised text-content-tertiary hover:text-content-secondary transition-colors"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        )}
      </div>

      <LinkGuide template={template} />
      </div>
      </div>

      {setup && <TemplateSetupDialog template={template} onClose={() => setSetup(false)} onDone={(apIp) => { setSetup(false); onFlashComplete?.(template.id, apIp); }} />}

      {/* Project link */}
      {template.projectUrl && (
        <a
          href={template.projectUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-center gap-2 py-2 text-xs text-content-secondary hover:text-content transition-colors"
          onClick={(e) => { e.preventDefault(); window.open(template.projectUrl, '_blank'); }}
        >
          {t('companion:store.viewOnGithub')}
          <ExternalLink className="w-3 h-3" />
        </a>
      )}
    </div>
  );
}

// ── Main Store Tab ──────────────────────────────────────────────

export function CompanionStoreTab({ onFlashComplete }: { onFlashComplete?: (templateId: string, apIp?: string) => void }) {
  const [selectedBoard, setSelectedBoard] = useState<BoardFamily | null>(null);
  const [selectedTemplate, setSelectedTemplate] = useState<CompanionTemplate | null>(null);

  return (
    <div className="h-full overflow-y-auto">
      {selectedTemplate ? (
        <TemplateDetailView template={selectedTemplate} onBack={() => setSelectedTemplate(null)} onFlashComplete={onFlashComplete} />
      ) : selectedBoard ? (
        <TemplateListView board={selectedBoard} onBack={() => setSelectedBoard(null)} onSelectTemplate={setSelectedTemplate} />
      ) : (
        <BoardSelectionView onSelectBoard={setSelectedBoard} />
      )}
    </div>
  );
}

/** Whose firmware a template flashes, so ArduDeck's own is told apart from the open source projects. */
function Maker({ template }: { template: CompanionTemplate }) {
  const { t } = useTranslation();
  if (!template.maker) return null;
  if (!template.maker.ours) return <div className="mt-0.5 text-[10px] text-content-tertiary">{t('companion:store.makerOpen', { name: template.maker.name })}</div>;
  return (
    <div className="mt-0.5 text-[10px]">
      <span className="font-medium text-blue-400">{t('companion:store.makerOurs')}</span>
      <span className="text-content-tertiary"> · {t('companion:store.oursOnly')}</span>
    </div>
  );
}
