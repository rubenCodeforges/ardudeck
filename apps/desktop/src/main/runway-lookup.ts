import { app } from 'electron';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'fs';
import { join } from 'path';

// OurAirports, public domain, refreshed nightly.
const BASE = 'https://davidmegginson.github.io/ourairports-data';
const MAX_AGE_MS = 30 * 24 * 3600 * 1000;
const END_MATCH_M = 600;
const AIRPORT_MATCH_M = 3000;
const HEADING_MATCH_DEG = 12;

export interface RunwayMatch {
  airportIdent: string;
  airportName: string;
  /** Designator for landing from the guide's first point toward its last. */
  fwd: string;
  rev: string;
}

interface Runway {
  airportRef: string;
  airportIdent: string;
  le: string;
  he: string;
  leLat: number;
  leLon: number;
  heLat: number;
  heLon: number;
  leHdg: number;
}

interface Airport {
  ident: string;
  name: string;
  lat: number;
  lon: number;
}

let index: Promise<{ runways: Runway[]; airports: Map<string, Airport> }> | null = null;

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

async function load(name: string): Promise<string> {
  const dir = join(app.getPath('userData'), 'ourairports');
  const file = join(dir, `${name}.csv`);
  if (existsSync(file) && Date.now() - statSync(file).mtimeMs < MAX_AGE_MS) return readFileSync(file, 'utf8');
  try {
    const res = await fetch(`${BASE}/${name}.csv`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, text);
    return text;
  } catch (err) {
    if (existsSync(file)) return readFileSync(file, 'utf8');
    throw err;
  }
}

function num(s: string | undefined): number {
  return s === undefined || s === '' ? NaN : Number(s);
}

async function buildIndex() {
  const [rwText, apText] = await Promise.all([load('runways'), load('airports')]);
  const rw = parseCsv(rwText);
  const ap = parseCsv(apText);
  const rh = rw[0]!;
  const ah = ap[0]!;
  const rc = (k: string) => rh.indexOf(k);
  const ac = (k: string) => ah.indexOf(k);
  const airports = new Map<string, Airport>();
  for (const r of ap.slice(1)) {
    const lat = num(r[ac('latitude_deg')]);
    const lon = num(r[ac('longitude_deg')]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    airports.set(r[ac('id')]!, { ident: r[ac('ident')] ?? '', name: r[ac('name')] ?? '', lat, lon });
  }
  const runways: Runway[] = [];
  for (const r of rw.slice(1)) {
    if (r[rc('closed')] === '1') continue;
    const le = r[rc('le_ident')] ?? '';
    const he = r[rc('he_ident')] ?? '';
    if (!/^\d/.test(le) || !/^\d/.test(he)) continue;
    runways.push({
      airportRef: r[rc('airport_ref')] ?? '',
      airportIdent: r[rc('airport_ident')] ?? '',
      le,
      he,
      leLat: num(r[rc('le_latitude_deg')]),
      leLon: num(r[rc('le_longitude_deg')]),
      heLat: num(r[rc('he_latitude_deg')]),
      heLon: num(r[rc('he_longitude_deg')]),
      leHdg: num(r[rc('le_heading_degT')]),
    });
  }
  return { runways, airports };
}

const RAD = Math.PI / 180;

function distM(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const x = (bLon - aLon) * RAD * Math.cos(((aLat + bLat) / 2) * RAD);
  const y = (bLat - aLat) * RAD;
  return Math.hypot(x, y) * 6_371_000;
}

function bearing(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const x = (bLon - aLon) * Math.cos(((aLat + bLat) / 2) * RAD);
  return (Math.atan2(x, bLat - aLat) / RAD + 360) % 360;
}

function angleDiff(a: number, b: number): number {
  return Math.abs(((((a - b) % 360) + 540) % 360) - 180);
}

/** Official designators for a drawn runway line, or null when no published runway lies along it. */
export async function lookupRunway(a: { lat: number; lon: number }, b: { lat: number; lon: number }): Promise<RunwayMatch | null> {
  index ??= buildIndex().catch((e) => { index = null; throw e; });
  const { runways, airports } = await index;
  const line = bearing(a.lat, a.lon, b.lat, b.lon);
  const mid = { lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2 };
  let best: { score: number; m: RunwayMatch } | null = null;
  for (const r of runways) {
    const ap = airports.get(r.airportRef);
    let fwdIsLe: boolean;
    let score: number;
    if (Number.isFinite(r.leLat) && Number.isFinite(r.heLat)) {
      const same = Math.max(distM(a.lat, a.lon, r.leLat, r.leLon), distM(b.lat, b.lon, r.heLat, r.heLon));
      const swap = Math.max(distM(a.lat, a.lon, r.heLat, r.heLon), distM(b.lat, b.lon, r.leLat, r.leLon));
      score = Math.min(same, swap);
      if (score > END_MATCH_M) continue;
      fwdIsLe = same <= swap;
    } else {
      if (!ap || distM(mid.lat, mid.lon, ap.lat, ap.lon) > AIRPORT_MATCH_M) continue;
      const hdg = Number.isFinite(r.leHdg) ? r.leHdg : Number.parseInt(r.le, 10) * 10;
      const d = Math.min(angleDiff(hdg, line), angleDiff(hdg + 180, line));
      if (d > HEADING_MATCH_DEG) continue;
      score = END_MATCH_M + d * 50;
      fwdIsLe = angleDiff(hdg, line) <= 90;
    }
    if (!best || score < best.score) {
      best = {
        score,
        m: {
          airportIdent: ap?.ident ?? r.airportIdent,
          airportName: ap?.name ?? '',
          fwd: fwdIsLe ? r.le : r.he,
          rev: fwdIsLe ? r.he : r.le,
        },
      };
    }
  }
  return best?.m ?? null;
}
