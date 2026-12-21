import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { HealthCheckResult } from '@ardudeck/dataflash-parser';
import type { AltitudeUnit, ElectricCapacityUnit, SpeedUnit } from '../../../shared/user-units.js';
import appIconUrl from '../../assets/icon.png';
import {
  buildForumSummary,
  renderHealthShareCard,
  type FlightStats,
  type RenderedShareCard,
  type ShareableLog,
} from './health-share-card';

interface HealthShareModalProps {
  log: ShareableLog;
  logPath: string | null;
  healthResults: HealthCheckResult[];
  flightStats: FlightStats | null;
  altitudeUnit: AltitudeUnit;
  speedUnit: SpeedUnit;
  electricCapacityUnit: ElectricCapacityUnit;
  onClose: () => void;
}

export function HealthShareModal({
  log,
  logPath,
  healthResults,
  flightStats,
  altitudeUnit,
  speedUnit,
  electricCapacityUnit,
  onClose,
}: HealthShareModalProps) {
  const { t } = useTranslation();
  const [includeFileName, setIncludeFileName] = useState(true);
  const [includeFlightPath, setIncludeFlightPath] = useState(true);
  const [card, setCard] = useState<RenderedShareCard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedKind, setCopiedKind] = useState<'image' | 'text' | null>(null);

  const canCopyImage = typeof ClipboardItem !== 'undefined' && !!navigator.clipboard?.write;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    let live = true;
    setError(null);
    void renderHealthShareCard({
      log,
      logPath,
      healthResults,
      flightStats,
      includeFileName,
      includeFlightPath,
      logoUrl: appIconUrl,
      altitudeUnit,
      speedUnit,
      electricCapacityUnit,
    })
      .then((rendered) => {
        if (live) setCard(rendered);
      })
      .catch(() => {
        if (live) setError(t('logs:report.shareRenderFailed'));
      });
    return () => {
      live = false;
    };
  }, [
    log,
    logPath,
    healthResults,
    flightStats,
    includeFileName,
    includeFlightPath,
    altitudeUnit,
    speedUnit,
    electricCapacityUnit,
    t,
  ]);

  const flashCopied = (kind: 'image' | 'text') => {
    setCopiedKind(kind);
    window.setTimeout(() => setCopiedKind((cur) => (cur === kind ? null : cur)), 2000);
  };

  const handleDownload = () => {
    if (!card) return;
    const url = URL.createObjectURL(card.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = card.fileName;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleCopyImage = async () => {
    if (!card || !canCopyImage) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': card.blob })]);
      flashCopied('image');
    } catch {
      handleDownload();
    }
  };

  const handleCopyText = async () => {
    const text = buildForumSummary({
      log,
      logPath,
      healthResults,
      flightStats,
      includeFileName,
      altitudeUnit,
      speedUnit,
      electricCapacityUnit,
    });
    try {
      await navigator.clipboard.writeText(text);
      flashCopied('text');
    } catch {
      /* clipboard permission denied */
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="health-share-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-3xl rounded-2xl border border-subtle bg-surface-solid shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-subtle">
          <div>
            <h3 id="health-share-title" className="text-base font-semibold text-content">
              {t('logs:report.shareModalTitle')}
            </h3>
            <p className="text-xs text-content-secondary mt-0.5">
              {t('logs:report.shareModalSubtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('logs:report.shareClose')}
            className="p-1.5 rounded-lg text-content-secondary hover:text-content hover:bg-surface-raised transition-colors"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-subtle bg-[#0A101D] flex items-center justify-center">
            {card ? (
              <img
                src={card.dataUrl}
                alt={t('logs:report.sharePreviewAlt')}
                className="w-full h-full object-contain"
              />
            ) : error ? (
              <p className="text-sm text-red-400 px-4 text-center">{error}</p>
            ) : (
              <p className="text-sm text-content-secondary">{t('logs:report.shareGenerating')}</p>
            )}
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
              <label className="inline-flex items-center gap-2 text-xs text-content-secondary select-none cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={includeFileName}
                  onChange={(e) => setIncludeFileName(e.target.checked)}
                  className="rounded border-subtle"
                />
                <span>{t('logs:report.shareIncludeFileName')}</span>
              </label>
              <label className="inline-flex items-center gap-2 text-xs text-content-secondary select-none cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={includeFlightPath}
                  onChange={(e) => setIncludeFlightPath(e.target.checked)}
                  className="rounded border-subtle"
                />
                <span>{t('logs:report.shareIncludeFlightPath')}</span>
              </label>
            </div>

            <div className="flex flex-wrap sm:flex-nowrap shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={handleCopyText}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-surface hover:bg-surface-raised text-content border border-subtle transition-colors"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                </svg>
                {copiedKind === 'text' ? t('logs:report.shareCopied') : t('logs:report.shareCopyText')}
              </button>

              {canCopyImage && (
                <button
                  type="button"
                  onClick={handleCopyImage}
                  disabled={!card}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-surface hover:bg-surface-raised text-content border border-subtle transition-colors disabled:opacity-50"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                  </svg>
                  {copiedKind === 'image' ? t('logs:report.shareCopied') : t('logs:report.shareCopyImage')}
                </button>
              )}

              <button
                type="button"
                onClick={handleDownload}
                disabled={!card}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-blue-500/20 hover:bg-blue-500/30 text-blue-400 border border-blue-500/40 transition-colors disabled:opacity-50"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                </svg>
                {t('logs:report.shareDownloadPng')}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
