import type { CheckStatus, HealthCheckResult } from '@ardudeck/dataflash-parser';
import { buildFlightTrack } from './flight-track';
import type { LogColumns } from '../../utils/log-columns';
import { t } from '../../../shared/i18n/index.js';
import {
  formatAltitudeFromMeters,
  formatCapacityFromMah,
  formatSpeedFromMetersPerSecond,
  type AltitudeUnit,
  type ElectricCapacityUnit,
  type SpeedUnit,
} from '../../../shared/user-units.js';
import { logFirmware, logFormatLabel } from './log-format';

export interface ShareableLog {
  format?: 'bin' | 'ulog' | string;
  metadata: {
    firmwareString?: string;
    vehicleType?: string;
    firmwareVersion?: string;
  };
  timeRange: { startUs: number; endUs: number };
  messageTypes: string[];
  messages: Record<string, LogColumns>;
}

export interface FlightStats {
  maxAlt: number;
  maxSpd: number;
  totalDist: number;
  totalMah: number;
  positionFound: boolean;
}

export interface ShareCardInput {
  log: ShareableLog;
  logPath: string | null;
  healthResults: HealthCheckResult[];
  flightStats: FlightStats | null;
  includeFileName?: boolean;
  includeFlightPath?: boolean;
  logoUrl?: string;
  altitudeUnit?: AltitudeUnit;
  speedUnit?: SpeedUnit;
  electricCapacityUnit?: ElectricCapacityUnit;
}

export interface RenderedShareCard {
  blob: Blob;
  dataUrl: string;
  fileName: string;
}

const CARD_W = 1200;
const CARD_H = 675;
const DPR = 2;
const VIEWER_URL = 'https://ardudeck.com/log-viewer';
const VIEWER_HOST = 'ardudeck.com/log-viewer';

const STATUS_ORDER: Record<CheckStatus, number> = {
  fail: 0,
  warn: 1,
  info: 2,
  pass: 3,
  skip: 4,
};

const STATUS_COLORS: Record<CheckStatus, { fg: string; bg: string; border: string; label: string }> = {
  fail: { fg: '#FCA5A5', bg: 'rgba(239, 68, 68, 0.16)', border: 'rgba(248, 113, 113, 0.42)', label: 'FAIL' },
  warn: { fg: '#FCD34D', bg: 'rgba(245, 158, 11, 0.16)', border: 'rgba(251, 191, 36, 0.42)', label: 'WARN' },
  info: { fg: '#93C5FD', bg: 'rgba(59, 130, 246, 0.16)', border: 'rgba(96, 165, 250, 0.40)', label: 'INFO' },
  pass: { fg: '#6EE7B7', bg: 'rgba(16, 185, 129, 0.14)', border: 'rgba(52, 211, 153, 0.36)', label: 'PASS' },
  skip: { fg: '#94A3B8', bg: 'rgba(148, 163, 184, 0.12)', border: 'rgba(148, 163, 184, 0.24)', label: 'SKIP' },
};

export function safeShareFileName(logPath: string | null): string {
  const raw = logPath?.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') ?? 'flight-log';
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return `${cleaned || 'flight-log'}-health-report.png`;
}

function formatDistance(meters: number): string {
  return meters > 1000 ? `${(meters / 1000).toFixed(2)} km` : `${meters.toFixed(0)} m`;
}

function getVehicleTitle(log: ShareableLog): string {
  const meta = log.metadata;
  return (
    meta.firmwareString ||
    [meta.vehicleType, meta.firmwareVersion].filter(Boolean).join(' ').trim() ||
    `${logFirmware(log)} Flight Log`
  );
}

function getSortedChecks(healthResults: HealthCheckResult[]): HealthCheckResult[] {
  return healthResults
    .filter((r) => r.status !== 'skip')
    .slice()
    .sort((a, b) => (STATUS_ORDER[a.status] ?? 5) - (STATUS_ORDER[b.status] ?? 5));
}

function getStatusCounts(healthResults: HealthCheckResult[]) {
  let fail = 0;
  let warn = 0;
  let pass = 0;
  for (const r of healthResults) {
    if (r.status === 'fail') fail++;
    else if (r.status === 'warn') warn++;
    else if (r.status === 'pass') pass++;
  }
  return { fail, warn, pass };
}

/** Builds a clean forum/Discord/Discuss summary for copy-paste alongside or instead of the PNG. */
export function buildForumSummary(input: ShareCardInput): string {
  const {
    log,
    logPath,
    healthResults,
    flightStats,
    includeFileName = true,
    altitudeUnit = 'm',
    speedUnit = 'mps',
    electricCapacityUnit = 'mah',
  } = input;
  const formatLabel = logFormatLabel(log);
  const vehicle = getVehicleTitle(log);
  const durationMin = Math.max(0, (log.timeRange.endUs - log.timeRange.startUs) / 1_000_000 / 60);
  const counts = getStatusCounts(healthResults);
  const checks = getSortedChecks(healthResults);
  const fileName = includeFileName ? logPath?.split(/[\\/]/).pop() : undefined;

  const lines: string[] = [];
  lines.push(`**Flight Health Report (${formatLabel})**`);
  const headerParts = [vehicle];
  if (fileName) headerParts.push(fileName);
  if (durationMin > 0) headerParts.push(`${durationMin.toFixed(1)} min`);
  lines.push(headerParts.join(' | '));

  if (flightStats) {
    lines.push(
      `Max Alt: ${formatAltitudeFromMeters(flightStats.maxAlt, altitudeUnit)} | ` +
      `Max Speed: ${formatSpeedFromMetersPerSecond(flightStats.maxSpd, speedUnit)} | ` +
      `Distance: ${formatDistance(flightStats.totalDist)} | ` +
      `Battery: ${formatCapacityFromMah(flightStats.totalMah, electricCapacityUnit)}`,
    );
  }

  const badgeParts: string[] = [];
  if (counts.fail > 0) badgeParts.push(`${counts.fail} failed`);
  if (counts.warn > 0) badgeParts.push(`${counts.warn} warnings`);
  if (counts.pass > 0) badgeParts.push(`${counts.pass} passed`);
  if (badgeParts.length > 0) {
    lines.push(`Checks: ${badgeParts.join(', ')}`);
  }

  if (checks.length > 0) {
    lines.push('');
    for (const check of checks) {
      const tag = STATUS_COLORS[check.status]?.label ?? check.status.toUpperCase();
      lines.push(`- [${tag}] ${check.name}: ${check.summary}`);
    }
  }

  lines.push('');
  lines.push(`Analyzed locally with ArduDeck: ${VIEWER_URL}`);
  return lines.join('\n');
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const ellipsis = '...';
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(text.slice(0, mid) + ellipsis).width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return text.slice(0, Math.max(0, lo)).trimEnd() + ellipsis;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawBadge(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  fg: string,
  bg: string,
  border: string,
  alignRight = false,
): number {
  ctx.font = '700 13px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Inter, sans-serif';
  const tw = ctx.measureText(text).width;
  const padX = 12;
  const w = tw + padX * 2;
  const h = 28;
  const drawX = alignRight ? x - w : x;
  roundRect(ctx, drawX, y, w, h, 8);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.strokeStyle = border;
  ctx.lineWidth = 1.25;
  ctx.stroke();

  ctx.fillStyle = fg;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText(text, drawX + w / 2, y + h / 2 + 0.5);
  ctx.textAlign = 'left';
  return w;
}

function drawFallbackLogo(ctx: CanvasRenderingContext2D, x: number, y: number, size: number): void {
  roundRect(ctx, x, y, size, size, 10);
  ctx.fillStyle = 'rgba(0, 229, 255, 0.14)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(0, 229, 255, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const cx = x + size / 2;
  ctx.fillStyle = '#1BE7C7';
  ctx.beginPath();
  ctx.moveTo(cx, y + size * 0.18);
  ctx.lineTo(x + size * 0.80, y + size * 0.72);
  ctx.lineTo(cx, y + size * 0.60);
  ctx.lineTo(x + size * 0.20, y + size * 0.72);
  ctx.closePath();
  ctx.fill();
}

function drawMiniFlightPath(
  ctx: CanvasRenderingContext2D,
  log: ShareableLog,
  x: number,
  y: number,
  w: number,
  h: number,
  includeFlightPath: boolean,
): void {
  roundRect(ctx, x, y, w, h, 16);
  ctx.fillStyle = '#0F182B';
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.24)';
  ctx.lineWidth = 1.25;
  ctx.stroke();

  ctx.save();
  roundRect(ctx, x, y, w, h, 16);
  ctx.clip();
  const cx = x + w / 2;
  const cy = y + h / 2 + 8;
  ctx.strokeStyle = 'rgba(0, 229, 255, 0.08)';
  ctx.lineWidth = 1;
  for (const r of [46, 92, 138]) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(x, cy);
  ctx.lineTo(x + w, cy);
  ctx.moveTo(cx, y);
  ctx.lineTo(cx, y + h);
  ctx.stroke();

  ctx.font = '700 11px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Inter, sans-serif';
  ctx.fillStyle = '#94A3B8';
  ctx.textBaseline = 'top';
  ctx.fillText('FLIGHT PATH', x + 16, y + 14);

  if (!includeFlightPath) {
    ctx.font = '600 14px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Inter, sans-serif';
    ctx.fillStyle = '#64748B';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(t('logs:report.sharePathHidden'), cx, cy - 6);
    ctx.font = '500 12px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Inter, sans-serif';
    ctx.fillStyle = '#475569';
    ctx.fillText(t('logs:report.sharePathHiddenNote'), cx, cy + 16);
    ctx.textAlign = 'left';
    ctx.restore();
    return;
  }

  const track = buildFlightTrack(log);
  const pts = track.points;

  if (pts.length >= 2) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let sumLat = 0;
    for (const p of pts) sumLat += p.lat;
    const cosLat = Math.cos(((sumLat / pts.length) * Math.PI) / 180);

    const proj: Array<[number, number]> = [];
    const stride = Math.max(1, Math.floor(pts.length / 450));
    for (let i = 0; i < pts.length; i += stride) {
      const p = pts[i]!;
      const px = p.lon * cosLat;
      const py = -p.lat;
      proj.push([px, py]);
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    const lastPt = pts[pts.length - 1]!;
    const lastPx = lastPt.lon * cosLat;
    const lastPy = -lastPt.lat;
    if (proj[proj.length - 1]?.[0] !== lastPx || proj[proj.length - 1]?.[1] !== lastPy) {
      proj.push([lastPx, lastPy]);
    }

    const spanX = Math.max(maxX - minX, 1e-6);
    const spanY = Math.max(maxY - minY, 1e-6);
    const padX = 34;
    const padTop = 44;
    const padBot = 30;
    const availW = w - padX * 2;
    const availH = h - padTop - padBot;
    const scale = Math.min(availW / spanX, availH / spanY);
    const drawW = spanX * scale;
    const drawH = spanY * scale;
    const offX = x + padX + (availW - drawW) / 2;
    const offY = y + padTop + (availH - drawH) / 2;

    const mapped = proj.map(([px, py]) => [offX + (px - minX) * scale, offY + (py - minY) * scale] as const);

    const grad = ctx.createLinearGradient(x, y + h, x + w, y);
    grad.addColorStop(0, '#1BE7C7');
    grad.addColorStop(1, '#00E5FF');

    ctx.beginPath();
    ctx.moveTo(mapped[0]![0], mapped[0]![1]);
    for (let i = 1; i < mapped.length; i++) {
      ctx.lineTo(mapped[i]![0], mapped[i]![1]);
    }
    ctx.strokeStyle = grad;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();

    const start = mapped[0]!;
    const end = mapped[mapped.length - 1]!;
    ctx.beginPath();
    ctx.arc(start[0], start[1], 5.5, 0, Math.PI * 2);
    ctx.fillStyle = '#34D399';
    ctx.fill();
    ctx.strokeStyle = '#0B111E';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(end[0], end[1], 5.5, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = '#00E5FF';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.font = '500 11px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Inter, sans-serif';
    ctx.fillStyle = '#64748B';
    ctx.textAlign = 'right';
    ctx.fillText('NO GPS COORDS SHOWN', x + w - 16, y + 14);
    ctx.textAlign = 'left';
  } else {
    ctx.font = '600 14px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Inter, sans-serif';
    ctx.fillStyle = '#64748B';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(t('logs:report.shareNoGpsTrack'), cx, cy - 6);
    ctx.font = '500 12px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Inter, sans-serif';
    ctx.fillStyle = '#475569';
    ctx.fillText(t('logs:report.shareNoGpsNote'), cx, cy + 16);
    ctx.textAlign = 'left';
  }

  ctx.restore();
}

/** Renders a 2400x1350 (16:9 @ 2x) ArduDeck branded Flight Health Summary card PNG locally. */
export async function renderHealthShareCard(input: ShareCardInput): Promise<RenderedShareCard> {
  const {
    log,
    logPath,
    healthResults,
    flightStats,
    includeFileName = true,
    includeFlightPath = true,
    logoUrl,
    altitudeUnit = 'm',
    speedUnit = 'mps',
    electricCapacityUnit = 'mah',
  } = input;

  const canvas = document.createElement('canvas');
  canvas.width = CARD_W * DPR;
  canvas.height = CARD_H * DPR;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(/* i18n-exempt */ 'Canvas 2D context unavailable');

  ctx.scale(DPR, DPR);

  const baseGrad = ctx.createLinearGradient(0, 0, CARD_W, CARD_H);
  baseGrad.addColorStop(0, '#0D1628');
  baseGrad.addColorStop(0.55, '#0A101D');
  baseGrad.addColorStop(1, '#070B14');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  const glowLeft = ctx.createRadialGradient(220, 120, 20, 220, 120, 520);
  glowLeft.addColorStop(0, 'rgba(0, 229, 255, 0.12)');
  glowLeft.addColorStop(1, 'rgba(0, 229, 255, 0)');
  ctx.fillStyle = glowLeft;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  const glowRight = ctx.createRadialGradient(1020, 560, 20, 1020, 560, 480);
  glowRight.addColorStop(0, 'rgba(27, 231, 199, 0.09)');
  glowRight.addColorStop(1, 'rgba(27, 231, 199, 0)');
  ctx.fillStyle = glowRight;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  roundRect(ctx, 1, 1, CARD_W - 2, CARD_H - 2, 0);
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
  ctx.lineWidth = 2;
  ctx.stroke();

  const topBar = ctx.createLinearGradient(0, 0, CARD_W, 0);
  topBar.addColorStop(0, '#1BE7C7');
  topBar.addColorStop(0.5, '#00E5FF');
  topBar.addColorStop(1, '#3B82F6');
  ctx.fillStyle = topBar;
  ctx.fillRect(0, 0, CARD_W, 4);

  const PAD = 42;

  const logoImg = logoUrl ? await loadImage(logoUrl) : null;
  if (logoImg) {
    const lh = 44;
    const lw = (logoImg.width / logoImg.height) * lh;
    ctx.drawImage(logoImg, PAD, 28, lw, lh);
    ctx.font = '700 28px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Inter, sans-serif';
    ctx.fillStyle = '#F8FAFC';
    ctx.textBaseline = 'middle';
    ctx.fillText('ArduDeck', PAD + lw + 12, 50);
  } else {
    drawFallbackLogo(ctx, PAD, 28, 44);
    ctx.font = '700 28px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Inter, sans-serif';
    ctx.fillStyle = '#F8FAFC';
    ctx.textBaseline = 'middle';
    ctx.fillText('ArduDeck', PAD + 56, 50);
  }

  const formatLabel = logFormatLabel(log);
  const formatW = drawBadge(
    ctx,
    formatLabel,
    CARD_W - PAD,
    36,
    '#00E5FF',
    'rgba(0, 229, 255, 0.12)',
    'rgba(0, 229, 255, 0.36)',
    true,
  );
  drawBadge(
    ctx,
    'FLIGHT HEALTH REPORT',
    CARD_W - PAD - formatW - 10,
    36,
    '#CBD5E1',
    'rgba(30, 41, 59, 0.85)',
    'rgba(148, 163, 184, 0.25)',
    true,
  );

  const vehicleTitle = getVehicleTitle(log);
  const durationS = Math.max(0, (log.timeRange.endUs - log.timeRange.startUs) / 1_000_000);
  const durationMin = durationS / 60;
  const subParts: string[] = [];
  if (includeFileName && logPath) subParts.push(logPath.split(/[\\/]/).pop() ?? '');
  if (durationMin > 0) subParts.push(`${durationMin.toFixed(1)} min flight`);
  if (log.messageTypes.length > 0) subParts.push(`${log.messageTypes.length} message types`);

  const counts = getStatusCounts(healthResults);
  let badgeRightX = CARD_W - PAD;
  if (counts.fail === 0 && counts.warn === 0 && counts.pass > 0) {
    badgeRightX -= drawBadge(
      ctx,
      `ALL ${counts.pass} CHECKS PASSED`,
      badgeRightX,
      104,
      STATUS_COLORS.pass.fg,
      STATUS_COLORS.pass.bg,
      STATUS_COLORS.pass.border,
      true,
    );
  } else {
    if (counts.pass > 0) {
      badgeRightX -= drawBadge(
        ctx,
        `${counts.pass} PASSED`,
        badgeRightX,
        104,
        STATUS_COLORS.pass.fg,
        STATUS_COLORS.pass.bg,
        STATUS_COLORS.pass.border,
        true,
      ) + 10;
    }
    if (counts.warn > 0) {
      badgeRightX -= drawBadge(
        ctx,
        `${counts.warn} ${counts.warn === 1 ? 'WARNING' : 'WARNINGS'}`,
        badgeRightX,
        104,
        STATUS_COLORS.warn.fg,
        STATUS_COLORS.warn.bg,
        STATUS_COLORS.warn.border,
        true,
      ) + 10;
    }
    if (counts.fail > 0) {
      badgeRightX -= drawBadge(
        ctx,
        `${counts.fail} FAILED`,
        badgeRightX,
        104,
        STATUS_COLORS.fail.fg,
        STATUS_COLORS.fail.bg,
        STATUS_COLORS.fail.border,
        true,
      ) + 10;
    }
  }

  const maxTitleW = Math.max(320, badgeRightX - PAD - 20);
  ctx.font = '800 30px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Inter, sans-serif';
  ctx.fillStyle = '#FFFFFF';
  ctx.textBaseline = 'top';
  ctx.fillText(fitText(ctx, vehicleTitle, maxTitleW), PAD, 94);

  ctx.font = '500 15px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Inter, sans-serif';
  ctx.fillStyle = '#94A3B8';
  ctx.fillText(fitText(ctx, subParts.filter(Boolean).join('  |  '), maxTitleW + 120), PAD, 134);

  const BODY_Y = 174;
  const BODY_H = 422;
  const LEFT_W = 706;
  const GAP = 24;
  const RIGHT_X = PAD + LEFT_W + GAP;
  const RIGHT_W = CARD_W - PAD - RIGHT_X;

  roundRect(ctx, PAD, BODY_Y, LEFT_W, BODY_H, 16);
  ctx.fillStyle = '#111B2E';
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.22)';
  ctx.lineWidth = 1.25;
  ctx.stroke();

  const checks = getSortedChecks(healthResults);
  const maxVisible = 6;
  const visibleChecks = checks.slice(0, maxVisible);
  const extraCount = Math.max(0, checks.length - maxVisible);

  const rowPad = 16;
  const rowGap = 10;
  const footerExtraH = extraCount > 0 ? 28 : 0;
  const availRowsH = BODY_H - rowPad * 2 - footerExtraH;
  const rowH = Math.min(60, Math.floor((availRowsH - rowGap * Math.max(0, visibleChecks.length - 1)) / Math.max(1, visibleChecks.length)));

  visibleChecks.forEach((check, idx) => {
    const ry = BODY_Y + rowPad + idx * (rowH + rowGap);
    const rx = PAD + rowPad;
    const rw = LEFT_W - rowPad * 2;
    const st = STATUS_COLORS[check.status] ?? STATUS_COLORS.info;

    roundRect(ctx, rx, ry, rw, rowH, 11);
    ctx.fillStyle = check.status === 'fail'
      ? 'rgba(239, 68, 68, 0.10)'
      : check.status === 'warn'
        ? 'rgba(245, 158, 11, 0.09)'
        : 'rgba(22, 34, 58, 0.85)';
    ctx.fill();
    ctx.strokeStyle = check.status === 'fail' || check.status === 'warn'
      ? st.border
      : 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 1.25;
    ctx.stroke();

    const pillW = 60;
    const pillH = 24;
    const pillX = rx + 14;
    const pillY = ry + (rowH - pillH) / 2;
    roundRect(ctx, pillX, pillY, pillW, pillH, 6);
    ctx.fillStyle = st.bg;
    ctx.fill();
    ctx.strokeStyle = st.border;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.font = '800 11px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Inter, sans-serif';
    ctx.fillStyle = st.fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(st.label, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
    ctx.textAlign = 'left';

    const textX = pillX + pillW + 14;
    const textMaxW = rw - (textX - rx) - 16;
    ctx.font = '700 15px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Inter, sans-serif';
    ctx.fillStyle = '#F8FAFC';
    ctx.textBaseline = 'top';
    ctx.fillText(fitText(ctx, check.name, textMaxW), textX, ry + 11);

    ctx.font = '500 13px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Inter, sans-serif';
    ctx.fillStyle = check.status === 'fail' ? '#FECACA' : check.status === 'warn' ? '#FDE68A' : '#94A3B8';
    ctx.fillText(fitText(ctx, check.summary, textMaxW), textX, ry + 33);
  });

  if (extraCount > 0) {
    ctx.font = '600 13px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Inter, sans-serif';
    ctx.fillStyle = '#64748B';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`+ ${extraCount} more checks in full report`, PAD + rowPad + 4, BODY_Y + BODY_H - 12);
  }

  const MAP_H = 242;
  drawMiniFlightPath(ctx, log, RIGHT_X, BODY_Y, RIGHT_W, MAP_H, includeFlightPath);

  const STATS_Y = BODY_Y + MAP_H + 16;
  const STATS_H = BODY_H - MAP_H - 16;
  const tileGap = 12;
  const tileW = (RIGHT_W - tileGap) / 2;
  const tileH = (STATS_H - tileGap) / 2;

  const statsTiles = [
    { label: t('logs:report.maxAltitude').toUpperCase(), value: flightStats ? formatAltitudeFromMeters(flightStats.maxAlt, altitudeUnit) : formatAltitudeFromMeters(0, altitudeUnit) },
    { label: t('common:maxSpeed').toUpperCase(), value: flightStats ? formatSpeedFromMetersPerSecond(flightStats.maxSpd, speedUnit) : formatSpeedFromMetersPerSecond(0, speedUnit) },
    { label: t('common:distance').toUpperCase(), value: flightStats ? formatDistance(flightStats.totalDist) : '0 m' },
    { label: t('logs:report.batteryUsed').toUpperCase(), value: flightStats ? formatCapacityFromMah(flightStats.totalMah, electricCapacityUnit) : formatCapacityFromMah(0, electricCapacityUnit) },
  ];

  statsTiles.forEach((tile, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const tx = RIGHT_X + col * (tileW + tileGap);
    const ty = STATS_Y + row * (tileH + tileGap);

    roundRect(ctx, tx, ty, tileW, tileH, 12);
    ctx.fillStyle = '#111B2E';
    ctx.fill();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.20)';
    ctx.lineWidth = 1.25;
    ctx.stroke();

    ctx.font = '700 11px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Inter, sans-serif';
    ctx.fillStyle = '#94A3B8';
    ctx.textBaseline = 'top';
    ctx.fillText(tile.label, tx + 16, ty + 14);

    ctx.font = '800 22px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Inter, sans-serif';
    ctx.fillStyle = '#F8FAFC';
    ctx.fillText(fitText(ctx, tile.value, tileW - 32), tx + 16, ty + 36);
  });

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(PAD, 618);
  ctx.lineTo(CARD_W - PAD, 618);
  ctx.stroke();

  ctx.font = '500 14px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Inter, sans-serif';
  ctx.fillStyle = '#94A3B8';
  ctx.textBaseline = 'middle';
  ctx.fillText('Analyzed locally with ArduDeck (ArduPilot & PX4 GCS)', PAD, 646);

  ctx.font = '800 16px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Inter, sans-serif';
  ctx.fillStyle = '#00E5FF';
  ctx.textAlign = 'right';
  ctx.fillText(VIEWER_HOST, CARD_W - PAD, 646);
  ctx.textAlign = 'left';

  const dataUrl = canvas.toDataURL('image/png');
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error(/* i18n-exempt */ 'Failed to export PNG'))), 'image/png');
  });

  return {
    blob,
    dataUrl,
    fileName: safeShareFileName(logPath),
  };
}
