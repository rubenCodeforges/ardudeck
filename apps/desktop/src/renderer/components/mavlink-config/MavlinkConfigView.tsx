/**
 * MavlinkConfigView
 *
 * Beginner-friendly configuration UI for ArduPilot/MAVLink flight controllers.
 * Similar to MspConfigView but for ArduPilot vehicles.
 *
 * Tabs:
 * - PID Tuning: Per-axis PID editor with presets
 * - Rates: Rate curve visualization and expo
 * - Flight Modes: Configure 6 flight mode slots
 * - Safety: Failsafes, arming, geofence
 * - Sensors: Live telemetry and sensor health
 * - Tuning: Basic performance presets
 * - Battery: Battery monitor setup
 * - All Parameters: Full parameter table (expert mode)
 */

import { ui } from '../ui/ui-hooks';
import React, { useState, useEffect, useCallback, useMemo, useRef, useLayoutEffect } from 'react';
import {
  Gauge,
  Activity,
  Compass,
  Lightbulb,
  Settings,
  Shield,
  ShieldCheck,
  Cpu,
  Sliders,
  Wrench,
  Battery,
  Table,
  Save,
  CheckCircle,
  XCircle,
  Loader2,
  Navigation,
  Car,
  Radio,
  Cable,
  RotateCw,
  RefreshCw,
  History,
  AlertTriangle,
  Fan,
  Move,
  ChevronDown,
  HardDrive,
  FolderOpen,
  Network,
  Boxes,
  Puzzle,
  Wand2,
  RotateCcw,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useParameterStore } from '../../stores/parameter-store';
import { useConnectionStore } from '../../stores/connection-store';
import { useTelemetryStore } from '../../stores/telemetry-store';
import { ResetParamsDialog } from './ResetParamsDialog';
import { FleetParamsDialog } from '../parameters/FleetParamsDialog';
import { useActiveVehicleStore } from '../../stores/active-vehicle-store';
import { useConfigTabMenuStore } from '../../stores/config-tab-menu-store';
import { useNavigationStore } from '../../stores/navigation-store';
import { useParamLinkStore } from '../../stores/param-link-store';
import { proposeParameterChanges } from '../../lib/param-proposal';
import { formatParamValue } from '../../../shared/parameter-types';
import { firmwareLabel } from '../../../shared/firmware-types';
import { useFlightStack } from '../../hooks/useFlightStack';
import PidTuningTab from './PidTuningTab';
import RatesTab from './RatesTab';
import FlightModesTab from './FlightModesTab';
import SafetyTab from './SafetyTab';
import { QuickSetupTab } from './QuickSetupTab';
import { NewVehicleWizardHost } from './new-vehicle/NewVehicleWizard';
import { heliBuildWithMultirotorFrame } from './motor-test/motor-layout-utils';
import { useFirmwareStore } from '../../stores/firmware-store';
import SensorsTab from './SensorsTab';
import TuningTab from './TuningTab';
import AutotuneTab from './AutotuneTab';
import BatteryTab from './BatteryTab';
import ParameterTable from './ParameterTable';
import LoggingTab from './LoggingTab';
import NotifyTab from './NotifyTab';
import { configTabRegistry } from '../../modules/module-extension-registries';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import SensorConfigTab from './SensorConfigTab';
import ArmingTab from './ArmingTab';
import RoverTuningTab from './RoverTuningTab';
import ReceiverTab from './ReceiverTab';
import SerialPortsTab from './SerialPortsTab';
import TelemetryRatesTab from './TelemetryRatesTab';
import DroneCanTab from './DroneCanTab';
import HardwareTab from './HardwareTab';
import ParamHistoryModal from './ParamHistoryModal';
import { MotorTestTab } from './motor-test/MotorTestTab';
import ServoOutputTab from './servo-output/ServoOutputTab';
import { FilesTab } from './FilesTab';
import { VaultSyncBadge } from '../vault/VaultSyncBadge';
import { VaultAutoSyncToggle } from '../vault/VaultAutoSyncToggle';
import { useFleetRepoStore } from '../../stores/fleet-repo-store';
import { emitParamsFlashed } from '../../modules/module-host-renderer';
import { isCargoEnabled, VAULT_CARGO_SLUG } from '../../modules/capabilities';
import PlaneTuningTab from './PlaneTuningTab';
import HeliSetupTab from './heli/HeliSetupTab';

// Toast notification state
type ToastType = 'success' | 'error' | 'info';
interface Toast {
  message: string;
  type: ToastType;
}

type TabId = 'quick-setup' | 'pid' | 'rates' | 'modes' | 'receiver' | 'serial-ports' | 'telemetry-rates' | 'safety' | 'sensors' | 'sensor-config' | 'notify' | 'tuning' | 'autotune' | 'battery' | 'parameters' | 'files' | 'logging' | 'arming' | 'rover-tuning' | 'rover-nav' | 'motor-test' | 'heli-setup' | 'servo-output' | 'dronecan' | 'hardware' | `module:${string}`;

interface Tab {
  id: TabId;
  nameKey: string;
  Icon: React.FC<{ className?: string }>;
  color: string;
  descriptionKey: string;
  badge?: string;
  /** Cargo tabs bring their own translated text instead of keys. */
  label?: () => string;
  describe?: () => string;
}

interface TabGroup {
  kind: 'group';
  id: string;
  nameKey: string;
  Icon: React.FC<{ className?: string }>;
  color: string;
  descriptionKey: string;
  children: Tab[];
}

type TabNode = ({ kind: 'item' } & Tab) | TabGroup;

type VehicleCategory = 'copter' | 'plane' | 'rover';

// Determine vehicle category from MAV_TYPE
function getVehicleCategory(mavType: number | undefined): VehicleCategory {
  if (mavType === undefined) return 'copter';
  // MAV_TYPE_GROUND_ROVER = 10, MAV_TYPE_SURFACE_BOAT = 11
  if (mavType === 10 || mavType === 11) return 'rover';
  // MAV_TYPE_FIXED_WING = 1, MAV_TYPE_VTOL types = 19-25
  if (mavType === 1 || (mavType >= 19 && mavType <= 25)) return 'plane';
  return 'copter';
}

// Check if MAV_TYPE is a ground vehicle (Rover)
function isRoverType(mavType: number | undefined): boolean {
  return getVehicleCategory(mavType) === 'rover';
}

// "Tuning" group: PID + Rates + Presets share a parent tab with sub-tabs
const TUNING_GROUP: TabGroup = {
  kind: 'group',
  id: 'tuning-group',
  nameKey: 'common:tuning',
  Icon: Sliders,
  color: 'text-emerald-400',
  descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.tuningGroupDesc',
  children: [
    { id: 'pid', nameKey: 'mavlink-config:mavlinkConfigView.tabs.pid', Icon: Gauge, color: 'text-blue-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.pidDesc' },
    { id: 'rates', nameKey: 'common:rates', Icon: Activity, color: 'text-purple-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.ratesDesc' },
    { id: 'tuning', nameKey: 'common:tuning', Icon: Sliders, color: 'text-emerald-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.tuningDesc' },
    { id: 'autotune', nameKey: 'mavlink-config:mavlinkConfigView.tabs.autotune', Icon: Wrench, color: 'text-orange-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.autotuneDesc' },
  ],
};

// "RC" group: Receiver protocol + Flight Mode switch mapping. Both are about
// pilot input — natural setup-flow pairing ("configure receiver, then assign
// mode switches"). Reused across all vehicle classes.
const RC_GROUP: TabGroup = {
  kind: 'group',
  id: 'rc-group',
  nameKey: 'mavlink-config:mavlinkConfigView.tabs.rcGroup',
  Icon: Radio,
  color: 'text-teal-400',
  descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.rcGroupDesc',
  children: [
    { id: 'receiver', nameKey: 'mavlink-config:mavlinkConfigView.tabs.receiver',     Icon: Radio,    color: 'text-teal-400',  descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.receiverDesc' },
    { id: 'modes',    nameKey: 'common:flightModes', Icon: Settings, color: 'text-green-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.modesDesc' },
  ],
};

// Rover variant — same structure but the modes tab is labelled "Drive Modes".
// We can't share children across groups because the label differs; this keeps
// the per-vehicle vocabulary correct without hacks.
const ROVER_RC_GROUP: TabGroup = {
  kind: 'group',
  id: 'rc-group',
  nameKey: 'mavlink-config:mavlinkConfigView.tabs.rcGroup',
  Icon: Radio,
  color: 'text-teal-400',
  descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.roverRcGroupDesc',
  children: [
    { id: 'receiver', nameKey: 'mavlink-config:mavlinkConfigView.tabs.receiver',    Icon: Radio,    color: 'text-teal-400',  descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.receiverDesc' },
    { id: 'modes',    nameKey: 'mavlink-config:mavlinkConfigView.tabs.driveModes', Icon: Settings, color: 'text-green-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.modesDesc' },
  ],
};

// "Outputs" group (Copter only — Plane/Rover have no Motor Test): Motor Test
// + Servo Output. Both are about FC→actuator wiring/verification, used
// during initial setup, rare in normal operation.
const OUTPUTS_GROUP: TabGroup = {
  kind: 'group',
  id: 'outputs-group',
  nameKey: 'mavlink-config:mavlinkConfigView.tabs.outputsGroup',
  Icon: Fan,
  color: 'text-yellow-400',
  descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.outputsGroupDesc',
  children: [
    { id: 'motor-test',   nameKey: 'common:motorTest',   Icon: Fan,  color: 'text-yellow-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.motorTestDesc' },
    { id: 'servo-output', nameKey: 'mavlink-config:mavlinkConfigView.tabs.servoOutput', Icon: Move, color: 'text-pink-400',   descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.servoOutputDesc' },
  ],
};

// Traditional heli: no motor test (the heli build has none), the swashplate and rotor speed setup instead
const HELI_OUTPUTS_GROUP: TabGroup = {
  ...OUTPUTS_GROUP,
  children: [
    { id: 'heli-setup', nameKey: 'mavlink-config:mavlinkConfigView.tabs.heliSetup', Icon: Fan, color: 'text-yellow-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.heliSetupDesc' },
    { id: 'servo-output', nameKey: 'mavlink-config:mavlinkConfigView.tabs.servoOutput', Icon: Move, color: 'text-pink-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.servoOutputDesc' },
  ],
};

// "Storage" group: All Parameters (EEPROM) + Files (SD card via MAVLink-FTP).
// Both are FC-side persistent state and both are escape-hatch / power-user
// surfaces, so grouping them keeps the top-level tab strip from sprawling.
const STORAGE_GROUP: TabGroup = {
  kind: 'group',
  id: 'storage-group',
  nameKey: 'mavlink-config:mavlinkConfigView.tabs.storageGroup',
  Icon: HardDrive,
  color: 'text-content-secondary',
  descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.storageGroupDesc',
  children: [
    { id: 'parameters', nameKey: 'mavlink-config:mavlinkConfigView.tabs.parameters', Icon: Table,      color: 'text-content-secondary', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.parametersDesc' },
    { id: 'files',      nameKey: 'mavlink-config:mavlinkConfigView.tabs.files',      Icon: FolderOpen, color: 'text-content-secondary', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.filesDesc' },
    { id: 'logging',    nameKey: 'mavlink-config:mavlinkConfigView.tabs.logging',    Icon: HardDrive,  color: 'text-sky-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.loggingDesc' },
  ],
};

// "Links" group: the serial ports data leaves the vehicle on, and how much
// data each one carries. Two halves of the same question (a rate change is
// usually the answer to a saturated port), and flat they cost two top-level
// slots each vehicle type over.
const LINKS_GROUP: TabGroup = {
  kind: 'group',
  id: 'links-group',
  nameKey: 'mavlink-config:mavlinkConfigView.tabs.linksGroup',
  Icon: Radio,
  color: 'text-sky-400',
  descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.linksGroupDesc',
  children: [
    { id: 'serial-ports', nameKey: 'common:serialPorts', Icon: Cable, color: 'text-sky-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.serialPortsDesc' },
    { id: 'telemetry-rates', nameKey: 'mavlink-config:mavlinkConfigView.tabs.telemetryRates', Icon: Gauge, color: 'text-teal-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.telemetryRatesDesc' },
    { id: 'dronecan', nameKey: 'mavlink-config:mavlinkConfigView.tabs.dronecan', Icon: Network, color: 'text-indigo-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.dronecanDesc' },
  ],
};

// "Safety" group: the checks that stop the motors starting, and what happens
// when something goes wrong in flight. Two sides of the same subject, and flat
// they cost two top-level slots on every vehicle.
const SAFETY_GROUP: TabGroup = {
  kind: 'group',
  id: 'safety-group',
  nameKey: 'mavlink-config:mavlinkConfigView.tabs.safetyGroup',
  Icon: Shield,
  color: 'text-amber-400',
  descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.safetyGroupDesc',
  children: [
    { id: 'arming', nameKey: 'mavlink-config:mavlinkConfigView.tabs.arming', Icon: ShieldCheck, color: 'text-emerald-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.armingDesc' },
    { id: 'safety', nameKey: 'mavlink-config:mavlinkConfigView.tabs.safety', Icon: Shield, color: 'text-amber-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.safetyDesc' },
  ],
};

// Tabs ordered by usage frequency (hottest first). "All Parameters" always last
// even though it's hot, because it's the expert escape hatch.

// Hardware fitted to the vehicle. Sensors was one long page: live health,
// board orientation, compasses, GPS wiring and the notify hardware all in a
// column. Split so each answers one question.
const HARDWARE_GROUP: TabGroup = {
  kind: 'group',
  id: 'hardware-group',
  nameKey: 'mavlink-config:mavlinkConfigView.tabs.hardwareGroup',
  Icon: Cpu,
  color: 'text-cyan-400',
  descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.hardwareGroupDesc',
  children: [
    { id: 'sensors', nameKey: 'mavlink-config:mavlinkConfigView.tabs.sensors', Icon: Cpu, color: 'text-cyan-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.sensorsDesc' },
    { id: 'sensor-config', nameKey: 'common:configuration', Icon: Compass, color: 'text-emerald-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.sensorConfigDesc' },
    { id: 'notify', nameKey: 'mavlink-config:mavlinkConfigView.tabs.notify', Icon: Lightbulb, color: 'text-amber-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.notifyDesc' },
    { id: 'hardware', nameKey: 'mavlink-config:mavlinkConfigView.tabs.hardware', Icon: Boxes, color: 'text-teal-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.hardwareDesc' },
  ],
};

// Copter/multirotor tabs — groups: Tuning · RC · Outputs · Storage
const COPTER_TABS: TabNode[] = [
  TUNING_GROUP,
  RC_GROUP,
  OUTPUTS_GROUP,
  SAFETY_GROUP,
  { kind: 'item', id: 'battery', nameKey: 'common:battery', Icon: Battery, color: 'text-orange-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.batteryDesc' },
  HARDWARE_GROUP,
  LINKS_GROUP,
  STORAGE_GROUP,
  { kind: 'item', id: 'quick-setup', nameKey: 'mavlink-config:mavlinkConfigView.tabs.quickSetup', Icon: Wand2, color: 'text-sky-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.quickSetupDesc' },
];

const HELI_TABS: TabNode[] = COPTER_TABS.map((n) => (n === OUTPUTS_GROUP ? HELI_OUTPUTS_GROUP : n));

// Fixed-wing / VTOL tabs: outputs second, since control surfaces are fundamental to plane setup.
// Motor test covers QuadPlane lift motors; on a plain fixed wing it explains why it cannot.
const PLANE_TABS: TabNode[] = [
  TUNING_GROUP,
  OUTPUTS_GROUP,
  RC_GROUP,
  SAFETY_GROUP,
  { kind: 'item', id: 'battery', nameKey: 'common:battery', Icon: Battery, color: 'text-orange-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.batteryDesc' },
  HARDWARE_GROUP,
  LINKS_GROUP,
  STORAGE_GROUP,
  { kind: 'item', id: 'quick-setup', nameKey: 'mavlink-config:mavlinkConfigView.tabs.quickSetup', Icon: Wand2, color: 'text-sky-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.quickSetupDesc' },
];

// Rover/Boat tabs — same Servo-Output-flat treatment as plane (no Motor Test
// for ground vehicles either). Uses the rover-specific RC group whose modes
// tab is labelled "Drive Modes".
// Rovers get the same Tuning group as the other vehicles: the PID tab speaks
// ATC_STR_RAT_* and ATC_SPEED_* now, so there is no reason it was flat here.
const ROVER_TUNING_GROUP: TabGroup = {
  kind: 'group',
  id: 'rover-tuning-group',
  nameKey: 'common:tuning',
  Icon: Gauge,
  color: 'text-blue-400',
  descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.roverTuningGroupDesc',
  children: [
    { id: 'pid', nameKey: 'mavlink-config:mavlinkConfigView.tabs.pid', Icon: Activity, color: 'text-blue-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.roverTuningGroupPidDesc' },
    { id: 'rover-tuning', nameKey: 'mavlink-config:mavlinkConfigView.tabs.roverTuning', Icon: Car, color: 'text-blue-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.roverTuningDesc' },
    { id: 'rover-nav', nameKey: 'mavlink-config:mavlinkConfigView.tabs.roverNav', Icon: Navigation, color: 'text-purple-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.roverNavDesc' },
  ],
};

const ROVER_TABS: TabNode[] = [
  ROVER_TUNING_GROUP,
  ROVER_RC_GROUP,
  { kind: 'item', id: 'servo-output', nameKey: 'mavlink-config:mavlinkConfigView.tabs.servoOutput', Icon: Move, color: 'text-pink-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.servoOutputDesc' },
  SAFETY_GROUP,
  { kind: 'item', id: 'battery', nameKey: 'common:battery', Icon: Battery, color: 'text-orange-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.batteryDesc' },
  HARDWARE_GROUP,
  LINKS_GROUP,
  STORAGE_GROUP,
  { kind: 'item', id: 'quick-setup', nameKey: 'mavlink-config:mavlinkConfigView.tabs.quickSetup', Icon: Wand2, color: 'text-sky-400', descriptionKey: 'mavlink-config:mavlinkConfigView.tabs.quickSetupDesc' },
];

// ArduPilot-parameter presets with no PX4 counterpart. Hidden rather than
// shown hunting for parameters that do not exist; the parameter table still
// exposes everything with PX4's own metadata.
const PX4_UNSUPPORTED_TABS: ReadonlySet<TabId> = new Set([
  'rates', 'tuning', 'autotune', 'rover-tuning', 'rover-nav', 'dronecan', 'quick-setup',
]);

function filterTabs(nodes: TabNode[], keep: (id: TabId) => boolean): TabNode[] {
  const out: TabNode[] = [];
  for (const node of nodes) {
    if (node.kind === 'item') {
      if (keep(node.id)) out.push(node);
    } else {
      const children = node.children.filter((c) => keep(c.id));
      if (children.length > 0) out.push({ ...node, children });
    }
  }
  return out;
}

// INAV over MAVLink has no parameters: only the live receiver view applies
function filterTabsForFirmware(nodes: TabNode[], isPx4: boolean, isInav: boolean): TabNode[] {
  if (isInav) return filterTabs(nodes, (id) => id === 'receiver');
  if (!isPx4) return nodes;
  return filterTabs(nodes, (id) => !PX4_UNSUPPORTED_TABS.has(id));
}

function collectTabIds(nodes: TabNode[]): TabId[] {
  const ids: TabId[] = [];
  for (const node of nodes) {
    if (node.kind === 'item') ids.push(node.id);
    else for (const child of node.children) ids.push(child.id);
  }
  return ids;
}

function findGroupForTab(nodes: TabNode[], tabId: TabId): TabGroup | undefined {
  for (const node of nodes) {
    if (node.kind === 'group' && node.children.some(c => c.id === tabId)) return node;
  }
  return undefined;
}

/** Below this header width the action buttons drop their labels. */
const COMPACT_HEADER_WIDTH = 1180;
/** One row of tab buttons; taller means they wrapped. */
const TAB_ROW_HEIGHT = 48;

export const MavlinkConfigView: React.FC = () => {
  const { t } = useTranslation();
  const paramCount = useParameterStore((s) => s.paramCount);
  const isLoading = useParameterStore((s) => s.isLoading);
  const fetchParameters = useParameterStore((s) => s.fetchParameters);
  const modifiedCount = useParameterStore((s) => s.modifiedCount);
  const fleetCount = useActiveVehicleStore((s) => Object.keys(s.knownVehicles).length);
  const [showFleetParams, setShowFleetParams] = useState(false);
  const modifiedParameters = useParameterStore((s) => s.modifiedParameters);
  const commitStagedParams = useParameterStore((s) => s.commitStagedParams);
  const markAllAsSaved = useParameterStore((s) => s.markAllAsSaved);
  const isRebootRequired = useParameterStore((s) => s.isRebootRequired);
  const setSearchQuery = useParameterStore((s) => s.setSearchQuery);
  const connectionState = useConnectionStore((s) => s.connectionState);
  const scrollTarget = useNavigationStore((s) => s.scrollTarget);
  const setView = useNavigationStore((s) => s.setView);
  const params = useParameterStore((s) => s.parameters);
  const heliFrameMismatch = useMemo(() => heliBuildWithMultirotorFrame((k) => params.get(k)), [params]);
  const isHeli = params.has('H_RSC_MODE');
  const reflashCopter = useCallback(() => {
    const fw = useFirmwareStore.getState();
    fw.setSelectedSource('ardupilot');
    fw.setSelectedVehicleType('copter');
    setView('firmware');
  }, [setView]);
  const clearScrollTarget = useNavigationStore((s) => s.clearScrollTarget);

  // Determine vehicle type and appropriate tabs
  const vehicleCategory = getVehicleCategory(connectionState.mavType);
  const isRover = vehicleCategory === 'rover';
  const isPlane = vehicleCategory === 'plane';
  const isPx4Fw = connectionState.firmware === 'px4';
  const isInavLink = useFlightStack() === 'inav';
  const moduleTabs = configTabRegistry.useEntries();
  const tabs = useMemo(() => {
    const own = filterTabsForFirmware(isRover ? ROVER_TABS : isPlane ? PLANE_TABS : isHeli ? HELI_TABS : COPTER_TABS, isPx4Fw, isInavLink);
    if (isPx4Fw || isInavLink) return own;
    const nodes = own.map((n) => (n.kind === 'group' ? { ...n, children: [...n.children] } : n));
    const extra: TabNode[] = [];
    for (const { slug, id, value } of [...moduleTabs].sort((a, b) => (a.value.order ?? 0) - (b.value.order ?? 0))) {
      if (value.vehicles && !value.vehicles.includes(vehicleCategory)) continue;
      const tab: Tab = {
        id: `module:${slug}:${id}`, nameKey: '', descriptionKey: '', color: 'text-sky-400',
        Icon: (value.icon ?? Puzzle) as React.FC<{ className?: string }>, label: value.title, describe: value.description,
      };
      const group = value.group && nodes.find((n): n is TabGroup => n.kind === 'group' && n.id === `${value.group}-group`);
      if (group) group.children.push(tab);
      else extra.push({ kind: 'item', ...tab });
    }
    // before the storage group; only Quick setup comes after it
    const at = nodes.findIndex((n) => n.id === 'storage-group');
    return at < 0 ? [...nodes, ...extra] : [...nodes.slice(0, at), ...extra, ...nodes.slice(at)];
  }, [isRover, isPlane, isHeli, isPx4Fw, isInavLink, moduleTabs, vehicleCategory]);
  const defaultTab: TabId = isInavLink ? 'receiver' : isRover ? 'rover-tuning' : 'pid';
  const [activeTab, setActiveTab] = useState<TabId>(defaultTab);
  // which Quick setup card another tab jumped to
  const [quickFocus, setQuickFocus] = useState<string | null>(null);
  const [hardwareSetupQuery, setHardwareSetupQuery] = useState<string | null>(null);
  useEffect(() => { if (activeTab !== 'quick-setup') setQuickFocus(null); }, [activeTab]);

  // Reset active tab when vehicle type changes
  useEffect(() => {
    const validTabIds = collectTabIds(tabs);
    if (!validTabIds.includes(activeTab)) {
      setActiveTab(defaultTab);
    }
  }, [tabs, activeTab, defaultTab]);

  // Deep links (pre-arm quick fixes and others): 'tab:<id>' opens that config tab,
  // anything else filters All Parameters to it. Fires once, then clears.
  useEffect(() => {
    if (!scrollTarget) return;
    const tabIds = collectTabIds(tabs);
    if (scrollTarget.startsWith('tab:')) {
      // tab:hardware?setup=ping opens the hardware setup on that search
      const [tabPart, query] = scrollTarget.slice(4).split('?');
      const tab = tabPart as TabId;
      const params = new URLSearchParams(query ?? '');
      setHardwareSetupQuery(tab === 'hardware' ? params.get('setup') : null);
      // tab:quick-setup?focus=vibration scrolls to that card and lights it
      if (tab === 'quick-setup') setQuickFocus(params.get('focus'));
      // A tab this vehicle or firmware does not have falls back to the full table.
      if (tabIds.includes(tab)) setActiveTab(tab);
      else if (tabIds.includes('parameters')) setActiveTab('parameters');
      clearScrollTarget();
      return;
    }
    if (tabIds.includes('parameters')) {
      setActiveTab('parameters');
    }
    // A leftover group or "only modified / favourites" filter would hide the target.
    useParameterStore.setState({ selectedGroup: 'all', showOnlyModified: false, showOnlyNonDefault: false, showOnlyFavourites: false });
    setSearchQuery(scrollTarget);
    clearScrollTarget();
  }, [scrollTarget, tabs, setSearchQuery, clearScrollTarget]);

  const activeGroup = useMemo(() => findGroupForTab(tabs, activeTab), [tabs, activeTab]);
  const openGroupId = useConfigTabMenuStore((s) => s.openGroupId);
  const setOpenGroupId = useConfigTabMenuStore((s) => s.setOpenGroupId);
  const groupMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openGroupId) return;
    const onDocClick = (e: MouseEvent) => {
      if (!groupMenuRef.current) return;
      const target = e.target as Element;
      // A tour card is showing this dropdown; clicking in it must not close it.
      if (!groupMenuRef.current.contains(target) && !target.closest?.('.reactour__popover')) setOpenGroupId(null);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [openGroupId, setOpenGroupId]);

  // Leaving the view closes any dropdown a tour left open.
  useEffect(() => () => setOpenGroupId(null), [setOpenGroupId]);

  const [isWritingFlash, setIsWritingFlash] = useState(false);
  const [showWriteConfirm, setShowWriteConfirm] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [rebooting, setRebooting] = useState(false);
  const headerRef = useRef<HTMLDivElement>(null);
  const [compactHeader, setCompactHeader] = useState(false);
  // Tabs drop inactive labels once they would wrap to a second row, and get them back with room to spare
  const tabsRowRef = useRef<HTMLDivElement | null>(null);
  const [iconTabs, setIconTabs] = useState(false);
  const iconTabsAt = useRef(0);
  const fitTabs = useCallback(() => {
    const header = headerRef.current;
    const row = tabsRowRef.current;
    if (!header || !row) return;
    const width = header.clientWidth;
    const wraps = row.scrollHeight > TAB_ROW_HEIGHT;
    setIconTabs((icon) => {
      if (!icon && wraps) {
        iconTabsAt.current = width;
        return true;
      }
      return icon && width <= iconTabsAt.current + 24;
    });
  }, []);
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      setCompactHeader((entry?.contentRect.width ?? 0) < COMPACT_HEADER_WIDTH);
      fitTabs();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitTabs]);
  useLayoutEffect(fitTabs, [fitTabs, iconTabs, activeTab, tabs]);
  const [showRebootConfirm, setShowRebootConfirm] = useState(false);
  const [showResetParams, setShowResetParams] = useState(false);
  const armed = useTelemetryStore((s) => s.flight.armed);
  const [toast, setToast] = useState<Toast | null>(null);
  const [rebootRequiredParams, setRebootRequiredParams] = useState<string[]>([]);
  // Tracks whether we initiated a reboot from the banner and should auto-refresh params
  const pendingParamRefresh = useRef(false);

  // Auto-hide toast: errors stay long enough to actually be read.
  const showToast = useCallback((message: string, type: ToastType) => {
    setToast({ message, type });
    setTimeout(() => setToast(null), type === 'error' ? 8000 : 3000);
  }, []);

  // "Apply in ArduDeck" link: review the values in the standard dialog; nothing is written until the pilot applies.
  const paramLink = useParamLinkStore((s) => s.pending);
  useEffect(() => {
    if (!paramLink) return;
    useParamLinkStore.getState().setPending(null);
    setActiveTab('parameters');
    const note = paramLink.source ? t('parameters:paramLink.note', { source: paramLink.source }) : '';
    void proposeParameterChanges(
      paramLink.changes.map((c) => ({ name: c.name, value: c.value, reason: note })),
      10 * 60_000,
      { source: paramLink.source },
    ).then((outcome) => {
      // param-proposal's reasons are English identifiers; the pilot sees them translated.
      const why = (reason: string): string =>
        reason.startsWith('denylisted') ? t('parameters:paramLink.whyProtected')
          : reason === 'unknown parameter' ? t('parameters:paramLink.whyUnknown')
          : reason === 'read-only' ? t('parameters:paramLink.whyReadOnly')
          : reason.startsWith('vehicle is armed') ? t('parameters:paramLink.whyArmed')
          : reason.startsWith('parameters are not loaded') ? t('parameters:paramLink.whyNotLoaded')
          : t('parameters:paramLink.whyInvalid');
      if (outcome.rejected.length > 0) {
        showToast(t('parameters:paramLink.skipped', { names: outcome.rejected.map((r) => `${r.name} (${why(r.reason)})`).join(', ') }), 'error');
      } else if (!outcome.ok && outcome.reason && outcome.reason !== 'user cancelled' && outcome.applied === undefined) {
        showToast(t('parameters:paramLink.failed', { reason: why(outcome.reason) }), 'error');
      }
    }).catch(() => { /* review timed out: the dialog is already closed */ });
  }, [paramLink, showToast, t]);

  // Load parameters on mount unless a full set is already in hand. Keyed on
  // the download state, not the count: connect-time batch reads leave a few
  // parameters behind and a count check reads those as "already loaded".
  const needsFetch = useParameterStore((s) => s.needsParameterFetch());
  useEffect(() => {
    if (connectionState.isConnected && needsFetch) {
      fetchParameters();
    }
  }, [connectionState.isConnected, needsFetch, fetchParameters]);

  const handleWriteToFlashClick = useCallback(() => {
    setShowWriteConfirm(true);
  }, []);

  const handleWriteToFlashConfirm = useCallback(async () => {
    setShowWriteConfirm(false);
    setIsWritingFlash(true);
    try {
      // Auto-checkpoint before writing to flash
      const modified = modifiedParameters();
      if (modified.length > 0) {
        const boardUid = connectionState.boardUid || `mavlink-${connectionState.systemId ?? 0}`;
        const boardName = connectionState.vehicleType || 'Unknown';
        const vehicleType = connectionState.vehicleType || connectionState.fcVariant;
        await window.electronAPI?.saveParamCheckpoint(boardUid, boardName,
          modified.map(p => ({ paramId: p.id, oldValue: p.originalValue ?? p.value, newValue: p.value })),
          vehicleType
        );
      }

      // PX4 persists each PARAM_SET on receipt; ArduPilot needs a flash flush.
      const staged = await commitStagedParams();
      const result = staged.failed.length > 0
        ? { success: false as const, error: t('mavlink-config:mavlinkConfigView.failedToWriteParams', { params: staged.failed.join(', ') }) }
        : connectionState.firmware === 'px4'
          ? { success: true as const }
          : await window.electronAPI?.writeParamsToFlash();
      if (result?.success) {
        // Vault backup: full param snapshot after a successful flash write.
        // Auto-sync pushes it to the remote from the main side.
        if (isCargoEnabled(VAULT_CARGO_SLUG) && useFleetRepoStore.getState().status?.autoSync) {
          void useFleetRepoStore.getState().snapshotParams('after flash write');
        }
        emitParamsFlashed({ paramCount: modified.length });
        // Check if any written params require a reboot
        const rebootParams = modified.filter(p => isRebootRequired(p.id)).map(p => p.id);
        if (rebootParams.length > 0) {
          setRebootRequiredParams(rebootParams);
        }

        markAllAsSaved();
        if (result && 'unconfirmed' in result && result.unconfirmed) showToast(t('mavlink-config:mavlinkConfigView.savedUnconfirmed'), 'info');
        else showToast(t('mavlink-config:mavlinkConfigView.savedToFlash'), 'success');
      } else {
        showToast(result?.error ?? t('mavlink-config:mavlinkConfigView.failedToWriteFlash'), 'error');
      }
    } catch {
      showToast(t('mavlink-config:mavlinkConfigView.failedToWriteFlash'), 'error');
    } finally {
      setIsWritingFlash(false);
    }
  }, [markAllAsSaved, showToast, modifiedParameters, connectionState, isRebootRequired, commitStagedParams, t]);

  const handleReboot = useCallback(async () => {
    setRebooting(true);
    try {
      const success = await window.electronAPI?.mavlinkReboot();
      if (success) {
        // Don't clear banner yet - keep it showing reconnection progress.
        // ALWAYS arm the completion watch: without it nothing ever clears
        // `rebooting`, which is how the header-button path spun forever.
        pendingParamRefresh.current = true;
        if (rebootRequiredParams.length === 0) {
          showToast(t('common:rebootingFlightController'), 'info');
        }
      } else {
        setRebooting(false);
        showToast(t('mavlink-config:mavlinkConfigView.rebootSendFailed'), 'error');
      }
    } catch {
      setRebooting(false);
      showToast(t('mavlink-config:mavlinkConfigView.rebootFailed'), 'error');
    }
  }, [showToast, rebootRequiredParams, t]);

  const handleResetParams = useCallback(async (): Promise<boolean> => {
    const result = await window.electronAPI?.mavlinkResetParams();
    if (!result?.success) {
      showToast(result?.error ?? t('mavlink-config:resetParams.failed'), 'error');
      return false;
    }
    showToast(t('mavlink-config:resetParams.erased'), 'success');
    setShowResetParams(false);
    await handleReboot();
    return true;
  }, [showToast, handleReboot, t]);

  // Watch for reconnection completion after a reboot we initiated
  useEffect(() => {
    if (!pendingParamRefresh.current) return;
    if (connectionState.isConnected && !connectionState.isReconnecting) {
      pendingParamRefresh.current = false;
      setRebooting(false);
      setRebootRequiredParams([]);
      // Re-download the full list: a reboot can CREATE parameters (enabling
      // BATT2_MONITOR/COMPASS/GPS backends allocates their families on boot),
      // so the pre-reboot set is not just stale values but the wrong set.
      fetchParameters({ force: true });
      showToast(t('mavlink-config:mavlinkConfigView.rebootComplete'), 'success');
    } else if (!connectionState.isConnected && !connectionState.isReconnecting) {
      // Auto-reconnect gave up (timed out or was cancelled): stop the spinner
      // so the operator can act; the banner reverts to its Reboot Now state.
      pendingParamRefresh.current = false;
      setRebooting(false);
      showToast(t('mavlink-config:mavlinkConfigView.reconnectFailed'), 'error');
    }
  }, [connectionState.isConnected, connectionState.isReconnecting, showToast, fetchParameters, t]);

  const modified = modifiedCount();

  const renderTabContent = () => {
    switch (activeTab) {
      // Aircraft tabs
      case 'pid':
        return <PidTuningTab />;
      case 'rates':
        return <RatesTab />;
      case 'tuning':
        // The copter tab speaks ANGLE_MAX / WPNAV_* / LOIT_*, which a plane
        // does not have, so it rendered fallbacks as if they were real.
        return isPlane ? <PlaneTuningTab /> : <TuningTab />;
      case 'autotune':
        return <AutotuneTab vehicleCategory={vehicleCategory} />;
      // Rover tabs
      case 'rover-tuning':
        return <RoverTuningTab />;
      case 'rover-nav':
        return <RoverTuningTab section="navigation" />;
      // Shared tabs
      case 'modes':
        return <FlightModesTab vehicleCategory={vehicleCategory} />;
      case 'receiver':
        return <ReceiverTab onSetUpElrs={() => { setQuickFocus('elrs'); setActiveTab('quick-setup'); }} onReviewWrites={handleWriteToFlashClick} />;
      case 'serial-ports':
        return <SerialPortsTab />;
      case 'telemetry-rates':
        return <TelemetryRatesTab />;
      case 'dronecan':
        return <DroneCanTab />;
      case 'hardware':
        return <HardwareTab key={hardwareSetupQuery ?? ''} openSetupWith={hardwareSetupQuery} />;
      case 'quick-setup':
        return (
          <>
            <QuickSetupTab focus={quickFocus} onGoTo={(tab) => {
              if (collectTabIds(tabs).includes(tab as TabId)) setActiveTab(tab as TabId);
            }} />
            <NewVehicleWizardHost />
          </>
        );
      case 'safety':
        return <SafetyTab onGoTo={(tab) => {
          if (collectTabIds(tabs).includes(tab as TabId)) setActiveTab(tab as TabId);
        }} />;
      case 'sensors':
        return <SensorsTab />;
      case 'sensor-config':
        return <SensorConfigTab />;
      case 'notify':
        return <NotifyTab />;
      case 'motor-test':
        return <MotorTestTab isPlane={isPlane} />;
      case 'heli-setup':
        return <HeliSetupTab />;
      case 'servo-output':
        return <ServoOutputTab />;
      case 'battery':
        return <BatteryTab />;
      case 'parameters':
        return <ParameterTable />;
      case 'files':
        return <FilesTab />;
      case 'logging':
        return <LoggingTab />;
      case 'arming':
        return <ArmingTab onGoTo={(tab) => {
          if (collectTabIds(tabs).includes(tab as TabId)) setActiveTab(tab as TabId);
        }} />;
      default: {
        const entry = moduleTabs.find((e) => `module:${e.slug}:${e.id}` === activeTab);
        if (!entry) return null;
        const Body = entry.value.component;
        return <ErrorBoundary label={`${entry.slug} ${entry.id}`}><Body /></ErrorBoundary>;
      }
    }
  };

  const headerBtn = `${compactHeader ? 'p-2' : 'px-4 py-2'} shrink-0 whitespace-nowrap text-sm rounded-lg flex items-center gap-2 bg-surface-raised hover:bg-surface border border-subtle`;

  return (
    <div className="h-full flex flex-col bg-surface-base">
      {/* Header */}
      <div ref={headerRef} className="shrink-0 px-6 py-4 border-b border-subtle bg-gradient-to-r from-surface to-surface">
        <div className="flex items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <div className={`${compactHeader ? 'w-10 h-10' : 'w-12 h-12'} shrink-0 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center`}>
              <Cpu className={`${compactHeader ? 'w-6 h-6' : 'w-7 h-7'} text-white`} />
            </div>
            <div className="min-w-0">
              <h2 className={`${compactHeader ? 'text-lg' : 'text-xl'} truncate font-bold text-content`}>
                {t('mavlink-config:mavlinkConfigView.title', { firmware: isInavLink ? 'INAV' : firmwareLabel(connectionState) })}
              </h2>
              <div className="flex min-w-0 items-center gap-2 whitespace-nowrap text-sm text-content-secondary">
                {connectionState.vehicleType && (
                  <>
                    <span className="truncate text-emerald-400">{connectionState.vehicleType}</span>
                    <span>•</span>
                  </>
                )}
                <span>{t('mavlink-config:mavlinkConfigView.paramCount', { count: paramCount })}</span>
                {connectionState.systemId != null && (
                  <>
                    <span>•</span>
                    <span>{t('mavlink-config:mavlinkConfigView.sysId', { id: connectionState.systemId })}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <VaultSyncBadge variant="button" iconOnly={compactHeader} />
            {isLoading && (
              <div className="flex items-center gap-2 px-3 py-1.5 bg-blue-500/10 border-blue-500/30 rounded-lg" data-tip={compactHeader ? t('common:loading') : undefined}>
                <Loader2 className="w-4 h-4 text-blue-400 animate-spin" />
                {!compactHeader && <span className="text-sm text-blue-400">{t('common:loading')}</span>}
              </div>
            )}

            {modified > 0 && !compactHeader && (
              <span className="whitespace-nowrap px-3 py-1 text-sm rounded-lg bg-yellow-500/20 text-yellow-400 border-yellow-500/30">
                {t('mavlink-config:mavlinkConfigView.unsaved')}
              </span>
            )}

            <button
              {...ui('button', { variant: 'secondary' })}
              onClick={() => fetchParameters({ force: true })}
              disabled={isLoading}
              className={`${headerBtn} text-content`}
              data-tip={compactHeader ? t('common:refresh') : undefined}
              aria-label={t('common:refresh')}
            >
              <RefreshCw className="w-4 h-4" />
              {!compactHeader && t('common:refresh')}
            </button>

            <button
              {...ui('button', { variant: 'secondary' })}
              onClick={() => setShowRebootConfirm(true)}
              disabled={rebooting}
              className={`${headerBtn} text-content`}
              data-tip={t('common:rebootFlightController')}
              aria-label={t('common:reboot')}
            >
              <RotateCw className={`w-4 h-4 ${rebooting ? 'animate-spin' : ''}`} />
              {!compactHeader && (rebooting ? t('common:rebooting') : t('common:reboot'))}
            </button>

            {(connectionState.firmware === 'ardupilot' || connectionState.firmware === 'px4') && !isInavLink && (
              <button
                {...ui('button', { variant: 'danger' })}
                onClick={() => setShowResetParams(true)}
                disabled={rebooting || armed}
                className={`${headerBtn} text-red-400 disabled:opacity-50 disabled:cursor-not-allowed`}
                data-tip={armed ? t('mavlink-config:resetParams.disarmFirst') : t('mavlink-config:resetParams.buttonTip')}
                aria-label={t('mavlink-config:resetParams.button')}
              >
                <RotateCcw className="w-4 h-4" />
                {!compactHeader && t('mavlink-config:resetParams.button')}
              </button>
            )}

            <button
              {...ui('button', { variant: 'secondary' })}
              onClick={() => setShowHistory(true)}
              className={`${headerBtn} text-content`}
              data-tip={t('mavlink-config:mavlinkConfigView.historyTip')}
              aria-label={t('mavlink-config:mavlinkConfigView.history')}
            >
              <History className="w-4 h-4" />
              {!compactHeader && t('mavlink-config:mavlinkConfigView.history')}
            </button>

            {fleetCount > 1 && (
              <button
                {...ui('button', { variant: modified > 0 ? 'primary' : 'secondary' })}
                onClick={() => setShowFleetParams(true)}
                className={modified > 0 ? 'px-4 py-2 shrink-0 whitespace-nowrap text-sm font-medium rounded-lg transition-colors flex items-center gap-2 bg-purple-600 text-white hover:bg-purple-500' : `${headerBtn} text-content`}
                data-tip={t('parameters:fleetParams.buttonTip')}
                aria-label={t(modified > 0 ? 'parameters:fleetParams.applyToAll' : 'parameters:fleetParams.button', { count: fleetCount })}
              >
                <Network className="w-4 h-4" />
                {(!compactHeader || modified > 0) && t(modified > 0 ? 'parameters:fleetParams.applyToAll' : 'parameters:fleetParams.button', { count: fleetCount })}
              </button>
            )}
            {showFleetParams && <FleetParamsDialog onClose={() => setShowFleetParams(false)} />}

            <button
              {...ui('button', { variant: 'primary' })}
              onClick={handleWriteToFlashClick}
              disabled={isWritingFlash || modified === 0}
              className={`${compactHeader && modified === 0 && !isWritingFlash ? 'p-2' : 'px-4 py-2'} shrink-0 whitespace-nowrap text-sm font-medium rounded-lg transition-all flex items-center gap-2 ${
                modified > 0
                  ? 'bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 text-white'
                  : 'bg-surface-raised text-content-tertiary cursor-not-allowed'
              }`}
              data-tip={t('mavlink-config:mavlinkConfigView.saveAllTip')}
              aria-label={t('mavlink-config:mavlinkConfigView.saveAll')}
            >
              <Save className={`w-4 h-4 ${isWritingFlash ? 'animate-pulse' : ''}`} />
              {(!compactHeader || modified > 0 || isWritingFlash) && (isWritingFlash ? t('common:saving') : t('mavlink-config:mavlinkConfigView.saveAll'))}
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div ref={(el) => { groupMenuRef.current = el; tabsRowRef.current = el; }} className="flex gap-1.5 mt-4 flex-wrap items-center" data-tour="mavlink-tabs">
          {tabs.map((node) => {
            if (node.kind === 'group') {
              const isActive = activeGroup?.id === node.id;
              const isOpen = openGroupId === node.id;
              // Always show the parent name; the active child is indicated inside the dropdown.
              const DisplayIcon = node.Icon;
              const displayColor = node.color;
              return (
                <div key={node.id} className="relative" data-tour={`mavlink-tab-group-${node.id}`}>
                  <button
                    onClick={() => setOpenGroupId(isOpen ? null : node.id)}
                    data-tip={iconTabs && !isActive ? t(node.nameKey) : t(node.descriptionKey)}
                    aria-label={t(node.nameKey)}
                    className={`${iconTabs && !isActive ? 'px-2' : 'px-3'} py-2 rounded-lg flex items-center gap-2 whitespace-nowrap transition-all ${
                      isActive
                        ? 'bg-surface-raised text-content'
                        : 'text-content-secondary hover:text-content hover:bg-surface-raised'
                    }`}
                  >
                    <DisplayIcon className={`w-4 h-4 ${isActive ? displayColor : `${displayColor} opacity-50`}`} />
                    {(!iconTabs || isActive) && <span className="text-sm font-medium">{t(node.nameKey)}</span>}
                    {iconTabs && !isActive && <ChevronDown className="-ml-1.5 w-3 h-3 text-content-tertiary" />}
                    {(!iconTabs || isActive) && <ChevronDown className={`w-3.5 h-3.5 text-content-tertiary transition-transform ${isOpen ? 'rotate-180' : ''}`} />}
                  </button>
                  {isOpen && (
                    <div className="absolute left-0 top-full mt-1 min-w-[200px] rounded-lg border border-subtle bg-surface-solid shadow-xl z-40 py-1" data-tour={`mavlink-tab-menu-${node.id}`}>
                      {node.children.map((child) => {
                        const childActive = activeTab === child.id;
                        return (
                          <button
                            key={child.id}
                            onClick={() => { setActiveTab(child.id); setOpenGroupId(null); }}
                            className={`w-full px-3 py-2 flex items-center gap-2 text-left transition-colors ${
                              childActive
                                ? 'bg-surface-raised text-content'
                                : 'text-content-secondary hover:bg-surface-raised hover:text-content'
                            }`}
                          >
                            <child.Icon className={`w-4 h-4 ${child.color} ${childActive ? '' : 'opacity-70'}`} />
                            <div className="flex-1 min-w-0">
                              <div className="text-sm font-medium">{child.label ? child.label() : t(child.nameKey)}</div>
                              <div className="text-[11px] text-content-secondary truncate">{child.describe ? child.describe() : t(child.descriptionKey)}</div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            }
            const isActive = activeTab === node.id;
            return (
              <button
                key={node.id}
                data-tour={`mavlink-tab-${node.id}`}
                data-tip={iconTabs && !isActive ? (node.label ? node.label() : t(node.nameKey)) : node.describe?.()}
                aria-label={node.label ? node.label() : t(node.nameKey)}
                onClick={() => setActiveTab(node.id)}
                className={`${iconTabs && !isActive ? 'px-2.5' : 'px-3'} py-2 rounded-lg flex items-center gap-2 whitespace-nowrap transition-all ${
                  isActive
                    ? 'bg-surface-raised text-content'
                    : 'text-content-secondary hover:text-content hover:bg-surface-raised'
                }`}
              >
                <node.Icon className={`w-4 h-4 ${isActive ? node.color : `${node.color} opacity-50`}`} />
                {(!iconTabs || isActive) && <span className="text-sm font-medium">{node.label ? node.label() : t(node.nameKey)}</span>}
                {node.badge && (!iconTabs || isActive) && (
                  <span className="ml-0.5 px-1.5 py-0.5 text-[10px] bg-surface-raised rounded text-content-secondary">
                    {node.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* The heli build refuses every multirotor FRAME_CLASS on boot */}
      {heliFrameMismatch && (
        <div className="shrink-0 px-6 py-3 border-b bg-red-500/10 border-red-500/30 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <AlertTriangle className="w-5 h-5 text-red-400 shrink-0" />
            <div className="text-sm text-red-200">{t('mavlink-config:mavlinkConfigView.heliBuildMultirotor')}</div>
          </div>
          <button
            {...ui('button', { variant: 'primary' })}
            onClick={reflashCopter}
            className="shrink-0 h-8 px-3 rounded-lg bg-red-600 hover:bg-red-500 text-white text-sm font-medium"
          >
            {t('mavlink-config:mavlinkConfigView.reflashCopter')}
          </button>
        </div>
      )}

      {/* Reboot Required Banner */}
      {rebootRequiredParams.length > 0 && (
        <div className={`shrink-0 px-6 py-3 border-b flex items-center justify-between ${
          rebooting
            ? 'bg-blue-500/10 border-blue-500/30'
            : 'bg-amber-500/10 border-amber-500/30'
        }`}>
          <div className="flex items-center gap-3">
            {rebooting ? (
              <Loader2 className="w-5 h-5 text-blue-400 animate-spin shrink-0" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" />
            )}
            <div>
              {rebooting ? (
                <>
                  <span className="text-sm text-blue-300 font-medium">
                    {connectionState.isReconnecting
                      ? t('mavlink-config:mavlinkConfigView.reconnecting')
                      : t('common:rebootingFlightController')}
                  </span>
                  {connectionState.isReconnecting && connectionState.reconnectAttempt != null && (
                    <span className="text-sm text-blue-400/70 ml-2">
                      {t('mavlink-config:mavlinkConfigView.attempt', { n: connectionState.reconnectAttempt })}{connectionState.reconnectMaxAttempts ? ` / ${connectionState.reconnectMaxAttempts}` : ''}
                    </span>
                  )}
                </>
              ) : (
                <>
                  <span className="text-sm text-amber-300 font-medium">{t('mavlink-config:mavlinkConfigView.rebootRequired')}</span>
                  <span className="text-sm text-amber-400/70 ml-2">
                    {t('mavlink-config:mavlinkConfigView.rebootRequiredParams', { count: rebootRequiredParams.length })}
                    {' '}<span className="font-mono text-xs">{rebootRequiredParams.join(', ')}</span>
                  </span>
                </>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!rebooting && (
              <>
                <button
                  onClick={() => setRebootRequiredParams([])}
                  className="px-3 py-1.5 text-xs text-content-secondary hover:text-content transition-colors"
                >
                  {t('common:dismiss')}
                </button>
                <button
                  onClick={handleReboot}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border-amber-500/30 transition-colors flex items-center gap-1.5"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  {t('common:rebootNow')}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Tab content */}
      <div className="flex-1 overflow-auto">
        {renderTabContent()}
      </div>

      {/* Reboot Confirmation Modal: one misclick next to Refresh must not
          restart a live flight controller. */}
      {showResetParams && (
        <ResetParamsDialog
          armed={armed}
          firmware={connectionState.firmware}
          vehicleType={connectionState.vehicleType || connectionState.fcVariant}
          onCancel={() => setShowResetParams(false)}
          onReset={handleResetParams}
        />
      )}

      {showRebootConfirm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-surface-solid border rounded-xl shadow-2xl max-w-sm w-full mx-4">
            <div className="px-6 py-4 border-b border-subtle">
              <h3 className="text-lg font-semibold text-content flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" />
                {t('mavlink-config:mavlinkConfigView.rebootConfirmTitle')}
              </h3>
              <p className="text-sm text-content-secondary mt-2">
                {t('mavlink-config:mavlinkConfigView.rebootConfirmBody')}
              </p>
            </div>
            <div className="px-6 py-4 flex justify-end gap-3">
              <button
                onClick={() => setShowRebootConfirm(false)}
                className="px-4 py-2 text-sm text-content-secondary hover:text-content transition-colors"
              >
                {t('common:cancel')}
              </button>
              <button
                onClick={() => { setShowRebootConfirm(false); void handleReboot(); }}
                className="px-4 py-2 bg-amber-500/20 hover:bg-amber-500/30 text-amber-400 rounded-lg text-sm font-medium transition-colors flex items-center gap-1.5"
              >
                <RotateCw className="w-3.5 h-3.5" />
                {t('common:reboot')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Write to Flash Confirmation Modal */}
      {showWriteConfirm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-surface-solid border rounded-xl shadow-2xl max-w-lg w-full mx-4 max-h-[80vh] flex flex-col">
            <div className="px-6 py-4 border-b border-subtle">
              <h3 className="text-lg font-semibold text-content">{t('mavlink-config:mavlinkConfigView.writeTitle')}</h3>
              <p className="text-sm text-content-secondary mt-1">
                {t('mavlink-config:mavlinkConfigView.writeBody', { count: modifiedParameters().length })}
              </p>
              {modifiedParameters().some(p => isRebootRequired(p.id)) && (
                <p className="text-sm text-amber-400 mt-1.5 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  {t('mavlink-config:mavlinkConfigView.writeRebootWarning')}
                </p>
              )}
            </div>

            <div className="flex-1 overflow-auto px-6 py-4">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-content-secondary uppercase">
                    <th className="pb-2">{t('common:parameter')}</th>
                    <th className="pb-2 text-right">{t('mavlink-config:mavlinkConfigView.original')}</th>
                    <th className="pb-2 text-center px-2">→</th>
                    <th className="pb-2">{t('common:new')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-subtle">
                  {modifiedParameters().map(param => (
                    <tr key={param.id}>
                      <td className="py-2 font-mono text-content">
                        {param.id}
                        {isRebootRequired(param.id) && (
                          <span className="ml-2 px-1.5 py-0.5 text-[10px] bg-amber-500/20 text-amber-400 rounded">
                            {t('common:reboot')}
                          </span>
                        )}
                      </td>
                      <td className="py-2 text-right font-mono text-content-secondary">{formatParamValue(param.originalValue ?? param.value)}</td>
                      <td className="py-2 text-center text-content-tertiary">→</td>
                      <td className="py-2 font-mono text-amber-400">{formatParamValue(param.value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="px-6 py-4 border-t border-subtle flex items-center gap-3">
              <VaultAutoSyncToggle />
              <div className="flex-1" />
              <button
                onClick={() => setShowWriteConfirm(false)}
                className="px-4 py-2 text-sm text-content-secondary hover:text-content transition-colors"
              >
                {t('common:cancel')}
              </button>
              <button
                onClick={handleWriteToFlashConfirm}
                className="px-4 py-2 bg-green-500/20 hover:bg-green-500/30 text-green-400 rounded-lg text-sm font-medium transition-colors"
              >
                {t('mavlink-config:mavlinkConfigView.writeToFlash')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Parameter History Modal */}
      {showHistory && (
        <ParamHistoryModal
          boardUid={connectionState.boardUid || `mavlink-${connectionState.systemId ?? 0}`}
          boardName={connectionState.vehicleType || 'Unknown'}
          onClose={() => setShowHistory(false)}
          showToast={showToast}
        />
      )}

      {/* Toast notification */}
      {toast && (
        <div className={`fixed bottom-4 right-4 px-4 py-3 rounded-lg shadow-lg flex items-center gap-2 z-50 ${
          toast.type === 'success' ? 'bg-green-500/20 border-green-500/30 text-green-400' :
          toast.type === 'error' ? 'bg-red-500/20 border-red-500/30 text-red-400' :
          'bg-blue-500/20 border-blue-500/30 text-blue-400'
        }`}>
          {toast.type === 'success' && <CheckCircle className="w-5 h-5" />}
          {toast.type === 'error' && <XCircle className="w-5 h-5" />}
          <span className="text-sm">{toast.message}</span>
        </div>
      )}
    </div>
  );
};

export default MavlinkConfigView;
