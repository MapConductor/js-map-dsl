/**
 * The file of `Markers { source = "./stations.csv" }`: its markers, as data
 * (the integrations make the SDK's MarkerStates of them, so this file does not
 * import the SDK).
 *
 * - GeoJSON (`.geojson`, or JSON with a `type`): each Point (and each point of
 *   a MultiPoint). `properties` become the marker's `extra`, the feature's
 *   `id` its id.
 * - CSV (`.csv`): a header row, then one marker per row. Text in `"…"` may
 *   hold commas, line breaks and `""`.
 * - JSON: an array of objects.
 *
 * In CSV and JSON the coordinate is the `latitude` and `longitude` fields
 * (also `lat`, and `lng` / `lon` / `long`), or `position: { latitude,
 * longitude }`. The other fields are the marker's `extra`, `id` its id. A CSV
 * cell that is a number (as written: `12.5`, not `012`) is read as one.
 */

export interface MarkerRecord {
  /** The file's id of the marker, if it has one. */
  id: string | null;
  position: { latitude: number; longitude: number };
  extra: Record<string, unknown>;
}

export interface MarkerData {
  markers: MarkerRecord[];
  /** Rows or features without a coordinate (left out). */
  skipped: number;
}

const LATITUDE = ['latitude', 'lat'];
const LONGITUDE = ['longitude', 'lng', 'lon', 'long'];

/** The markers of a file's text. `url` tells the format by its extension (`.csv`, `.geojson`, `.json`). */
export function parseMarkerData(text: string, url: string): MarkerData {
  const path = url.split(/[?#]/)[0]!.toLowerCase();
  if (path.endsWith('.csv') || path.endsWith('.tsv')) return fromRows(parseCsv(text, path.endsWith('.tsv') ? '\t' : ','));
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new Error(`${url} is not JSON${path.endsWith('.json') || path.endsWith('.geojson') ? '' : ' (a CSV file ends with .csv)'}: ${e instanceof Error ? e.message : e}`);
  }
  if (Array.isArray(json)) return fromObjects(json);
  if (json && typeof json === 'object' && typeof (json as { type?: unknown }).type === 'string') return fromGeoJson(json as GeoJson);
  throw new Error(`${url}: expected a GeoJSON object or an array of objects`);
}

// ------------------------------------------------------------------ GeoJSON

interface GeoJson {
  type: string;
  features?: GeoJson[];
  geometry?: GeoJson | null;
  geometries?: GeoJson[];
  coordinates?: unknown;
  properties?: Record<string, unknown> | null;
  id?: string | number;
}

function fromGeoJson(root: GeoJson): MarkerData {
  const markers: MarkerRecord[] = [];
  let skipped = 0;
  const features = root.type === 'FeatureCollection' ? (root.features ?? []) : root.type === 'Feature' ? [root] : [{ type: 'Feature', geometry: root }];
  for (const feature of features) {
    const points = pointsOf(feature.geometry ?? null);
    if (!points.length) {
      skipped++;
      continue;
    }
    const id = feature.id === undefined || feature.id === null ? null : String(feature.id);
    points.forEach((position, i) => {
      markers.push({ id: id !== null && points.length > 1 ? `${id}-${i}` : id, position, extra: { ...(feature.properties ?? {}) } });
    });
  }
  return { markers, skipped };
}

function pointsOf(geometry: GeoJson | null): { latitude: number; longitude: number }[] {
  if (!geometry) return [];
  const at = (c: unknown) => {
    const [lng, lat] = Array.isArray(c) ? c : [];
    return typeof lat === 'number' && typeof lng === 'number' && valid(lat, lng) ? [{ latitude: lat, longitude: lng }] : [];
  };
  switch (geometry.type) {
    case 'Point': return at(geometry.coordinates);
    case 'MultiPoint': return Array.isArray(geometry.coordinates) ? geometry.coordinates.flatMap(at) : [];
    case 'GeometryCollection': return (geometry.geometries ?? []).flatMap(pointsOf);
    default: return [];
  }
}

// ------------------------------------------------------------------ rows

function fromObjects(items: unknown[]): MarkerData {
  const markers: MarkerRecord[] = [];
  let skipped = 0;
  for (const item of items) {
    const m = item && typeof item === 'object' && !Array.isArray(item) ? fromObject(item as Record<string, unknown>) : null;
    if (m) markers.push(m);
    else skipped++;
  }
  return { markers, skipped };
}

function fromRows(rows: string[][]): MarkerData {
  const [header, ...body] = rows;
  if (!header) return { markers: [], skipped: 0 };
  const names = header.map((h) => h.trim());
  const objects = body
    .filter((row) => row.some((cell) => cell.trim() !== ''))
    .map((row) => Object.fromEntries(names.map((name, i) => [name, cellValue(row[i] ?? '')])));
  return fromObjects(objects);
}

function fromObject(o: Record<string, unknown>): MarkerRecord | null {
  const key = (candidates: string[]) => Object.keys(o).find((k) => candidates.includes(k.toLowerCase()));
  let latitude: number;
  let longitude: number;
  const extra = { ...o };
  const nested = o.position as { latitude?: unknown; longitude?: unknown } | undefined;
  if (nested && typeof nested === 'object') {
    latitude = Number(nested.latitude);
    longitude = Number(nested.longitude);
    delete extra.position;
  } else {
    const latKey = key(LATITUDE);
    const lngKey = key(LONGITUDE);
    if (!latKey || !lngKey) return null;
    latitude = numberOf(o[latKey]);
    longitude = numberOf(o[lngKey]);
    delete extra[latKey];
    delete extra[lngKey];
  }
  if (!valid(latitude, longitude)) return null;
  const id = o.id === undefined || o.id === null || o.id === '' ? null : String(o.id);
  delete extra.id;
  return { id, position: { latitude, longitude }, extra };
}

const numberOf = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);

const valid = (lat: number, lng: number): boolean =>
  Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;

/** A CSV cell: a number when it is written as one (`12.5`, `-3`; not `012` or `1e3`), else its text. */
function cellValue(cell: string): string | number {
  return /^-?(0|[1-9]\d*)(\.\d+)?$/.test(cell.trim()) ? Number(cell) : cell;
}

/** RFC 4180 CSV: `"…"` holds the separator, line breaks and `""` (a quote). */
export function parseCsv(text: string, separator = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cell += c;
      }
    } else if (c === '"' && cell === '') {
      quoted = true;
    } else if (c === separator) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += c;
    }
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
