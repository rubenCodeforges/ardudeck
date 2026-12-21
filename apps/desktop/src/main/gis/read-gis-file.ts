import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import type { GuideImportFormat } from '../../shared/guide-files.js';

export type GisFileResult =
  | { success: true; format: GuideImportFormat; content: string; fileName: string }
  | { success: false; error: string };

const MAX_TEXT_BYTES = 64 * 1024 * 1024;

/** Reads a GIS file as text the renderer can parse: KMZ unzips to KML, a Shapefile (or a zip of one) converts to GeoJSON. */
export async function readGisFile(filePath: string, messages: { noKmlInKmz: string; noShpInZip: string; noShapefileGeometry: string; tooLarge: string }): Promise<GisFileResult> {
  const ext = extname(filePath).replace(/^\./, '').toLowerCase();
  const fileName = basename(filePath);

  if (ext === 'kmz') {
    const AdmZip = (await import('adm-zip')).default;
    const zip = new AdmZip(filePath);
    const kml = zip.getEntries().find((e) => e.entryName.toLowerCase().endsWith('.kml'));
    if (!kml) return { success: false, error: messages.noKmlInKmz };
    return { success: true, format: 'kml', content: kml.getData().toString('utf-8'), fileName };
  }

  if (ext === 'shp' || ext === 'zip') {
    const { shapefileToGeoJson } = await import('./shapefile-to-geojson.js');
    let shp: Uint8Array;
    let prj: string | undefined;
    if (ext === 'shp') {
      shp = new Uint8Array(await readFile(filePath));
      try { prj = await readFile(filePath.replace(/\.shp$/i, '.prj'), 'utf-8'); } catch { prj = undefined; }
    } else {
      const AdmZip = (await import('adm-zip')).default;
      const entries = new AdmZip(filePath).getEntries();
      const shpEntry = entries.find((e) => e.entryName.toLowerCase().endsWith('.shp'));
      if (!shpEntry) return { success: false, error: messages.noShpInZip };
      const base = shpEntry.entryName.replace(/\.shp$/i, '').toLowerCase();
      const prjEntry = entries.find((e) => e.entryName.toLowerCase() === `${base}.prj`);
      shp = new Uint8Array(shpEntry.getData());
      prj = prjEntry ? prjEntry.getData().toString('utf-8') : undefined;
    }
    const { geojson, featureCount } = shapefileToGeoJson(shp, prj);
    if (featureCount === 0) return { success: false, error: messages.noShapefileGeometry };
    return { success: true, format: 'geojson', content: JSON.stringify(geojson), fileName };
  }

  const buf = await readFile(filePath);
  if (buf.byteLength > MAX_TEXT_BYTES) return { success: false, error: messages.tooLarge };
  const content = buf.toString('utf-8');
  const format: GuideImportFormat = ext === 'kml' ? 'kml'
    : ext === 'gpx' ? 'gpx'
    : ext === 'csv' || ext === 'tsv' || ext === 'txt' ? 'csv'
    : content.trimStart().startsWith('<') ? (/<gpx[\s>]/i.test(content.slice(0, 2000)) ? 'gpx' : 'kml')
    : 'geojson';
  return { success: true, format, content, fileName };
}
