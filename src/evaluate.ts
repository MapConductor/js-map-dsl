/**
 * Evaluates a ```mapconductor syntax tree: the static check at build time, the
 * elements of the map for given vars (build and browser), and event handlers
 * (browser). No JavaScript is run: only the names in schema.ts are reachable.
 */
import type { ClusterIconStep } from './cluster';
import {
  MapDslError,
  type ChildStmt,
  type ElementNode,
  type Event,
  type Expr,
  type HandlerStmt,
  type Pos,
  type Program,
} from './ast';
import { inlineMarkdownToHtml } from './markdown';
import {
  CTORS,
  COLORS,
  ELEMENTS,
  ENUMS,
  EVENT_PARAMS,
  MAP_VIEW_EVENTS,
  MAP_VIEW_PARAM_NAME,
  MAP_VIEW_PROPS,
  closest,
  type ElementDef,
  type EventArg,
  type MapViewDefinition,
  type ValueType,
} from './schema';

// ------------------------------------------------------------------ values

export type Value =
  | null
  | number
  | string
  | boolean
  | { k: 'geo'; lat: number; lng: number; alt?: number }
  | { k: 'list'; items: Value[] }
  | { k: 'obj'; name: string; args: Record<string, Value> }
  | { k: 'enum'; ns: string; name: string }
  | { k: 'color'; css: string }
  | { k: 'dp'; v: number }
  /** A MarkerState etc. handed to an event (browser only). */
  | { k: 'state'; kind: string; id: string; ref: unknown };

type Obj<K extends string> = Extract<Value, { k: K }>;
const isK = <K extends string>(v: Value, k: K): v is Obj<K> =>
  typeof v === 'object' && v !== null && (v as { k: string }).k === k;

/** Reads and writes the properties of a state an event handed over (the browser's side). */
export interface StateAccess {
  read(kind: string, state: unknown, prop: string): Value;
  write(kind: string, state: unknown, prop: string, value: Value, type: ValueType, pos: Pos): void;
}

export interface EvalContext {
  /** Prefix of the keys of elements without an `id`. */
  mapId: string;
  /** The map view's provider definition (its design constants). Null in the browser. */
  mapView: MapViewDefinition | null;
  vars: Map<string, Value>;
  states?: StateAccess;
  /** The elements a block can use: the core's and the extensions'. Default: the core's. */
  elements?: Record<string, ElementDef>;
  /** `asset` values -> the URL the element gets (build time). Default: as written. */
  resolveAsset?: (path: string, pos: Pos, kind: 'file' | 'style') => string;
}

const elementsOf = (ctx: EvalContext): Record<string, ElementDef> => ctx.elements ?? ELEMENTS;

interface Scope {
  ctx: EvalContext;
  locals: Map<string, Value>;
}

function describeValue(v: Value): string {
  if (v === null) return 'null';
  if (typeof v !== 'object') return typeof v === 'string' ? `the string "${v}"` : `${typeof v} ${String(v)}`;
  switch (v.k) {
    case 'geo': return 'a coordinate';
    case 'list': return 'a list';
    case 'obj': return v.name;
    case 'enum': return `${v.ns}.${v.name}`;
    case 'color': return 'a color';
    case 'dp': return `${v.v}.dp`;
    case 'state': return `a ${v.kind}'s state`;
  }
}

export function valuesEqual(a: Value, b: Value): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (a.k !== b.k) return false;
  switch (a.k) {
    case 'geo': {
      const o = b as Obj<'geo'>;
      return a.lat === o.lat && a.lng === o.lng && (a.alt ?? 0) === (o.alt ?? 0);
    }
    case 'list': {
      const o = b as Obj<'list'>;
      return a.items.length === o.items.length && a.items.every((x, i) => valuesEqual(x, o.items[i]));
    }
    case 'obj': {
      const o = b as Obj<'obj'>;
      const keys = new Set([...Object.keys(a.args), ...Object.keys(o.args)]);
      return a.name === o.name && [...keys].every((k) => valuesEqual(a.args[k] ?? null, o.args[k] ?? null));
    }
    case 'enum': {
      const o = b as Obj<'enum'>;
      return a.ns === o.ns && a.name === o.name;
    }
    case 'color': return a.css.toLowerCase() === (b as Obj<'color'>).css.toLowerCase();
    case 'dp': return a.v === (b as Obj<'dp'>).v;
    case 'state': {
      const o = b as Obj<'state'>;
      return a.kind === o.kind && a.id === o.id;
    }
  }
}

// ------------------------------------------------------------------ expressions

function constant(path: string[], scope: Scope, pos: Pos): Value | undefined {
  const [ns, name] = path;
  if (ns === 'Color') {
    if (path.length !== 2 || !(name in COLORS)) {
      throw new MapDslError(`Unknown color Color.${name ?? ''}${hint(name, Object.keys(COLORS), 'Color.')}`, pos);
    }
    return { k: 'color', css: COLORS[name] };
  }
  if (ns in ENUMS) {
    if (path.length !== 2 || !ENUMS[ns].includes(name)) {
      throw new MapDslError(`Unknown ${ns}.${name ?? ''}${hint(name, ENUMS[ns], `${ns}.`)}`, pos);
    }
    return { k: 'enum', ns, name };
  }
  const designs = scope.ctx.mapView?.designs;
  if (designs && ns === designs.namespace) {
    if (path.length !== 2 || !(name in designs.values)) {
      throw new MapDslError(`Unknown ${ns}.${name ?? ''}${hint(name, Object.keys(designs.values), `${ns}.`)}`, pos);
    }
    return { k: 'enum', ns, name };
  }
  return undefined;
}

function hint(name: string | undefined, candidates: Iterable<string>, prefix = ''): string {
  if (!name) return '';
  const c = closest(name, candidates);
  return c ? ` (did you mean ${prefix}${c}?)` : '';
}

function resolveRef(path: string[], scope: Scope, pos: Pos): Value {
  const [head, ...rest] = path;
  let value: Value;
  if (scope.locals.has(head)) {
    value = scope.locals.get(head)!;
  } else if (scope.ctx.vars.has(head)) {
    value = scope.ctx.vars.get(head)!;
  } else {
    const c = constant(path, scope, pos);
    if (c !== undefined) return c;
    const names = [...scope.locals.keys(), ...scope.ctx.vars.keys()];
    throw new MapDslError(`Unknown name "${head}"${hint(head, names)}`, pos);
  }
  for (const prop of rest) value = readProp(value, prop, scope, pos);
  return value;
}

function readProp(value: Value, prop: string, scope: Scope, pos: Pos): Value {
  if (isK(value, 'geo')) {
    if (prop === 'latitude') return value.lat;
    if (prop === 'longitude') return value.lng;
    if (prop === 'altitude') return value.alt ?? 0;
  } else if (isK(value, 'obj') && value.name === EXTRA) {
    // A marker's extra (written, or a row of a file): a name it does not have is null.
    return value.args[prop] ?? null;
  } else if (isK(value, 'obj')) {
    // A constructed value has its constructor's arguments; one an event handed over (a feature), its own fields.
    const def = CTORS[value.name];
    if (def ? prop in def.args : prop in value.args) return value.args[prop] ?? null;
  } else if (isK(value, 'state')) {
    const def = elementsOf(scope.ctx)[value.kind];
    if (prop === 'id') return value.id;
    if (def && prop in def.props && scope.ctx.states) return scope.ctx.states.read(value.kind, value.ref, prop);
  }
  throw new MapDslError(`${describeValue(value)} has no property "${prop}"`, pos);
}

export function evalExpr(e: Expr, scope: Scope): Value {
  switch (e.t) {
    case 'num': return e.v;
    case 'str': return e.v;
    case 'bool': return e.v;
    case 'null': return null;
    case 'dp': return { k: 'dp', v: e.v };
    case 'tuple': {
      const nums = e.items.map((item) => {
        const v = evalExpr(item, scope);
        if (typeof v !== 'number') throw new MapDslError(`A coordinate holds numbers, not ${describeValue(v)}`, item.pos);
        return v;
      });
      return geo(nums[0], nums[1], nums[2], e.pos);
    }
    case 'list': return { k: 'list', items: e.items.map((item) => evalExpr(item, scope)) };
    case 'ref': return resolveRef(e.path, scope, e.pos);
    case 'cmp': {
      const same = valuesEqual(evalExpr(e.left, scope), evalExpr(e.right, scope));
      return e.op === '==' ? same : !same;
    }
    case 'call': return call(e, scope);
    case 'record': {
      const args: Record<string, Value> = {};
      for (const f of e.fields) args[f.name] = evalExpr(f.value, scope);
      return { k: 'obj', name: EXTRA, args };
    }
  }
}

function geo(lat: number, lng: number, alt: number | undefined, pos: Pos): Value {
  if (!(lat >= -90 && lat <= 90)) throw new MapDslError(`Latitude ${lat} is out of range (-90 to 90); a coordinate is (latitude, longitude)`, pos);
  if (!(lng >= -180 && lng <= 180)) throw new MapDslError(`Longitude ${lng} is out of range (-180 to 180)`, pos);
  return alt === undefined ? { k: 'geo', lat, lng } : { k: 'geo', lat, lng, alt };
}

function call(e: Extract<Expr, { t: 'call' }>, scope: Scope): Value {
  const def = CTORS[e.callee];
  if (!def) throw new MapDslError(`Unknown ${e.callee}(…)${hint(e.callee, Object.keys(CTORS))}`, e.pos);
  const args: Record<string, Value> = {};
  let positionalAt = 0;
  for (const arg of e.args) {
    let name = arg.name;
    if (name === null) {
      if (!def.positional) throw new MapDslError(`${e.callee}(…) takes named arguments (name = value)`, arg.value.pos);
      if (positionalAt >= def.positional.length) throw new MapDslError(`Too many arguments to ${e.callee}(…)`, arg.value.pos);
      name = def.positional[positionalAt++];
    } else if (!(name in def.args)) {
      throw new MapDslError(`${e.callee}(…) has no argument "${name}"${hint(name, Object.keys(def.args))}`, arg.value.pos);
    }
    if (name in args) throw new MapDslError(`Argument "${name}" is given twice`, arg.value.pos);
    args[name] = evalExpr(arg.value, scope);
  }
  for (const r of def.required) {
    if (args[r] === undefined) throw new MapDslError(`${e.callee}(…) needs ${r}`, e.pos);
  }
  if (e.callee.startsWith('GeoPoint')) {
    const num = (n: string) => {
      const v = args[n];
      if (v === undefined) return undefined;
      if (typeof v !== 'number') throw new MapDslError(`${n} is a number`, e.pos);
      return v;
    };
    return geo(num('latitude')!, num('longitude')!, num('altitude'), e.pos);
  }
  return { k: 'obj', name: e.callee === 'ColorDefaultIcon' ? 'DefaultMarkerIcon' : e.callee, args };
}

// ------------------------------------------------------------------ values in a bubble

/** `{{ quake.properties.mag }}` in a bubble's Markdown: a var, or a property of one. */
const VALUE_REF = /\{\{([^{}]*)\}\}/g;
const VALUE_PATH = /^\s*([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)\s*$/;

/** The `{{ … }}` of a bubble's text: where each is and the path it reads. */
export function valueRefs(text: string): { start: number; end: number; path: string | null; raw: string }[] {
  return [...text.matchAll(VALUE_REF)].map((m) => ({
    start: m.index!,
    end: m.index! + m[0].length,
    path: VALUE_PATH.exec(m[1]!)?.[1] ?? null,
    raw: m[0],
  }));
}

/** A bubble's Markdown without its code (fenced blocks and `inline code`), where `{{ … }}` stays as written. */
export function withoutCode(markdown: string): string {
  return markdown
    .replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[^\n]*$|(?![\s\S]))/gm, '')
    .replace(/(`+)[\s\S]*?\1/g, '');
}

/**
 * What `{{ path }}` shows now: text, a number, true/false, a coordinate as
 * "lat, lng". Nothing for null, or when a part of the path is null (a bubble on
 * a var that is being cleared).
 */
export function valueText(path: string, ctx: EvalContext): string {
  let v: Value;
  try {
    v = resolveRef(path.split('.'), { ctx, locals: new Map() }, { line: 0, column: 0 });
  } catch {
    return '';
  }
  if (v === null) return '';
  if (typeof v !== 'object') return String(v);
  switch (v.k) {
    case 'geo': return `${v.lat}, ${v.lng}`;
    case 'color': return v.css;
    case 'enum': return v.name;
    case 'dp': return String(v.v);
    case 'state': return v.id;
    default: return '';
  }
}

// ------------------------------------------------------------------ to params

const HEX_COLOR = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

/** A value as the element's params hold it (what the `.astro` components write). */
export function toParam(v: Value, type: ValueType, pos: Pos, ctx: EvalContext): unknown {
  const bad = (want: string): never => {
    throw new MapDslError(`Expected ${want}, found ${describeValue(v)}`, pos);
  };
  if (v === null) return null;
  switch (type) {
    case 'string': return typeof v === 'string' ? v : bad('a string');
    case 'number': return typeof v === 'number' ? v : bad('a number');
    case 'int': return typeof v === 'number' && Number.isInteger(v) ? v : bad('a whole number');
    case 'bool': return typeof v === 'boolean' ? v : bad('true or false');
    case 'geo':
      if (!isK(v, 'geo')) return bad('a coordinate such as (36.238, 137.969)');
      return v.alt === undefined ? { latitude: v.lat, longitude: v.lng } : { latitude: v.lat, longitude: v.lng, altitude: v.alt };
    case 'geoList':
      if (!isK(v, 'list')) return bad('a list of coordinates such as [(36.23, 137.96), (36.24, 137.97)]');
      return v.items.map((p) => toParam(p, 'geo', pos, ctx));
    case 'holes':
      if (!isK(v, 'list')) return bad('a list of coordinate lists');
      return v.items.map((ring) => toParam(ring, 'geoList', pos, ctx));
    case 'bounds':
      if (!isK(v, 'obj') || v.name !== 'GeoRectBounds') return bad('GeoRectBounds(southWest = …, northEast = …)');
      return { southWest: toParam(v.args.southWest, 'geo', pos, ctx), northEast: toParam(v.args.northEast, 'geo', pos, ctx) };
    case 'color':
      if (isK(v, 'color')) return v.css;
      if (typeof v === 'string' && HEX_COLOR.test(v)) return v;
      return bad('a color: "#rrggbb", "#rrggbbaa" or Color.Red');
    case 'dp': return isK(v, 'dp') ? v.v : bad('a length such as 4.dp');
    case 'icon': {
      if (isK(v, 'obj') && v.name === 'DefaultMarkerIcon') return { $mc: 'ColorDefaultIcon', v: [objParams(v, pos, ctx)] };
      if (!isK(v, 'obj') || v.name !== 'ImageIcon') return bad('DefaultMarkerIcon(…) or ImageIcon("./pin.png", …)');
      // js-sdk-core's `new ImageIcon(url, options)`.
      const { imageUrl, ...options } = objParams(v, pos, ctx);
      return { $mc: 'ImageIcon', v: [imageUrl, options] };
    }
    case 'screenPosition': {
      const words = typeof v === 'string' ? v.trim().split(/\s+/) : [];
      const ok = words.length === 2 && ['left', 'center', 'right'].includes(words[0]!) && ['top', 'center', 'bottom'].includes(words[1]!);
      return ok ? words.join(' ') : bad('a place such as "right top": "<left|center|right> <top|center|bottom>"');
    }
    case 'offset':
      if (!isK(v, 'obj') || v.name !== 'Offset') return bad('Offset(x, y)');
      return { x: toParam(v.args.x, 'number', pos, ctx), y: toParam(v.args.y, 'number', pos, ctx) };
    case 'animation':
      return isK(v, 'enum') && v.ns === 'MarkerAnimation' ? v.name : bad('MarkerAnimation.Drop or MarkerAnimation.Bounce');
    case 'tileScheme':
      return isK(v, 'enum') && v.ns === 'TileScheme' ? v.name : bad('TileScheme.XYZ or TileScheme.TMS');
    case 'camera':
      if (!isK(v, 'obj') || v.name !== 'MapCameraPosition') return bad('MapCameraPosition(position = …, zoom = …)');
      return objParams(v, pos, ctx);
    case 'rasterSource': {
      if (!isK(v, 'obj') || !v.name.startsWith('RasterLayerSource.')) {
        return bad('RasterLayerSource.UrlTemplate(…), RasterLayerSource.TileJson(…) or RasterLayerSource.ArcGisService(…)');
      }
      return { type: v.name.slice('RasterLayerSource.'.length), ...objParams(v, pos, ctx) };
    }
    case 'attributionRules':
      if (!isK(v, 'list')) return bad('a list of AttributionRule(…)');
      return v.items.map((rule) => {
        if (!isK(rule, 'obj') || rule.name !== 'AttributionRule') bad('AttributionRule(attribution = …)');
        return objParams(rule as Obj<'obj'>, pos, ctx);
      });
    case 'clusterIcons': {
      if (!isK(v, 'list')) return bad('a list of ClusterIcon(minCount = …, icon = …)');
      // Plain data, not the encoded icon: the browser makes one icon per count, with the count as its label.
      const steps = v.items.map((step): ClusterIconStep => {
        if (!isK(step, 'obj') || step.name !== 'ClusterIcon') bad('ClusterIcon(minCount = …, icon = …)');
        const { minCount, icon } = objParams(step as Obj<'obj'>, pos, ctx) as { minCount: number; icon: { $mc: string; v: unknown[] } };
        if (minCount < 1) throw new MapDslError(`minCount is a number of markers (1 or more), found ${minCount}`, pos);
        return icon.$mc === 'ImageIcon'
          ? { minCount, icon: { kind: 'ImageIcon', imageUrl: icon.v[0] as string, options: icon.v[1] as Record<string, unknown> } }
          : { minCount, icon: { kind: 'DefaultMarkerIcon', options: icon.v[0] as Record<string, unknown> } };
      });
      return steps.sort((a, b) => a.minCount - b.minCount);
    }
    case 'heatmapPointStates':
      if (!isK(v, 'list')) return bad('a list of HeatmapPointState(position = …, weight = …)');
      return v.items.map((point) => {
        if (!isK(point, 'obj') || point.name !== 'HeatmapPointState') bad('HeatmapPointState(position = …, weight = …)');
        return objParams(point as Obj<'obj'>, pos, ctx);
      });
    case 'extra':
      if (!isK(v, 'obj') || v.name !== EXTRA) return bad('extra { name = value }');
      return extraJs(v, pos);
    case 'inlineMarkdown': return typeof v === 'string' ? inlineMarkdownToHtml(v) : bad('a string');
    case 'design': {
      const designs = ctx.mapView?.designs;
      if (!designs) return bad('a design (not available here)');
      if (!isK(v, 'enum') || v.ns !== designs.namespace) return bad(`${designs.namespace}.…`);
      return designs.values[v.name];
    }
    case 'argb': {
      const css = isK(v, 'color') ? v.css : typeof v === 'string' && HEX_COLOR.test(v) ? v : bad('a color: "#rrggbb", "#rrggbbaa" or Color.Red');
      const hex = css.slice(1);
      const alpha = hex.length === 8 ? hex.slice(6) : 'ff';
      return parseInt(alpha + hex.slice(0, 6), 16) >>> 0;
    }
    case 'asset':
    case 'style':
      if (typeof v !== 'string') return bad('a file: a URL or a path relative to the document, as a string');
      return ctx.resolveAsset ? ctx.resolveAsset(v, pos, type === 'style' ? 'style' : 'file') : v;
    case 'markerRef':
      if (typeof v === 'string') return v;
      if (isK(v, 'state') && v.kind === 'Marker') return v.id;
      return bad('a marker: its id ("castle") or a var holding its state');
  }
}

/** The name of an `extra { … }` value (an `obj` without a constructor). */
const EXTRA = 'extra';

/** An `extra { … }` value as plain JSON (what the marker's state holds). */
function extraJs(v: Value, pos: Pos): unknown {
  if (v === null || typeof v !== 'object') return v;
  if (isK(v, 'list')) return v.items.map((item) => extraJs(item, pos));
  if (isK(v, 'obj') && v.name === EXTRA) {
    const out: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(v.args)) out[name] = extraJs(value, pos);
    return out;
  }
  if (isK(v, 'geo')) return v.alt === undefined ? { latitude: v.lat, longitude: v.lng } : { latitude: v.lat, longitude: v.lng, altitude: v.alt };
  if (isK(v, 'color')) return v.css;
  throw new MapDslError(`extra holds text, numbers, true/false, null, lists and named values, not ${describeValue(v)}`, pos);
}

/**
 * A marker's `extra` (plain JSON: what the block wrote, or a row of a file) as
 * a value of the DSL: `marker.extra.name`. Objects become named values; a
 * value the DSL does not have (a function) is null.
 */
export function extraValue(js: unknown): Value {
  if (js === null || js === undefined) return null;
  if (typeof js === 'string' || typeof js === 'boolean') return js;
  if (typeof js === 'number') return Number.isFinite(js) ? js : null;
  if (Array.isArray(js)) return { k: 'list', items: js.map(extraValue) };
  if (typeof js === 'object') {
    const args: Record<string, Value> = {};
    for (const [name, value] of Object.entries(js as Record<string, unknown>)) args[name] = extraValue(value);
    return { k: 'obj', name: EXTRA, args };
  }
  return null;
}

function objParams(v: Obj<'obj'>, pos: Pos, ctx: EvalContext): Record<string, unknown> {
  const def = CTORS[v.name];
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(v.args)) {
    const param = toParam(value, def.args[name], pos, ctx);
    if (param !== null) out[name] = param;
  }
  return out;
}

// ------------------------------------------------------------------ the tree

/** One element of the map as evaluated now. */
export interface Rendered {
  /** The element's id (also the state's id). */
  key: string;
  name: string;
  tag: string;
  nid: number;
  params: Record<string, unknown>;
  events: Event[];
  /** InfoBubble: the Markdown of its `content`. */
  markdown: string | null;
  /** The elements inside it (a MarkerClusterGroup's markers). */
  children: Rendered[];
  /** It is the map scope of its children (`data-mc-map`). */
  mapScope: boolean;
}

export function initVars(program: Program, ctx: EvalContext): void {
  const scope: Scope = { ctx, locals: new Map() };
  for (const v of program.root.vars) ctx.vars.set(v.name, evalExpr(v.value, scope));
}

export function mapViewOf(program: Program, mapViews: readonly MapViewDefinition[]): MapViewDefinition {
  const root = program.root;
  const def = mapViews.find((m) => m.name === root.name);
  if (!def) {
    const names = mapViews.map((m) => m.name);
    throw new MapDslError(
      `${root.name} is not a map view${hint(root.name, names)}. Available: ${names.join(', ') || '(none: is a provider package installed?)'}`,
      root.pos,
    );
  }
  return def;
}

/** The map view element's id and params (camera and design: initial values, build time only). */
export function renderMapView(program: Program, ctx: EvalContext): { id: string | null; params: Record<string, unknown> } {
  const scope: Scope = { ctx, locals: new Map() };
  const params: Record<string, unknown> = {};
  let id: string | null = null;
  for (const prop of program.root.props) {
    const v = evalExpr(prop.value, scope);
    if (prop.name === 'id') {
      id = toParam(v, 'string', prop.pos, ctx) as string;
      continue;
    }
    const param = toParam(v, MAP_VIEW_PROPS[prop.name], prop.pos, ctx);
    if (param !== null) params[MAP_VIEW_PARAM_NAME[prop.name] ?? prop.name] = param;
  }
  return { id, params };
}

/** The elements inside the map for the current vars. */
export function renderChildren(program: Program, ctx: EvalContext): Rendered[] {
  const scope: Scope = { ctx, locals: new Map() };
  return renderList(program.root.children, scope, new Set());
}

function renderList(stmts: ChildStmt[], scope: Scope, keys: Set<string>): Rendered[] {
  const out: Rendered[] = [];
  for (const s of stmts) {
    if (s.t === 'if') {
      out.push(...renderList(condition(s.cond, scope) ? s.then : s.else ?? [], scope, keys));
      continue;
    }
    const r = renderElement(s, scope, keys);
    if (!r) continue;
    if (keys.has(r.key)) throw new MapDslError(`Two elements have the id "${r.key}"`, s.pos);
    keys.add(r.key);
    out.push(r);
  }
  return out;
}

function condition(e: Expr, scope: Scope): boolean {
  const v = evalExpr(e, scope);
  if (typeof v !== 'boolean') throw new MapDslError(`A condition is true or false, not ${describeValue(v)}`, e.pos);
  return v;
}

function renderElement(node: ElementNode, scope: Scope, keys: Set<string>): Rendered | null {
  const def = elementsOf(scope.ctx)[node.name];
  const params: Record<string, unknown> = {};
  let key = `${scope.ctx.mapId}-${node.nid}`;
  const given = new Set<string>();
  for (const prop of node.props) {
    const v = evalExpr(prop.value, scope);
    if (prop.name === 'id') {
      key = toParam(v, 'string', prop.pos, scope.ctx) as string;
      continue;
    }
    const param = toParam(v, def.props[prop.name], prop.pos, scope.ctx);
    if (param === null) continue;
    params[def.paramName?.[prop.name] ?? prop.name] = param;
    given.add(prop.name);
  }
  for (const group of def.required) {
    if (group.some((name) => given.has(name))) continue;
    // A bubble on a var that holds no marker now is simply not shown.
    if (node.name === 'InfoBubble' && node.props.some((p) => group.includes(p.name))) return null;
    throw new MapDslError(`${node.name} needs ${group.join(' or ')}`, node.pos);
  }
  return {
    key,
    name: node.name,
    tag: def.tag,
    nid: node.nid,
    params,
    events: node.events,
    markdown: node.content?.markdown ?? null,
    children: def.children ? renderList(node.children, scope, keys) : [],
    mapScope: def.mapScope === true,
  };
}

// ------------------------------------------------------------------ events

/**
 * Runs an event's handler. Assignments made before an error stay (as in a
 * Kotlin lambda); `changed` says whether a var changed, so the caller
 * evaluates the map again once.
 */
export function runHandler(event: Event, arg: Value | Value[] | undefined, ctx: EvalContext): { changed: boolean; error: unknown } {
  const locals = new Map<string, Value>();
  const args = Array.isArray(arg) ? arg : [arg ?? null];
  event.params.forEach((name, i) => locals.set(name, args[i] ?? null));
  const scope: Scope = { ctx, locals };
  let changed = false;
  const exec = (stmts: HandlerStmt[]) => {
    for (const s of stmts) {
      if (s.t === 'if') {
        exec(condition(s.cond, scope) ? s.then : s.else ?? []);
        continue;
      }
      const value = evalExpr(s.value, scope);
      const [head, ...rest] = s.target;
      if (rest.length === 0) {
        if (locals.has(head)) throw new MapDslError(`"${head}" is the event's parameter and cannot be assigned`, s.pos);
        if (!ctx.vars.has(head)) throw new MapDslError(`Unknown var "${head}"`, s.pos);
        if (!valuesEqual(ctx.vars.get(head)!, value)) {
          ctx.vars.set(head, value);
          changed = true;
        }
        continue;
      }
      if (rest.length > 1) throw new MapDslError('Only a property of a state can be assigned (marker.position = …)', s.pos);
      const base = resolveRef([head], scope, s.pos);
      if (!isK(base, 'state')) throw new MapDslError(`${describeValue(base)} has no property to assign`, s.pos);
      const def = elementsOf(ctx)[base.kind];
      const prop = rest[0];
      if (!def || prop === 'id' || !(prop in def.props)) {
        throw new MapDslError(`${base.kind} has no property "${prop}" to assign${hint(prop, Object.keys(def?.props ?? {}))}`, s.pos);
      }
      if (!ctx.states) throw new MapDslError('States can only be changed in the browser', s.pos);
      ctx.states.write(base.kind, base.ref, prop, value, def.props[prop], s.pos);
    }
  };
  try {
    exec(event.body);
    return { changed, error: null };
  } catch (error) {
    return { changed, error };
  }
}

export function isInteractive(program: Program): boolean {
  if (program.root.vars.length || program.root.events.length) return true;
  const walk = (stmts: ChildStmt[]): boolean =>
    stmts.some((s) => (s.t === 'if' ? walk(s.then) || walk(s.else ?? []) : s.events.length > 0 || walk(s.children)));
  return walk(program.root.children);
}

// ------------------------------------------------------------------ static check

/**
 * Checks every name in the block, in every branch, and the type of every
 * property whose value is written as a literal. Run at build time, so that a
 * mistake stops the build with its line rather than failing in a reader's browser.
 */
export function checkProgram(
  program: Program,
  mapView: MapViewDefinition,
  options: Pick<EvalContext, 'elements' | 'resolveAsset'> = {},
): void {
  const root = program.root;
  const ctx: EvalContext = { mapId: 'check', mapView, vars: new Map(), ...options };
  const varNames = new Set(root.vars.map((v) => v.name));
  // A constructor's file (`ImageIcon("./pin.png")`) is served by the build, so it
  // is a literal too, wherever it is written (a property, a var, a handler).
  forEachCtorFile(root, (arg, type, callee) => {
    if (arg.t !== 'str') throw new MapDslError(`${callee}'s file is written as a string ("./pin.png" or a URL)`, arg.pos);
    ctx.resolveAsset?.(arg.v, arg.pos, type === 'style' ? 'style' : 'file');
  });
  const seenVars = new Set<string>();
  for (const v of root.vars) {
    if (seenVars.has(v.name)) throw new MapDslError(`var ${v.name} is declared twice`, v.pos);
    seenVars.add(v.name);
    checkExpr(v.value, seenVars, new Set(), ctx);
  }
  checkBlock(root, MAP_VIEW_PROPS, MAP_VIEW_EVENTS, varNames, ctx, mapView.name);
  if (root.content) throw new MapDslError('content is written in an InfoBubble', root.content.pos);
  checkChildren(root.children, null, varNames, ctx, mapView);
}

/** The elements in `stmts` (in every branch), held by `parent` (null: the map). */
function checkChildren(
  stmts: ChildStmt[],
  parent: { name: string; def: ElementDef } | null,
  varNames: Set<string>,
  ctx: EvalContext,
  mapView: MapViewDefinition,
): void {
  for (const s of stmts) {
    if (s.t === 'if') {
      checkExpr(s.cond, varNames, new Set(), ctx);
      checkChildren(s.then, parent, varNames, ctx, mapView);
      checkChildren(s.else ?? [], parent, varNames, ctx, mapView);
      continue;
    }
    if (parent && !parent.def.children!.includes(s.name)) {
      throw new MapDslError(`${parent.name} holds ${parent.def.children!.join(', ')}, not ${s.name}`, s.pos);
    }
    checkElement(s, varNames, ctx, mapView);
  }
}

function checkElement(node: ElementNode, varNames: Set<string>, ctx: EvalContext, mapView: MapViewDefinition): void {
  const elements = elementsOf(ctx);
  const def: ElementDef | undefined = elements[node.name];
  if (!def) {
    const extra = node.name === mapView.name ? ' (a map view is the outermost block only)' : hint(node.name, Object.keys(elements));
    throw new MapDslError(`Unknown element ${node.name}${extra}`, node.pos);
  }
  if (node.children.length && !def.children) {
    const child = node.children[0];
    throw new MapDslError(`${node.name} cannot hold other elements`, child.pos);
  }
  checkBlock(node, def.props, def.events, varNames, ctx, def.stateKind ?? node.name);
  if (def.children) checkChildren(node.children, { name: node.name, def }, varNames, ctx, mapView);
  if (def.content && !node.content) throw new MapDslError(`${node.name} needs content { … }`, node.pos);
  for (const ref of node.content ? valueRefs(withoutCode(node.content.markdown)) : []) {
    if (!ref.path) {
      throw new MapDslError(`${ref.raw}: a bubble shows a var or its property ({{ name }}, {{ quake.properties.mag }}), nothing else`, node.content!.pos);
    }
    const head = ref.path.split('.')[0]!;
    if (!varNames.has(head)) throw new MapDslError(`${ref.raw}: "${head}" is not a var${hint(head, varNames)}`, node.content!.pos);
  }
  if (!def.content && node.content) throw new MapDslError(`${node.name} has no content (only InfoBubble does)`, node.content.pos);
}

function checkBlock(
  node: ElementNode,
  props: Record<string, ValueType>,
  events: Record<string, string>,
  varNames: Set<string>,
  ctx: EvalContext,
  kind: string,
): void {
  const seen = new Set<string>();
  for (const prop of node.props) {
    if (!(prop.name in props)) {
      throw new MapDslError(`${node.name} has no property "${prop.name}"${hint(prop.name, Object.keys(props))}`, prop.pos);
    }
    if (seen.has(prop.name)) throw new MapDslError(`${prop.name} is given twice`, prop.pos);
    seen.add(prop.name);
    const usesVars = checkExpr(prop.value, varNames, new Set(), ctx);
    if ((props[prop.name] === 'asset' || props[prop.name] === 'style') && prop.value.t !== 'str') {
      throw new MapDslError(`${prop.name} is a file, written as a string ("./data.geojson" or a URL)`, prop.pos);
    }
    if (!usesVars) toParam(evalExpr(prop.value, { ctx, locals: new Map() }), props[prop.name], prop.pos, ctx);
  }
  for (const event of node.events) {
    const arg = events[event.name];
    if (arg === undefined) {
      throw new MapDslError(`${node.name} has no event "${event.name}"${hint(event.name, Object.keys(events))}`, event.pos);
    }
    const max = EVENT_PARAMS[arg as EventArg];
    if (event.params.length > max) {
      const form = arg === 'none' ? `${event.name} { … }` : arg === 'feature' ? `${event.name} { feature, position -> … }` : `${event.name} { x -> … }`;
      throw new MapDslError(`${event.name} hands over ${max === 0 ? 'nothing' : max === 1 ? 'one value' : `${max} values`}: write ${form}`, event.pos);
    }
    const locals = new Set(event.params);
    checkHandler(event.body, varNames, locals, arg === 'state' ? kind : null, event.params[0] ?? null, ctx);
  }
}

function checkHandler(
  stmts: HandlerStmt[],
  varNames: Set<string>,
  locals: Set<string>,
  paramKind: string | null,
  param: string | null,
  ctx: EvalContext,
): void {
  for (const s of stmts) {
    if (s.t === 'if') {
      checkExpr(s.cond, varNames, locals, ctx);
      checkHandler(s.then, varNames, locals, paramKind, param, ctx);
      checkHandler(s.else ?? [], varNames, locals, paramKind, param, ctx);
      continue;
    }
    checkExpr(s.value, varNames, locals, ctx);
    const [head, ...rest] = s.target;
    if (rest.length === 0) {
      if (locals.has(head)) throw new MapDslError(`"${head}" is the event's parameter and cannot be assigned`, s.pos);
      if (!varNames.has(head)) throw new MapDslError(`Unknown var "${head}"${hint(head, varNames)}`, s.pos);
    } else {
      if (rest.length > 1) throw new MapDslError('Only a property of a state can be assigned (marker.position = …)', s.pos);
      if (!locals.has(head) && !varNames.has(head)) throw new MapDslError(`Unknown name "${head}"`, s.pos);
      if (head === param && paramKind) {
        const def = elementsOf(ctx)[paramKind];
        if (rest[0] === 'id' || !(rest[0] in def.props)) {
          throw new MapDslError(`${paramKind} has no property "${rest[0]}" to assign${hint(rest[0], Object.keys(def.props))}`, s.pos);
        }
      }
    }
  }
}

/** Checks the names in `e`. Returns whether it reads a var or a parameter (its value is known only when it runs). */
function checkExpr(e: Expr, varNames: Set<string>, locals: Set<string>, ctx: EvalContext): boolean {
  switch (e.t) {
    case 'num': case 'str': case 'bool': case 'null': case 'dp':
      return false;
    case 'tuple': case 'list':
      return e.items.map((i) => checkExpr(i, varNames, locals, ctx)).some(Boolean);
    case 'cmp':
      return [checkExpr(e.left, varNames, locals, ctx), checkExpr(e.right, varNames, locals, ctx)].some(Boolean);
    case 'record':
      return e.fields.map((f) => checkExpr(f.value, varNames, locals, ctx)).some(Boolean);
    case 'call': {
      const def = CTORS[e.callee];
      if (!def) throw new MapDslError(`Unknown ${e.callee}(…)${hint(e.callee, Object.keys(CTORS))}`, e.pos);
      return e.args.map((a) => checkExpr(a.value, varNames, locals, ctx)).some(Boolean);
    }
    case 'ref': {
      const head = e.path[0];
      if (locals.has(head) || varNames.has(head)) return true;
      if (constant(e.path, { ctx, locals: new Map() }, e.pos) !== undefined) return false;
      throw new MapDslError(`Unknown name "${head}"${hint(head, [...locals, ...varNames])}`, e.pos);
    }
  }
}

/**
 * Each file argument (`asset` / `style`) of a constructor anywhere under `node`:
 * `ImageIcon("./pin.png")` in a property, a var or a handler.
 */
export function forEachCtorFile(node: unknown, fn: (arg: Expr, type: 'asset' | 'style', callee: string) => void): void {
  if (Array.isArray(node)) {
    for (const item of node) forEachCtorFile(item, fn);
    return;
  }
  if (typeof node !== 'object' || node === null) return;
  const e = node as Expr;
  if (e.t === 'call') {
    const def = CTORS[e.callee];
    let at = 0;
    for (const arg of e.args) {
      const name = arg.name ?? def?.positional?.[at++];
      const type = name === undefined ? undefined : def?.args[name];
      if (type === 'asset' || type === 'style') fn(arg.value, type, e.callee);
    }
  }
  for (const [key, value] of Object.entries(node)) {
    if (key !== 'pos') forEachCtorFile(value, fn);
  }
}
