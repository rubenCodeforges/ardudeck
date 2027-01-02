import { pilotEndedFlight } from '../../lib/external-link-guard';
import { useFlightStack } from '../../hooks/useFlightStack';
import { useState, useEffect, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight } from 'lucide-react';
import { DraftNumberInput } from '../../hooks/useNumericDraft';
import { useConnectionStore } from '../../stores/connection-store';
import { useTelemetryStore } from '../../stores/telemetry-store';
import { useSettingsStore, type DefaultSitlType } from '../../stores/settings-store';
import { useSitlStore } from '../../stores/sitl-store';
import { ui } from '../ui/ui-hooks';
import { useArduPilotSitlStore } from '../../stores/ardupilot-sitl-store';
import { usePx4SitlStore } from '../../stores/px4-sitl-store';
import { useSigningStore, initSigningListener } from '../../stores/signing-store';
import type { SerialPortInfo } from '@ardudeck/comms';
import { formatPortDisplayName } from '../../utils/usb-device-names';
import { firmwareLabel } from '../../../shared/firmware-types';
import { DriverAssistant } from './DriverAssistant';
import { RecentConnectionsButton } from './RecentConnectionsButton';
import type { SavedConnection } from '../../stores/settings-store';
import { MessagesPanel } from '../panels/MessagesPanel';
import { MultiVehiclePanel } from './MultiVehiclePanel';
import { RadioSetupWizard } from './RadioSetupWizard';
import { RadioPreflightCard } from './RadioPreflightCard';
import type { StreamDiagnosis } from '../../../shared/link-doctor-types';
import { hardwareCatalogRegistry, matchUsbProduct } from '../../modules/module-extension-registries';
import { isPrimaryLinkUp } from '../../lib/primary-link';
import type { TrainerLive } from '../../../shared/trainer-types';
import type { UdpVehicleSighting } from '../../../shared/udp-vehicle-types';
import { NearbyStations } from './NearbyStations';
import { VehicleLinksPanel } from './VehicleLinksPanel';

const BAUD_RATES = [1500000, 921600, 460800, 230400, 115200, 57600, 38400, 19200, 9600, 4800];


export function ConnectionPanel() {
  const flightStackKind = useFlightStack();
  const { t } = useTranslation();
  const usbCatalogs = hardwareCatalogRegistry.useEntries();
  const { connectionState, isConnecting, error, connect, disconnect, setError } = useConnectionStore();
  const primaryLinkUp = isPrimaryLinkUp(connectionState);
  const { connectionMemory, updateConnectionMemory, removeRecentConnection } = useSettingsStore();
  const settingsInitialized = useSettingsStore((s) => s._isInitialized);
  const [connectionTab, setConnectionTab] = useState<'single' | 'multi'>('single');
  const [ports, setPorts] = useState<SerialPortInfo[]>([]);
  const [isRefreshingPorts, setIsRefreshingPorts] = useState(false);
  const [selectedPort, setSelectedPort] = useState('');
  const [baudRate, setBaudRate] = useState(115200);
  const [flowControl, setFlowControl] = useState(false);
  const [holdLinesHigh, setHoldLinesHigh] = useState(false);
  const [connectionType, setConnectionType] = useState<'serial' | 'tcp' | 'udp'>('serial');
  const [tcpHost, setTcpHost] = useState('127.0.0.1');
  const [tcpPort, setTcpPort] = useState(5760);
  const [udpPort, setUdpPort] = useState(14550);
  const [udpMode, setUdpMode] = useState<'listen' | 'client'>('listen');
  const [udpRemoteHost, setUdpRemoteHost] = useState('192.168.1.1');
  const [udpRemotePort, setUdpRemotePort] = useState(14550);
  const [udpClientLocalPort, setUdpClientLocalPort] = useState(14550);
  const [tcpProtocol, setTcpProtocol] = useState<'mavlink' | 'msp' | 'crsf'>('mavlink');
  const [udpProtocol, setUdpProtocol] = useState<'mavlink' | 'msp' | 'crsf'>('mavlink');
  const [showDriverHelp, setShowDriverHelp] = useState(false);
  const [diagnosis, setDiagnosis] = useState<StreamDiagnosis | null>(null);
  const [showRadioWizard, setShowRadioWizard] = useState(false);
  const [showSigning, setShowSigning] = useState(false);
  const [showSigningPassphrase, setShowSigningPassphrase] = useState(false);
  const [signingInputHasValue, setSigningInputHasValue] = useState(false);
  const signingInputRef = useRef<HTMLInputElement>(null);
  const hasAppliedMemory = useRef(false);
  // Ref for the tucked-away SITL accordion, which auto-opens while a sim is active.
  const sitlDetailsRef = useRef<HTMLDetailsElement>(null);
  const { hasKey, keyFingerprint, keyMismatch, savedKeys, loading: signingLoading, setKey: signingSetKey } = useSigningStore();
  // Apply connection memory once settings have loaded from disk.
  // Gating on settingsInitialized prevents applying the empty default memory
  // before loadSettings() completes and then ignoring the real values.
  useEffect(() => {
    if (!settingsInitialized || hasAppliedMemory.current) return;
    if (connectionMemory.lastConnectionType) setConnectionType(connectionMemory.lastConnectionType);
    if (connectionMemory.lastBaudRate) setBaudRate(connectionMemory.lastBaudRate);
    if (connectionMemory.lastFlowControl !== undefined) setFlowControl(connectionMemory.lastFlowControl);
    if (connectionMemory.lastHoldLinesHigh !== undefined) setHoldLinesHigh(connectionMemory.lastHoldLinesHigh);
    if (connectionMemory.lastTcpHost) setTcpHost(connectionMemory.lastTcpHost);
    if (connectionMemory.lastTcpPort) setTcpPort(connectionMemory.lastTcpPort);
    if (connectionMemory.lastUdpPort) setUdpPort(connectionMemory.lastUdpPort);
    if (connectionMemory.lastUdpMode) setUdpMode(connectionMemory.lastUdpMode);
    if (connectionMemory.lastUdpRemoteHost) setUdpRemoteHost(connectionMemory.lastUdpRemoteHost);
    if (connectionMemory.lastUdpRemotePort) setUdpRemotePort(connectionMemory.lastUdpRemotePort);
    if (connectionMemory.lastUdpClientLocalPort) setUdpClientLocalPort(connectionMemory.lastUdpClientLocalPort);
    if (connectionMemory.lastTcpProtocol) setTcpProtocol(connectionMemory.lastTcpProtocol);
    if (connectionMemory.lastUdpProtocol) setUdpProtocol(connectionMemory.lastUdpProtocol);
    hasAppliedMemory.current = true;
  }, [settingsInitialized, connectionMemory]);

  // Get SITL switch flag and default SITL type
  const { pendingSitlSwitch, setPendingSitlSwitch, defaultSitlType, setDefaultSitlType } = useSettingsStore();

  // iNav SITL state
  const {
    isRunning: inavIsRunning,
    isStarting: inavIsStarting,
    startSitl: startInavSitl,
    checkStatus: checkInavStatus,
    initListeners: initInavListeners
  } = useSitlStore();

  // ArduPilot SITL state
  const {
    isRunning: ardupilotIsRunning,
    isStarting: ardupilotIsStarting,
    start: startArdupilotSitl,
    checkStatus: checkArdupilotStatus,
    initListeners: initArdupilotListeners,
    vehicleType: ardupilotVehicleType,
    binaryInfo: ardupilotBinaryInfo,
    checkBinary: checkArdupilotBinary,
    usesDocker: ardupilotUsesDocker,
    download: downloadArdupilotBinary,
    isDownloading: ardupilotIsDownloading,
    downloadProgress: ardupilotDownloadProgress,
  } = useArduPilotSitlStore();

  // PX4 SITL state (mirrors ArduPilot: download a per-track bundle, spawn, connect UDP 14550)
  const {
    isRunning: px4IsRunning,
    isStarting: px4IsStarting,
    start: startPx4Sitl,
    checkStatus: checkPx4Status,
    subscribeToEvents: subscribePx4Events,
    vehicleType: px4VehicleType,
    binaryInfo: px4BinaryInfo,
    checkBinary: checkPx4Binary,
    download: downloadPx4Bundle,
    isDownloading: px4IsDownloading,
    downloadProgress: px4DownloadProgress,
  } = usePx4SitlStore();

  // MAV_PARAM_TYPE_REAL32: every SIM_* parameter is a float.
  const PARAM_TYPE_REAL32 = 9;

  // Combined SITL state
  const anySitlRunning = inavIsRunning || ardupilotIsRunning || px4IsRunning;
  const stopInavSitl = useSitlStore((s) => s.stopSitl);
  const stopArdupilotSitl = useArduPilotSitlStore((s) => s.stop);
  const stopPx4Sitl = usePx4SitlStore((s) => s.stop);
  const [sitlBusy, setSitlBusy] = useState<null | 'stop' | 'recharge' | 'respawn'>(null);
  const [sitlNote, setSitlNote] = useState<string | null>(null);

  const runSitlAction = useCallback(
    async (kind: 'stop' | 'recharge' | 'respawn', run: () => Promise<string | void>, note: string) => {
      setSitlBusy(kind);
      setSitlNote(null);
      try {
        const outcome = await run();
        setSitlNote(outcome || note);
      } catch {
        setSitlNote(t('connection:connectionPanel.sitlActionFailed'));
      } finally {
        setSitlBusy(null);
      }
    },
    [t],
  );

  // A link is "a SITL" when we launched one, or when it points at the loopback
  // ports the simulators serve on: a SITL started outside the app (or still up
  // after a reload) is just as much a simulator as one we spawned.
  const transport = connectionState.transport ?? '';
  const looksLocalSim =
    /(^|[^\d])(127\.0\.0\.1|localhost)/.test(transport) && /:(5760|5761|5762|14550|14551|5501)\b/.test(transport);
  const connectedToSitl = primaryLinkUp && (anySitlRunning || looksLocalSim);

  const stopRunningSitl = useCallback(() => {
    void runSitlAction('stop', async () => {
      if (inavIsRunning) await stopInavSitl();
      if (ardupilotIsRunning) await stopArdupilotSitl();
      if (px4IsRunning) await stopPx4Sitl();
    }, t('connection:connectionPanel.sitlStopped'));
  }, [t, runSitlAction, inavIsRunning, ardupilotIsRunning, px4IsRunning, stopInavSitl, stopArdupilotSitl, stopPx4Sitl]);

  // Refilling in flight only works on builds whose SIM_Battery has
  // maybe_reset() (master); on 4.5 and 4.6 the pack is charged in setup() and a
  // runtime write does nothing, so a reboot is the only way back to a full
  // battery. The write is nudged (a same-value write is ignored even where it
  // does work), then the gauge decides which build this is.
  const rechargeSitlBattery = useCallback(() => {
    void runSitlAction('recharge', async () => {
      const before = useTelemetryStore.getState().battery.voltage || 0;
      const cells = Math.max(1, Math.round((before || 16.8) / 3.7));
      const full = Number((cells * 4.2).toFixed(1));
      await window.electronAPI?.setParameter?.('SIM_BATT_VOLTAGE', Number((full - 0.5).toFixed(1)), PARAM_TYPE_REAL32);
      await new Promise((r) => setTimeout(r, 400));
      await window.electronAPI?.setParameter?.('SIM_BATT_VOLTAGE', full, PARAM_TYPE_REAL32);
      // Believe the gauge, not the write.
      for (let i = 0; i < 12; i++) {
        await new Promise((r) => setTimeout(r, 250));
        if (useTelemetryStore.getState().battery.voltage > before + 0.5) return t('connection:connectionPanel.batteryFull');
      }
      const echo = await window.electronAPI?.readParameterBatch?.(['SIM_BATT_VOLTAGE']);
      const accepted = echo?.values?.['SIM_BATT_VOLTAGE'];
      return typeof accepted === 'number' && Math.abs(accepted - full) < 0.2
        ? t('connection:connectionPanel.chargesOnBoot')
        : t('connection:connectionPanel.vehicleRefused');
    }, t('connection:connectionPanel.batteryFull'));
  }, [t, runSitlAction]);

  // Respawn = reboot the autopilot. On a simulated vehicle that puts it back on
  // the ground at home, upright and disarmed, which is the way out of a crash.
  const respawnSitl = useCallback(() => {
    void runSitlAction('respawn', async () => {
      await window.electronAPI?.mavlinkReboot?.();
    }, t('connection:connectionPanel.respawningAtHome'));
  }, [t, runSitlAction]);

  const linkUp = primaryLinkUp;
  const sitlActionRow = (
    <div className="flex items-center gap-1.5">
      <button
        onClick={stopRunningSitl}
        disabled={sitlBusy !== null}
        data-tip={t('connection:connectionPanel.stopSitlTip')}
        className="flex-1 px-2 py-1 text-[11px] rounded-md bg-red-500/15 text-red-300 hover:bg-red-500/25 disabled:opacity-50 transition-colors"
      >
        {sitlBusy === 'stop' ? t('connection:connectionPanel.stopping') : t('connection:connectionPanel.stopSitl')}
      </button>
      <button
        onClick={rechargeSitlBattery}
        disabled={sitlBusy !== null || !linkUp}
        data-tip={linkUp ? t('connection:connectionPanel.rechargeTip') : t('connection:connectionPanel.connectSitlFirst')}
        className="flex-1 px-2 py-1 text-[11px] rounded-md bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50 transition-colors"
      >
        {sitlBusy === 'recharge' ? t('connection:connectionPanel.charging') : t('connection:connectionPanel.recharge')}
      </button>
      <button
        onClick={respawnSitl}
        disabled={sitlBusy !== null || !linkUp}
        data-tip={linkUp ? t('connection:connectionPanel.respawnTip') : t('connection:connectionPanel.connectSitlFirst')}
        className="flex-1 px-2 py-1 text-[11px] rounded-md bg-amber-500/15 text-amber-300 hover:bg-amber-500/25 disabled:opacity-50 transition-colors"
      >
        {sitlBusy === 'respawn' ? t('connection:connectionPanel.respawning') : t('connection:connectionPanel.respawn')}
      </button>
    </div>
  );
  const anySitlStarting = inavIsStarting || ardupilotIsStarting || px4IsStarting;

  // Per-flavour "needs download?" and the one that applies to the active choice.
  const ardupilotNeedsDownload = defaultSitlType === 'ardupilot' && !ardupilotBinaryInfo?.exists;
  const px4NeedsDownload = defaultSitlType === 'px4' && !px4BinaryInfo?.exists;
  const activeNeedsDownload = ardupilotNeedsDownload || px4NeedsDownload;
  const anySitlDownloading = ardupilotIsDownloading || px4IsDownloading;
  const activeDownloadProgress = defaultSitlType === 'px4' ? px4DownloadProgress : ardupilotDownloadProgress;

  // The accordion below Connect opens on its own while there's sim state worth
  // watching (running, starting or downloading). It never force-closes, so a
  // manual choice is respected.
  const sitlAutoOpen = anySitlRunning || anySitlStarting || anySitlDownloading;
  useEffect(() => {
    if (sitlAutoOpen && sitlDetailsRef.current) {
      sitlDetailsRef.current.open = true;
    }
  }, [sitlAutoOpen]);

  // Quick-launch card presentation, keyed by the selected SITL flavour. Tailwind
  // class strings must be static (no templating), so each accent is spelled out.
  // PX4 uses teal to match its tab in the full SITL screen. A pending download
  // keeps the flavour accent - the small amber "Download needed" pill below
  // carries that cue, where a full orange card used to dominate the panel.
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const SITL_CARD_STYLES = {
    inav:      { card: 'bg-purple-600/10 hover:bg-purple-600/15 border border-purple-500/30 hover:border-purple-500/50', iconBg: 'bg-purple-600/20', fg: 'text-purple-400', badge: 'bg-purple-500/15 text-purple-400', bar: 'bg-purple-500' },
    ardupilot: { card: 'bg-blue-600/10 hover:bg-blue-600/15 border border-blue-500/30 hover:border-blue-500/50', iconBg: 'bg-blue-600/20', fg: 'text-blue-400', badge: 'bg-blue-500/15 text-blue-400', bar: 'bg-blue-500' },
    px4:       { card: 'bg-teal-600/10 hover:bg-teal-600/15 border border-teal-500/30 hover:border-teal-500/50', iconBg: 'bg-teal-600/20', fg: 'text-teal-400', badge: 'bg-teal-500/15 text-teal-400', bar: 'bg-teal-500' },
  } as const;
  const sitlStyle = SITL_CARD_STYLES[defaultSitlType];
  const sitlLabel = defaultSitlType === 'ardupilot' ? `ArduPilot ${cap(ardupilotVehicleType)}`
    : defaultSitlType === 'px4' ? `PX4 ${cap(px4VehicleType)}`
    : 'iNav';
  const sitlSubtitle = anySitlDownloading
    ? (activeDownloadProgress ? t('connection:connectionPanel.downloadingPercent', { progress: activeDownloadProgress.progress }) : t('common:downloading'))
    : anySitlStarting ? t('connection:connectionPanel.starting')
    : inavIsRunning ? t('connection:connectionPanel.runningOn', { name: 'iNav', endpoint: 'TCP :5760' })
    : ardupilotIsRunning ? t('connection:connectionPanel.runningOn', { name: `ArduPilot ${ardupilotVehicleType}`, endpoint: 'TCP :5760' })
    : px4IsRunning ? t('connection:connectionPanel.runningOn', { name: `PX4 ${px4VehicleType}`, endpoint: 'UDP :14550' })
    : activeNeedsDownload ? t('connection:connectionPanel.clickToDownload')
    : t('connection:connectionPanel.launchVirtualFc');

  // Initialize SITL listeners and check status on mount
  useEffect(() => {
    checkInavStatus();
    checkArdupilotStatus();
    checkPx4Status();
    const cleanupInav = initInavListeners();
    const cleanupArdupilot = initArdupilotListeners();
    const cleanupPx4 = subscribePx4Events();
    const cleanupSigning = initSigningListener();
    return () => {
      cleanupInav();
      cleanupArdupilot();
      cleanupPx4();
      cleanupSigning();
    };
  }, [checkInavStatus, checkArdupilotStatus, checkPx4Status, initInavListeners, initArdupilotListeners, subscribePx4Events]);

  // Check the relevant SITL binary/bundle when default type or vehicle type changes
  useEffect(() => {
    if (defaultSitlType === 'ardupilot') {
      checkArdupilotBinary();
    } else if (defaultSitlType === 'px4') {
      checkPx4Binary();
    }
  }, [defaultSitlType, ardupilotVehicleType, px4VehicleType, checkArdupilotBinary, checkPx4Binary]);

  // Handle SITL quick-start based on default type
  const handleSitlQuickStart = async () => {
    // ArduPilot / PX4 both download their artifact first when missing.
    if (defaultSitlType === 'ardupilot' && !ardupilotBinaryInfo?.exists) {
      setError(null);
      const downloaded = await downloadArdupilotBinary();
      if (!downloaded) {
        const detail = useArduPilotSitlStore.getState().lastError;
        setError(
          detail
            ? t('connection:connectionPanel.ardupilotDownloadFailedDetail', { vehicleType: ardupilotVehicleType, detail })
            : t('connection:connectionPanel.ardupilotDownloadFailed', { vehicleType: ardupilotVehicleType })
        );
        return;
      }
    } else if (defaultSitlType === 'px4' && !px4BinaryInfo?.exists) {
      setError(null);
      const downloaded = await downloadPx4Bundle();
      if (!downloaded) {
        const detail = usePx4SitlStore.getState().lastError;
        setError(
          detail
            ? t('connection:connectionPanel.px4DownloadFailedDetail', { detail })
            : t('connection:connectionPanel.px4DownloadFailed')
        );
        return;
      }
    }

    let success = false;

    if (defaultSitlType === 'ardupilot') {
      success = await startArdupilotSitl();
    } else if (defaultSitlType === 'px4') {
      success = await startPx4Sitl();
    } else {
      success = await startInavSitl();
    }

    if (success) {
      // Trigger the existing auto-connect mechanism
      setPendingSitlSwitch(true);
    }
  };

  // Handle connecting to already-running SITL (with retry - TCP may not be ready yet)
  const handleSitlConnect = async () => {
    setError(null);
    const protocol = ardupilotIsRunning ? 'mavlink' : 'msp';

    for (let attempt = 1; attempt <= 8; attempt++) {
      try {
        const success = await connect({ type: 'tcp', host: '127.0.0.1', tcpPort: 5760, protocol });
        if (success) {
          updateConnectionMemory({
            lastTcpHost: '127.0.0.1',
            lastTcpPort: 5760,
            lastConnectionType: 'tcp',
          });
          return;
        }
      } catch { /* retry */ }

      if (attempt < 8) {
        await new Promise(r => setTimeout(r, 1500));
        if (isPrimaryLinkUp(useConnectionStore.getState().connectionState)) return;
      }
    }

    setError(t('connection:connectionPanel.sitlConnectFailed'));
  };

  const offerTrainerConnect = useSettingsStore((s) => s.offerTrainerConnect);
  const [trainerLive, setTrainerLive] = useState<TrainerLive | null>(null);
  const [trainerConnect, setTrainerConnect] = useState<'idle' | 'connecting' | 'failed'>('idle');

  useEffect(() => {
    if (!offerTrainerConnect || primaryLinkUp) {
      setTrainerLive(null);
      return;
    }
    let alive = true;
    const refresh = (): void => {
      window.electronAPI.trainerLive()
        .then((live) => { if (alive) setTrainerLive(live); })
        .catch(() => { if (alive) setTrainerLive(null); });
    };
    refresh();
    const timer = setInterval(refresh, 2000);
    return () => { alive = false; clearInterval(timer); };
  }, [offerTrainerConnect, primaryLinkUp]);

  useEffect(() => {
    if (!trainerLive) setTrainerConnect('idle');
  }, [trainerLive]);

  const offerWifiVehicle = useSettingsStore((s) => s.offerWifiVehicle);
  const autoConnectWifiVehicle = useSettingsStore((s) => s.autoConnectWifiVehicle);
  const [wifiVehicle, setWifiVehicle] = useState<UdpVehicleSighting | null>(null);
  const [wifiConnecting, setWifiConnecting] = useState(false);
  const wifiAutoTried = useRef<string | null>(null);

  useEffect(() => {
    if (!offerWifiVehicle || primaryLinkUp) {
      setWifiVehicle(null);
      return;
    }
    let alive = true;
    const refresh = (): void => {
      // Missing until the app restarts with the new preload.
      (window.electronAPI.udpVehicleSeen?.() ?? Promise.resolve(null))
        .then((seen) => { if (alive) setWifiVehicle(seen); })
        .catch(() => { if (alive) setWifiVehicle(null); });
    };
    refresh();
    const timer = setInterval(refresh, 1500);
    return () => { alive = false; clearInterval(timer); };
  }, [offerWifiVehicle, primaryLinkUp]);

  // The Trainer announces itself as soon as SITL is spawned, so the port can lag by a few seconds.
  const handleTrainerConnect = async (live: TrainerLive): Promise<void> => {
    setError(null);
    setTrainerConnect('connecting');
    for (let attempt = 1; attempt <= 8; attempt++) {
      try {
        if (await connect({ type: 'tcp', host: live.host, tcpPort: live.port, protocol: 'mavlink' })) {
          setTrainerConnect('idle');
          return;
        }
      } catch { /* retry */ }
      if (isPrimaryLinkUp(useConnectionStore.getState().connectionState)) {
        setTrainerConnect('idle');
        return;
      }
      if (attempt < 8) await new Promise((r) => setTimeout(r, 1000));
    }
    setTrainerConnect('failed');
  };

  // Respond to SITL starting - switch to TCP and auto-connect with retry
  useEffect(() => {
    if (pendingSitlSwitch && !primaryLinkUp) {
      // Which SITL flavour started decides the transport: ArduPilot / iNav offer
      // MAVLink/MSP over TCP 5760, PX4 offers MAVLink over UDP 14550 (we listen,
      // PX4 SITL streams to that port). They are mutually exclusive.
      const isPx4 = usePx4SitlStore.getState().isRunning;
      if (isPx4) {
        setConnectionType('udp');
      } else {
        setConnectionType('tcp');
        setTcpHost('127.0.0.1');
        setTcpPort(5760);
      }
      // Clear the flag
      setPendingSitlSwitch(false);

      // Auto-connect with retry - SITL may take a moment to come up on its port
      const autoConnectWithRetry = async () => {
        const maxRetries = 20;
        const retryDelayMs = 1500;

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
          console.log(`[ConnectionPanel] SITL auto-connect attempt ${attempt}/${maxRetries}...`);

          // Wait before trying (SITL needs time to start its server)
          await new Promise(r => setTimeout(r, retryDelayMs));

          // Check if we're already connected (user may have connected manually)
          if (isPrimaryLinkUp(useConnectionStore.getState().connectionState)) {
            console.log('[ConnectionPanel] Already connected, stopping auto-connect');
            return;
          }

          // Check if SITL is still running - if it crashed/failed, stop retrying
          const inavStillRunning = useSitlStore.getState().isRunning;
          const ardupilotStillRunning = useArduPilotSitlStore.getState().isRunning;
          const px4StillRunning = usePx4SitlStore.getState().isRunning;
          if (!inavStillRunning && !ardupilotStillRunning && !px4StillRunning) {
            console.warn('[ConnectionPanel] SITL process is no longer running, aborting auto-connect');
            setError(t('connection:connectionPanel.sitlProcessFailed'));
            return;
          }

          const success = px4StillRunning
            ? await connect({ type: 'udp', udpPort: 14550, udpMode: 'listen', protocol: 'mavlink' })
            : await connect({ type: 'tcp', host: '127.0.0.1', tcpPort: 5760, protocol: ardupilotStillRunning ? 'mavlink' : 'msp' });
          if (success) {
            console.log('[ConnectionPanel] SITL auto-connect successful!');
            updateConnectionMemory(px4StillRunning
              ? { lastUdpPort: 14550, lastConnectionType: 'udp' }
              : { lastTcpHost: '127.0.0.1', lastTcpPort: 5760, lastConnectionType: 'tcp' });
            return;
          }

          console.log(`[ConnectionPanel] SITL auto-connect attempt ${attempt} failed, retrying...`);
        }

        console.warn('[ConnectionPanel] SITL auto-connect failed after all retries');
        setError(t('connection:connectionPanel.sitlAutoConnectFailed'));
      };

      autoConnectWithRetry();
    }
  }, [t, pendingSitlSwitch, primaryLinkUp, setPendingSitlSwitch, connect, updateConnectionMemory, setError]);

  useEffect(() => {
    if (window.electronAPI) {
      refreshPorts();

      // Start port watching for new devices (only when not connected)
      if (!primaryLinkUp) {
        window.electronAPI.startPortWatch();
      }

      // Listen for new port events
      const unsubscribePortChange = window.electronAPI.onPortChange((event) => {
        console.log('[ConnectionPanel] Port change detected:', event);
        refreshPorts().then(() => {
          // If a new port matches our last used port, auto-select it
          if (event.newPorts.length > 0 && connectionMemory?.lastSerialPort) {
            const rememberedPort = event.newPorts.find(p => p.path === connectionMemory.lastSerialPort);
            if (rememberedPort) {
              console.log('[ConnectionPanel] Auto-selecting remembered port:', rememberedPort.path);
              setSelectedPort(rememberedPort.path);
            }
          }
        });
      });

      // Listen for connection errors from main process
      const unsubscribeError = window.electronAPI.onConnectionError((errorMsg) => {
        setError(errorMsg);
      });

      // Link Doctor: what the port was speaking when a connect attempt failed
      const unsubscribeDiagnosis = window.electronAPI.onConnectionDiagnosis((d) => {
        setDiagnosis(d);
      });

      return () => {
        unsubscribePortChange();
        unsubscribeError();
        unsubscribeDiagnosis();
        window.electronAPI.stopPortWatch();
      };
    }
  }, [setError, connectionMemory?.lastSerialPort, primaryLinkUp]);

  // Restart port watching when disconnected
  useEffect(() => {
    if (!primaryLinkUp && window.electronAPI) {
      // Small delay to ensure disconnect is complete
      const timer = setTimeout(() => {
        window.electronAPI.startPortWatch();
      }, 500);
      return () => clearTimeout(timer);
    }
  }, [primaryLinkUp]);

  const refreshPorts = async () => {
    setIsRefreshingPorts(true);
    let portList: SerialPortInfo[] = [];
    try {
      portList = await window.electronAPI.listPorts();
      setPorts(portList);
    } finally {
      setIsRefreshingPorts(false);
    }

    // Try to select the remembered port, fall back to first available
    if (portList.length > 0 && !selectedPort) {
      const rememberedPort = connectionMemory?.lastSerialPort;
      const portToSelect = portList.find(p => p.path === rememberedPort) || portList[0];
      setSelectedPort(portToSelect?.path ?? '');
    }
  };

  // Connect on a specific serial port and baud rate (used by the Radio Setup
  // wizard, which finds the radio's port and knows the module runs 460800).
  const connectSerial = async (port: string, baud: number): Promise<boolean> => {
    setSelectedPort(port);
    setBaudRate(baud);
    setDiagnosis(null);
    setError(null);
    const success = await connect({ type: 'serial', port, baudRate: baud });
    if (success) {
      updateConnectionMemory({
        lastSerialPort: port,
        lastBaudRate: baud,
        lastConnectionType: 'serial',
      });
    }
    return success;
  };

  // Connect as a UDP listener (used by the Radio Setup wizard for the WiFi
  // TX Backpack path - the backpack broadcasts MAVLink to UDP 14550).
  const connectUdpListen = async (port: number): Promise<boolean> => {
    setDiagnosis(null);
    setError(null);
    const success = await connect({ type: 'udp', udpPort: port, udpMode: 'listen', protocol: 'mavlink' });
    if (success) {
      updateConnectionMemory({
        lastUdpPort: port,
        lastUdpMode: 'listen',
        lastUdpProtocol: 'mavlink',
        lastConnectionType: 'udp',
      });
    }
    return success;
  };

  const handleWifiConnect = async (seen: UdpVehicleSighting): Promise<void> => {
    setWifiConnecting(true);
    try {
      await connectUdpListen(seen.port);
    } finally {
      setWifiConnecting(false);
    }
  };

  // One automatic attempt per sighting; a simulator on this computer always waits for a click.
  useEffect(() => {
    if (!wifiVehicle) {
      wifiAutoTried.current = null;
      return;
    }
    const key = `${wifiVehicle.address}/${wifiVehicle.sysid}`;
    if (!autoConnectWifiVehicle || wifiVehicle.local || isConnecting || wifiAutoTried.current === key) return;
    wifiAutoTried.current = key;
    void handleWifiConnect(wifiVehicle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wifiVehicle, autoConnectWifiVehicle, isConnecting]);

  // Apply a recent connection entry to the form fields. Switching modes is
  // allowed (e.g. clicking a listen recent while in client mode switches to
  // listen) so the popover always surfaces every recent for the tab.
  const applyRecent = (c: SavedConnection) => {
    if (c.type === 'tcp') {
      setTcpHost(c.host ?? '127.0.0.1');
      setTcpPort(c.port);
      setTcpProtocol(c.protocol);
    } else {
      setUdpProtocol(c.protocol);
      if (c.udpMode === 'client') {
        setUdpMode('client');
        setUdpRemoteHost(c.udpRemoteHost ?? '192.168.1.1');
        setUdpRemotePort(c.udpRemotePort ?? 14550);
        if (c.udpClientLocalPort) setUdpClientLocalPort(c.udpClientLocalPort);
      } else {
        setUdpMode('listen');
        setUdpPort(c.port);
      }
    }
  };

  // Filter recents for the current tab, computed once per render.
  const tcpRecents = (connectionMemory.recentConnections ?? []).filter((c) => c.type === 'tcp');
  const udpRecents = (connectionMemory.recentConnections ?? []).filter((c) => c.type === 'udp');
  const tcpCurrentLabel = `${tcpHost}:${tcpPort} (${tcpProtocol.toUpperCase()})`;
  const udpCurrentLabel = udpMode === 'client'
    ? `${udpRemoteHost}:${udpRemotePort} (UDP ${udpProtocol.toUpperCase()})`
    : `UDP :${udpPort} listen (${udpProtocol.toUpperCase()})`;

  const handleConnect = async () => {
    let success = false;
    setDiagnosis(null);

    if (connectionType === 'serial') {
      success = await connect({ type: 'serial', port: selectedPort, baudRate, flowControl, holdLinesHigh });
      if (success) {
        updateConnectionMemory({
          lastSerialPort: selectedPort,
          lastBaudRate: baudRate,
          lastFlowControl: flowControl,
          lastHoldLinesHigh: holdLinesHigh,
          lastConnectionType: 'serial',
        });
      }
    } else if (connectionType === 'tcp') {
      success = await connect({
        type: 'tcp',
        host: tcpHost,
        tcpPort,
        protocol: tcpProtocol,
      });
      if (success) {
        updateConnectionMemory({
          lastTcpHost: tcpHost,
          lastTcpPort: tcpPort,
          lastTcpProtocol: tcpProtocol,
          lastConnectionType: 'tcp',
        });
      }
    } else {
      success = await connect({
        type: 'udp',
        udpPort,
        udpMode,
        udpRemoteHost: udpMode === 'client' ? udpRemoteHost : undefined,
        udpRemotePort: udpMode === 'client' ? udpRemotePort : undefined,
        udpClientLocalPort: udpMode === 'client' ? udpClientLocalPort : undefined,
        protocol: udpProtocol,
      });
      if (success) {
        updateConnectionMemory({
          lastUdpPort: udpPort,
          lastUdpMode: udpMode,
          lastUdpRemoteHost: udpRemoteHost,
          lastUdpRemotePort: udpRemotePort,
          lastUdpClientLocalPort: udpClientLocalPort,
          lastUdpProtocol: udpProtocol,
          lastConnectionType: 'udp',
        });
      }
    }
  };

  // Starting our own SITL frees TCP 5760 by force, which would kill the Trainer's flight.
  const trainerBlocksSitl = trainerLive !== null && !anySitlRunning;

  return (
    <div className="h-full flex flex-col">
      {/* Header */}
      <div className="px-5 py-4 border-b border-subtle">
        <h2 className="text-base font-semibold text-content flex items-center gap-2">
          <svg className="w-5 h-5 text-blue-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.111 16.404a5.5 5.5 0 017.778 0M12 20h.01m-7.08-7.071c3.904-3.905 10.236-3.905 14.141 0M1.394 9.393c5.857-5.857 15.355-5.857 21.213 0" />
          </svg>
          {t('common:connection')}
        </h2>
      </div>

      {/* Single vs multi-vehicle tabs */}
      <div className="flex items-center gap-1 px-3 pt-3 border-b border-subtle">
        {(['single', 'multi'] as const).map((tab) => (
          <button
            key={tab}
            onClick={() => setConnectionTab(tab)}
            {...(tab === 'multi' ? { 'data-tour': 'connection-multi-tab' } : {})}
            className={`px-3 py-2 text-xs font-medium rounded-t-lg border-b-2 transition-colors ${
              connectionTab === tab
                ? 'border-cyan-400 text-content'
                : 'border-transparent text-content-secondary hover:text-content'
            }`}
          >
            {tab === 'single' ? t('connection:connectionPanel.singleVehicle') : t('connection:connectionPanel.multiVehicle')}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-5">
        {connectionTab === 'multi' && <MultiVehiclePanel />}

        {connectionTab === 'single' && <>
        {/* Nearby-vehicle quick connect (Wi-Fi / trainer) - only show when not connected
            and at least one of them is actually found, so the wrapper never renders
            empty and leaves a stray gap above the connection-type tabs. */}
        {!primaryLinkUp && !connectionState.isWaitingForHeartbeat && (wifiVehicle || trainerLive) && (
          <div className="space-y-0">
            {wifiVehicle && (
              <button
                onClick={() => void handleWifiConnect(wifiVehicle)}
                disabled={wifiConnecting || isConnecting}
                data-testid="connection-wifi-vehicle"
                className="mb-2 w-full rounded-xl transition-all disabled:cursor-wait overflow-hidden bg-sky-600/10 hover:bg-sky-600/15 border border-sky-500/30 hover:border-sky-500/50"
              >
                <div className="flex items-center gap-3 px-4 py-3.5">
                  <div className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 bg-sky-600/20">
                    {wifiConnecting ? (
                      <svg className="w-5 h-5 animate-spin text-sky-400" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                      </svg>
                    ) : (
                      <svg className="w-[18px] h-[18px] text-sky-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8.111 16.404a5.5 5.5 0 017.778 0M12 20h.01m-7.08-7.071c3.904-3.905 10.236-3.905 14.141 0M1.394 9.393c5.857-5.857 15.355-5.857 21.213 0" />
                      </svg>
                    )}
                  </div>
                  <div className="flex-1 text-left min-w-0">
                    <div className="text-[13px] font-medium text-content">
                      {t(wifiVehicle.local ? 'connection:connectionPanel.wifiVehicleLocal' : 'connection:connectionPanel.wifiVehicleFound')}
                    </div>
                    <div className="text-[11px] mt-0.5 text-content-secondary truncate">
                      {wifiConnecting
                        ? t('connection:connectionPanel.wifiVehicleConnecting')
                        : t('connection:connectionPanel.wifiVehicleDetail', { address: wifiVehicle.address, port: wifiVehicle.port, sysid: wifiVehicle.sysid })}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="w-2 h-2 rounded-full bg-sky-400 animate-pulse" />
                    <span className="text-[11px] font-medium text-sky-500">{t('connection:connectionPanel.wifiVehicleConnect')}</span>
                  </div>
                </div>
              </button>
            )}

            {trainerLive && (
              <button
                onClick={() => void handleTrainerConnect(trainerLive)}
                disabled={trainerConnect === 'connecting' || isConnecting}
                className="mb-2 w-full rounded-xl transition-all disabled:cursor-wait overflow-hidden bg-emerald-600/10 hover:bg-emerald-600/15 border border-emerald-500/30 hover:border-emerald-500/50"
              >
                <div className="flex items-center gap-3 px-4 pt-3.5 pb-2">
                  <div className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 bg-emerald-600/20">
                    {trainerConnect === 'connecting' ? (
                      <svg className="w-5 h-5 animate-spin text-emerald-400" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                      </svg>
                    ) : (
                      <svg className="w-[18px] h-[18px] text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 3l2.5 5 5.5.8-4 3.9.9 5.5L12 15.6l-4.9 2.6.9-5.5-4-3.9L9.5 8z" />
                      </svg>
                    )}
                  </div>
                  <div className="flex-1 text-left min-w-0">
                    <div className="text-[13px] font-medium text-content">{t('connection:connectionPanel.trainerRunning')}</div>
                    <div className={`text-[11px] mt-0.5 ${trainerConnect === 'failed' ? 'text-amber-400' : 'text-content-secondary'}`}>
                      {trainerConnect === 'connecting' ? t('connection:connectionPanel.trainerConnecting')
                        : trainerConnect === 'failed' ? t('connection:connectionPanel.trainerNoAnswer', { port: trainerLive.port })
                        : t('connection:connectionPanel.trainerConnect')}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    {trainerConnect === 'failed' ? (
                      <span className="text-[11px] font-medium text-emerald-400">{t('connection:connectionPanel.trainerTryAgain')}</span>
                    ) : (
                      <svg className="w-4 h-4 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                      </svg>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 px-4 pb-3">
                  {trainerLive.vehicle && (
                    <span className="px-2 py-0.5 text-[10px] font-medium rounded-md bg-emerald-500/15 text-emerald-400">{cap(trainerLive.vehicle)}</span>
                  )}
                  {trainerLive.region && (
                    <span className="px-2 py-0.5 text-[10px] font-medium rounded-md bg-emerald-500/15 text-emerald-400">{trainerLive.region}</span>
                  )}
                  <span className="px-2 py-0.5 text-[10px] font-medium rounded-md bg-emerald-500/15 text-emerald-400">
                    {t('connection:connectionPanel.trainerTcpTag', { port: trainerLive.port })}
                  </span>
                </div>
              </button>
            )}
          </div>
        )}

        {!primaryLinkUp && <NearbyStations />}

        {/* Connection type tabs */}
        <div className="tab-group">
          {(['serial', 'tcp', 'udp'] as const).map((type) => (
            <button
              key={type}
              onClick={() => setConnectionType(type)}
              className={`tab ${connectionType === type ? 'tab-active' : ''}`}
            >
              {type.toUpperCase()}
            </button>
          ))}
        </div>


        {/* Serial settings */}
        {connectionType === 'serial' && (
          <div className="space-y-4">
            <div>
              <label className="label">{t('common:port')}</label>
              <div className="flex gap-2">
                <select
                  value={selectedPort}
                  onChange={(e) => setSelectedPort(e.target.value)}
                  className="select flex-1"
                  disabled={primaryLinkUp}
                >
                  {ports.length === 0 && <option value="">{t('connection:connectionPanel.noPorts')}</option>}
                  {ports.map((port) => {
                    const product = matchUsbProduct(usbCatalogs, port);
                    return (
                      <option key={port.path} value={port.path}>
                        {product ? `${product.vendor} ${product.name} · ${formatPortDisplayName(port)}` : formatPortDisplayName(port)}
                      </option>
                    );
                  })}
                </select>
                <button
                  type="button"
                  onClick={refreshPorts}
                  disabled={primaryLinkUp || isRefreshingPorts}
                  title={t('connection:connectionPanel.rescanPorts')}
                  aria-label={t('connection:connectionPanel.rescanPorts')}
                  className="shrink-0 px-2.5 rounded-lg bg-surface-raised hover:bg-surface-raised text-content-secondary hover:text-content disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center"
                >
                  <svg
                    className={`w-4 h-4 ${isRefreshingPorts ? 'animate-spin' : ''}`}
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                  </svg>
                </button>
              </div>
            </div>

            <div>
              <label className="label">{t('common:baudRate')}</label>
              <select
                value={baudRate}
                onChange={(e) => setBaudRate(Number(e.target.value))}
                className="select"
                disabled={primaryLinkUp}
              >
                {BAUD_RATES.map((rate) => (
                  <option key={rate} value={rate}>{rate}</option>
                ))}
              </select>
              <label className="mt-2 flex cursor-pointer items-center gap-2" data-tip={t('connection:connectionPanel.flowControlTip')}>
                <input
                  type="checkbox"
                  checked={flowControl}
                  onChange={(e) => setFlowControl(e.target.checked)}
                  disabled={primaryLinkUp}
                  className="rounded border bg-surface-input"
                />
                <span className="text-xs text-content-secondary">{t('connection:connectionPanel.flowControl')}</span>
              </label>
              <label className="mt-1.5 flex cursor-pointer items-center gap-2" data-tip={t('connection:connectionPanel.holdLinesHighTip')}>
                <input
                  type="checkbox"
                  checked={holdLinesHigh}
                  onChange={(e) => setHoldLinesHigh(e.target.checked)}
                  disabled={primaryLinkUp}
                  className="rounded border bg-surface-input"
                />
                <span className="text-xs text-content-secondary">{t('connection:connectionPanel.holdLinesHigh')}</span>
              </label>
            </div>

            {!primaryLinkUp && (
              <button
                onClick={() => setShowRadioWizard(true)}
                className="w-full flex items-center justify-between px-3 py-2.5 rounded-lg bg-surface-raised hover:bg-surface transition-colors text-left"
                data-tip={t('connection:connectionPanel.elrsWizardTip')}
              >
                <div>
                  <p className="text-sm text-content">{t('connection:connectionPanel.elrsWizardTitle')}</p>
                  <p className="text-xs text-content-secondary">{t('connection:connectionPanel.elrsWizardHint')}</p>
                </div>
                <svg className="w-4 h-4 text-content-secondary shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
              </button>
            )}

            <RadioSetupWizard
              open={showRadioWizard}
              onClose={() => setShowRadioWizard(false)}
              connectSerial={connectSerial}
              connectUdpListen={connectUdpListen}
            />
          </div>
        )}

        {/* TCP settings */}
        {connectionType === 'tcp' && (
          <div className="space-y-4">
            <div>
              <label className="label">{t('connection:connectionPanel.host')}</label>
              <div className="relative">
                <input
                  type="text"
                  value={tcpHost}
                  onChange={(e) => setTcpHost(e.target.value)}
                  className="input pr-16"
                  placeholder="127.0.0.1"
                  disabled={primaryLinkUp}
                />
                <RecentConnectionsButton
                  recents={tcpRecents}
                  currentLabel={tcpCurrentLabel}
                  onSelect={applyRecent}
                  onRemove={removeRecentConnection}
                  disabled={primaryLinkUp}
                />
              </div>
            </div>
            <div>
              <label className="label">{t('common:port')}</label>
              <DraftNumberInput
                value={tcpPort}
                min={1}
                max={65535}
                integer
                onCommit={setTcpPort}
                className="input"
                disabled={primaryLinkUp}
              />
            </div>
            <div>
              <label className="label">{t('common:protocol')}</label>
              <div className="flex rounded-lg overflow-hidden border border-subtle">
                {(['mavlink', 'msp'] as const).map((proto) => (
                  <button
                    key={proto}
                    onClick={() => setTcpProtocol(proto)}
                    disabled={primaryLinkUp}
                    className={`flex-1 px-3 py-1.5 text-xs font-medium transition-colors ${
                      tcpProtocol === proto
                        ? 'bg-blue-600/30 text-blue-300'
                        : 'text-content-secondary hover:text-content hover:bg-surface-raised'
                    } ${proto === 'mavlink' ? 'border-r border-subtle' : ''}`}
                  >
                    {/* i18n-exempt */}
                    {proto === 'mavlink' ? 'MAVLink' : 'MSP'}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* UDP settings */}
        {connectionType === 'udp' && (
          <div className="space-y-4">
            {/* UDP mode toggle */}
            <div className="flex rounded-lg overflow-hidden border border-subtle">
              <button
                onClick={() => setUdpMode('listen')}
                disabled={primaryLinkUp}
                className={`flex-1 px-3 py-1.5 text-xs font-medium transition-colors ${
                  udpMode === 'listen'
                    ? 'bg-blue-600/30 text-blue-300 border-r border-blue-500/30'
                    : 'text-content-secondary hover:text-content hover:bg-surface-raised border-r border-subtle'
                }`}
              >
                {t('connection:connectionPanel.udpListen')}
              </button>
              <button
                onClick={() => setUdpMode('client')}
                disabled={primaryLinkUp}
                className={`flex-1 px-3 py-1.5 text-xs font-medium transition-colors ${
                  udpMode === 'client'
                    ? 'bg-blue-600/30 text-blue-300'
                    : 'text-content-secondary hover:text-content hover:bg-surface-raised'
                }`}
              >
                {t('connection:connectionPanel.udpClient')}
              </button>
            </div>

            {udpMode === 'listen' ? (
              <>
                <div>
                  <label className="label">{t('connection:connectionPanel.localPort')}</label>
                  <div className="relative">
                    <DraftNumberInput
                      value={udpPort}
                      min={1}
                      max={65535}
                      integer
                      onCommit={setUdpPort}
                      className="input pr-16"
                      disabled={primaryLinkUp}
                    />
                    <RecentConnectionsButton
                      recents={udpRecents}
                      currentLabel={udpCurrentLabel}
                      onSelect={applyRecent}
                      onRemove={removeRecentConnection}
                      disabled={primaryLinkUp}
                    />
                  </div>
                </div>
                <p className="text-xs text-content-secondary">
                  {t('connection:connectionPanel.listenHint')}
                </p>
              </>
            ) : (
              <>
                <div>
                  <label className="label">{t('connection:connectionPanel.remoteHost')}</label>
                  <div className="relative">
                    <input
                      type="text"
                      value={udpRemoteHost}
                      onChange={(e) => setUdpRemoteHost(e.target.value)}
                      className="input pr-16"
                      placeholder="192.168.1.1"
                      disabled={primaryLinkUp}
                    />
                    <RecentConnectionsButton
                      recents={udpRecents}
                      currentLabel={udpCurrentLabel}
                      onSelect={applyRecent}
                      onRemove={removeRecentConnection}
                      disabled={primaryLinkUp}
                    />
                  </div>
                </div>
                <div>
                  <label className="label">{t('connection:connectionPanel.remotePort')}</label>
                  <DraftNumberInput
                    value={udpRemotePort}
                    min={1}
                    max={65535}
                    integer
                    onCommit={setUdpRemotePort}
                    className="input"
                    disabled={primaryLinkUp}
                  />
                </div>
                <div>
                  <label className="label">{t('connection:connectionPanel.localPort')}</label>
                  <DraftNumberInput
                    value={udpClientLocalPort}
                    min={1}
                    max={65535}
                    integer
                    onCommit={setUdpClientLocalPort}
                    className="input"
                    disabled={primaryLinkUp}
                  />
                  <p className="mt-1 text-xs text-content-secondary">
                    {t('connection:connectionPanel.localPortHint')}
                  </p>
                </div>
                <p className="text-xs text-content-secondary">
                  {t('connection:connectionPanel.clientHint')}
                </p>
              </>
            )}

            <div>
              <label className="label">{t('common:protocol')}</label>
              <div className="flex rounded-lg overflow-hidden border border-subtle">
                {(['mavlink', 'msp', 'crsf'] as const).map((proto) => (
                  <button
                    key={proto}
                    onClick={() => setUdpProtocol(proto)}
                    disabled={primaryLinkUp}
                    className={`flex-1 px-3 py-1.5 text-xs font-medium transition-colors ${
                      udpProtocol === proto
                        ? 'bg-blue-600/30 text-blue-300'
                        : 'text-content-secondary hover:text-content hover:bg-surface-raised'
                    } ${proto !== 'crsf' ? 'border-r border-subtle' : ''}`}
                  >
                    {/* i18n-exempt */}
                    {proto === 'mavlink' ? 'MAVLink' : proto === 'msp' ? 'MSP' : 'CRSF'}
                  </button>
                ))}
              </div>
              {udpProtocol === 'crsf' && (
                <div className="mt-2 rounded-xl border border-subtle bg-surface p-3 space-y-2">
                  <div className="flex items-center gap-2">
                    <svg className="w-4 h-4 text-amber-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8.288 15.038a5.25 5.25 0 017.424 0M5.106 11.856c3.807-3.808 9.98-3.808 13.788 0M1.924 8.674c5.565-5.565 14.587-5.565 20.152 0M12.53 18.22l-.53.53-.53-.53a.75.75 0 011.06 0z" />
                    </svg>
                    <span className="text-xs font-medium">{t('connection:connectionPanel.crsfTitle')}</span>
                  </div>
                  <p className="text-xs text-content-secondary">
                    {t('connection:connectionPanel.crsfHint')}
                  </p>
                  <p className="text-xs text-content-secondary">
                    {t('connection:connectionPanel.crsfReadOnly')}
                  </p>
                  <p className="text-xs text-content-secondary">
                    {t('connection:connectionPanel.crsfTwoWay')}
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* MAVLink Signing - show for TCP/UDP MAVLink connections */}
        {!primaryLinkUp && (
          (connectionType === 'tcp' && tcpProtocol === 'mavlink') ||
          (connectionType === 'udp' && udpProtocol === 'mavlink')
        ) && (
          <div className="rounded-xl border border-subtle overflow-hidden">
            <button
              onClick={() => setShowSigning(!showSigning)}
              className="w-full flex items-center gap-2.5 px-3 py-2.5 hover:bg-surface transition-colors"
            >
              <svg className={`w-4 h-4 ${savedKeys.length > 0 ? 'text-amber-400' : 'text-content-secondary'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15.75 5.25a3 3 0 013 3m3 0a6 6 0 01-7.029 5.912c-.563-.097-1.159.026-1.563.43L10.5 17.25H8.25v2.25H6v2.25H2.25v-2.818c0-.597.237-1.17.659-1.591l6.499-6.499c.404-.404.527-1 .43-1.563A6 6 0 1121.75 8.25z" />
              </svg>
              <span className="text-xs font-medium text-content flex-1 text-left">{t('connection:connectionPanel.signingTitle')}</span>
              {savedKeys.length > 0 && (
                <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${keyMismatch ? 'text-red-400 bg-red-400/10' : 'text-emerald-400 bg-emerald-400/10'}`}>
                  {keyMismatch ? t('connection:connectionPanel.signingMismatch') : t('connection:connectionPanel.signingKeyCount', { count: savedKeys.length })}
                </span>
              )}
              <svg className={`w-3.5 h-3.5 text-content-secondary transition-transform ${showSigning ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>
            {showSigning && (
              <div className="px-3 pb-3 space-y-2.5 border-t border-subtle pt-2.5">
                <p className="text-[11px] text-content-secondary">
                  {t('connection:connectionPanel.signingHint')}
                </p>

                {/* Saved keys list */}
                {savedKeys.length > 0 && (
                  <div className="space-y-1">
                    {savedKeys.map((k) => {
                      const displayKey = k.fingerprint.slice(0, 8) + '...';
                      const isActive = !!keyFingerprint && k.fingerprint === keyFingerprint;
                      return (
                        <div key={k.fingerprint} className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-surface-raised">
                          <svg className={`w-3 h-3 shrink-0 ${isActive ? 'text-emerald-400' : 'text-content-tertiary'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.75 5.25a3 3 0 013 3m3 0a6 6 0 01-7.029 5.912c-.563-.097-1.159.026-1.563.43L10.5 17.25H8.25v2.25H6v2.25H2.25v-2.818c0-.597.237-1.17.659-1.591l6.499-6.499c.404-.404.527-1 .43-1.563A6 6 0 1121.75 8.25z" />
                          </svg>
                          <code className="text-[10px] font-mono text-content-secondary flex-1 truncate">{displayKey}</code>
                          {k.systemIds.length > 0 && (
                            <span className="text-[9px] text-content-tertiary" title={t('connection:connectionPanel.signingMatchedSysid', { ids: k.systemIds.join(', ') })}>
                              {t('connection:connectionPanel.signingSysid', { ids: k.systemIds.join(',') })}
                            </span>
                          )}
                          {isActive && (
                            <span className="text-[9px] text-emerald-500">{t('connection:connectionPanel.signingActive')}</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Add new key - uncontrolled input to prevent autofill hijacking */}
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <input
                      ref={signingInputRef}
                      type={showSigningPassphrase ? 'text' : 'password'}
                      onChange={() => setSigningInputHasValue(!!(signingInputRef.current?.value?.trim()))}
                      onKeyDown={async (e) => {
                        if (e.key === 'Enter') {
                          const val = signingInputRef.current?.value?.trim() ?? '';
                          if (!val) return;
                          const ok = await signingSetKey(val);
                          if (ok && signingInputRef.current) { signingInputRef.current.value = ''; setSigningInputHasValue(false); }
                        }
                      }}
                      placeholder={t('connection:connectionPanel.signingPlaceholder')}
                      autoComplete="new-password"
                      name={`signing-key-${Date.now()}`}
                      className="w-full bg-surface-raised border border-border rounded-lg px-3 py-1.5 text-xs text-content placeholder-content-tertiary focus:outline-none focus:border-amber-500/50 pr-8"
                      disabled={signingLoading}
                    />
                    <button
                      onClick={() => setShowSigningPassphrase(!showSigningPassphrase)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-content-secondary hover:text-content transition-colors"
                      type="button"
                    >
                      <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        {showSigningPassphrase ? (
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
                        ) : (
                          <>
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                          </>
                        )}
                      </svg>
                    </button>
                  </div>
                  <button
                    onClick={async () => {
                      const val = signingInputRef.current?.value?.trim() ?? '';
                      if (!val) return;
                      const ok = await signingSetKey(val);
                      if (ok && signingInputRef.current) { signingInputRef.current.value = ''; setSigningInputHasValue(false); }
                    }}
                    disabled={signingLoading || !signingInputHasValue}
                    className="px-3 py-1.5 bg-amber-600 hover:bg-amber-500 disabled:bg-surface-raised disabled:text-content-secondary text-white text-xs rounded-lg transition-colors shrink-0"
                  >
                    {t('connection:connectionPanel.addKey')}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Error display */}
        {error && (
          <div className="space-y-3">
            <div className="flex items-start gap-3 p-3 bg-red-500/10 border border-red-500/20 rounded-lg">
              <svg className="w-5 h-5 text-red-400 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <p className="text-sm text-red-300">{error}</p>
            </div>
            {/* Link Doctor: explain what the port was speaking and what to do */}
            {diagnosis?.suggestion && (
              <div className="p-3 bg-sky-500/10 border border-sky-500/20 rounded-lg space-y-2">
                <p className="text-xs font-medium text-sky-300">{t('connection:connectionPanel.linkDoctor')}</p>
                <p className="text-xs text-content-secondary">{diagnosis.suggestion}</p>
                {diagnosis.elrsNormalMode && connectionType === 'serial' && (
                  <button
                    onClick={() => setShowRadioWizard(true)}
                    className="btn btn-secondary w-full text-xs"
                  >
                    {t('connection:connectionPanel.openRadioSetup')}
                  </button>
                )}
              </div>
            )}
            {/* Show driver help after scan failure or connection error on serial */}
            {connectionType === 'serial' && (
              <DriverAssistant />
            )}
          </div>
        )}

        {/* Connect/Disconnect button */}
        {primaryLinkUp || connectionState.isWaitingForHeartbeat ? (
          <button onClick={() => { pilotEndedFlight(); void disconnect(); }} className="btn btn-danger w-full">
            {t('common:disconnect')}
          </button>
        ) : (
          <button
            onClick={handleConnect}
            disabled={isConnecting || (connectionType === 'serial' && !selectedPort)}
            className="btn btn-primary w-full"
          >
            {isConnecting ? (
              <span className="flex items-center justify-center gap-2">
                <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                </svg>
                {t('common:connecting')}
              </span>
            ) : (
              t('common:connect')
            )}
          </button>
        )}

        {/* SITL Quick Start - tucked below Connect and collapsed by default.
            This is expert/tinkerer territory rather than something a regular
            user needs, so it stays out of the way; the accordion springs open
            on its own while a sim is running, starting, or downloading. */}
        {!primaryLinkUp && !connectionState.isWaitingForHeartbeat && (
          <details
            ref={sitlDetailsRef}
            className="group rounded-xl overflow-hidden"
          >
            <summary className="flex cursor-pointer select-none items-center gap-2 py-3 list-none [&::-webkit-details-marker]:hidden">
              <ChevronRight className="w-3.5 h-3.5 shrink-0 text-content-tertiary transition-transform group-open:rotate-90" />
              <svg className="w-4 h-4 shrink-0 text-content-secondary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
              </svg>
              <span className="flex-1 text-xs font-medium text-content-secondary">{t('common:sitlSimulator')}</span>
              {anySitlRunning ? (
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  <span className="text-[10px] text-content-tertiary">{sitlLabel}</span>
                </span>
              ) : anySitlStarting || anySitlDownloading ? (
                <svg className="w-4 h-4 animate-spin text-content-secondary" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
              ) : null}
            </summary>
            <div className="pb-3">
              <button
                onClick={anySitlRunning ? handleSitlConnect : handleSitlQuickStart}
                disabled={anySitlStarting || isConnecting || anySitlDownloading || trainerBlocksSitl}
                className={`w-full rounded-xl transition-all disabled:opacity-50 disabled:cursor-not-allowed overflow-hidden ${sitlStyle.card}`}
              >
                {/* Header row */}
                <div className="flex items-center gap-3 px-4 pt-3.5 pb-2">
                  <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${sitlStyle.iconBg}`}>
                    <svg className={`w-[18px] h-[18px] ${sitlStyle.fg}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                    </svg>
                  </div>
                  <div className="flex-1 text-left min-w-0">
                    <div className="text-[13px] font-medium text-content">{t('common:sitlSimulator')}</div>
                    <div className="text-[11px] text-content-secondary mt-0.5">
                      {trainerBlocksSitl ? t('connection:connectionPanel.sitlPausedForTrainer') : sitlSubtitle}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {anySitlRunning && (
                      <div className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    )}
                    {anySitlStarting || anySitlDownloading ? (
                      <svg className={`w-5 h-5 animate-spin ${sitlStyle.fg}`} fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                      </svg>
                    ) : activeNeedsDownload ? (
                      <svg className="w-5 h-5 text-content-secondary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                      </svg>
                    ) : (
                      <svg className={`w-4 h-4 ${sitlStyle.fg}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                      </svg>
                    )}
                  </div>
                </div>
                {/* Tags row */}
                <div className="flex items-center gap-1.5 px-4 pb-3">
                  <span className={`px-2 py-0.5 text-[10px] font-medium rounded-md ${sitlStyle.badge}`}>
                    {sitlLabel}
                  </span>
                  {trainerBlocksSitl && (
                    <span className="px-2 py-0.5 text-[10px] font-medium rounded-md bg-amber-500/15 text-amber-400">
                      {t('connection:connectionPanel.trainerHasPorts')}
                    </span>
                  )}
                  {activeNeedsDownload && (
                    <span className="px-2 py-0.5 text-[10px] font-medium rounded-md bg-amber-500/15 text-amber-400">
                      {t('connection:connectionPanel.downloadNeeded')}
                    </span>
                  )}
                  {ardupilotUsesDocker && defaultSitlType === 'ardupilot' && !ardupilotNeedsDownload && (
                    <span className="px-2 py-0.5 text-[10px] font-medium rounded-md bg-blue-500/15 text-blue-400">
                      {/* i18n-exempt */}
                      Docker
                    </span>
                  )}
                </div>
                {/* Download progress bar */}
                {anySitlDownloading && activeDownloadProgress && (
                  <div className="px-4 pb-3">
                    <div className="h-1 rounded-full bg-surface-raised overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${sitlStyle.bar}`}
                        style={{ width: `${activeDownloadProgress.progress}%` }}
                      />
                    </div>
                  </div>
                )}
              </button>
              {/* Running-SITL actions: stopping, recharging and respawning are
                  what the sim screen is otherwise opened for. */}
              {anySitlRunning && (
                <div className="pt-2">
                  {sitlActionRow}
                  {sitlNote && (
                    <div className="pt-1 text-center text-[10px] text-content-tertiary">{sitlNote}</div>
                  )}
                </div>
              )}
              {/* SITL Type Selector - show when not running */}
              {!anySitlRunning && !anySitlStarting && !anySitlDownloading && (
                <div {...ui('segmented')} className="flex items-center justify-center gap-1.5 pt-2">
                  <button
                    {...ui('segment', { active: defaultSitlType === 'inav' })}
                    onClick={() => setDefaultSitlType('inav')}
                    className={`px-2.5 py-1 text-[10px] rounded-md transition-colors ${
                      defaultSitlType === 'inav'
                        ? 'bg-purple-500/20 text-purple-300 font-medium'
                        : 'text-content-secondary hover:text-content-secondary hover:bg-surface-raised'
                    }`}
                  >
                    iNav
                  </button>
                  <button
                    {...ui('segment', { active: defaultSitlType === 'ardupilot' })}
                    onClick={() => setDefaultSitlType('ardupilot')}
                    className={`px-2.5 py-1 text-[10px] rounded-md transition-colors ${
                      defaultSitlType === 'ardupilot'
                        ? 'bg-blue-500/20 text-blue-300 font-medium'
                        : 'text-content-secondary hover:text-content-secondary hover:bg-surface-raised'
                    }`}
                  >
                    ArduPilot
                  </button>
                  <button
                    {...ui('segment', { active: defaultSitlType === 'px4' })}
                    onClick={() => setDefaultSitlType('px4')}
                    className={`px-2.5 py-1 text-[10px] rounded-md transition-colors ${
                      defaultSitlType === 'px4'
                        ? 'bg-teal-500/20 text-teal-300 font-medium'
                        : 'text-content-secondary hover:text-content-secondary hover:bg-surface-raised'
                    }`}
                  >
                    PX4
                  </button>
                </div>
              )}
            </div>
          </details>
        )}

        {primaryLinkUp && connectionState.protocol !== 'msp' && <VehicleLinksPanel />}

        {/* Waiting for heartbeat indicator */}
        {connectionState.isWaitingForHeartbeat && (
          <div className="card border-yellow-500/30">
            <div className="card-body">
              <div className="flex items-center gap-3">
                <svg className="w-5 h-5 text-yellow-400 animate-spin" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                </svg>
                <div>
                  <p className="text-sm font-medium text-yellow-400">{t('connection:connectionPanel.waitingHeartbeat')}</p>
                  <p className="text-xs text-content-secondary">{connectionState.transport}</p>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Radio link preflight: vehicle-side checks when connected through a
            MAVLink radio (ELRS USB modem runs at 460800) */}
        {primaryLinkUp &&
          connectionState.protocol === 'mavlink' &&
          connectionState.connectionType === 'serial' &&
          (connectionState.transport?.includes('460800') ?? false) && (
            <RadioPreflightCard />
          )}

        {/* Simulator controls: with a SITL on the other end of the link, the
            sim screen is three clicks away for things wanted mid-flight. */}
        {connectedToSitl && (
          <div className="card border-blue-500/30">
            <div className="card-header">
              <h3 className="text-sm font-medium text-content flex items-center gap-2">
                <div className="w-2 h-2 rounded-full bg-blue-400" />
                {t('connection:connectionPanel.simulator')}
              </h3>
            </div>
            <div className="card-body space-y-2">
              {sitlActionRow}
              {sitlNote && <div className="text-center text-[10px] text-content-tertiary">{sitlNote}</div>}
              {!anySitlRunning && (
                <div className="text-[10px] text-content-tertiary">
                  {t('connection:connectionPanel.startedOutside')}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Connection info card */}
        {primaryLinkUp && (
          <div className="card border-emerald-500/30">
            <div className="card-header">
              <h3 className="text-sm font-medium text-content flex items-center gap-2">
                <div className="status-dot status-dot-connected" />
                {t('common:connected')}
              </h3>
            </div>
            <div className="card-body space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-content-secondary">{t('connection:connectionPanel.transport')}</span>
                <span className="text-content font-medium">{connectionState.transport}</span>
              </div>
              {(connectionState.autopilot || connectionState.firmware) && (
                <div className="flex justify-between">
                  <span className="text-content-secondary">{t('connection:connectionPanel.autopilot')}</span>
                  <span className="text-content font-medium">{flightStackKind === 'inav' ? 'INAV' : firmwareLabel(connectionState)}</span>
                </div>
              )}
              {connectionState.vehicleType && (
                <div className="flex justify-between">
                  <span className="text-content-secondary">{t('common:vehicle')}</span>
                  <span className="text-content font-medium">{connectionState.vehicleType}</span>
                </div>
              )}
              {connectionState.systemId !== undefined && (
                <div className="flex justify-between">
                  <span className="text-content-secondary">{t('connection:connectionPanel.systemId')}</span>
                  <span className="text-content font-medium">{connectionState.systemId}</span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Messages panel - show when connected via MAVLink/ArduPilot */}
        {primaryLinkUp && connectionState.protocol === 'mavlink' && (
          <div className="h-64">
            <MessagesPanel />
          </div>
        )}

        {/* Manual driver help toggle - only show for serial when not already showing due to error */}
        {connectionType === 'serial' && !primaryLinkUp && !error && (
          <div className="pt-2 border-t border-subtle">
            <button
              onClick={() => setShowDriverHelp(!showDriverHelp)}
              className="flex items-center gap-2 text-xs text-content-secondary hover:text-content transition-colors"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              {t('connection:connectionPanel.driverHelp')}
            </button>
            {showDriverHelp && (
              <div className="mt-3">
                <DriverAssistant />
              </div>
            )}
          </div>
        )}
        </>}
      </div>
    </div>
  );
}
