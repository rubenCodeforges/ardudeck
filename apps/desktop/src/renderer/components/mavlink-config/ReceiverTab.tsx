/**
 * MAVLink Receiver Tab
 *
 * Receiver configuration for ArduPilot vehicles.
 * - RC protocol selection (RC_PROTOCOLS bitmask parameter)
 * - Live RC channel bars from RC_CHANNELS MAVLink message
 * - RC calibration reference (RC1_MIN/MAX/TRIM through RC8)
 *
 * Follows the flat card layout pattern used by PID/Rates tabs.
 */

import React, { useState, useEffect, useMemo } from 'react';
import { useFlightStack } from '../../hooks/useFlightStack';
import { rcFunctionsFor } from '../../utils/flight-stack';
import { useTranslation } from 'react-i18next';
import { Radio, Signal, SignalZero, Activity, AlertTriangle, HelpCircle } from 'lucide-react';
import { useParameterStore } from '../../stores/parameter-store';
import { useTelemetryStore } from '../../stores/telemetry-store';
import { useRcSignalStatus } from '../../hooks/useRcSignalStatus';
import { useEffectiveRc, usePseudoTxStore } from '../../stores/pseudo-tx-store';
import { useSettingsStore } from '../../stores/settings-store';
import { useConnectionStore } from '../../stores/connection-store';
import Px4ReceiverConfig from './Px4ReceiverConfig';
import { StickAssignmentCard } from './StickAssignmentCard';
import { PRIMARY_CHANNEL_COUNT, getMavlinkChannelNames, reorderChannelsWithRcmap } from '../../utils/rc-channel-constants';

// =============================================================================
// Constants
// =============================================================================

/** ArduPilot RC_PROTOCOLS bitmask values (bit positions → power of 2) */
const RC_PROTOCOL_OPTIONS: { value: number; label: string; description: string; labelKey?: string; descriptionKey?: string }[] = [
  { value: 0, label: 'Auto-Detect', description: 'Auto-detect all protocols (value 0)', labelKey: 'mavlink-config:receiverTab.protoAutoDetect', descriptionKey: 'mavlink-config:receiverTab.protoAutoDetectDesc' }, // i18n-exempt
  { value: 1, label: 'All', description: 'Enable all protocols', labelKey: 'common:all', descriptionKey: 'mavlink-config:receiverTab.protoAllDesc' }, // i18n-exempt
  { value: 2, label: 'PPM', description: 'PPM sum signal', descriptionKey: 'mavlink-config:receiverTab.protoPpmDesc' }, // i18n-exempt
  { value: 4, label: 'IBUS', description: 'FlySky IBUS' },
  { value: 8, label: 'SBus', description: 'Futaba SBus (inverted serial)', descriptionKey: 'mavlink-config:receiverTab.protoSbusDesc' }, // i18n-exempt
  { value: 16, label: 'SBus (NI)', description: 'SBus non-inverted', descriptionKey: 'mavlink-config:receiverTab.protoSbusNiDesc' }, // i18n-exempt
  { value: 32, label: 'DSM/Spektrum', description: 'DSM2/DSMX satellite', descriptionKey: 'mavlink-config:receiverTab.protoDsmDesc' }, // i18n-exempt
  { value: 64, label: 'SUMD', description: 'Graupner SUMD' },
  { value: 128, label: 'SRXL', description: 'Multiplex SRXL' }, // i18n-exempt
  { value: 256, label: 'SRXL2', description: 'Spektrum SRXL2' }, // i18n-exempt
  { value: 512, label: 'CRSF/ELRS', description: 'TBS Crossfire / ExpressLRS' }, // i18n-exempt
  { value: 1024, label: 'ST24', description: 'Yuneec ST24' }, // i18n-exempt
  { value: 2048, label: 'FPORT', description: 'FrSky FPort' },
  { value: 4096, label: 'FPORT2', description: 'FrSky FPort 2.0' },
  { value: 8192, label: 'FastSBUS', description: 'Fast SBus', descriptionKey: 'mavlink-config:receiverTab.protoFastSbusDesc' }, // i18n-exempt
];

// =============================================================================
// Channel Bar Component (matches MSP ReceiverTab pattern)
// =============================================================================

const ChannelBar: React.FC<{
  channelIndex: number;
  value: number;
  isActive: boolean;
  name: string;
  /** Where the centre mark sits: the stored trim on a self-centering stick. */
  center?: number;
}> = ({ value, isActive, name, center = 1500 }) => {
  const toPercent = (pwm: number) => Math.min(100, Math.max(0, ((pwm - 900) / 1200) * 100));
  const percent = toPercent(value);

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className={isActive ? 'text-green-400' : 'text-content-secondary'}>
          {name}
        </span>
        <span className="text-content-secondary font-mono">{value}</span>
      </div>
      <div className="h-2 bg-surface-inset rounded-full overflow-hidden relative">
        <div className="absolute top-0 bottom-0 w-px bg-zinc-600" style={{ left: `${toPercent(center)}%` }} />
        <div
          className={`absolute top-0 bottom-0 w-2 rounded-full transition-all ${
            isActive ? 'bg-green-500' : 'bg-zinc-600'
          }`}
          style={{ left: `calc(${percent}% - 4px)` }}
        />
      </div>
    </div>
  );
};

/** Compact channel bar for AUX/extra channels */
const CompactChannelBar: React.FC<{
  channelIndex: number;
  value: number;
  isActive: boolean;
  name: string;
}> = ({ value, isActive, name }) => {
  const percent = Math.min(100, Math.max(0, ((value - 900) / 1200) * 100));

  return (
    <div className="space-y-0.5">
      <div className="flex items-center justify-between">
        <span className={`text-[11px] ${isActive ? 'text-green-400' : 'text-content-secondary'}`}>
          {name}
        </span>
        <span className="text-[10px] text-content-tertiary font-mono">{value}</span>
      </div>
      <div className="h-1.5 bg-surface-inset rounded-full overflow-hidden relative">
        <div className="absolute left-1/2 top-0 bottom-0 w-px bg-surface-raised" />
        <div
          className={`absolute top-0 bottom-0 w-1.5 rounded-full transition-all ${
            isActive ? 'bg-green-500' : 'bg-zinc-600'
          }`}
          style={{ left: `calc(${percent}% - 3px)` }}
        />
      </div>
    </div>
  );
};

// =============================================================================
// Info Banner
// =============================================================================

function InfoBanner({ children, color = 'teal' }: { children: React.ReactNode; color?: string }) {
  const { t } = useTranslation();
  const showTips = useSettingsStore((s) => s.uiVisibility.showTips);
  if (!showTips) return null;

  const styles: Record<string, { bg: string; border: string; icon: string; label: string }> = {
    teal:  { bg: 'bg-teal-500/5',  border: 'border-teal-500/20',  icon: 'text-teal-400',  label: 'text-teal-300' },
    blue:  { bg: 'bg-blue-500/5',  border: 'border-blue-500/20',  icon: 'text-blue-400',  label: 'text-blue-300' },
    amber: { bg: 'bg-amber-500/5', border: 'border-amber-500/20', icon: 'text-amber-400', label: 'text-amber-300' },
  };
  const s = styles[color] ?? styles.teal!;
  return (
    <div className={`flex items-start gap-2.5 px-4 py-3 rounded-xl ${s.bg} ${s.border} border`}>
      <HelpCircle className={`w-4 h-4 ${s.icon} shrink-0 mt-0.5`} />
      <p className="text-xs text-content leading-relaxed">
        <span className={`font-semibold ${s.label}`}>{t('mavlink-config:receiverTab.howThisWorks')}</span>
        {children}
      </p>
    </div>
  );
}

// =============================================================================
// Main Component
// =============================================================================

const ReceiverTab: React.FC<{
  onSetUpElrs?: () => void;
  /** Opens the write-to-flash review once calibration values are staged. */
  onReviewWrites?: () => void;
}> = ({ onSetUpElrs, onReviewWrites }) => {
  const { t } = useTranslation();
  const { parameters, setParameter } = useParameterStore();
  const fcRc = useTelemetryStore((s) => s.rcChannels);
  const rcChannels = useEffectiveRc(fcRc);
  const lastRcChannels = useTelemetryStore((s) => s.lastRcChannels);
  const firmware = useConnectionStore((s) => s.connectionState.firmware);

  // RCMAP parameters — which physical channel carries which function (1-based)
  const stack = useFlightStack();
  // INAV over MAVLink has no ArduPilot params: show its live channels only, in its own order
  const isInav = stack === 'inav';
  const rcmap = useMemo(() => rcFunctionsFor(parameters, stack), [parameters, stack]);

  // Channel names in physical order (for calibration table)
  const physicalChannelNames = useMemo(() => {
    return getMavlinkChannelNames(rcmap);
  }, [rcmap]);

  // Functional channel names: Roll, Pitch, Throttle, Yaw, CH5, CH6, ...
  const functionalChannelNames = useMemo(() => {
    return reorderChannelsWithRcmap(physicalChannelNames, rcmap);
  }, [physicalChannelNames, rcmap]);

  // Throttle rests at the bottom, so only the self-centering sticks get their mark at the trim
  const stickCenters = [rcmap.roll, rcmap.pitch, undefined, rcmap.yaw].map((ch) => {
    const trim = ch === undefined ? undefined : parameters.get(`RC${ch}_TRIM`)?.value;
    return typeof trim === 'number' ? trim : undefined;
  });

  const signalStatus = useRcSignalStatus();

  // Track channel movement for active indicator
  const [channelBaseline, setChannelBaseline] = useState<number[]>([]);
  const [activeChannels, setActiveChannels] = useState<boolean[]>(Array(18).fill(false));

  // Track active channels
  useEffect(() => {
    if (channelBaseline.length === 0 && rcChannels.channels.length > 0) {
      setChannelBaseline([...rcChannels.channels]);
      return;
    }
    if (channelBaseline.length > 0) {
      const active = rcChannels.channels.map((ch, i) => {
        const base = channelBaseline[i] ?? 1500;
        return Math.abs(ch - base) > 50;
      });
      setActiveChannels(active);
    }
  }, [rcChannels.channels, channelBaseline]);

  // Reorder channels and active flags into functional order for display
  const functionalChannels = useMemo(
    () => reorderChannelsWithRcmap(rcChannels.channels, rcmap),
    [rcChannels.channels, rcmap],
  );
  const functionalActive = useMemo(
    () => reorderChannelsWithRcmap(activeChannels, rcmap),
    [activeChannels, rcmap],
  );

  // Current RC protocol bitmask
  const rcProtocols = parameters.get('RC_PROTOCOLS')?.value ?? 0;

  // RC calibration values - show up to chancount (max 16)
  const calChannelCount = Math.max(rcChannels.chancount, 8);
  const calData = useMemo(() => {
    const count = Math.min(calChannelCount, 16);
    const result: { min: number; max: number; trim: number }[] = [];
    for (let i = 1; i <= count; i++) {
      result.push({
        min: (parameters.get(`RC${i}_MIN`)?.value as number) ?? 1000,
        max: (parameters.get(`RC${i}_MAX`)?.value as number) ?? 2000,
        trim: (parameters.get(`RC${i}_TRIM`)?.value as number) ?? 1500,
      });
    }
    return result;
  }, [parameters, calChannelCount]);

  // Channels that never move keep their stored range; roll, pitch and yaw still get their centre.
  const [isCalibratingRc, setIsCalibratingRc] = useState(false);
  const [capturedRc, setCapturedRc] = useState<{ min: number; max: number; trim: number }[] | null>(null);
  const [rcCalMessage, setRcCalMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isCalibratingRc) return;
    setCapturedRc((prev) => {
      if (!prev) return prev;
      return prev.map((c, i) => {
        const v = rcChannels.channels[i];
        if (v === undefined) return c;
        return { ...c, min: Math.min(c.min, v), max: Math.max(c.max, v) };
      });
    });
  }, [rcChannels.channels, isCalibratingRc]);

  const startRcCalibration = () => {
    const count = Math.min(Math.max(rcChannels.chancount, 8), 16);
    setCapturedRc(Array.from({ length: count }, (_, i) => {
      const v = rcChannels.channels[i] ?? 1500;
      return { min: v, max: v, trim: v };
    }));
    setRcCalMessage(null);
    setIsCalibratingRc(true);
  };

  const cancelRcCalibration = () => {
    setIsCalibratingRc(false);
    setCapturedRc(null);
  };

  const finishRcCalibration = async () => {
    const captured = capturedRc;
    setIsCalibratingRc(false);
    setCapturedRc(null);
    if (!captured) return;

    const MOVED_THRESHOLD = 50; // same "did this channel move" threshold used for the active-channel dot above
    const MAX_CENTER_OFFSET = 200; // further out than this, the stick is being held or there is no signal
    const selfCentering = [rcmap.roll, rcmap.pitch, rcmap.yaw];
    const updates: [string, number][] = [];
    let movedChannels = 0;
    captured.forEach((c, i) => {
      const idx = i + 1;
      const rest = rcChannels.channels[i];
      if (rest === undefined) return;
      if (c.max - c.min >= MOVED_THRESHOLD) {
        movedChannels++;
        // Sticks are released before finishing, so the centre is where they rest now.
        const trim = Math.min(c.max, Math.max(c.min, rest));
        updates.push([`RC${idx}_MIN`, c.min], [`RC${idx}_MAX`, c.max], [`RC${idx}_TRIM`, trim]);
        return;
      }
      const stored = calData[i];
      if (!selfCentering.includes(idx) || !stored) return;
      const middle = (stored.min + stored.max) / 2;
      if (rest > stored.min && rest < stored.max && Math.abs(rest - middle) <= MAX_CENTER_OFFSET) {
        updates.push([`RC${idx}_TRIM`, rest]);
      }
    });

    // Staged like every other edit here, then written from the usual review dialog.
    const staged = updates.filter(([id]) => parameters.has(id));
    for (const [id, value] of staged) await setParameter(id, value);

    const current = useParameterStore.getState().parameters;
    if (staged.some(([id]) => current.get(id)?.isModified)) {
      onReviewWrites?.();
      return;
    }
    setRcCalMessage(
      movedChannels > 0
        ? t('mavlink-config:receiverTab.savedCalibration', { count: movedChannels })
        : t('mavlink-config:receiverTab.noChannelsMoved'),
    );
  };

  const displayCal = isCalibratingRc && capturedRc ? capturedRc : calData;

  const signalBadge = signalStatus === 'active'
    ? { text: t('common:active'), color: 'green' }
    : signalStatus === 'stale'
    ? { text: t('mavlink-config:receiverTab.signalLost'), color: 'amber' }
    : { text: t('mavlink-config:receiverTab.noSignal'), color: 'red' };

  if (firmware === 'px4') {
    return <Px4ReceiverConfig />;
  }

  return (
    <div className="p-6 space-y-6">
      {!isInav && onSetUpElrs && (
        <div className="flex items-center gap-3 rounded-xl border border-teal-500/30 bg-teal-500/10 p-4">
          <div className="w-10 h-10 rounded-lg bg-teal-500/20 flex items-center justify-center">
            <Radio className="w-5 h-5 text-teal-500 dark:text-teal-400" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-content">{t('mavlink-config:receiverTab.elrsTitle')}</p>
            <p className="text-xs text-content-secondary">{t('mavlink-config:receiverTab.elrsHint')}</p>
          </div>
          <button type="button" onClick={onSetUpElrs} className="shrink-0 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-500">
            {t('mavlink-config:receiverTab.elrsButton')}
          </button>
        </div>
      )}
      {isInav && (
        <div className="p-4 rounded-xl bg-blue-500/10 border border-blue-500/30 text-sm text-content-secondary">
          {t('mavlink-config:receiverTab.inavReadOnly')}
        </div>
      )}
      {/* RC Protocol Card */}
      {!isInav && (
      <div className="bg-surface rounded-xl border border-subtle p-5">
        <div className="flex items-center gap-3 mb-5">
          <div className="w-10 h-10 rounded-lg bg-teal-500/20 flex items-center justify-center">
            <Radio className="w-5 h-5 text-teal-400" />
          </div>
          <div>
            <h3 className="font-medium text-content">{t('common:receiverProtocol')}</h3>
            <p className="text-xs text-content-secondary">{t('mavlink-config:receiverTab.protocolHint')}</p>
          </div>
        </div>
        <div className="space-y-4">
          <InfoBanner>
            {t('mavlink-config:receiverTab.protocolBanner')}
          </InfoBanner>
          {/* Quick select buttons */}
          <div>
            <label className="text-xs text-content-secondary mb-2 block">{t('mavlink-config:receiverTab.quickSelect')}</label>
            <div className="flex flex-wrap gap-2">
              {[
                { label: t('mavlink-config:receiverTab.protoAutoDetect'), value: 0 },
                { label: 'CRSF / ELRS', value: 512 }, // i18n-exempt
                { label: 'SBus', value: 8 }, // i18n-exempt
                { label: 'DSM/Spektrum', value: 32 }, // i18n-exempt
              ].map((opt) => (
                <button
                  key={opt.value}
                  onClick={() => setParameter('RC_PROTOCOLS', opt.value)}
                  className={`px-4 py-2 rounded-lg text-sm transition-all ${
                    Number(rcProtocols) === opt.value
                      ? 'bg-teal-600 text-white'
                      : 'bg-surface-raised text-content-secondary hover:bg-surface-raised'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Full dropdown */}
          <div>
            <label className="text-xs text-content-secondary mb-2 block">{t('common:allProtocols')}</label>
            <select
              value={Number(rcProtocols)}
              onChange={(e) => setParameter('RC_PROTOCOLS', Number(e.target.value))}
              className="w-full bg-surface-raised text-content rounded-lg px-3 py-2 text-sm border focus:border-teal-500 focus:outline-none"
            >
              {RC_PROTOCOL_OPTIONS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.labelKey ? t(p.labelKey) : p.label} - {p.descriptionKey ? t(p.descriptionKey) : p.description}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>
      )}

      {/* Live RC Channels Card */}
      <div className="bg-surface rounded-xl border border-subtle p-5">
        <div className="flex items-center gap-3 mb-5">
          <div className={`w-10 h-10 rounded-lg bg-${signalBadge.color}-500/20 flex items-center justify-center`}>
            {signalStatus === 'active'
              ? <Signal className="w-5 h-5 text-green-400" />
              : signalStatus === 'stale'
              ? <Activity className="w-5 h-5 text-amber-400" />
              : <SignalZero className="w-5 h-5 text-red-400" />}
          </div>
          <span className="flex-1 font-medium text-content">{t('mavlink-config:receiverTab.liveRcChannels')}</span>
          <span className={`px-2 py-0.5 text-xs rounded-full bg-${signalBadge.color}-500/20 text-${signalBadge.color}-400`}>
            {signalBadge.text}
          </span>
        </div>
        {rcChannels.chancount > 0 ? (
          <div className="space-y-4">
            {/* Info row */}
            <div className="flex items-center gap-3 text-xs text-content-secondary">
              {rcChannels.rssi > 0 && <span>{t('mavlink-config:receiverTab.rssi', { rssi: rcChannels.rssi })}</span>}
              <span>{t('mavlink-config:receiverTab.channelCount', { count: rcChannels.chancount })}</span>
            </div>

            {/* Primary sticks - functional order (Roll, Pitch, Throttle, Yaw) */}
            <div className="grid grid-cols-2 gap-x-6 gap-y-3">
              {functionalChannels.slice(0, Math.min(rcChannels.chancount, PRIMARY_CHANNEL_COUNT)).map((value, i) => (
                <ChannelBar
                  key={i}
                  channelIndex={i}
                  value={value}
                  isActive={functionalActive[i] ?? false}
                  name={functionalChannelNames[i] ?? `CH${i + 1}`}
                  center={stickCenters[i]}
                />
              ))}
            </div>

            {/* AUX channels - compact 3-column grid (physical order) */}
            {rcChannels.chancount > PRIMARY_CHANNEL_COUNT && (
              <>
                <div className="border-t border-subtle" />
                <div className="grid grid-cols-3 gap-x-4 gap-y-2">
                  {rcChannels.channels.slice(PRIMARY_CHANNEL_COUNT, rcChannels.chancount).map((value, i) => (
                    <CompactChannelBar
                      key={i + PRIMARY_CHANNEL_COUNT}
                      channelIndex={i + PRIMARY_CHANNEL_COUNT}
                      value={value}
                      isActive={activeChannels[i + PRIMARY_CHANNEL_COUNT] ?? false}
                      name={physicalChannelNames[i + PRIMARY_CHANNEL_COUNT] ?? `CH${i + PRIMARY_CHANNEL_COUNT + 1}`}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="p-4 rounded-xl bg-amber-500/10 border-amber-500/30">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-medium text-amber-300">{t('mavlink-config:receiverTab.noRcSignal')}</p>
                <p className="text-xs text-content-secondary mt-1">{t('mavlink-config:receiverTab.checkThat')}</p>
                <ul className="text-xs text-content-secondary mt-1 space-y-0.5 list-disc list-inside">
                  <li>{t('mavlink-config:receiverTab.checkBound')}</li>
                  <li>{t('mavlink-config:receiverTab.checkSerial')}</li>
                  <li>{t('mavlink-config:receiverTab.checkProtocols')}</li>
                </ul>
              </div>
            </div>
          </div>
        )}
      </div>

      {!isInav && <StickAssignmentCard />}

      {/* RC Calibration Card */}
      {!isInav && (
      <div className="bg-surface rounded-xl border border-subtle p-5">
        <div className="flex items-center gap-3 mb-5">
          <div className="w-10 h-10 rounded-lg bg-blue-500/20 flex items-center justify-center">
            <Activity className="w-5 h-5 text-blue-400" />
          </div>
          <div className="flex-1">
            <h3 className="font-medium text-content">{t('mavlink-config:receiverTab.rcCalibration')}</h3>
            <p className="text-xs text-content-secondary">{t('mavlink-config:receiverTab.rcCalibrationHint')}</p>
          </div>
          {!isCalibratingRc ? (
            <button
              onClick={startRcCalibration}
              disabled={rcChannels.chancount === 0}
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              {t('mavlink-config:receiverTab.calibrateRadio')}
            </button>
          ) : (
            <div className="flex gap-2">
              <button
                onClick={cancelRcCalibration}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-surface-raised text-content-secondary hover:bg-surface-raised"
              >
                {t('common:cancel')}
              </button>
              <button
                onClick={finishRcCalibration}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-green-600 text-white hover:bg-green-500"
              >
                {t('mavlink-config:receiverTab.finishSave')}
              </button>
            </div>
          )}
        </div>
        {isCalibratingRc ? (
          <InfoBanner color="amber">
            {t('mavlink-config:receiverTab.calibratingBanner')}
          </InfoBanner>
        ) : (
          <InfoBanner color="blue">
            {t('mavlink-config:receiverTab.calibrationBanner')}
          </InfoBanner>
        )}
        {rcCalMessage && !isCalibratingRc && (
          <p className="mt-2 text-xs text-content-secondary">{rcCalMessage}</p>
        )}
        <div className="mt-4 rounded-lg border-subtle overflow-hidden">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-surface text-content-secondary">
                <th className="px-3 py-2 text-left font-medium">{t('common:channel')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('common:min')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('mavlink-config:receiverTab.trim')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('common:max')}</th>
              </tr>
            </thead>
            <tbody>
              {displayCal.map((cal, i) => (
                <tr key={i} className="border-t border-subtle">
                  <td className="px-3 py-1.5 text-content">{physicalChannelNames[i] ?? `CH${i + 1}`}</td>
                  <td className={`px-3 py-1.5 text-right font-mono ${isCalibratingRc ? 'text-blue-400' : 'text-content-secondary'}`}>{cal.min}</td>
                  <td className={`px-3 py-1.5 text-right font-mono ${isCalibratingRc ? 'text-blue-400' : 'text-content-secondary'}`}>{cal.trim}</td>
                  <td className={`px-3 py-1.5 text-right font-mono ${isCalibratingRc ? 'text-blue-400' : 'text-content-secondary'}`}>{cal.max}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      )}
    </div>
  );
};

export default ReceiverTab;
