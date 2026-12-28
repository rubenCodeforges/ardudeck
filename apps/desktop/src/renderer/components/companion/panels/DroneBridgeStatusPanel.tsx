import { useEffect, useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import { useCompanionStore } from '../../../stores/companion-store';
import { useConnectionStore } from '../../../stores/connection-store';
import { PanelContainer, StatRow, SectionTitle } from '../../panels/panel-utils';
import { ARDUDECK_BRIDGE_NAME, formatDbVersion, esp32ModeLabel, isArduDeckBridge } from '../../../../shared/dronebridge-types';
import type { DroneBridgeProblem, DroneBridgeStation } from '../../../../shared/dronebridge-types';
import { useTranslation } from 'react-i18next';

/** Map chip model ID to human-readable name */
function chipModelName(id: number, t: TFunction): string {
  const models: Record<number, string> = {
    1: 'ESP32',
    2: 'ESP32-S2',
    5: 'ESP32-C3',
    9: 'ESP32-S3',
    12: 'ESP32-C2',
    13: 'ESP32-C6',
    16: 'ESP32-H2',
  };
  return models[id] ?? t('companion:dbStatus.unknownId', { id });
}

function formatBytesPerSec(bps: number): string {
  if (bps < 1024) return `${Math.round(bps)} B/s`;
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(1)} KB/s`;
  return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
}

function SignalBars({ rssi }: { rssi: number }) {
  // rssi is in dBm, typically -30 (excellent) to -90 (weak)
  const quality = rssi > -50 ? 4 : rssi > -60 ? 3 : rssi > -70 ? 2 : 1;
  const color = quality >= 3 ? 'bg-emerald-400' : quality >= 2 ? 'bg-yellow-400' : 'bg-red-400';

  return (
    <div className="flex items-end gap-0.5 h-4">
      {[1, 2, 3, 4].map((level) => (
        <div
          key={level}
          className={`w-1 rounded-sm ${level <= quality ? color : 'bg-surface-raised'}`}
          style={{ height: `${level * 25}%` }}
        />
      ))}
      <span className="text-[10px] text-content-secondary ml-1">{rssi} dBm</span>
    </div>
  );
}

const TELEMETRY_PORT = 14550;

function ConnectTelemetry() {
  const { t } = useTranslation();
  const connected = useConnectionStore((s) => s.connectionState.isConnected);
  const connecting = useConnectionStore((s) => s.isConnecting);
  const connect = useConnectionStore((s) => s.connect);
  const [failed, setFailed] = useState(false);
  if (connected) return <p className="text-xs text-content-secondary">{t('companion:dbStatus.vehicleConnected')}</p>;
  return (
    <div className="space-y-1.5">
      <button
        type="button"
        disabled={connecting}
        onClick={async () => {
          setFailed(false);
          setFailed(!(await connect({ type: 'udp', udpMode: 'listen', udpPort: TELEMETRY_PORT, protocol: 'mavlink' })));
        }}
        className="w-full rounded bg-blue-600 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-60"
      >
        {connecting ? t('common:connecting') : t('companion:dbStatus.connectTelemetry')}
      </button>
      {failed && <p role="alert" className="text-xs text-red-700 dark:text-red-400">{t('companion:dbStatus.telemetryFailed', { port: TELEMETRY_PORT })}</p>}
    </div>
  );
}

function StationRow({ station }: { station: DroneBridgeStation }) {
  return (
    <div className="flex items-center justify-between py-1">
      <span className="text-xs text-content font-mono">{station.sta_mac}</span>
      <SignalBars rssi={station.sta_rssi} />
    </div>
  );
}

export function DroneBridgeStatusPanel() {
  const { t } = useTranslation();
  const droneBridgeIp = useCompanionStore((s) => s.droneBridgeIp);
  const droneBridgeInfo = useCompanionStore((s) => s.droneBridgeInfo);
  const droneBridgeStats = useCompanionStore((s) => s.droneBridgeStats);
  const setDroneBridgeIp = useCompanionStore((s) => s.setDroneBridgeIp);
  const setDroneBridgeInfo = useCompanionStore((s) => s.setDroneBridgeInfo);
  const setDroneBridgeStats = useCompanionStore((s) => s.setDroneBridgeStats);

  const [mode, setMode] = useState<number | null>(null);
  const [reachable, setReachable] = useState(false);

  const prevBytesRef = useRef<number | null>(null);
  const prevTimeRef = useRef<number | null>(null);
  const [throughput, setThroughput] = useState(0);

  const [problem, setProblem] = useState<DroneBridgeProblem | null>(null);

  // Until the board answers, every round asks who it is and, failing that, why not. Then it reads the live numbers.
  useEffect(() => {
    if (!droneBridgeIp) return;
    const ip = droneBridgeIp;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let known = false;
    prevBytesRef.current = null;
    setReachable(false);
    setProblem(null);

    const round = async () => {
      if (!known) {
        const info = await window.electronAPI.dronebridgeGetInfo(ip);
        if (cancelled) return;
        if (info) {
          known = true;
          setDroneBridgeInfo(info);
          const settings = await window.electronAPI.dronebridgeGetSettings(ip);
          if (cancelled) return;
          if (settings) setMode(settings.esp32_mode);
        }
      }
      const stats = known ? await window.electronAPI.dronebridgeGetStats(ip) : null;
      if (cancelled) return;
      if (!stats) {
        // It may come back as something else, after a flash for example.
        known = false;
        setReachable(false);
        prevBytesRef.current = null;
        const why = await window.electronAPI.dronebridgeDiagnose(ip);
        if (!cancelled) setProblem(why);
        return;
      }
      setDroneBridgeStats(stats);
      setReachable(true);
      setProblem(null);
      const now = Date.now();
      if (prevBytesRef.current !== null && prevTimeRef.current !== null && now > prevTimeRef.current) {
        setThroughput(Math.max(0, (stats.read_bytes - prevBytesRef.current) * 1000 / (now - prevTimeRef.current)));
      }
      prevBytesRef.current = stats.read_bytes;
      prevTimeRef.current = now;
    };
    const loop = async () => {
      await round().catch(() => { if (!cancelled) setReachable(false); });
      if (!cancelled) timer = setTimeout(() => void loop(), 2000);
    };
    void loop();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [droneBridgeIp, setDroneBridgeInfo, setDroneBridgeStats]);

  // No IP set — parent (DroneBridgeTab) handles this state
  if (!droneBridgeIp) {
    return (
      <PanelContainer>
        <div className="flex items-center justify-center h-full text-xs text-content-tertiary">
          {t('companion:dbStatus.noIp')}
        </div>
      </PanelContainer>
    );
  }

  const own = isArduDeckBridge(droneBridgeInfo);
  const vehicle = droneBridgeStats?.vehicle;
  const totalClients = (droneBridgeStats?.tcp_connected ?? 0) + (droneBridgeStats?.udp_connected ?? 0);

  return (
    <PanelContainer>
      <div className="space-y-4">
        {/* Connection indicator */}
        <div className="flex items-center gap-3">
          <div className={`w-3 h-3 rounded-full shrink-0 ${reachable ? 'bg-emerald-400' : 'bg-red-400'}`} />
          <div>
            <div className={`text-sm font-medium ${reachable ? 'text-emerald-400' : 'text-red-400'}`}>
              {reachable ? t('common:connected') : t('common:connecting')}
            </div>
            <div className="text-xs text-content-secondary font-mono">{droneBridgeIp}</div>
          </div>
        </div>

        {!reachable && problem && (
          <div role="status" className="space-y-2 rounded border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
            <p>{t(`companion:dbStatus.problem.${problem}`, { ip: droneBridgeIp })}</p>
            <button type="button" onClick={() => setDroneBridgeIp(null)} className="font-medium underline underline-offset-2">
              {t('companion:dbStatus.otherAddress')}
            </button>
          </div>
        )}

        {reachable && <ConnectTelemetry />}

        {/* Firmware info */}
        {droneBridgeInfo && (
          <div className="space-y-1">
            <SectionTitle>{t('common:firmware')}</SectionTitle>
            <StatRow label={t('common:name')} value={own ? ARDUDECK_BRIDGE_NAME : 'DroneBridge'} />
            <StatRow label={t('common:version')} value={formatDbVersion(droneBridgeInfo)} />
            <StatRow label={t('companion:dbStatus.chip')} value={chipModelName(droneBridgeInfo.esp_chip_model, t)} />
            <StatRow label="MAC" value={droneBridgeInfo.esp_mac} />
            <StatRow label="IDF" value={droneBridgeInfo.idf_version} />
            {mode !== null && (
              <StatRow label={t('common:mode')} value={esp32ModeLabel(mode) ?? t('companion:dbStatus.unknownId', { id: mode })} />
            )}
          </div>
        )}

        {vehicle && (
          <div className="space-y-1">
            <SectionTitle>{t('companion:link.fc')}</SectionTitle>
            <StatRow label={t('common:status')} value={vehicle.live ? t('companion:dbStatus.fcLive', { id: vehicle.sysid }) : t('companion:dbStatus.fcSilent')} />
            <StatRow label={t('common:baudRate')} value={vehicle.baud_found ? vehicle.baud : t('companion:dbStatus.baudSearching', { baud: vehicle.baud })} />
          </div>
        )}

        {/* WiFi signal */}
        {droneBridgeStats && droneBridgeStats.esp_rssi !== 0 && (
          <div className="space-y-1">
            <SectionTitle>{t('companion:dbStatus.wifiSignal')}</SectionTitle>
            <div className="flex items-center justify-between">
              <span className="text-xs text-content-secondary">RSSI</span>
              <SignalBars rssi={droneBridgeStats.esp_rssi} />
            </div>
          </div>
        )}

        {/* Throughput */}
        {droneBridgeStats && (
          <div className="space-y-1">
            <SectionTitle>{t('companion:dbStatus.throughput')}</SectionTitle>
            <StatRow label={t('companion:dbStatus.serialRx')} value={formatBytesPerSec(throughput)} />
            <StatRow label={t('companion:dbStatus.mavlinkMsgs')} value={droneBridgeStats.serial_dec_mav_msgs} />
            <StatRow label={t('companion:dbStatus.totalBytes')} value={droneBridgeStats.read_bytes.toLocaleString()} />
          </div>
        )}

        {/* Connected clients */}
        {droneBridgeStats && (
          <div className="space-y-1">
            <SectionTitle>{t('companion:dbStatus.clients', { count: totalClients })}</SectionTitle>
            <StatRow label="TCP" value={droneBridgeStats.tcp_connected} />
            <StatRow label="UDP" value={droneBridgeStats.udp_connected} />

            {(droneBridgeStats.udp_clients ?? []).length > 0 && (
              <div className="mt-1.5 p-2 bg-surface-raised rounded-lg">
                <div className="text-[10px] text-content-tertiary uppercase tracking-wider mb-1">{t('companion:dbStatus.udpClients')}</div>
                {droneBridgeStats.udp_clients.map((client) => (
                  <div key={client} className="text-xs text-content-secondary font-mono py-0.5">{client}</div>
                ))}
              </div>
            )}

            {(droneBridgeStats.connected_sta ?? []).length > 0 && (
              <div className="mt-1.5 p-2 bg-surface-raised rounded-lg">
                <div className="text-[10px] text-content-tertiary uppercase tracking-wider mb-1">{t('companion:dbStatus.stations')}</div>
                {droneBridgeStats.connected_sta.map((sta) => (
                  <StationRow key={sta.sta_mac} station={sta} />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </PanelContainer>
  );
}
