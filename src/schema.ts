/**
 * What a ```mapconductor block can name: elements, their properties and events,
 * value constructors and constants. The names are Android's (MAP_DSL.md).
 *
 * Imported on the server (build) and in the browser (interpreter): data only.
 */

/** How a property's value is checked and turned into the element's params. */
export type ValueType =
  | 'string'
  | 'number'
  | 'int'
  | 'bool'
  | 'geo'
  | 'geoList'
  | 'holes'
  | 'bounds'
  | 'color'
  | 'dp'
  | 'icon'
  /** `"right top"`: a place on the map, as `"<left|center|right> <top|center|bottom>"`. */
  | 'screenPosition'
  /** `Offset(x, y)`: a point on an image, as fractions of its width and height. */
  | 'offset'
  | 'animation'
  | 'camera'
  | 'rasterSource'
  | 'design'
  | 'markerRef'
  | 'tileScheme'
  | 'attributionRules'
  /**
   * `[ClusterIcon(minCount = 10, icon = ImageIcon("./m.png")), …]`: the icon of a
   * cluster by how many markers it holds (MarkerClusterGroup's `clusterIcons`).
   */
  | 'clusterIcons'
  /**
   * `[HeatmapPointState(position = …, weight = …), …]`: the points of
   * `HeatmapPoints` (Android's `HeatmapPoints(states: List<HeatmapPointState>)`).
   */
  | 'heatmapPointStates'
  /**
   * `extra { name = "…" }`: what a marker carries for the page (Android's
   * `extra: Serializable?`), read as `marker.extra.name`. Text, numbers,
   * true/false, null, lists and named values inside.
   */
  | 'extra'
  | 'inlineMarkdown'
  /** A color as an 0xAARRGGBB number (what Android's `Int` colors are; extensions use it). */
  | 'argb'
  /**
   * A data file: a URL, or a path relative to the Markdown document, which the
   * build serves as a file of the site. Written as a string literal.
   */
  | 'asset'
  /**
   * A MapLibre style (style.json): a file as `asset`, whose relative references
   * (`geopackage://./x.gpkg`, `pmtiles://./x.pmtiles`, tile URLs, glyphs,
   * sprite) are resolved from the style's own folder by the build.
   */
  | 'style';

/**
 * What an event hands its handler. `event`: a shape's click, Android's
 * `PolylineEvent` etc. (`event.state`, `event.clicked`). `feature`: a feature of a data layer and
 * where it was clicked (Android's `onClick: (feature, position) -> Unit` of
 * GeoJSONLayerState / KMLLayerState).
 */
export type EventArg = 'state' | 'point' | 'camera' | 'none' | 'feature' | 'event';

/** How many parameters a handler of each kind may name. */
export const EVENT_PARAMS: Record<EventArg, number> = { state: 1, point: 1, camera: 1, none: 0, feature: 2, event: 1 };

export interface ElementDef {
  /** The custom element the build writes. */
  tag: string;
  /** DSL name -> type. */
  props: Record<string, ValueType>;
  /** At least one name of each group must be given. */
  required: string[][];
  events: Record<string, EventArg>;
  /** InfoBubble: has `content { … }`. */
  content?: boolean;
  /** DSL name -> the element's params key, where they differ. */
  paramName?: Record<string, string>;
  /** The module that defines `tag` in the browser (an extension's element; the core's are always loaded). */
  client?: string;
  /**
   * False when the element reads its params once (most extension layers): the
   * interpreter then replaces it when they change, rather than setting them.
   */
  liveParams?: boolean;
  /** The elements it may hold (`MarkerClusterGroup { Marker { … } }`). None by default. */
  children?: string[];
  /** It is the map scope of its children (the server writes `data-mc-map` on it, as the cluster group's component does). */
  mapScope?: boolean;
  /**
   * Whose states its `state` events hand over, when that is not the element
   * itself (`Markers`: each of its markers', a `Marker`'s state).
   */
  stateKind?: string;
}

/**
 * What a package's `dsl` entry exports as default (found through the
 * `"mapconductor": { "dsl": "./dsl" }` field of its package.json): its map
 * views, its elements, or both. Data only: no function of a package runs
 * while a block is evaluated.
 */
export interface DslModule {
  mapViews?: MapViewDefinition[];
  elements?: Record<string, ElementDef>;
}

/** A map view a provider package offers (see astro-for-maplibre's `dsl` entry). */
export interface MapViewDefinition {
  /** The element name in the DSL: `MapLibreMapView`. */
  name: string;
  tag: string;
  /** The module that defines `tag` in the browser. */
  client: string;
  /** `mapDesign` constants: `MapLibreDesign.OsmBrightJa` -> the element's encoded design. */
  designs: { namespace: string; values: Record<string, unknown> };
  /**
   * Params the build reads from the site's environment rather than the Markdown:
   * `{ apiKey: 'PUBLIC_ARCGIS_API_KEY' }`. Only `PUBLIC_` variables (they reach the
   * browser, as Astro's own `PUBLIC_` variables do).
   */
  envParams?: Record<string, string>;
}

const shape = { strokeColor: 'color', strokeWidth: 'dp', zIndex: 'int', clickable: 'bool' } as const;

export const ELEMENTS: Record<string, ElementDef> = {
  /**
   * A round button over the map that puts it back as the block wrote it: the
   * initial camera and design, every var as declared (so the elements' params
   * too). Not an Android element: a map in a document needs a way back.
   */
  ResetButton: {
    tag: 'mc-reset-button',
    props: { position: 'screenPosition', label: 'string' },
    required: [],
    events: {},
  },
  Marker: {
    tag: 'mc-marker',
    props: {
      id: 'string', position: 'geo', zIndex: 'int', clickable: 'bool', draggable: 'bool', icon: 'icon', animation: 'animation',
      extra: 'extra',
    },
    required: [['position']],
    events: {
      onClick: 'state', onDragStart: 'state', onDrag: 'state', onDragEnd: 'state', onAnimateStart: 'state', onAnimateEnd: 'state',
    },
  },
  /**
   * Android's `Markers(states)`, its states read from a file: a GeoJSON file
   * (its points), a CSV file (a header row; `latitude` and `longitude`
   * columns) or a JSON array of objects (the same fields). The other
   * properties or columns become each marker's `extra`, an `id` its id. The
   * properties here are every marker's; the events hand over the marker.
   */
  Markers: {
    tag: 'mc-markers',
    props: { id: 'string', source: 'asset', icon: 'icon', zIndex: 'int', clickable: 'bool', draggable: 'bool' },
    required: [['source']],
    events: { onClick: 'state', onDragStart: 'state', onDrag: 'state', onDragEnd: 'state' },
    // The element reads its file once (a changed property makes it again).
    liveParams: false,
    stateKind: 'Marker',
  },
  Circle: {
    tag: 'mc-circle',
    props: { id: 'string', center: 'geo', radiusMeters: 'number', fillColor: 'color', geodesic: 'bool', ...shape },
    required: [['center'], ['radiusMeters']],
    events: { onClick: 'event' },
  },
  Polyline: {
    tag: 'mc-polyline',
    props: { id: 'string', points: 'geoList', bounds: 'bounds', geodesic: 'bool', ...shape },
    required: [['points', 'bounds']],
    events: { onClick: 'event' },
  },
  Polygon: {
    tag: 'mc-polygon',
    props: { id: 'string', points: 'geoList', holes: 'holes', bounds: 'bounds', fillColor: 'color', geodesic: 'bool', ...shape },
    required: [['points', 'bounds']],
    events: { onClick: 'event' },
  },
  Rectangle: {
    tag: 'mc-rectangle',
    props: { id: 'string', bounds: 'bounds', fillColor: 'color', ...shape },
    required: [['bounds']],
    events: { onClick: 'event' },
  },
  GroundImage: {
    tag: 'mc-ground-image',
    props: { id: 'string', bounds: 'bounds', imageUrl: 'asset', opacity: 'number', clickable: 'bool' },
    required: [['bounds'], ['imageUrl']],
    events: { onClick: 'event' },
  },
  RasterLayer: {
    tag: 'mc-raster-layer',
    props: { id: 'string', source: 'rasterSource', opacity: 'number', visible: 'bool', zIndex: 'int' },
    required: [['source']],
    events: {},
  },
  InfoBubble: {
    tag: 'mc-info-bubble',
    props: { id: 'string', marker: 'markerRef', position: 'geo' },
    required: [['marker', 'position']],
    events: {},
    content: true,
  },
};

export const MAP_VIEW_PROPS: Record<string, ValueType> = { id: 'string', cameraPosition: 'camera', mapDesign: 'design' };
export const MAP_VIEW_PARAM_NAME: Record<string, string> = { mapDesign: 'mapDesignType' };
export const MAP_VIEW_EVENTS: Record<string, EventArg> = {
  onMapClick: 'point',
  onMapLongClick: 'point',
  onCameraMoveStart: 'camera',
  onCameraMoveEnd: 'camera',
  onMapLoaded: 'none',
};

/** Value constructors: argument name -> type. Positional arguments only where `positional` says. */
export interface CtorDef {
  args: Record<string, ValueType>;
  required: string[];
  /** The argument names in order, for positional calls (GeoPoint and its factories). */
  positional?: string[];
}

export const CTORS: Record<string, CtorDef> = {
  GeoPoint: {
    args: { latitude: 'number', longitude: 'number', altitude: 'number' },
    required: ['latitude', 'longitude'],
    positional: ['latitude', 'longitude', 'altitude'],
  },
  'GeoPoint.fromLatLong': {
    args: { latitude: 'number', longitude: 'number' },
    required: ['latitude', 'longitude'],
    positional: ['latitude', 'longitude'],
  },
  'GeoPoint.fromLongLat': {
    args: { longitude: 'number', latitude: 'number' },
    required: ['longitude', 'latitude'],
    positional: ['longitude', 'latitude'],
  },
  MapCameraPosition: {
    args: { position: 'geo', zoom: 'number', bearing: 'number', tilt: 'number' },
    required: ['position'],
  },
  DefaultMarkerIcon: {
    args: {
      fillColor: 'color', strokeColor: 'color', strokeWidth: 'dp', scale: 'number', label: 'string', labelTextColor: 'color',
      labelPosition: 'string',
    },
    required: [],
  },
  /**
   * Android's `ImageIcon(imageUrl, …)`: an image file (a URL, or a path relative
   * to the document, which the build serves) as the marker.
   */
  ImageIcon: {
    args: {
      imageUrl: 'asset', iconSize: 'dp', scale: 'number', anchor: 'offset', infoAnchor: 'offset', label: 'string',
      labelTextColor: 'color', labelStrokeColor: 'color', labelPosition: 'string',
    },
    required: ['imageUrl'],
    positional: ['imageUrl'],
  },
  Offset: { args: { x: 'number', y: 'number' }, required: ['x', 'y'], positional: ['x', 'y'] },
  GeoRectBounds: { args: { southWest: 'geo', northEast: 'geo' }, required: ['southWest', 'northEast'] },
  'RasterLayerSource.UrlTemplate': {
    args: {
      template: 'string', tileSize: 'int', minZoom: 'int', maxZoom: 'int', scheme: 'tileScheme', attributionRules: 'attributionRules',
    },
    required: ['template'],
  },
  'RasterLayerSource.TileJson': { args: { url: 'string' }, required: ['url'] },
  'RasterLayerSource.ArcGisService': { args: { serviceUrl: 'string' }, required: ['serviceUrl'] },
  AttributionRule: {
    args: { attribution: 'inlineMarkdown', minZoom: 'int', maxZoom: 'int', bounds: 'bounds' },
    required: ['attribution'],
  },
  /**
   * One step of `clusterIcons`: clusters of `minCount` markers or more (up to
   * the next step) are drawn with `icon`, the count as its label.
   */
  ClusterIcon: { args: { minCount: 'int', icon: 'icon' }, required: ['minCount', 'icon'] },
  /** One point of `HeatmapPoints`: Android's `HeatmapPointState(position, weight = 1.0, id)`. */
  HeatmapPointState: {
    args: { position: 'geo', weight: 'number', id: 'string' },
    required: ['position'],
    positional: ['position', 'weight'],
  },
};
CTORS.ColorDefaultIcon = CTORS.DefaultMarkerIcon;

/** Android's Compose `Color` names. */
export const COLORS: Record<string, string> = {
  Black: '#000000',
  DarkGray: '#444444',
  Gray: '#888888',
  LightGray: '#cccccc',
  White: '#ffffff',
  Red: '#ff0000',
  Green: '#00ff00',
  Blue: '#0000ff',
  Yellow: '#ffff00',
  Cyan: '#00ffff',
  Magenta: '#ff00ff',
  Transparent: '#00000000',
};

export const ENUMS: Record<string, string[]> = {
  MarkerAnimation: ['Drop', 'Bounce'],
  TileScheme: ['XYZ', 'TMS'],
};

/** The closest of `candidates` to `name`, for "did you mean". */
export function closest(name: string, candidates: Iterable<string>): string | null {
  let best: string | null = null;
  let bestScore = Infinity;
  for (const c of candidates) {
    const d = distance(name.toLowerCase(), c.toLowerCase());
    if (d < bestScore) {
      bestScore = d;
      best = c;
    }
  }
  return best !== null && bestScore <= Math.max(2, Math.floor(name.length / 3)) ? best : null;
}

function distance(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}
