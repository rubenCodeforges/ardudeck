import {
  Check,
  CloudSun,
  Code2,
  Compass,
  Cpu,
  FolderKanban,
  Layers,
  Loader2,
  Map as MapIcon,
  Package,
  Shield,
  Sparkles,
  Waves,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { CargoSuggestionIcon, CargoSuggestionTrigger } from '../../modules/cargo-suggestion-triggers';
import type { CargoSuggestionInstallState } from '../../stores/cargo-suggestions-store';
import type { ModuleProgress, PublicCargo } from '../../../shared/module-types';

const ICONS: Record<CargoSuggestionIcon, typeof Package> = {
  waves: Waves,
  map: MapIcon,
  cloud: CloudSun,
  compass: Compass,
  code: Code2,
  folder: FolderKanban,
  layers: Layers,
  shield: Shield,
  sparkles: Sparkles,
  cpu: Cpu,
};

export interface CargoSuggestionCardProps {
  trigger: CargoSuggestionTrigger;
  cargo: PublicCargo;
  installState: CargoSuggestionInstallState;
  installError: string | null;
  progress: ModuleProgress | null;
  onInstall: () => void;
  onDismiss: () => void;
  onDisableAll: () => void;
  onOpenHangar: () => void;
  /** Optional inline layout override (used for side-by-side preview without fixed positioning). */
  inline?: boolean;
}

/**
 * Contextual public Hangar Cargo suggestion card.
 *
 * Intentionally reuses the exact TourPrompt card shell, spacing, typography,
 * and tokens so suggestions look native to ArduDeck with zero custom chrome.
 */
export function CargoSuggestionCard({
  trigger,
  cargo,
  installState,
  installError,
  progress,
  onInstall,
  onDismiss,
  onDisableAll,
  onOpenHangar,
  inline = false,
}: CargoSuggestionCardProps) {
  const { t } = useTranslation();
  const Icon = ICONS[trigger.icon] ?? Package;
  const installing = installState === 'installing';
  const installed = installState === 'installed';
  const pct = typeof progress?.percent === 'number'
    ? Math.max(0, Math.min(100, Math.round(progress.percent)))
    : null;

  return (
    <div
      className={`${inline ? 'relative' : 'fixed bottom-6 right-6 z-[9999] animate-in slide-in-from-bottom-4'} w-[22rem] rounded-xl overflow-hidden`}
      style={{
        background: 'var(--bg-tooltip)',
        border: '1px solid var(--border-default)',
        boxShadow: '0 20px 40px -12px var(--shadow-color), 0 0 0 1px var(--border-subtle)',
      }}
      role="status"
      aria-live="polite"
    >
      <div className="h-0.5 bg-gradient-to-r from-blue-500 via-indigo-500 to-purple-500" />
      <div className="px-5 pt-4 pb-3 flex items-start gap-3">
        <div
          className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
          style={{ background: 'rgb(37 99 235 / 0.12)', border: '1px solid rgb(37 99 235 / 0.35)' }}
        >
          <Icon className="w-4 h-4" style={{ color: 'rgb(37 99 235)' }} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-0.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: 'rgb(37 99 235)' }}>
              {t('modules:cargoSuggestion.eyebrow')}
            </span>
          </div>
          <h3 className="text-sm font-semibold leading-tight" style={{ color: 'var(--text-primary)' }}>
            {t(trigger.titleKey, { defaultValue: cargo.name })}
          </h3>
          <p className="text-xs mt-1 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            {t(trigger.blurbKey, { defaultValue: cargo.description ?? '' })}
          </p>
          {installing && (
            <div className="mt-2">
              <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                <span className="truncate">{progress?.message || t('modules:hangarAppCard.installing')}</span>
                {pct !== null && <span className="ml-2 tabular-nums">{pct}%</span>}
              </div>
              <div
                className="mt-1 h-1 w-full rounded-full overflow-hidden"
                style={{ background: 'var(--bg-surface)' }}
              >
                <div
                  className="h-full rounded-full transition-all duration-200"
                  style={{
                    width: `${pct ?? 35}%`,
                    background: 'rgb(37 99 235)',
                  }}
                />
              </div>
            </div>
          )}
          {installState === 'error' && (
            <p className="text-[11px] mt-1.5 text-red-400">
              {installError || t('modules:cargoSuggestion.installFailed')}
            </p>
          )}
        </div>
        {!installing && (
          <button
            type="button"
            onClick={onDismiss}
            className="shrink-0 p-1 rounded-md transition-colors"
            style={{ color: 'var(--text-tertiary)' }}
            title={t('modules:cargoSuggestion.dismiss')}
            aria-label={t('modules:cargoSuggestion.dismiss')}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <div className="px-5 pb-4 flex gap-2">
        {installed ? (
          <button
            type="button"
            onClick={onOpenHangar}
            className="flex-1 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center justify-center gap-1.5"
            style={{ background: 'rgb(37 99 235)', color: '#fff' }}
          >
            <Check className="w-3.5 h-3.5" />
            {t('modules:cargoSuggestion.installedOpen')}
          </button>
        ) : (
          <>
            <button
              type="button"
              disabled={installing}
              onClick={onDismiss}
              className="flex-1 px-3 py-1.5 text-xs font-medium rounded-md transition-colors disabled:opacity-50"
              style={{
                background: 'var(--bg-surface)',
                color: 'var(--text-secondary)',
                border: '1px solid var(--border-default)',
              }}
            >
              {t('modules:cargoSuggestion.dismiss')}
            </button>
            <button
              type="button"
              disabled={installing}
              onClick={onInstall}
              className="flex-1 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center justify-center gap-1.5 disabled:opacity-70"
              style={{ background: 'rgb(37 99 235)', color: '#fff' }}
            >
              {installing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {installing
                ? t('modules:hangarAppCard.installing')
                : installState === 'error'
                  ? t('modules:cargoSuggestion.retry')
                  : t('modules:cargoSuggestion.install')}
            </button>
          </>
        )}
      </div>

      {!installed && (
        <div className="px-5 pb-3 -mt-1">
          <button
            type="button"
            disabled={installing}
            onClick={onDisableAll}
            className="text-[11px] underline underline-offset-2 transition-colors hover:opacity-80 disabled:opacity-50"
            style={{ color: 'var(--text-tertiary)' }}
          >
            {t('modules:cargoSuggestion.dontSuggest')}
          </button>
        </div>
      )}
    </div>
  );
}
