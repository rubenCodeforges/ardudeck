import { GUIDE_ROLES, GUIDE_LIMITS, isMarkerIcon, type GuideLatLng, type GuideRole, type MapGuide, type MarkerIcon } from './guide-types.js';

export type GuideExportFormat = 'kml' | 'kmz' | 'geojson' | 'gpx' | 'csv';
export type GuideImportFormat = 'kml' | 'geojson' | 'gpx' | 'csv';

export const GUIDE_EXPORT_FORMATS: GuideExportFormat[] = ['kml', 'kmz', 'geojson', 'gpx', 'csv'];

/** Formats that can hold areas and lines; GPX holds them as tracks, CSV only points. */
export function formatKeepsShapes(format: GuideExportFormat): boolean {
  return format !== 'csv';
}

export interface ShapeProps {
  name?: string;
  role?: GuideRole;
  color?: string;
  notes?: string;
  markedAt?: number;
  altRelM?: number;
  altAmslM?: number;
  vehicle?: string;
  icon?: MarkerIcon;
  /** Points that came out of one ArduDeck point set carry its id, so they go back together. */
  setId?: string;
  setName?: string;
  pointIndex?: number;
}

export type ParsedShape =
  | { kind: 'point'; point: GuideLatLng; props: ShapeProps }
  | { kind: 'line'; path: GuideLatLng[]; props: ShapeProps }
  | { kind: 'polygon'; polygon: GuideLatLng[]; holes: GuideLatLng[][]; props: ShapeProps };

// ── shared helpers ───────────────────────────────────────────────────────────

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const MAX_SHAPES = 20000;

function xml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);
}

function num(v: number, digits: number): string {
  return Number(v.toFixed(digits)).toString();
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function validLatLng(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

function parseTime(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v < 1e11 ? v * 1000 : v;
  if (typeof v !== 'string' || !v.trim()) return undefined;
  const ms = Date.parse(v.trim());
  return Number.isFinite(ms) ? ms : undefined;
}

function parseNum(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v !== 'string' || !v.trim()) return undefined;
  const n = Number(v.trim().replace(',', '.'));
  return Number.isFinite(n) ? n : undefined;
}

function cleanText(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.trim();
  return s ? s.slice(0, max) : undefined;
}

function roleOf(v: unknown): GuideRole | undefined {
  return typeof v === 'string' && GUIDE_ROLES.includes(v as GuideRole) ? (v as GuideRole) : undefined;
}

function colorOf(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.trim();
  if (HEX_COLOR.test(s)) return s.toLowerCase();
  if (/^[0-9a-fA-F]{6}$/.test(s)) return `#${s.toLowerCase()}`;
  return undefined;
}

/** Every exported point, one row per point; point sets keep their id and order so they import as one set again. */
interface ExportPoint {
  guide: MapGuide;
  index: number;
  point: GuideLatLng;
  label: string;
}

function exportPoints(guides: readonly MapGuide[]): ExportPoint[] {
  const out: ExportPoint[] = [];
  for (const g of guides) {
    if (g.kind !== 'points') continue;
    g.polygon.forEach((point, index) => {
      const own = g.pointLabels?.[index];
      const label = g.polygon.length === 1 ? g.name : own ? `${g.name} · ${own}` : `${g.name} · ${index + 1}`;
      out.push({ guide: g, index, point, label });
    });
  }
  return out;
}

function pointProps(p: ExportPoint): Record<string, string> {
  const g = p.guide;
  const out: Record<string, string> = {};
  if (g.role) out.role = g.role;
  out.color = g.color;
  if (g.notes) out.notes = g.notes;
  if (g.markedAt) out.time = iso(g.markedAt);
  if (g.altRelM !== undefined) out.altRelM = num(g.altRelM, 1);
  if (g.altAmslM !== undefined) out.altAmslM = num(g.altAmslM, 1);
  if (g.vehicle) out.vehicle = g.vehicle;
  if (g.icon) out.icon = g.icon;
  if (g.polygon.length > 1) {
    out.setId = g.id;
    out.setName = g.name;
    out.pointIndex = String(p.index);
  }
  return out;
}

function shapeProps(g: MapGuide): Record<string, string> {
  const out: Record<string, string> = {};
  if (g.role) out.role = g.role;
  out.color = g.color;
  if (g.notes) out.notes = g.notes;
  return out;
}

/** Human-readable text for apps that only show a description: the note, then when and how high. */
function describe(g: MapGuide, labels: GuideFileLabels): string {
  const parts: string[] = [];
  if (g.notes) parts.push(g.notes);
  if (g.markedAt) parts.push(`${labels.time}: ${iso(g.markedAt)}`);
  if (g.altRelM !== undefined) parts.push(`${labels.altRel}: ${num(g.altRelM, 1)} m`);
  if (g.altAmslM !== undefined) parts.push(`${labels.altAmsl}: ${num(g.altAmslM, 1)} m`);
  if (g.vehicle) parts.push(`${labels.vehicle}: ${g.vehicle}`);
  return parts.join('\n');
}

export interface GuideFileLabels {
  markers: string;
  guides: string;
  time: string;
  altRel: string;
  altAmsl: string;
  vehicle: string;
}

// ── KML ──────────────────────────────────────────────────────────────────────

function kmlColor(hex: string, alpha: string): string {
  const h = HEX_COLOR.test(hex) ? hex.slice(1) : 'e2e8f0';
  return `${alpha}${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`.toLowerCase();
}

function kmlCoords(points: GuideLatLng[], close: boolean): string {
  const pts = close && points.length > 0 ? [...points, points[0]!] : points;
  return pts.map((p) => `${num(p.lng, 8)},${num(p.lat, 8)},0`).join(' ');
}

function kmlExtended(props: Record<string, string>): string {
  const entries = Object.entries(props);
  if (entries.length === 0) return '';
  return `<ExtendedData>${entries.map(([k, v]) => `<Data name="ardudeck:${k}"><value>${xml(v)}</value></Data>`).join('')}</ExtendedData>`;
}

export function guidesToKml(guides: readonly MapGuide[], title: string, labels: GuideFileLabels): string {
  const colors = [...new Set(guides.map((g) => (HEX_COLOR.test(g.color) ? g.color.toLowerCase() : '#e2e8f0')))];
  const styles = colors.map((c) => {
    const id = `c${c.slice(1)}`;
    return `<Style id="${id}"><IconStyle><color>${kmlColor(c, 'ff')}</color><Icon><href>http://maps.google.com/mapfiles/kml/paddle/wht-blank.png</href></Icon></IconStyle><LabelStyle><scale>0.8</scale></LabelStyle><LineStyle><color>${kmlColor(c, 'ff')}</color><width>2</width></LineStyle><PolyStyle><color>${kmlColor(c, '40')}</color></PolyStyle></Style>`;
  });
  const styleUrl = (g: MapGuide) => `#c${(HEX_COLOR.test(g.color) ? g.color.toLowerCase() : '#e2e8f0').slice(1)}`;

  const markerMarks: string[] = [];
  const guideMarks: string[] = [];
  for (const p of exportPoints(guides)) {
    const g = p.guide;
    const when = g.markedAt ? `<TimeStamp><when>${iso(g.markedAt)}</when></TimeStamp>` : '';
    const desc = describe(g, labels);
    const mark = `<Placemark><name>${xml(p.label)}</name>${desc ? `<description>${xml(desc)}</description>` : ''}${when}<styleUrl>${styleUrl(g)}</styleUrl>${kmlExtended(pointProps(p))}<Point><coordinates>${num(p.point.lng, 8)},${num(p.point.lat, 8)},0</coordinates></Point></Placemark>`;
    (g.polygon.length === 1 ? markerMarks : guideMarks).push(mark);
  }
  for (const g of guides) {
    if (g.kind === 'points') continue;
    const desc = describe(g, labels);
    const head = `<Placemark><name>${xml(g.name)}</name>${desc ? `<description>${xml(desc)}</description>` : ''}<styleUrl>${styleUrl(g)}</styleUrl>${kmlExtended(shapeProps(g))}`;
    if (g.kind === 'line') {
      guideMarks.push(`${head}<LineString><tessellate>1</tessellate><coordinates>${kmlCoords(g.polygon, false)}</coordinates></LineString></Placemark>`);
    } else {
      const inner = g.holes.map((h) => `<innerBoundaryIs><LinearRing><coordinates>${kmlCoords(h, true)}</coordinates></LinearRing></innerBoundaryIs>`).join('');
      guideMarks.push(`${head}<Polygon><tessellate>1</tessellate><outerBoundaryIs><LinearRing><coordinates>${kmlCoords(g.polygon, true)}</coordinates></LinearRing></outerBoundaryIs>${inner}</Polygon></Placemark>`);
    }
  }
  const folders = [
    markerMarks.length ? `<Folder><name>${xml(labels.markers)}</name>${markerMarks.join('\n')}</Folder>` : '',
    guideMarks.length ? `<Folder><name>${xml(labels.guides)}</name>${guideMarks.join('\n')}</Folder>` : '',
  ].filter(Boolean);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${xml(title)}</name>\n${styles.join('\n')}\n${folders.join('\n')}\n</Document></kml>\n`;
}

// ── GeoJSON ──────────────────────────────────────────────────────────────────

function lngLat(p: GuideLatLng): [number, number] {
  return [Number(num(p.lng, 8)), Number(num(p.lat, 8))];
}

function closedRing(points: GuideLatLng[]): [number, number][] {
  const r = points.map(lngLat);
  if (r.length > 0) r.push(r[0]!);
  return r;
}

export function guidesToGeoJson(guides: readonly MapGuide[]): string {
  const features: unknown[] = [];
  for (const p of exportPoints(guides)) {
    const props = pointProps(p);
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: lngLat(p.point) },
      properties: { name: p.label, ...props, 'marker-color': p.guide.color, ...(props.altRelM ? { altRelM: Number(props.altRelM) } : {}), ...(props.altAmslM ? { altAmslM: Number(props.altAmslM) } : {}), ...(props.pointIndex ? { pointIndex: Number(props.pointIndex) } : {}) },
    });
  }
  for (const g of guides) {
    if (g.kind === 'points') continue;
    const geometry = g.kind === 'line'
      ? { type: 'LineString', coordinates: g.polygon.map(lngLat) }
      : { type: 'Polygon', coordinates: [closedRing(g.polygon), ...g.holes.map(closedRing)] };
    features.push({
      type: 'Feature',
      geometry,
      properties: { name: g.name, ...shapeProps(g), stroke: g.color, ...(g.kind === 'line' ? {} : { fill: g.color, 'fill-opacity': 0.25 }) },
    });
  }
  return `${JSON.stringify({ type: 'FeatureCollection', features }, null, 2)}\n`;
}

// ── GPX ──────────────────────────────────────────────────────────────────────

const GPX_NS = 'https://ardudeck.com/xmlns/gpx-guides/1';

function gpxExtensions(props: Record<string, string>): string {
  const entries = Object.entries(props).filter(([k]) => k !== 'time' && k !== 'altAmslM');
  return entries.length ? `<extensions>${entries.map(([k, v]) => `<ardudeck:${k}>${xml(v)}</ardudeck:${k}>`).join('')}</extensions>` : '';
}

export function guidesToGpx(guides: readonly MapGuide[], title: string, labels: GuideFileLabels): string {
  const wpts = exportPoints(guides).map((p) => {
    const g = p.guide;
    const ele = g.altAmslM !== undefined ? `<ele>${num(g.altAmslM, 1)}</ele>` : '';
    const time = g.markedAt ? `<time>${iso(g.markedAt)}</time>` : '';
    const cmt = describe({ ...g, notes: undefined }, labels);
    return `<wpt lat="${num(p.point.lat, 8)}" lon="${num(p.point.lng, 8)}">${ele}${time}<name>${xml(p.label)}</name>${cmt ? `<cmt>${xml(cmt)}</cmt>` : ''}${g.notes ? `<desc>${xml(g.notes)}</desc>` : ''}${g.role ? `<type>${g.role}</type>` : ''}${gpxExtensions(pointProps(p))}</wpt>`;
  });
  const trks = guides.filter((g) => g.kind !== 'points').map((g) => {
    const pts = g.kind === 'line' ? g.polygon : [...g.polygon, g.polygon[0]!];
    const seg = pts.map((p) => `<trkpt lat="${num(p.lat, 8)}" lon="${num(p.lng, 8)}"></trkpt>`).join('');
    return `<trk><name>${xml(g.name)}</name>${g.notes ? `<desc>${xml(g.notes)}</desc>` : ''}<type>${g.kind === 'line' ? 'line' : 'area'}</type>${gpxExtensions(shapeProps(g))}<trkseg>${seg}</trkseg></trk>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="ArduDeck" xmlns="http://www.topografix.com/GPX/1/1" xmlns:ardudeck="${GPX_NS}"><metadata><name>${xml(title)}</name><time>${iso(Date.now())}</time></metadata>\n${wpts.join('\n')}\n${trks.join('\n')}\n</gpx>\n`;
}

// ── CSV ──────────────────────────────────────────────────────────────────────

const CSV_HEADER = ['name', 'latitude', 'longitude', 'altitude_msl_m', 'altitude_rel_m', 'time_utc', 'role', 'color', 'icon', 'notes', 'vehicle', 'set_id', 'set_name', 'point_index'];

function csvField(v: string): string {
  // A leading = + - @ would run as a formula in a spreadsheet.
  const safe = /^[=+\-@\t\r]/.test(v) && !/^-?\d/.test(v) ? `'${v}` : v;
  return /[",\r\n;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function guidesToCsv(guides: readonly MapGuide[]): string {
  const rows = exportPoints(guides).map((p) => {
    const g = p.guide;
    const set = g.polygon.length > 1;
    return [
      p.label,
      num(p.point.lat, 8),
      num(p.point.lng, 8),
      g.altAmslM !== undefined ? num(g.altAmslM, 1) : '',
      g.altRelM !== undefined ? num(g.altRelM, 1) : '',
      g.markedAt ? iso(g.markedAt) : '',
      g.role ?? '',
      g.color,
      g.icon ?? '',
      g.notes ?? '',
      g.vehicle ?? '',
      set ? g.id : '',
      set ? g.name : '',
      set ? String(p.index) : '',
    ].map(csvField).join(',');
  });
  return `${CSV_HEADER.join(',')}\r\n${rows.join('\r\n')}${rows.length ? '\r\n' : ''}`;
}

export function exportGuides(guides: readonly MapGuide[], format: GuideExportFormat, title: string, labels: GuideFileLabels): string {
  switch (format) {
    case 'kml':
    case 'kmz':
      return guidesToKml(guides, title, labels);
    case 'geojson':
      return guidesToGeoJson(guides);
    case 'gpx':
      return guidesToGpx(guides, title, labels);
    case 'csv':
      return guidesToCsv(guides);
  }
}

// ── Import ───────────────────────────────────────────────────────────────────

function propsFrom(get: (key: string) => unknown): ShapeProps {
  const pick = (...keys: string[]) => {
    for (const k of keys) {
      const v = get(k);
      if (v !== undefined && v !== null && v !== '') return v;
    }
    return undefined;
  };
  const props: ShapeProps = {};
  const name = cleanText(pick('name', 'title', 'label', 'Name', 'NAME'), GUIDE_LIMITS.name);
  if (name) props.name = name;
  const role = roleOf(pick('ardudeck:role', 'role'));
  if (role) props.role = role;
  const color = colorOf(pick('ardudeck:color', 'color', 'marker-color', 'stroke'));
  if (color) props.color = color;
  const notes = cleanText(pick('ardudeck:notes', 'notes', 'note', 'description', 'desc', 'comment', 'cmt'), GUIDE_LIMITS.notes);
  if (notes) props.notes = notes;
  const markedAt = parseTime(pick('ardudeck:time', 'time', 'timestamp', 'when', 'markedAt', 'date'));
  if (markedAt) props.markedAt = markedAt;
  const altRelM = parseNum(pick('ardudeck:altRelM', 'altRelM'));
  if (altRelM !== undefined) props.altRelM = altRelM;
  const altAmslM = parseNum(pick('ardudeck:altAmslM', 'altAmslM', 'ele', 'elevation'));
  if (altAmslM !== undefined) props.altAmslM = altAmslM;
  const vehicle = cleanText(pick('ardudeck:vehicle', 'vehicle'), GUIDE_LIMITS.name);
  if (vehicle) props.vehicle = vehicle;
  const icon = pick('ardudeck:icon', 'icon');
  if (typeof icon === 'string' && isMarkerIcon(icon.trim()) && icon.trim() !== 'pin') props.icon = icon.trim() as MarkerIcon;
  const setId = cleanText(pick('ardudeck:setId', 'setId'), 64);
  if (setId) props.setId = setId;
  const setName = cleanText(pick('ardudeck:setName', 'setName'), GUIDE_LIMITS.name);
  if (setName) props.setName = setName;
  const pointIndex = parseNum(pick('ardudeck:pointIndex', 'pointIndex'));
  if (pointIndex !== undefined && pointIndex >= 0) props.pointIndex = Math.floor(pointIndex);
  return props;
}

function parseXml(content: string): Document | null {
  try {
    const doc = new DOMParser().parseFromString(content, 'application/xml');
    return doc.getElementsByTagName('parsererror').length > 0 ? null : doc;
  } catch {
    return null;
  }
}

function localName(el: Element): string {
  return (el.localName || el.nodeName).replace(/^.*:/, '');
}

function childrenNamed(el: Element, name: string): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < el.childNodes.length; i++) {
    const c = el.childNodes[i];
    if (c && c.nodeType === 1 && localName(c as Element) === name) out.push(c as Element);
  }
  return out;
}

function childText(el: Element, name: string): string | undefined {
  const c = childrenNamed(el, name)[0];
  return c?.textContent?.trim() || undefined;
}

function descendants(el: Element | Document, name: string): Element[] {
  const all = el.getElementsByTagName('*');
  const out: Element[] = [];
  for (let i = 0; i < all.length; i++) {
    const e = all[i];
    if (e && localName(e) === name) out.push(e);
  }
  return out;
}

function kmlCoordList(text: string | undefined): GuideLatLng[] {
  if (!text) return [];
  const out: GuideLatLng[] = [];
  for (const tuple of text.trim().split(/\s+/)) {
    const [lng, lat] = tuple.split(',').map(Number);
    if (lat !== undefined && lng !== undefined && validLatLng(lat, lng)) out.push({ lat, lng });
  }
  return out;
}

function openRing(points: GuideLatLng[]): GuideLatLng[] {
  const last = points[points.length - 1];
  const first = points[0];
  return points.length > 1 && last && first && last.lat === first.lat && last.lng === first.lng ? points.slice(0, -1) : points;
}

function kmlGeometries(el: Element, props: ShapeProps, out: ParsedShape[]): void {
  for (let i = 0; i < el.childNodes.length; i++) {
    const c = el.childNodes[i];
    if (!c || c.nodeType !== 1) continue;
    const g = c as Element;
    const kind = localName(g);
    if (kind === 'Point') {
      const p = kmlCoordList(childText(g, 'coordinates'))[0];
      if (p) out.push({ kind: 'point', point: p, props });
    } else if (kind === 'LineString') {
      const path = kmlCoordList(childText(g, 'coordinates'));
      if (path.length >= 2) out.push({ kind: 'line', path, props });
    } else if (kind === 'Polygon') {
      const outerEl = childrenNamed(g, 'outerBoundaryIs')[0];
      const outer = outerEl ? openRing(kmlCoordList(descendants(outerEl, 'coordinates')[0]?.textContent ?? undefined)) : [];
      if (outer.length < 3) continue;
      const holes = childrenNamed(g, 'innerBoundaryIs')
        .map((h) => openRing(kmlCoordList(descendants(h, 'coordinates')[0]?.textContent ?? undefined)))
        .filter((h) => h.length >= 3);
      out.push({ kind: 'polygon', polygon: outer, holes, props });
    } else if (kind === 'MultiGeometry') {
      kmlGeometries(g, props, out);
    }
  }
}

function parseKmlShapes(content: string): ParsedShape[] {
  const doc = parseXml(content);
  if (!doc) throw new Error('invalid-file');
  const out: ParsedShape[] = [];
  for (const pm of descendants(doc, 'Placemark')) {
    const data = new Map<string, string>();
    for (const d of descendants(pm, 'Data')) {
      const key = d.getAttribute('name');
      if (key) data.set(key, childText(d, 'value') ?? '');
    }
    for (const d of descendants(pm, 'SimpleData')) {
      const key = d.getAttribute('name');
      if (key) data.set(key, d.textContent?.trim() ?? '');
    }
    const stamp = descendants(pm, 'TimeStamp')[0];
    const own = (key: string): unknown => {
      if (data.has(key)) return data.get(key);
      if (key === 'name') return childText(pm, 'name');
      if (key === 'description') return data.has('ardudeck:notes') ? undefined : childText(pm, 'description');
      if (key === 'when') return stamp ? childText(stamp, 'when') : undefined;
      return undefined;
    };
    kmlGeometries(pm, propsFrom(own), out);
    if (out.length > MAX_SHAPES) break;
  }
  return out;
}

function geoPoint(c: unknown): GuideLatLng | null {
  if (!Array.isArray(c) || c.length < 2) return null;
  const lng = Number(c[0]);
  const lat = Number(c[1]);
  return validLatLng(lat, lng) ? { lat, lng } : null;
}

function geoPath(c: unknown): GuideLatLng[] {
  return Array.isArray(c) ? c.map(geoPoint).filter((p): p is GuideLatLng => p !== null) : [];
}

function geoGeometry(geom: unknown, props: ShapeProps, out: ParsedShape[]): void {
  if (!geom || typeof geom !== 'object') return;
  const g = geom as { type?: string; coordinates?: unknown; geometries?: unknown };
  const polygon = (rings: unknown) => {
    if (!Array.isArray(rings) || rings.length === 0) return;
    const outer = openRing(geoPath(rings[0]));
    if (outer.length < 3) return;
    const holes = rings.slice(1).map((r) => openRing(geoPath(r))).filter((h) => h.length >= 3);
    out.push({ kind: 'polygon', polygon: outer, holes, props });
  };
  switch (g.type) {
    case 'Point': {
      const p = geoPoint(g.coordinates);
      if (p) out.push({ kind: 'point', point: p, props });
      break;
    }
    case 'MultiPoint':
      for (const p of geoPath(g.coordinates)) out.push({ kind: 'point', point: p, props });
      break;
    case 'LineString': {
      const path = geoPath(g.coordinates);
      if (path.length >= 2) out.push({ kind: 'line', path, props });
      break;
    }
    case 'MultiLineString':
      if (Array.isArray(g.coordinates)) {
        for (const l of g.coordinates) {
          const path = geoPath(l);
          if (path.length >= 2) out.push({ kind: 'line', path, props });
        }
      }
      break;
    case 'Polygon':
      polygon(g.coordinates);
      break;
    case 'MultiPolygon':
      if (Array.isArray(g.coordinates)) for (const p of g.coordinates) polygon(p);
      break;
    case 'GeometryCollection':
      if (Array.isArray(g.geometries)) for (const sub of g.geometries) geoGeometry(sub, props, out);
      break;
  }
}

function parseGeoJsonShapes(content: string): ParsedShape[] {
  let root: unknown;
  try {
    root = JSON.parse(content);
  } catch {
    throw new Error('invalid-file');
  }
  const out: ParsedShape[] = [];
  const feature = (f: unknown) => {
    if (!f || typeof f !== 'object') return;
    const ft = f as { geometry?: unknown; properties?: unknown };
    const p = ft.properties && typeof ft.properties === 'object' ? (ft.properties as Record<string, unknown>) : {};
    geoGeometry(ft.geometry, propsFrom((k) => p[k]), out);
  };
  const r = root as { type?: string; features?: unknown };
  if (r?.type === 'FeatureCollection' && Array.isArray(r.features)) {
    for (const f of r.features.slice(0, MAX_SHAPES)) feature(f);
  } else if (r?.type === 'Feature') {
    feature(r);
  } else {
    geoGeometry(root, {}, out);
  }
  return out;
}

function parseGpxShapes(content: string): ParsedShape[] {
  const doc = parseXml(content);
  if (!doc) throw new Error('invalid-file');
  const out: ParsedShape[] = [];
  const attrPoint = (el: Element): GuideLatLng | null => {
    const lat = Number(el.getAttribute('lat'));
    const lng = Number(el.getAttribute('lon'));
    return validLatLng(lat, lng) ? { lat, lng } : null;
  };
  const elProps = (el: Element) => {
    const ext = new Map<string, string>();
    for (const e of childrenNamed(el, 'extensions')) {
      for (let i = 0; i < e.childNodes.length; i++) {
        const c = e.childNodes[i];
        if (c && c.nodeType === 1 && (c as Element).namespaceURI === GPX_NS) ext.set(localName(c as Element), c.textContent?.trim() ?? '');
      }
    }
    return propsFrom((k) => {
      if (k.startsWith('ardudeck:')) return ext.get(k.slice(9));
      if (k === 'name') return childText(el, 'name');
      if (k === 'description') return childText(el, 'desc') ?? (ext.size ? undefined : childText(el, 'cmt'));
      if (k === 'time') return childText(el, 'time');
      if (k === 'ele') return childText(el, 'ele');
      if (k === 'role') return childText(el, 'type');
      return undefined;
    });
  };
  for (const w of descendants(doc, 'wpt')) {
    const p = attrPoint(w);
    if (p) out.push({ kind: 'point', point: p, props: elProps(w) });
  }
  for (const r of descendants(doc, 'rte')) {
    const path = childrenNamed(r, 'rtept').map(attrPoint).filter((p): p is GuideLatLng => p !== null);
    if (path.length >= 2) out.push({ kind: 'line', path, props: elProps(r) });
  }
  for (const trk of descendants(doc, 'trk')) {
    const props = elProps(trk);
    const area = childText(trk, 'type') === 'area';
    for (const seg of childrenNamed(trk, 'trkseg')) {
      const path = childrenNamed(seg, 'trkpt').map(attrPoint).filter((p): p is GuideLatLng => p !== null);
      if (area && path.length >= 4) {
        out.push({ kind: 'polygon', polygon: openRing(path), holes: [], props });
      } else if (path.length >= 2) {
        out.push({ kind: 'line', path, props });
      }
    }
  }
  return out;
}

function splitCsvLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

/** Splits into records while keeping line breaks inside quoted fields. */
function csvRecords(content: string): string[] {
  const records: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < content.length; i++) {
    const c = content[i]!;
    if (c === '"') quoted = !quoted;
    if (!quoted && (c === '\n' || c === '\r')) {
      if (c === '\r' && content[i + 1] === '\n') i++;
      if (cur.trim()) records.push(cur);
      cur = '';
    } else cur += c;
  }
  if (cur.trim()) records.push(cur);
  return records;
}

const CSV_COLUMNS: Record<string, RegExp> = {
  lat: /^(lat|latitude|y|breite|breitengrad|широта|纬度|緯度|enlem|latitud)$/i,
  lng: /^(lon|lng|long|longitude|x|länge|laenge|längengrad|довгота|经度|經度|boylam|longitud)$/i,
  name: /^(name|label|title|id|bezeichnung|nom|nombre|isim|ad|назва|名称|名稱)$/i,
  notes: /^(notes?|description|desc|comment|bemerkung|notiz|remarque|nota|not|примітка|备注|備註)$/i,
  alt: /^(alt|altitude|altitude_msl_m|ele|elevation|height|höhe|hoehe|altitud|yükseklik|висота|高度)$/i,
  altRel: /^(altitude_rel_m|alt_rel|relative_alt)$/i,
  time: /^(time|time_utc|timestamp|date|datetime|zeit|heure|hora|zaman|час|时间|時間)$/i,
  role: /^role$/i,
  color: /^(colou?r|marker-color)$/i,
  icon: /^(icon|symbol|sym)$/i,
  vehicle: /^vehicle$/i,
  setId: /^set_id$/i,
  setName: /^set_name$/i,
  pointIndex: /^point_index$/i,
};

function parseCsvShapes(content: string): ParsedShape[] {
  const records = csvRecords(content.replace(/^﻿/, ''));
  if (records.length === 0) throw new Error('empty-file');
  const head = records[0]!;
  const sep = ['\t', ';', ','].map((s) => [s, head.split(s).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const header = splitCsvLine(head, sep).map((h) => h.trim());
  const col: Record<string, number> = {};
  for (const [key, re] of Object.entries(CSV_COLUMNS)) {
    const idx = header.findIndex((h) => re.test(h));
    if (idx >= 0) col[key] = idx;
  }
  if (col.lat === undefined || col.lng === undefined) throw new Error('csv-no-coordinates');
  const out: ParsedShape[] = [];
  for (const rec of records.slice(1, MAX_SHAPES + 1)) {
    const cells = splitCsvLine(rec, sep);
    const cell = (key: string) => (col[key] !== undefined ? cells[col[key]!]?.trim().replace(/^'(?=[=+\-@])/, '') : undefined);
    const lat = parseNum(cell('lat'));
    const lng = parseNum(cell('lng'));
    if (lat === undefined || lng === undefined || !validLatLng(lat, lng)) continue;
    const props = propsFrom((k) => {
      switch (k) {
        case 'name': return cell('name');
        case 'notes': return cell('notes');
        case 'time': return cell('time');
        case 'ardudeck:altAmslM': return cell('alt');
        case 'ardudeck:altRelM': return cell('altRel');
        case 'role': return cell('role');
        case 'color': return cell('color');
        case 'icon': return cell('icon');
        case 'vehicle': return cell('vehicle');
        case 'setId': return cell('setId');
        case 'setName': return cell('setName');
        case 'pointIndex': return cell('pointIndex');
        default: return undefined;
      }
    });
    out.push({ kind: 'point', point: { lat, lng }, props });
  }
  return out;
}

/** Throws Error('invalid-file' | 'empty-file' | 'csv-no-coordinates') for a file it cannot read. */
export function parseGuideFile(content: string, format: GuideImportFormat): ParsedShape[] {
  switch (format) {
    case 'kml': return parseKmlShapes(content);
    case 'geojson': return parseGeoJsonShapes(content);
    case 'gpx': return parseGpxShapes(content);
    case 'csv': return parseCsvShapes(content);
  }
}

export function guideImportFormatFor(fileName: string): GuideImportFormat | null {
  const ext = fileName.toLowerCase().replace(/^.*\./, '');
  if (ext === 'kml' || ext === 'kmz') return 'kml';
  if (ext === 'geojson' || ext === 'json' || ext === 'shp' || ext === 'zip') return 'geojson';
  if (ext === 'gpx') return 'gpx';
  if (ext === 'csv' || ext === 'txt' || ext === 'tsv') return 'csv';
  return null;
}
