// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { StrictMode, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { i18n } from '../../../shared/i18n/index.js';
import { SENSOR_BITS } from '../../../shared/telemetry-types';
import { useTelemetryStore } from '../../stores/telemetry-store';
import { useConnectionStore } from '../../stores/connection-store';
import { useActiveVehicleStore } from '../../stores/active-vehicle-store';
import { useFleetTelemetryStore } from '../../stores/fleet-telemetry-store';
import { useParameterStore } from '../../stores/parameter-store';
import { selectActiveVehicle, deselectActiveVehicle } from '../../hooks/useFleet';
import { useActiveVehicleSync } from '../../hooks/useActiveVehicleSync';
import { subscribeSensorHealthSources } from '../../lib/sensor-health-session';
import SensorsTab from './SensorsTab';

const ALL_SIX_MASK =
  SENSOR_BITS.GYRO |
  SENSOR_BITS.ACCEL |
  SENSOR_BITS.MAG |
  SENSOR_BITS.BARO |
  SENSOR_BITS.GPS |
  SENSOR_BITS.BATTERY;

const LEGACY_WRONG_BATTERY_BIT = 0x80; // MAV_SYS_STATUS_SENSOR_VISION_POSITION (128)

function readSensorCards(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLElement>('[data-sensor-status]')).map((el) => ({
    status: el.dataset.sensorStatus,
    ariaLabel: el.getAttribute('aria-label'),
    title: el.getAttribute('title'),
    className: el.className,
    text: el.textContent ?? '',
  }));
}

function cardByName(container: HTMLElement, name: string) {
  const card = readSensorCards(container).find((c) => c.ariaLabel?.startsWith(`${name}:`));
  if (!card) {
    throw new Error(`Sensor card "${name}" not found. Seen: ${readSensorCards(container).map((c) => c.ariaLabel).join(', ')}`);
  }
  return card;
}

describe('SensorsTab sensor health diagnostics', () => {
  let root: Root;
  let stopTracking: () => void;
  let container: HTMLDivElement;

  function renderTab() {
    act(() => root.render(<StrictMode><SensorsTab /></StrictMode>));
  }

  beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    await i18n.changeLanguage('en');
    useTelemetryStore.getState().reset();
    useFleetTelemetryStore.getState().clear();
    useActiveVehicleStore.getState().clearAll();
    useParameterStore.getState().reset();
    useConnectionStore.setState({
      connectionState: {
        isConnected: true,
        protocol: 'mavlink',
        packetsReceived: 0,
        packetsSent: 0,
      },
    });
    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      setActiveVehicle: vi.fn(),
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    stopTracking = subscribeSensorHealthSources(() => null);
  });

  afterEach(async () => {
    act(() => root.unmount());
    stopTracking();
    container.remove();
    await i18n.changeLanguage('en');
  });

  it('shows no-data for all six sensors when SYS_STATUS is null, even if other telemetry arrived', () => {
    renderTab();

    const initialCards = readSensorCards(container);
    expect(initialCards).toHaveLength(6);
    for (const card of initialCards) {
      expect(card.status).toBe('no-data');
      expect(card.ariaLabel).toContain(': No data');
      expect(card.className).not.toContain('emerald');
    }

    // Attitude, GPS, and battery messages alone must not synthesize healthy sensor status.
    act(() => {
      useTelemetryStore.getState().updateBatch({
        attitude: { roll: 1, pitch: -2, yaw: 45, rollSpeed: 0, pitchSpeed: 0, yawSpeed: 0 },
        gps: { fixType: 3, satellites: 12, hdop: 0.9, vdop: 1.1, lat: 50.45, lon: 30.52, alt: 120 },
        battery: { voltage: 12.4, current: 2.1, remaining: 85 },
      });
    });

    for (const card of readSensorCards(container)) {
      expect(card.status).toBe('no-data');
      expect(card.className).not.toContain('emerald');
    }
  });

  it('opens offline with no data even if the flat telemetry store still holds a healthy reading', () => {
    useConnectionStore.setState((s) => ({ connectionState: { ...s.connectionState, isConnected: false } }));
    useTelemetryStore.getState().updateBatch({
      sensorHealth: { present: ALL_SIX_MASK, enabled: ALL_SIX_MASK, health: ALL_SIX_MASK },
    });
    renderTab();
    expect(readSensorCards(container).map((card) => card.status)).toEqual(Array(6).fill('no-data'));
  });

  it('continues to display a secondary controller’s fault during a primary reconnect', () => {
    const secondary = {
      ...useConnectionStore.getState().connectionState,
      focus: { vehicleKey: 't2:1.1', viaFleet: true, primaryLink: false },
    };
    useActiveVehicleStore.getState().setActive('t2', 't2:1.1');
    useConnectionStore.getState().setConnectionState(secondary);
    useTelemetryStore.getState().updateBatch({ sensorHealth: { present: 1, enabled: 1, health: 0 } });
    renderTab();
    act(() => useConnectionStore.getState().setConnectionState({ ...secondary, isReconnecting: true }));
    expect(cardByName(container, 'Gyro').status).toBe('unhealthy');
  });

  it('marks gyro, accel, compass, and baro unhealthy and GPS/battery not-present when present=15, enabled=15, health=0', () => {
    renderTab();

    act(() => {
      useTelemetryStore.getState().updateBatch({
        sensorHealth: { present: 15, enabled: 15, health: 0 },
      });
    });

    for (const name of ['Gyro', 'Accel', 'Compass', 'Baro']) {
      const card = cardByName(container, name);
      expect(card.status).toBe('unhealthy');
      expect(card.ariaLabel).toBe(`${name}: Unhealthy`);
      expect(card.className).toContain('red');
      expect(card.className).not.toContain('emerald');
    }

    for (const name of ['GPS', 'Battery']) {
      const card = cardByName(container, name);
      expect(card.status).toBe('not-present');
      expect(card.ariaLabel).toBe(`${name}: Not present`);
      expect(card.className).not.toContain('emerald');
    }
  });

  it('uses MAV_SYS_STATUS_SENSOR_BATTERY (0x2000000) instead of bit 128 and renders all five states', () => {
    renderTab();

    // Legacy wrong bit (128 = VISION_POSITION) must NOT mark Battery present or healthy.
    act(() => {
      useTelemetryStore.getState().updateBatch({
        sensorHealth: {
          present: LEGACY_WRONG_BATTERY_BIT,
          enabled: LEGACY_WRONG_BATTERY_BIT,
          health: LEGACY_WRONG_BATTERY_BIT,
        },
      });
    });
    expect(cardByName(container, 'Battery').status).toBe('not-present');

    // Present + enabled + healthy for Gyro/GPS/Battery, unhealthy Accel, disabled Compass, absent Baro.
    act(() => {
      useTelemetryStore.getState().updateBatch({
        sensorHealth: {
          present: SENSOR_BITS.GYRO | SENSOR_BITS.ACCEL | SENSOR_BITS.MAG | SENSOR_BITS.GPS | SENSOR_BITS.BATTERY,
          enabled: SENSOR_BITS.GYRO | SENSOR_BITS.ACCEL | SENSOR_BITS.GPS | SENSOR_BITS.BATTERY,
          health: SENSOR_BITS.GYRO | SENSOR_BITS.MAG | SENSOR_BITS.GPS | SENSOR_BITS.BATTERY,
        },
      });
    });

    expect(cardByName(container, 'Gyro').status).toBe('healthy');
    expect(cardByName(container, 'Accel').status).toBe('unhealthy');
    expect(cardByName(container, 'Compass').status).toBe('disabled');
    expect(cardByName(container, 'Baro').status).toBe('not-present');
    expect(cardByName(container, 'GPS').status).toBe('healthy');
    expect(cardByName(container, 'Battery').status).toBe('healthy');
    expect(cardByName(container, 'Battery').ariaLabel).toBe('Battery: Healthy');

    // Battery present + enabled + unhealthy
    act(() => {
      useTelemetryStore.getState().updateBatch({
        sensorHealth: {
          present: SENSOR_BITS.BATTERY,
          enabled: SENSOR_BITS.BATTERY,
          health: 0,
        },
      });
    });
    expect(cardByName(container, 'Battery').status).toBe('unhealthy');

    // Battery present + disabled
    act(() => {
      useTelemetryStore.getState().updateBatch({
        sensorHealth: {
          present: SENSOR_BITS.BATTERY,
          enabled: 0,
          health: 0,
        },
      });
    });
    expect(cardByName(container, 'Battery').status).toBe('disabled');
  });

  it('renders localized accessible labels in Ukrainian for all five states', async () => {
    await i18n.changeLanguage('uk');

    renderTab();

    expect(cardByName(container, 'Гіроскоп').ariaLabel).toBe('Гіроскоп: Немає даних');

    act(() => {
      useTelemetryStore.getState().updateBatch({
        sensorHealth: {
          present: SENSOR_BITS.GYRO | SENSOR_BITS.ACCEL | SENSOR_BITS.MAG | SENSOR_BITS.BATTERY,
          enabled: SENSOR_BITS.GYRO | SENSOR_BITS.ACCEL | SENSOR_BITS.BATTERY,
          health: SENSOR_BITS.GYRO | SENSOR_BITS.BATTERY,
        },
      });
    });

    expect(cardByName(container, 'Гіроскоп').ariaLabel).toBe('Гіроскоп: Справний');
    expect(cardByName(container, 'Акселерометр').ariaLabel).toBe('Акселерометр: Несправний');
    expect(cardByName(container, 'Компас').ariaLabel).toBe('Компас: Вимкнено');
    expect(cardByName(container, 'Баро').ariaLabel).toBe('Баро: Відсутній');
    expect(cardByName(container, i18n.t('common:battery')).ariaLabel).toBe(
      `${i18n.t('common:battery')}: Справний`,
    );
  });

  it('clears stale healthy status on connection reset, disconnect/reconnect, and board swap without flicker on metadata arrival', () => {
    useConnectionStore.setState({
      connectionState: {
        isConnected: true,
        protocol: 'mavlink',
        systemId: 1,
        vehicleType: 'Rover',
        fcVariant: 'ArduPilot',
        packetsReceived: 10,
        packetsSent: 1,
      },
    });
    useTelemetryStore.getState().updateBatch({
      sensorHealth: { present: ALL_SIX_MASK, enabled: ALL_SIX_MASK, health: ALL_SIX_MASK },
    });

    renderTab();

    expect(readSensorCards(container).every((c) => c.status === 'healthy')).toBe(true);

    // Progressive AUTOPILOT_VERSION boardUid on the same live link must keep healthy state.
    act(() => {
      useConnectionStore.setState((s) => ({
        connectionState: { ...s.connectionState, boardUid: 'rover-a' },
      }));
    });
    expect(readSensorCards(container).every((c) => c.status === 'healthy')).toBe(true);

    // Link drop (e.g. auto-reconnect gap where store was not reset yet) must drop to no-data.
    act(() => {
      useConnectionStore.setState((s) => ({
        connectionState: { ...s.connectionState, isConnected: false, isReconnecting: true },
      }));
    });
    expect(readSensorCards(container).every((c) => c.status === 'no-data')).toBe(true);

    // Reconnecting before a fresh SYS_STATUS arrives must NOT resurrect stale healthy flags.
    act(() => {
      useConnectionStore.setState({
        connectionState: {
          isConnected: true,
          isReconnecting: false,
          protocol: 'mavlink',
          systemId: 1,
          vehicleType: 'Rover',
          fcVariant: 'ArduPilot',
          packetsReceived: 1,
          packetsSent: 0,
        },
      });
    });
    expect(readSensorCards(container).every((c) => c.status === 'no-data')).toBe(true);

    // Fresh SYS_STATUS from the new controller replaces the stale snapshot.
    act(() => {
      useTelemetryStore.getState().updateBatch({
        sensorHealth: { present: 15, enabled: 15, health: 0 },
      });
    });
    expect(cardByName(container, 'Gyro').status).toBe('unhealthy');
    expect(cardByName(container, 'Battery').status).toBe('not-present');

    // Planned reboot (isReconnecting=true while isConnected stays true) must also clear stale health.
    act(() => {
      useTelemetryStore.getState().updateBatch({
        sensorHealth: { present: ALL_SIX_MASK, enabled: ALL_SIX_MASK, health: ALL_SIX_MASK },
      });
    });
    expect(readSensorCards(container).every((c) => c.status === 'healthy')).toBe(true);

    act(() => {
      useConnectionStore.setState((s) => ({
        connectionState: { ...s.connectionState, isConnected: true, isReconnecting: true },
      }));
    });
    expect(readSensorCards(container).every((c) => c.status === 'no-data')).toBe(true);

    act(() => {
      useConnectionStore.setState((s) => ({
        connectionState: { ...s.connectionState, isConnected: true, isReconnecting: false },
      }));
    });
    expect(readSensorCards(container).every((c) => c.status === 'no-data')).toBe(true);

    // Explicit store reset (manual disconnect) also drops every indicator back to no-data.
    act(() => {
      useTelemetryStore.getState().reset();
    });
    expect(readSensorCards(container).every((c) => c.status === 'no-data')).toBe(true);

    // Board swap (boardUid changes or disappears on a new controller) must also drop stale health.
    act(() => {
      useConnectionStore.setState({
        connectionState: {
          isConnected: true,
          protocol: 'mavlink',
          systemId: 1,
          boardUid: 'rover-a',
          packetsReceived: 2,
          packetsSent: 0,
        },
      });
      useTelemetryStore.getState().updateBatch({
        sensorHealth: { present: ALL_SIX_MASK, enabled: ALL_SIX_MASK, health: ALL_SIX_MASK },
      });
    });
    expect(readSensorCards(container).every((c) => c.status === 'healthy')).toBe(true);

    act(() => {
      useConnectionStore.setState({
        connectionState: {
          isConnected: true,
          protocol: 'mavlink',
          systemId: 2,
          boardUid: undefined,
          packetsReceived: 3,
          packetsSent: 0,
        },
      });
    });
    expect(readSensorCards(container).every((c) => c.status === 'no-data')).toBe(true);
  });

  it('drops stale sensorHealth when switching selected vehicle or losing the active vehicle', () => {
    vi.useFakeTimers();
    try {
      let emitVehicleLost: ((vehicleKey: string) => void) | null = null;
      (window as unknown as { electronAPI: unknown }).electronAPI = {
        setActiveVehicle: vi.fn(),
        listVehicles: vi.fn(async () => []),
        onVehicleDiscovered: vi.fn(() => () => {}),
        onVehicleLost: vi.fn((cb: (key: string) => void) => {
          emitVehicleLost = cb;
          return () => {
            emitVehicleLost = null;
          };
        }),
        onOrchestrationStatus: vi.fn(() => () => {}),
        onActiveVehicleChanged: vi.fn(() => () => {}),
      };

      const sharedHealthy = { present: ALL_SIX_MASK, enabled: ALL_SIX_MASK, health: ALL_SIX_MASK };
      const fleet = useFleetTelemetryStore.getState();
      fleet.applyBatch('t1:1.1', { sensorHealth: sharedHealthy });
      fleet.applyBatch('t2:2.1', {
        battery: { voltage: 11.8, current: 0.5, remaining: 60 },
      });
      fleet.applyBatch('t3:3.1', {
        sensorHealth: {
          present: SENSOR_BITS.GYRO | SENSOR_BITS.BATTERY,
          enabled: SENSOR_BITS.GYRO | SENSOR_BITS.BATTERY,
          health: SENSOR_BITS.GYRO,
        },
      });
      fleet.applyBatch('t4:4.1', { sensorHealth: sharedHealthy });
      vi.advanceTimersByTime(200);

      useActiveVehicleStore.getState().setActive('t1', 't1:1.1');
      useTelemetryStore.getState().updateBatch({ sensorHealth: sharedHealthy });

      function Harness() {
        useActiveVehicleSync();
        return <SensorsTab />;
      }

      act(() => {
        root.render(
          <StrictMode>
            <Harness />
          </StrictMode>,
        );
      });

      expect(readSensorCards(container).every((c) => c.status === 'healthy')).toBe(true);

      // Switching directly to another healthy vehicle (even sharing an equal payload) shows its own health.
      act(() => {
        selectActiveVehicle('t4:4.1', 't4');
      });
      expect(readSensorCards(container).every((c) => c.status === 'healthy')).toBe(true);

      // Switching to a vehicle with no SYS_STATUS yet must show no-data (not t4's healthy status).
      act(() => {
        selectActiveVehicle('t2:2.1', 't2');
      });
      expect(readSensorCards(container).every((c) => c.status === 'no-data')).toBe(true);

      // Switching to a vehicle that reported its own SYS_STATUS renders that vehicle's status.
      act(() => {
        selectActiveVehicle('t3:3.1', 't3');
      });
      expect(cardByName(container, 'Gyro').status).toBe('healthy');
      expect(cardByName(container, 'Battery').status).toBe('unhealthy');
      expect(cardByName(container, 'GPS').status).toBe('not-present');

      // Losing the active vehicle via IPC wipes sensorHealth so stale data cannot linger,
      // while leaving flight state intact for auto-reconnect gaps.
      act(() => {
        useTelemetryStore.getState().updateFlight({ mode: 'AUTO', modeNum: 10, armed: true, isFlying: false });
      });
      act(() => {
        emitVehicleLost?.('t3:3.1');
      });
      expect(useTelemetryStore.getState().sensorHealth).toBeNull();
      expect(useTelemetryStore.getState().flight.armed).toBe(true);
      expect(readSensorCards(container).every((c) => c.status === 'no-data')).toBe(true);

      // Reselecting t1 and switching activeVehicleKey directly (without store reset) still drops stale health.
      act(() => {
        selectActiveVehicle('t1:1.1', 't1');
      });
      expect(cardByName(container, 'Battery').status).toBe('healthy');
      act(() => {
        useActiveVehicleStore.getState().setActive('t5', 't5:5.1');
      });
      expect(readSensorCards(container).every((c) => c.status === 'no-data')).toBe(true);

      // Deselecting active vehicle also clears to no-data.
      act(() => {
        selectActiveVehicle('t1:1.1', 't1');
      });
      expect(cardByName(container, 'Battery').status).toBe('healthy');
      act(() => {
        deselectActiveVehicle();
      });
      expect(readSensorCards(container).every((c) => c.status === 'no-data')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
