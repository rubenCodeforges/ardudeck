import { useTelemetryStore } from '../../stores/telemetry-store';
import { useConnectionStore } from '../../stores/connection-store';
import { useActiveVehicleStore } from '../../stores/active-vehicle-store';
import { useSettingsStore } from '../../stores/settings-store';
import { useGuideStore, type MapGuide } from '../../stores/guide-store';

/** The Remote Deck page only shows the desktop's markers; it never makes its own. */
export function isRemoteDeck(): boolean {
  return !!(window as unknown as { electronAPI?: { isRemoteDeck?: boolean } }).electronAPI?.isRemoteDeck;
}

/** The vehicle a marker is dropped from: its profile name and system id, as far as they are known. */
export function currentVehicleLabel(): string | undefined {
  const active = useActiveVehicleStore.getState();
  const known = active.activeVehicleKey ? active.knownVehicles[active.activeVehicleKey] : undefined;
  const sysid = known?.sysid ?? useConnectionStore.getState().connectionState.systemId;
  const profile = useSettingsStore.getState().getActiveVehicle()?.name;
  const sys = typeof sysid === 'number' && sysid > 0 ? `SYS ${sysid}` : undefined;
  if (profile && sys) return `${profile} (${sys})`;
  return profile ?? sys;
}

/** Where the vehicle is now: the fused position when it has one, else the GPS fix. Null without a usable fix. */
export function vehicleFix(): { lat: number; lng: number; altRelM?: number; altAmslM?: number } | null {
  const { position, gps } = useTelemetryStore.getState();
  const ok = (lat: number, lon: number) => Number.isFinite(lat) && Number.isFinite(lon) && (lat !== 0 || lon !== 0);
  if (ok(position.lat, position.lon)) {
    return { lat: position.lat, lng: position.lon, altRelM: position.relativeAlt, altAmslM: position.alt };
  }
  if (gps.fixType >= 2 && ok(gps.lat, gps.lon)) return { lat: gps.lat, lng: gps.lon, altAmslM: gps.alt };
  return null;
}

export function dropMarkerAtVehicle(): MapGuide | null {
  const fix = vehicleFix();
  if (!fix) return null;
  const vehicle = currentVehicleLabel();
  return useGuideStore.getState().addMarker({ ...fix, ...(vehicle ? { vehicle } : {}) });
}

export function dropMarkerAt(lat: number, lng: number): MapGuide {
  return useGuideStore.getState().addMarker({ lat, lng });
}
