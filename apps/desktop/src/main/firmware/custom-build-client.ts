/**
 * ArduPilot Custom Firmware Builder Client (custom.ardupilot.org)
 * Runs in the Electron main process using native fetch + Node zlib/fs.
 * Extracts .apj (and optional _with_bl.hex) from the server's .tar.gz archive
 * without spawning external tar binaries so it works on macOS, Windows, and Linux.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as zlib from 'zlib';
import { t } from '../../shared/i18n/index.js';
import {
  CUSTOM_BUILD_BASE_URL,
  type CustomBuildArtifactResult,
  type CustomBuildBoard,
  type CustomBuildFeature,
  type CustomBuildFlashUsage,
  type CustomBuildLogsResult,
  type CustomBuildState,
  type CustomBuildStatus,
  type CustomBuildSubmitRequest,
  type CustomBuildSubmitResult,
  type CustomBuildVersion,
  type CustomBuildVersionType,
} from '../../shared/custom-build-types.js';

const API_BASE = `${CUSTOM_BUILD_BASE_URL}/api/v1`;
const USER_AGENT = 'ArduDeck-Desktop';
const REQUEST_TIMEOUT_MS = 20000;
const ARTIFACT_TIMEOUT_MS = 90000;

const CUSTOM_BUILD_CACHE_DIR = path.join(os.tmpdir(), 'ardudeck-firmware', 'custom-builds');

interface RawVersionOut {
  id: string;
  name: string;
  type: string;
  remote?: { name?: string; url?: string };
  commit_ref?: string;
  vehicle_id?: string;
}

interface RawBoardOut {
  id: string;
  name: string;
  vehicle_id?: string;
  version_id?: string;
}

interface RawFeatureOut {
  id: string;
  name: string;
  category?: { id?: string; name?: string; description?: string | null };
  description?: string | null;
  default?: { enabled?: boolean; source?: string };
  dependencies?: string[];
}

interface RawBuildOut {
  build_id: string;
  vehicle?: { id?: string; name?: string };
  board?: { id?: string; name?: string };
  version?: { id?: string; name?: string };
  selected_features?: string[];
  progress?: { percent?: number; state?: string };
  time_created?: number;
  artifact_available?: boolean;
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json, text/plain, */*',
        ...(init.headers || {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function readErrorMessage(res: Response): Promise<string> {
  try {
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = (await res.json()) as { detail?: unknown; message?: string };
      if (typeof data.detail === 'string') return data.detail;
      if (Array.isArray(data.detail)) {
        return data.detail
          .map((item) => (typeof item === 'object' && item && 'msg' in item ? String((item as { msg: unknown }).msg) : String(item)))
          .join('; ');
      }
      if (typeof data.message === 'string') return data.message;
    }
    const text = (await res.text()).trim();
    if (text) return text.slice(0, 300);
  } catch {
    // Fallback to HTTP status text below
  }
  return `HTTP ${res.status} ${res.statusText}`;
}

function compareSemverDesc(a: string, b: string): number {
  const parse = (v: string) => {
    const m = v.match(/(\d+)\.(\d+)(?:\.(\d+))?/);
    if (!m) return null;
    return [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
  };
  const pa = parse(a);
  const pb = parse(b);
  if (pa && pb) {
    for (let i = 0; i < 3; i++) {
      if (pa[i] !== pb[i]) return pb[i]! - pa[i]!;
    }
    return b.localeCompare(a);
  }
  if (pa) return -1;
  if (pb) return 1;
  return a.localeCompare(b);
}

const VERSION_TYPE_RANK: Record<string, number> = {
  stable: 0,
  beta: 1,
  latest: 2,
  tag: 3,
  custom: 4,
};

/**
 * Fetch available ArduPilot versions/branches for a vehicle on custom.ardupilot.org.
 */
export async function fetchCustomBuildVersions(
  vehicleId: string
): Promise<{ success: boolean; versions?: CustomBuildVersion[]; error?: string }> {
  try {
    const res = await fetchWithTimeout(`${API_BASE}/vehicles/${encodeURIComponent(vehicleId)}/versions`);
    if (!res.ok) {
      return { success: false, error: await readErrorMessage(res) };
    }
    const raw = (await res.json()) as RawVersionOut[];
    const versions: CustomBuildVersion[] = raw.map((v) => ({
      id: v.id,
      name: v.name,
      type: (v.type as CustomBuildVersionType) || 'tag',
      remoteName: v.remote?.name || 'ardupilot',
      remoteUrl: v.remote?.url || '',
      commitRef: v.commit_ref || '',
      vehicleId: v.vehicle_id || vehicleId,
    }));

    versions.sort((a, b) => {
      const officialA = a.remoteName.toLowerCase() === 'ardupilot' ? 0 : 1;
      const officialB = b.remoteName.toLowerCase() === 'ardupilot' ? 0 : 1;
      if (officialA !== officialB) return officialA - officialB;

      const rankA = VERSION_TYPE_RANK[a.type] ?? 5;
      const rankB = VERSION_TYPE_RANK[b.type] ?? 5;
      if (rankA !== rankB) return rankA - rankB;

      return compareSemverDesc(a.name, b.name);
    });

    return { success: true, versions };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Fetch available boards for a vehicle + version on custom.ardupilot.org.
 */
export async function fetchCustomBuildBoards(
  vehicleId: string,
  versionId: string
): Promise<{ success: boolean; boards?: CustomBuildBoard[]; error?: string }> {
  try {
    const res = await fetchWithTimeout(
      `${API_BASE}/vehicles/${encodeURIComponent(vehicleId)}/versions/${encodeURIComponent(versionId)}/boards`
    );
    if (!res.ok) {
      return { success: false, error: await readErrorMessage(res) };
    }
    const raw = (await res.json()) as RawBoardOut[];
    const boards: CustomBuildBoard[] = raw
      .map((b) => ({
        id: b.id,
        name: b.name || b.id,
        vehicleId: b.vehicle_id || vehicleId,
        versionId: b.version_id || versionId,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    return { success: true, boards };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Fetch available configurable features (with board defaults and dependencies).
 */
export async function fetchCustomBuildFeatures(
  vehicleId: string,
  versionId: string,
  boardId: string
): Promise<{ success: boolean; features?: CustomBuildFeature[]; error?: string }> {
  try {
    const res = await fetchWithTimeout(
      `${API_BASE}/vehicles/${encodeURIComponent(vehicleId)}/versions/${encodeURIComponent(versionId)}/boards/${encodeURIComponent(boardId)}/features`
    );
    if (!res.ok) {
      return { success: false, error: await readErrorMessage(res) };
    }
    const raw = (await res.json()) as RawFeatureOut[];
    const features: CustomBuildFeature[] = raw.map((f) => ({
      id: f.id,
      name: f.name || f.id,
      categoryId: f.category?.id || f.category?.name || 'other',
      categoryName: f.category?.name || 'Other',
      categoryDescription: f.category?.description ?? null,
      description: f.description ?? null,
      defaultEnabled: Boolean(f.default?.enabled),
      defaultSource: f.default?.source || 'build-options-py',
      dependencies: Array.isArray(f.dependencies) ? f.dependencies : [],
    }));

    return { success: true, features };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Submit a new firmware build job to custom.ardupilot.org.
 */
export async function submitCustomBuild(req: CustomBuildSubmitRequest): Promise<CustomBuildSubmitResult> {
  try {
    const res = await fetchWithTimeout(`${API_BASE}/builds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vehicle_id: req.vehicleId,
        board_id: req.boardId,
        version_id: req.versionId,
        selected_features: req.selectedFeatures,
      }),
    });

    if (res.status === 429) {
      return {
        success: false,
        rateLimited: true,
        error: await readErrorMessage(res),
      };
    }

    if (!res.ok) {
      return { success: false, error: await readErrorMessage(res) };
    }

    const data = (await res.json()) as { build_id?: string; url?: string };
    if (!data.build_id) {
      return { success: false, error: t('firmware:customBuild.errEmptyBuildId') };
    }

    return {
      success: true,
      buildId: data.build_id,
      statusUrl: data.url,
      webUrl: `${CUSTOM_BUILD_BASE_URL}/?build_id=${encodeURIComponent(data.build_id)}`,
    };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Poll the current status and progress of a custom build job.
 */
export async function getCustomBuildStatus(
  buildId: string
): Promise<{ success: boolean; status?: CustomBuildStatus; error?: string }> {
  try {
    const res = await fetchWithTimeout(`${API_BASE}/builds/${encodeURIComponent(buildId)}`);
    if (!res.ok) {
      return { success: false, error: await readErrorMessage(res) };
    }
    const raw = (await res.json()) as RawBuildOut;
    const status: CustomBuildStatus = {
      buildId: raw.build_id || buildId,
      state: ((raw.progress?.state || 'PENDING').toUpperCase() as CustomBuildState),
      percent: typeof raw.progress?.percent === 'number' ? raw.progress.percent : 0,
      artifactAvailable: Boolean(raw.artifact_available),
      vehicleId: raw.vehicle?.id || '',
      vehicleName: raw.vehicle?.name || raw.vehicle?.id || '',
      boardId: raw.board?.id || '',
      boardName: raw.board?.name || raw.board?.id || '',
      versionId: raw.version?.id || '',
      versionName: raw.version?.name || '',
      timeCreated: typeof raw.time_created === 'number' ? raw.time_created : Date.now() / 1000,
      selectedFeatures: Array.isArray(raw.selected_features) ? raw.selected_features : [],
    };
    return { success: true, status };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Parse ArduPilot Waf BUILD SUMMARY table from compiler logs for exact flash used/free bytes.
 * Example line:
 *   bin/arducopter    901016      3248    82968                904264           78764  Not Applicable
 */
export function parseFlashUsageFromLog(logText: string): CustomBuildFlashUsage | null {
  const lines = logText.split(/\r?\n/);
  for (const line of lines) {
    const match = line.match(/^\s*bin\/\S+\s+\d+\s+\d+\s+\d+\s+(\d+)\s+(\d+)/);
    if (match) {
      const usedBytes = Number(match[1]);
      const freeBytes = Number(match[2]);
      if (Number.isFinite(usedBytes) && Number.isFinite(freeBytes) && usedBytes > 0) {
        const totalBytes = usedBytes + freeBytes;
        return {
          usedBytes,
          freeBytes,
          totalBytes,
          usedPercent: totalBytes > 0 ? Math.min(100, Math.round((usedBytes / totalBytes) * 1000) / 10) : 100,
        };
      }
    }
  }
  return null;
}

/**
 * Fetch build logs for a custom build job (optional tail line count).
 */
export async function getCustomBuildLogs(buildId: string, tail?: number): Promise<CustomBuildLogsResult> {
  try {
    const query = tail && tail > 0 ? `?tail=${Math.floor(tail)}` : '';
    const res = await fetchWithTimeout(`${API_BASE}/builds/${encodeURIComponent(buildId)}/logs${query}`);
    if (res.status === 404) {
      return { success: true, logs: '', notReady: true };
    }
    if (!res.ok) {
      return { success: false, error: await readErrorMessage(res) };
    }
    const logs = await res.text();
    return {
      success: true,
      logs,
      flashUsage: parseFlashUsageFromLog(logs),
    };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

interface TarEntry {
  name: string;
  data: Buffer;
}

/**
 * Minimal pure-JS ustar tar reader (handles regular files + GNU LongLink filenames).
 */
function extractTarEntries(tarBuffer: Buffer): TarEntry[] {
  const entries: TarEntry[] = [];
  let offset = 0;
  let nextLongName: string | null = null;

  while (offset + 512 <= tarBuffer.length) {
    const header = tarBuffer.subarray(offset, offset + 512);
    // Two consecutive zero blocks mark end of archive
    let allZero = true;
    for (let i = 0; i < 512; i++) {
      if (header[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const rawName = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const prefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
    const sizeStr = header.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim();
    const size = parseInt(sizeStr, 8) || 0;
    const typeFlag = header[156];

    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    if (dataEnd > tarBuffer.length) break;

    const data = tarBuffer.subarray(dataStart, dataEnd);

    if (typeFlag === 76 /* 'L' GNU LongName */) {
      nextLongName = data.toString('utf8').replace(/\0.*$/, '');
    } else if (typeFlag === 0 || typeFlag === 48 /* '0' regular file */) {
      const fullName = nextLongName || (prefix ? `${prefix}/${rawName}` : rawName);
      nextLongName = null;
      entries.push({ name: fullName, data });
    } else {
      nextLongName = null;
    }

    const paddedSize = Math.ceil(size / 512) * 512;
    offset = dataStart + paddedSize;
  }

  return entries;
}

function sanitizeSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'build';
}

/**
 * Download the compiled artifact (.tar.gz or raw .apj) from custom.ardupilot.org
 * and extract the flashable .apj (plus _with_bl.hex if included) to local firmware cache.
 */
export async function downloadCustomBuildArtifact(
  buildId: string,
  boardId: string,
  vehicleId: string
): Promise<CustomBuildArtifactResult> {
  try {
    const safeBuildId = sanitizeSegment(buildId);
    const buildDir = path.join(CUSTOM_BUILD_CACHE_DIR, safeBuildId);
    await fs.promises.mkdir(buildDir, { recursive: true });

    const res = await fetchWithTimeout(
      `${API_BASE}/builds/${encodeURIComponent(buildId)}/artifact`,
      {},
      ARTIFACT_TIMEOUT_MS
    );
    if (!res.ok) {
      return { success: false, error: await readErrorMessage(res) };
    }

    const rawBuffer = Buffer.from(await res.arrayBuffer());
    if (rawBuffer.length === 0) {
      return { success: false, error: t('firmware:customBuild.errEmptyArtifact') };
    }

    let apjPath: string | undefined;
    let hexPath: string | undefined;
    let apjSize = 0;
    let flashUsage: CustomBuildFlashUsage | null = null;

    const isGzip = rawBuffer.length >= 2 && rawBuffer[0] === 0x1f && rawBuffer[1] === 0x8b;

    if (isGzip) {
      const tarBuffer = zlib.gunzipSync(rawBuffer);
      const entries = extractTarEntries(tarBuffer);

      for (const entry of entries) {
        const base = path.basename(entry.name);
        if (!base || base.startsWith('.')) continue;

        if (base.endsWith('.apj')) {
          const outName = `${sanitizeSegment(vehicleId)}_${sanitizeSegment(boardId)}_${safeBuildId}.apj`;
          const outPath = path.join(buildDir, outName);
          await fs.promises.writeFile(outPath, entry.data);
          apjPath = outPath;
          apjSize = entry.data.length;
        } else if (base.endsWith('_with_bl.hex') || (!hexPath && base.endsWith('.hex'))) {
          const outName = `${sanitizeSegment(vehicleId)}_${sanitizeSegment(boardId)}_${safeBuildId}_with_bl.hex`;
          const outPath = path.join(buildDir, outName);
          await fs.promises.writeFile(outPath, entry.data);
          hexPath = outPath;
        } else if (base === 'build.log') {
          flashUsage = parseFlashUsageFromLog(entry.data.toString('utf8'));
        }
      }

      if (!apjPath && !hexPath) {
        // Fallback: if archive only had a .bin
        const binEntry = entries.find((e) => path.basename(e.name).endsWith('.bin'));
        if (binEntry) {
          const outName = `${sanitizeSegment(vehicleId)}_${sanitizeSegment(boardId)}_${safeBuildId}.bin`;
          const outPath = path.join(buildDir, outName);
          await fs.promises.writeFile(outPath, binEntry.data);
          apjPath = outPath;
          apjSize = binEntry.data.length;
        }
      }
    } else {
      // Direct firmware binary/apj response
      const outName = `${sanitizeSegment(vehicleId)}_${sanitizeSegment(boardId)}_${safeBuildId}.apj`;
      const outPath = path.join(buildDir, outName);
      await fs.promises.writeFile(outPath, rawBuffer);
      apjPath = outPath;
      apjSize = rawBuffer.length;
    }

    const primaryPath = apjPath || hexPath;
    if (!primaryPath) {
      return {
        success: false,
        error: t('firmware:customBuild.errNoImageInArchive'),
      };
    }

    return {
      success: true,
      buildId,
      filePath: primaryPath,
      hexFilePath: hexPath,
      fileName: path.basename(primaryPath),
      sizeBytes: apjSize || (await fs.promises.stat(primaryPath)).size,
      flashUsage,
    };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}
