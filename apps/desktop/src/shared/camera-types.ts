import { t } from './i18n/index.js';

/**
 * Camera / video feature — shared contract between the main-process media
 * engine and the renderer camera panel.
 *
 * Design notes:
 *  - Sources are pluggable. Network sources (rtsp/rtp/srt/rubyfpv/webrtc) are
 *    normalized by the main-process media engine (MediaMTX + ffmpeg) and handed
 *    back to the renderer as a WebRTC/WHEP or MSE/WebSocket playback descriptor.
 *  - `uvc` (local capture device) never touches the engine — the renderer plays
 *    it directly with getUserMedia.
 *  - `mavlink` resolves to a concrete url at start time from a discovered
 *    VIDEO_STREAM_INFORMATION (falls back to manual entry if none advertised).
 *  - Everything is keyed by `vehicleKey` so single- and multi-vehicle behave
 *    identically: one vehicle = one owner, N vehicles = N owners.
 */

export type CameraSourceKind =
  | 'rtsp'
  | 'rtp-udp'
  | 'srt'
  | 'rubyfpv'
  | 'wfbng'
  | 'webrtc'
  | 'mavlink'
  | 'uvc';

/** Kinds the main-process media engine must normalize (everything but uvc). */
export const ENGINE_SOURCE_KINDS: CameraSourceKind[] = ['rtsp', 'rtp-udp', 'srt', 'rubyfpv', 'wfbng', 'webrtc', 'mavlink'];

export interface CameraSourceConfig {
  /** Stable uuid. */
  id: string;
  /** Owning vehicle (active-vehicle-store key). */
  vehicleKey: string;
  kind: CameraSourceKind;
  /** User-facing name shown in the picker and tile label. */
  label: string;
  /** Network sources: rtsp:// udp:// srt:// or a WHEP https url for webrtc. */
  url?: string;
  /** UVC sources: MediaDeviceInfo.deviceId. */
  deviceId?: string;
  /** Optics — needed for click-to-point geolocation and the footprint overlay. */
  hfovDeg?: number;
  vfovDeg?: number;
  /** Trade buffering for latency (small jitter buffer, drop-late). */
  lowLatency?: boolean;
  /** Turn the picture for a camera mounted upside down or sideways. Applied here, so it works with any camera. */
  mirror?: boolean;
  flip?: boolean;
  rotateDeg?: 90 | 180 | 270;
  /** Draw guides world-locked over this feed. On unless set to false; the optics below make them fit. */
  arGuides?: boolean;
  /** Fixed camera tilt against the airframe, degrees, negative down. Used without a gimbal. */
  mountPitchDeg?: number;
  /** Boresight trim added to the camera yaw, degrees. */
  arYawTrimDeg?: number;
  /** Glass-to-glass video delay; the overlay pose is held back by this much. */
  videoLatencyMs?: number;
  /**
   * RTSP pull transport for network sources. Unset means 'tcp': on Windows the firewall drops a
   * hub's inbound UDP while a trickle gets through, so 'automatic' never falls back to TCP.
   */
  rtspTransport?: 'automatic' | 'tcp' | 'udp';
  /**
   * rtp-udp sources that carry RTP (payload 96..98) rather than MPEG-TS: ffmpeg then reads the
   * feed through an SDP, the way wfbng does. Gazebo's camera plugin sends H.264 RTP this way.
   */
  rtpCodec?: 'h264' | 'h265';
  /**
   * wfbng sources: codec the ground station forwards (WiFiLink 2 defaults to
   * H.265) and whether to transcode to H.264 for WebRTC playback. Transcode
   * defaults to on for H.265 - Electron's WebRTC cannot decode H.265.
   */
  wfbCodec?: 'h265' | 'h264';
  wfbTranscode?: boolean;
  /** wfbng sources: where the camera answered SSH last time, for its settings sheet. */
  settingsHost?: string;
  /**
   * 'dongle' (default): ArduDeck drives the plugged-in RTL8812AU receiver
   * dongle itself. 'network': a separate ground station forwards the video
   * to the udp url.
   */
  wfbMode?: 'dongle' | 'network';
  /** Provenance, when created from a preset (e.g. 'siyi-a8'). */
  preset?: string;
}

/** wfb-ng dongle receiver state, rendered as plain-language chips in the UI. */
export interface WfbngStatus {
  /** Detected RTL8812AU-family adapter name, or null when not plugged in. */
  dongleName: string | null;
  receiverInstalled: boolean;
  gsKeyImported: boolean;
  running: boolean;
  channel: number;
  bandwidth: 20 | 40;
  /** Live counters while running (parsed from the receiver's stats lines). */
  stats: { wifi: number; wfb: number; rtp: number } | null;
  /** OS-specific driver step the dongle needs (Windows: WinUSB via Zadig), or null. */
  driverNote: string | null;
}

/** A built-in source preset (SIYI, Herelink, RunCam, RubyFPV, …). */
export interface CameraPreset {
  id: string;
  label: string;
  kind: CameraSourceKind;
  /** Default url (editable after the preset is applied). */
  url?: string;
  hfovDeg?: number;
  /** Short operator-facing hint (default IP, gotchas). */
  note?: string;
}

/** How the renderer should consume the normalized stream. */
export type CameraPlayback =
  | { kind: 'webrtc'; whepUrl: string }
  | { kind: 'mse'; wsUrl: string }
  | { kind: 'uvc'; deviceId: string };

export type CameraStreamStatus = 'starting' | 'live' | 'error' | 'stopped';

export interface CameraStreamSession {
  sourceId: string;
  vehicleKey: string;
  playback: CameraPlayback;
  status: CameraStreamStatus;
  error?: string;
  /** Engine-assigned path name (MediaMTX) for teardown / recording. */
  path?: string;
}

/** Where a camera start is, so the panel can say what it is waiting for. */
export type CameraStartPhase = 'connecting' | 'checking-video' | 'converting' | 'opening';

export interface CameraStartResult {
  /** Stopped by the user before it came up; not a failure. */
  cancelled?: boolean;
  ok: boolean;
  session?: CameraStreamSession;
  error?: string;
}

/** Result of a snapshot / record toggle. */
export interface CameraMediaActionResult {
  ok: boolean;
  /** Absolute path of the written file, when applicable. */
  filePath?: string;
  error?: string;
}

/** A recording or snapshot in the gallery. */
export interface CameraMediaItem {
  name: string;
  kind: 'video' | 'photo';
  filePath: string;
  size: number;
  modifiedAt: number;
}

/** Engine availability, surfaced so the UI can guide setup when binaries are absent. */
export interface MediaEngineStatus {
  /** MediaMTX sidecar reachable. */
  hubReady: boolean;
  /** ffmpeg resolvable (bundled or on PATH). */
  ffmpegReady: boolean;
  /** Resolved ffmpeg path or null. */
  ffmpegPath: string | null;
  /** Human-readable reason when not ready. */
  detail?: string;
}

// ---------------------------------------------------------------------------
// MAVLink discovery (RX) — populated by the main process when the vehicle
// advertises these. The renderer store holds them per vehicle; the camera
// source picker offers a one-click "use advertised stream".
// ---------------------------------------------------------------------------

export interface VideoStreamInfoIpc {
  vehicleKey: string;
  streamId: number;
  name: string;
  uri: string;
  /** MAV_VIDEO_STREAM_TYPE: 0=RTSP 1=RTPUDP 2=TCP_MPEG 3=MPEG_TS_H264. */
  type: number;
  framerate: number;
  resolutionH: number;
  resolutionV: number;
  hfovDeg?: number;
}

export interface GimbalAttitudeIpc {
  vehicleKey: string;
  rollDeg: number;
  pitchDeg: number;
  yawDeg: number;
  /** True when yawDeg is a true bearing; false when it is relative to the vehicle nose. */
  yawEarthFrame?: boolean;
}

export interface GimbalInfoIpc {
  vehicleKey: string;
  capFlags: number;
  rollMinDeg: number;
  rollMaxDeg: number;
  pitchMinDeg: number;
  pitchMaxDeg: number;
  yawMinDeg: number;
  yawMaxDeg: number;
}

// ---------------------------------------------------------------------------
// Commands (renderer -> main)
// ---------------------------------------------------------------------------

export type GimbalCommand =
  | { kind: 'pitchyaw'; pitchDeg: number; yawDeg: number; /** treat values as rates deg/s */ rate?: boolean; deviceId?: number; via?: GimbalControlPath }
  | { kind: 'point-roi'; lat: number; lon: number; alt: number; deviceId?: number }
  | { kind: 'roi-none' }
  | { kind: 'retract'; deviceId?: number }
  | { kind: 'center'; deviceId?: number };

/** Which MAVLink command family actuates the mount. */
export type GimbalControlPath = 'manager' | 'mount';

/**
 * Per-vehicle gimbal setup, set by the operator (discovery can't reliably tell
 * an RC-passthrough mount from none, so this is an explicit choice with an
 * 'auto' default that uses the MAVLink gimbal-manager path).
 */
export type GimbalControlMode =
  /** Use the MAVLink gimbal-manager path (ArduPilot 4.1+ MNT*_TYPE = MAVLink). */
  | 'auto'
  /** Force the gimbal-manager path (DO_GIMBAL_MANAGER_PITCHYAW). */
  | 'manager'
  /** Legacy/alt mounts: DO_MOUNT_CONTROL angle targeting. */
  | 'mount'
  /** Mount is driven from the RC transmitter — show attitude, no GCS commands. */
  | 'rc'
  /** No gimbal — hide the controls entirely. */
  | 'off';

export interface GimbalConfig {
  mode: GimbalControlMode;
  /** Gimbal device id / mount instance: 0 = all, 1 = MNT1, 2 = MNT2. */
  deviceId: number;
}

export const DEFAULT_GIMBAL_CONFIG: GimbalConfig = { mode: 'auto', deviceId: 0 };

export type CameraCommand =
  /** continuous: value -1|0|1 ; range: value 0..100 (% of zoom range). */
  | { kind: 'zoom'; mode: 'continuous' | 'range'; value: number }
  | { kind: 'focus'; mode: 'continuous' | 'range'; value: number };

// ---------------------------------------------------------------------------
// OSD overlay layers — each independently toggleable.
// ---------------------------------------------------------------------------

export interface OsdLayers {
  cornerTelemetry: boolean;
  crosshair: boolean;
  northIndicator: boolean;
  frameCenterCoords: boolean;
  /** Conformal horizon — only meaningful on forward-looking cameras. */
  artificialHorizon: boolean;
  /**
   * Full synthetic flight HUD (pitch ladder, bank arc, airspeed/altitude tapes,
   * heading bar, vertical speed, battery/GPS/home). Active vehicle only. When on,
   * it supersedes the simpler horizon/crosshair/telemetry layers.
   */
  hud: boolean;
  /**
   * World-locked 3D mission-waypoint symbology (gate reticles + captions + a
   * "highway in the sky" route line) rendered by a real perspective camera in a
   * transparent overlay over the background, so it sits in the world instead of
   * being a screen projection. Active vehicle only; over Synthetic Vision the
   * overlay camera matches the SVT camera exactly. Independent of the `hud` layer.
   */
  waypoints: boolean;
}

export const DEFAULT_OSD_LAYERS: OsdLayers = {
  cornerTelemetry: true,
  crosshair: true,
  northIndicator: true,
  frameCenterCoords: false,
  artificialHorizon: false,
  hud: false,
  waypoints: true,
};

export type CameraViewMode = 'follow' | 'grid';
/** A vehicle with two or more feeds: one at a time, a small second feed inside the first, two side by side, or up to four in a grid. */
export type CameraFeedLayout = 'single' | 'pip' | 'split' | 'grid';

/**
 * What a view renders:
 *  - 'live'      : the configured camera feed (video / WHEP / UVC).
 *  - 'synthetic' : a Garmin-style synthetic-vision world (3D terrain driven by
 *                  the vehicle's GPS + attitude). Needs no configured feed, so
 *                  it works for any vehicle with a position fix.
 */
export type CameraRenderMode = 'live' | 'synthetic';

/** Hub paths a rendered 3D view publishes to, read back as rtsp://127.0.0.1:8554/<path>. */
export const SIM_STREAM_PATH = 'sim_world';
export const VISION_STREAM_PATH = 'vision';
export const CANVAS_STREAM_PATHS: readonly string[] = [SIM_STREAM_PATH, VISION_STREAM_PATH];

/** Media hub listeners, loopback only. */
export const HUB_HOST = '127.0.0.1';
export const HUB_RTSP_PORT = 8554;
export const HUB_WEBRTC_PORT = 8889;
export const HUB_SRT_PORT = 8890;

export interface StreamReadUrl {
  id: 'rtsp' | 'srt' | 'webrtc';
  label: string;
  url: string;
  hint: string;
}

/** Every protocol the hub re-serves a published path over. */
export function streamReadUrls(path: string): StreamReadUrl[] {
  return [
    { id: 'rtsp', label: 'RTSP', url: `rtsp://${HUB_HOST}:${HUB_RTSP_PORT}/${path}`, hint: 'VLC, ffmpeg, OpenCV, GStreamer' }, // i18n-exempt
    { id: 'srt', label: 'SRT', url: `srt://${HUB_HOST}:${HUB_SRT_PORT}?streamid=read:${path}`, hint: t('shared:cameraTypes.srtHint') },
    { id: 'webrtc', label: 'WebRTC', url: `http://${HUB_HOST}:${HUB_WEBRTC_PORT}/${path}`, hint: t('shared:cameraTypes.webrtcHint') }, // i18n-exempt
  ];
}

/** Result of preparing the hub to accept a canvas WHIP publish. */
export interface CanvasStreamStartResult {
  ok: boolean;
  whipUrl?: string;
  rtspUrl?: string;
  error?: string;
  /** MediaMTX is not installed yet; the UI offers the one-time download. */
  needsInstall?: boolean;
}

export interface CanvasStreamStatus {
  /** The hub has a live publisher on the path. */
  publishing: boolean;
  /** RTSP / WebRTC clients currently reading it. */
  readers: number;
}

export interface StreamPublishStats {
  /** e.g. "VideoToolbox" (hardware) or "libvpx" / "OpenH264" (CPU). */
  encoder: string | null;
  hardware: boolean | null;
  fps: number | null;
  width: number | null;
  height: number | null;
  /** 'cpu' means the encoder cannot keep up; 'none' is healthy. */
  limitedBy: string | null;
}

export type CanvasStreamState = 'idle' | 'starting' | 'live' | 'error';

export interface CanvasStreamSnapshot {
  state: CanvasStreamState;
  rtspUrl: string | null;
  codec: string | null;
  readers: number;
  error: string | null;
  needsInstall: boolean;
  stats: StreamPublishStats | null;
}

export const IDLE_STREAM: CanvasStreamSnapshot = {
  state: 'idle', rtspUrl: null, codec: null, readers: 0, error: null, needsInstall: false, stats: null,
};

/** The hidden window that renders and publishes the Vision stream. */
export const VISION_STREAM_SIZE = { width: 1280, height: 720 } as const;

export interface VisionStreamOpenOptions {
  /** Include HUD and OSD (window capture) instead of the bare terrain canvas. */
  withHud: boolean;
}
