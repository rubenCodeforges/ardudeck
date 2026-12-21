import { useMemo, useCallback, useState } from 'react';
import { useLogStore } from '../../stores/log-store';
import { useSettingsStore } from '../../stores/settings-store';
import { HealthCheckCard } from './HealthCheckCard';
import { HealthShareModal } from './HealthShareModal';
import { AiWarningDialog } from './AiAnalysisPanel';
import type { ExplorerPreset, HealthCheckResult } from '@ardudeck/dataflash-parser';
import { formatAltitudeFromMeters, formatCapacityFromMah, formatSpeedFromMetersPerSecond } from '../../../shared/user-units.js';
import { ADVISOR_CARGO_SLUG, useCargoEnabled } from '../../modules/capabilities';
import { useTranslation } from 'react-i18next';
import { logFirmware } from './log-format';

type ParsedLog = NonNullable<ReturnType<typeof useLogStore.getState>['currentLog']>;

/** Where altitude, speed and position live, per log format. `scale` brings
 *  lat/lon to degrees and altitude to metres. */
const POSITION_SOURCES: Array<{
  msg: string; lat: string; lon: string; alt: string; spd: string | null;
  coordScale: number; altScale: number;
}> = [
  { msg: 'GPS', lat: 'Lat', lon: 'Lng', alt: 'Alt', spd: 'Spd', coordScale: 1, altScale: 1 },
  { msg: 'vehicle_global_position', lat: 'lat', lon: 'lon', alt: 'alt', spd: null, coordScale: 1, altScale: 1 },
  { msg: 'vehicle_gps_position', lat: 'lat', lon: 'lon', alt: 'alt', spd: 'vel_m_s', coordScale: 1e7, altScale: 1000 },
  { msg: 'sensor_gps', lat: 'lat', lon: 'lon', alt: 'alt', spd: 'vel_m_s', coordScale: 1e7, altScale: 1000 },
];

const BATTERY_SOURCES: Array<{ msg: string; field: string }> = [
  { msg: 'BAT', field: 'CurrTot' },
  { msg: 'battery_status', field: 'discharged_mah' },
];

function computeFlightStats(log: ParsedLog | null) {
  if (!log) return null;

  let maxAlt = 0, maxSpd = 0, totalMah = 0;
  let lastLat = 0, lastLng = 0, totalDist = 0, hasLastPos = false;
  let positionFound = false;

  for (const src of POSITION_SOURCES) {
    const rows = log.messages[src.msg];
    if (!rows || rows.count === 0) continue;
    const altCol = rows.num[src.alt];
    const spdCol = src.spd ? rows.num[src.spd] : undefined;
    const latCol = rows.num[src.lat];
    const lngCol = rows.num[src.lon];
    if (!latCol || !lngCol) continue;
    // Dual GPS logs interleave both receivers in one GPS message (field I): mixing their slightly different
    // positions inflates the distance. Follow the primary instance, and only rows with a 3D fix.
    const instCol = src.msg === 'GPS' ? rows.num['I'] : undefined;
    const fixCol = src.msg === 'GPS' ? rows.num['Status'] : undefined;
    let primaryInst: number | undefined;
    if (instCol) {
      for (let i = 0; i < rows.count; i++) {
        const v = instCol[i];
        if (typeof v === 'number' && (primaryInst === undefined || v < primaryInst)) primaryInst = v;
      }
    }
    for (let i = 0; i < rows.count; i++) {
      if (instCol && primaryInst !== undefined && instCol[i] !== primaryInst) continue;
      const fix = fixCol?.[i];
      if (typeof fix === 'number' && fix < 3) continue;
      const alt = altCol?.[i];
      const spd = spdCol?.[i];
      const rawLat = latCol[i];
      const rawLng = lngCol[i];
      if (typeof alt === 'number' && alt / src.altScale > maxAlt) maxAlt = alt / src.altScale;
      if (typeof spd === 'number' && spd > maxSpd) maxSpd = spd;
      if (typeof rawLat !== 'number' || typeof rawLng !== 'number') continue;
      const lat = rawLat / src.coordScale;
      const lng = rawLng / src.coordScale;
      if (lat === 0 && lng === 0) continue;
      // Below 0.5 m/s the aircraft is standing still and the GPS only jitters: that is not distance flown.
      const moving = typeof spd !== 'number' || spd >= 0.5;
      if (hasLastPos && moving) {
        // Haversine approximation for short distances
        const dLat = (lat - lastLat) * Math.PI / 180;
        const dLng = (lng - lastLng) * Math.PI / 180;
        const a = Math.sin(dLat / 2) ** 2 + Math.cos(lastLat * Math.PI / 180) * Math.cos(lat * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
        totalDist += 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      }
      lastLat = lat;
      lastLng = lng;
      hasLastPos = true;
    }
    positionFound = true;
    break;
  }

  // PX4 global position carries no speed field, so take it from the local
  // velocity estimate rather than reporting a confident zero.
  if (maxSpd === 0) {
    const local = log.messages['vehicle_local_position'];
    if (local && local.count > 0) {
      const vx = local.num['vx'], vy = local.num['vy'];
      if (vx && vy) {
        for (let i = 0; i < local.count; i++) {
          const x = vx[i], y = vy[i];
          if (typeof x !== 'number' || typeof y !== 'number') continue;
          const speed = Math.hypot(x, y);
          if (speed > maxSpd) maxSpd = speed;
        }
      }
    }
  }

  for (const src of BATTERY_SOURCES) {
    const rows = log.messages[src.msg];
    if (!rows || rows.count === 0) continue;
    const mah = rows.num[src.field]?.[rows.count - 1];
    if (typeof mah === 'number') {
      totalMah = mah;
      break;
    }
  }

  return { maxAlt, maxSpd, totalDist, totalMah, positionFound };
}

export function HealthReportPanel() {
  const { t } = useTranslation();
  const healthResults = useLogStore((s) => s.healthResults);
  const currentLog = useLogStore((s) => s.currentLog);
  const currentLogPath = useLogStore((s) => s.currentLogPath);
  // Installing Claude Advisor is the switch: its key powers this, no separate provider setup
  const aiProvider = useSettingsStore((s) => s.aiProvider) ?? 'claude';
  const advisorEnabled = useCargoEnabled(ADVISOR_CARGO_SLUG);
  const aiEnabled = advisorEnabled && !!aiProvider;
  const aiWarningDismissed = useSettingsStore((s) => s.aiWarningDismissed);
  const altitudeUnit = useSettingsStore((s) => s.unitPreferences.altitude);
  const electricCapacityUnit = useSettingsStore((s) => s.unitPreferences.electricCapacity);
  const speedUnit = useSettingsStore((s) => s.unitPreferences.speed);
  const aiInsightCards = useLogStore((s) => s.aiInsightCards);
  const isAiInsightLoading = useLogStore((s) => s.isAiInsightLoading);
  const aiInsightError = useLogStore((s) => s.aiInsightError);
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null);
  const [shareOpen, setShareOpen] = useState(false);

  const requireWarning = useCallback((action: () => void) => {
    if (aiWarningDismissed) {
      action();
    } else {
      setPendingAction(() => action);
    }
  }, [aiWarningDismissed]);

  const flightStats = useMemo(() => computeFlightStats(currentLog), [currentLog]);
  const firmware = logFirmware(currentLog);

  const handleAiAnalyze = useCallback(async () => {
    if (!aiProvider || !currentLog || !healthResults) return;
    const store = useLogStore.getState();
    store.setIsAiInsightLoading(true);
    store.setAiInsightError(null);

    const stats = computeFlightStats(currentLog) ?? { maxAlt: 0, maxSpd: 0, totalDist: 0, totalMah: 0, positionFound: false };
    const meta = currentLog.metadata;
    const dS = (currentLog.timeRange.endUs - currentLog.timeRange.startUs) / 1_000_000;
    const dist = stats.totalDist > 1000 ? `${(stats.totalDist / 1000).toFixed(2)} km` : `${stats.totalDist.toFixed(0)} m`;

    // i18n-exempt: model prompt
    const systemContext = `You are a flight log analyst for ${firmware} vehicles. Analyze this flight and return ONLY a JSON array of insight cards. No other text.

## This Flight
- Vehicle: ${meta.vehicleType || 'Unknown'} running ${meta.firmwareString || meta.firmwareVersion || /* i18n-exempt */ 'Unknown firmware'}
- Duration: ${(dS / 60).toFixed(1)} minutes
- Max Altitude: ${formatAltitudeFromMeters(stats.maxAlt, altitudeUnit)} | Max Speed: ${formatSpeedFromMetersPerSecond(stats.maxSpd, speedUnit)}
- Distance: ${dist} | Battery Used: ${formatCapacityFromMah(stats.totalMah, electricCapacityUnit)}

## Automated Health Check Results
${JSON.stringify(healthResults, null, 2)}

## Response Format
Return a JSON array of objects with these fields:
- "id": unique string identifier (e.g. "ai-battery-analysis")
- "name": short card title (e.g. "Battery Deep Dive")
- "status": one of "fail", "warn", "info", "pass"
- "summary": one-line finding
- "details": supporting data/numbers
- "recommendation": actionable advice with ${firmware} parameter names where applicable

Focus on insights the automated checks might miss:
- Correlations between issues (e.g. vibration causing GPS problems)
- Parameter tuning suggestions with specific values
- Flight pattern analysis and efficiency
- Predictive maintenance concerns
- Overall flight safety assessment

Return 3-6 cards. Most important issues first.`;

    const result = await window.electronAPI?.logAiAnalyze({
      provider: aiProvider,
      messages: [{ role: 'user', content: 'Analyze this flight log and generate insight cards.' }], // i18n-exempt: model prompt
      systemContext,
    });

    store.setIsAiInsightLoading(false);
    if (result?.success && result.response) {
      try {
        const jsonStr = result.response.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
        const parsed = JSON.parse(jsonStr) as HealthCheckResult[];
        store.setAiInsightCards(parsed);
      } catch {
        store.setAiInsightError(t('logs:report.parseFailed'));
      }
    } else {
      store.setAiInsightError(result?.error ?? t('logs:report.aiFailed'));
    }
  }, [aiProvider, altitudeUnit, currentLog, electricCapacityUnit, healthResults, firmware, speedUnit, t]);

  if (!healthResults || !currentLog) {
    return (
      <div className="h-full flex items-center justify-center text-content-secondary">
        {t('logs:report.noLog')}
      </div>
    );
  }

  const meta = currentLog.metadata;
  const durationS = (currentLog.timeRange.endUs - currentLog.timeRange.startUs) / 1_000_000;
  const durationMin = durationS / 60;

  let failCount = 0, warnCount = 0, passCount = 0, skipCount = 0;
  for (const r of healthResults) {
    if (r.status === 'fail') failCount++;
    else if (r.status === 'warn') warnCount++;
    else if (r.status === 'pass') passCount++;
    else if (r.status === 'skip') skipCount++;
  }

  const handleAskAi = (question: string) => {
    const store = useLogStore.getState();
    store.addAiMessage({ role: 'user', content: question });
    store.setActiveTab('ai');
  };

  return (
    <div className="h-full overflow-y-auto p-4 space-y-4">
      {pendingAction && (
        <AiWarningDialog
          onAccept={(dismiss) => {
            if (dismiss) useSettingsStore.getState().setAiWarningDismissed(true);
            pendingAction();
            setPendingAction(null);
          }}
          onCancel={() => setPendingAction(null)}
        />
      )}

      {shareOpen && (
        <HealthShareModal
          log={currentLog}
          logPath={currentLogPath}
          healthResults={healthResults}
          flightStats={flightStats}
          altitudeUnit={altitudeUnit}
          speedUnit={speedUnit}
          electricCapacityUnit={electricCapacityUnit}
          onClose={() => setShareOpen(false)}
        />
      )}

      {/* Log info header */}
      <div className="bg-surface rounded-xl border border-subtle p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 shrink-0 rounded-lg bg-blue-500/20 border border-blue-500/30 flex items-center justify-center">
              <svg className="w-5 h-5 text-blue-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
            </div>
            <div className="min-w-0">
              <h3 className="text-content font-semibold truncate">
                {meta.firmwareString || [meta.vehicleType, meta.firmwareVersion].filter(Boolean).join(' ').trim() || t('logs:report.flightLog')}
              </h3>
              <p className="text-xs text-content-secondary truncate">
                {currentLogPath?.split(/[\\/]/).pop() ?? t('logs:report.unknownFile')}
                {durationMin > 0 && ` \u00b7 ${t('logs:report.minutes', { n: durationMin.toFixed(1) })}`}
                {currentLog.messageTypes.length > 0 && ` \u00b7 ${t('logs:report.messageTypes', { n: currentLog.messageTypes.length })}`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShareOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-500/15 hover:bg-blue-500/25 text-blue-400 border border-blue-500/30 transition-colors whitespace-nowrap"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
            </svg>
            {t('logs:report.shareButton')}
          </button>
        </div>

        {/* Summary badges */}
        <div className="flex items-center gap-3 text-xs">
          {failCount > 0 && (
            <span className="px-2 py-1 rounded bg-red-500/20 text-red-400 border border-red-500/30">
              {t('logs:report.failed', { n: failCount })}
            </span>
          )}
          {warnCount > 0 && (
            <span className="px-2 py-1 rounded bg-amber-500/20 text-amber-400 border border-amber-500/30">
              {t('logs:report.warnings', { count: warnCount })}
            </span>
          )}
          {passCount > 0 && (
            <span className="px-2 py-1 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
              {t('logs:report.passed', { n: passCount })}
            </span>
          )}
        </div>

        {/* Flight stats */}
        {flightStats && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4 pt-4 border-t border-subtle">
            <div>
              <div className="text-xs text-content-secondary">{t('logs:report.maxAltitude')}</div>
              <div className="text-sm text-content font-medium">{formatAltitudeFromMeters(flightStats.maxAlt, altitudeUnit)}</div>
            </div>
            <div>
              <div className="text-xs text-content-secondary">{t('common:maxSpeed')}</div>
              <div className="text-sm text-content font-medium">{formatSpeedFromMetersPerSecond(flightStats.maxSpd, speedUnit)}</div>
            </div>
            <div>
              <div className="text-xs text-content-secondary">{t('common:distance')}</div>
              <div className="text-sm text-content font-medium">
                {flightStats.totalDist > 1000
                  ? `${(flightStats.totalDist / 1000).toFixed(2)} km`
                  : `${flightStats.totalDist.toFixed(0)} m`}
              </div>
            </div>
            <div>
              <div className="text-xs text-content-secondary">{t('logs:report.batteryUsed')}</div>
              <div className="text-sm text-content font-medium">{formatCapacityFromMah(flightStats.totalMah, electricCapacityUnit)}</div>
            </div>
          </div>
        )}

        {/* AI Analyze button */}
        {aiEnabled && (
          <div className="mt-4 pt-4 border-t border-subtle">
            {aiInsightCards.length > 0 ? (
              <button
                onClick={() => requireWarning(handleAiAnalyze)}
                disabled={isAiInsightLoading}
                className="text-xs px-3 py-1.5 bg-purple-500/10 hover:bg-purple-500/20 text-purple-400 hover:text-purple-300 border border-purple-500/20 rounded-lg transition-colors disabled:opacity-50"
              >
                {isAiInsightLoading ? t('logs:report.reanalyzing') : t('logs:report.reanalyze')}
              </button>
            ) : (
              <button
                onClick={() => requireWarning(handleAiAnalyze)}
                disabled={isAiInsightLoading}
                className="flex items-center gap-2 px-4 py-2 bg-purple-500/15 hover:bg-purple-500/25 text-purple-300 border border-purple-500/25 rounded-lg transition-colors disabled:opacity-50"
              >
                {isAiInsightLoading ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-purple-400 border-t-transparent rounded-full animate-spin" />
                    <span className="text-sm">{t('logs:report.analyzing')}</span>
                  </>
                ) : (
                  <>
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09z" />
                    </svg>
                    <span className="text-sm">{t('logs:report.analyze')}</span>
                  </>
                )}
              </button>
            )}
            {aiInsightError && (
              <p className="text-xs text-red-400 mt-2">{aiInsightError}</p>
            )}
          </div>
        )}
      </div>

      {/* AI insight cards (above automated checks) */}
      {aiEnabled && (aiInsightCards.length > 0 || isAiInsightLoading) && (
        <div>
          <div className="flex items-center gap-2 mb-3">
            <svg className="w-4 h-4 text-purple-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9.813 15.904L9 18.75l-.813-2.846a4.5 4.5 0 00-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 003.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 003.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 00-3.09 3.09z" />
            </svg>
            <h3 className="text-sm font-semibold text-purple-300">{t('logs:report.aiInsights')}</h3>
            <span className="text-[10px] text-amber-400/60 ml-auto">{t('logs:report.experimental')}</span>
          </div>
          {isAiInsightLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="bg-purple-500/5 rounded-xl border border-purple-500/15 p-4 animate-pulse">
                  <div className="h-4 bg-purple-500/10 rounded w-1/3 mb-3" />
                  <div className="h-3 bg-purple-500/10 rounded w-full mb-2" />
                  <div className="h-3 bg-purple-500/10 rounded w-2/3" />
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {aiInsightCards.map((card) => (
                <HealthCheckCard
                  key={card.id}
                  result={card}
                  aiLabel={t('logs:report.askAi')}
                  onAskAi={aiEnabled
                    ? () => handleAskAi(`Regarding the "${card.name}" finding: ${card.summary}${card.details ? `\nDetails: ${card.details}` : ''}${card.recommendation ? `\nRecommendation was: ${card.recommendation}` : ''}\n\nCan you explain this further and suggest specific steps to address it?`)
                    : undefined}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Automated health check cards */}
      {aiEnabled && (aiInsightCards.length > 0 || isAiInsightLoading) && (
        <div className="flex items-center gap-2 mb-0">
          <h3 className="text-sm font-semibold text-content-secondary">{t('logs:report.automatedChecks')}</h3>
        </div>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {healthResults
          .filter((r) => r.status !== 'skip')
          .sort((a, b) => {
            const order: Record<string, number> = { fail: 0, warn: 1, info: 2, pass: 3, skip: 4 };
            return (order[a.status] ?? 5) - (order[b.status] ?? 5);
          })
          .map((result) => (
            <HealthCheckCard
              key={result.id}
              result={result}
              onViewData={result.explorerPreset ? () => {
                const preset = result.explorerPreset as ExplorerPreset;
                const store = useLogStore.getState();
                store.setSelectedTypes(preset.types);
                for (const [type, fields] of Object.entries(preset.fields)) {
                  store.setSelectedFields(type, fields);
                }
                store.setActiveTab('explorer');
              } : undefined}
              onAskAi={aiEnabled && (result.status === 'fail' || result.status === 'warn')
                ? () => handleAskAi(`Analyze the ${result.name} issue in detail:\nStatus: ${result.status}\nSummary: ${result.summary}${result.details ? `\nDetails: ${result.details}` : ''}${result.recommendation ? `\nRecommendation: ${result.recommendation}` : ''}\n\nWhat's the likely cause and how do I fix it?`)
                : undefined}
            />
          ))}
      </div>

      {/* Skipped checks */}
      {skipCount > 0 && (
        <details className="text-sm text-content-secondary">
          <summary className="cursor-pointer hover:text-content-secondary">
            {t('logs:report.skipped', { count: skipCount })}
          </summary>
          <div className="mt-2 grid grid-cols-1 md:grid-cols-2 gap-3">
            {healthResults.filter((r) => r.status === 'skip').map((result) => (
              <HealthCheckCard key={result.id} result={result} />
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
