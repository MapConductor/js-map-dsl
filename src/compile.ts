/**
 * One ```mapconductor block, compiled at build time: parsed, checked (every
 * name, every branch), its files resolved, its vars and elements evaluated
 * once, and the program the browser runs (bubble Markdown taken out, files as
 * the site serves them). What a site integration then writes (astro-sdk:
 * Custom Elements in HTML; docusaurus-sdk: MDX elements) is its own.
 */
import { MapDslError, type ElementNode, type Pos, type Program } from './ast';
import {
  checkProgram,
  forEachCtorFile,
  initVars,
  isInteractive,
  mapViewOf,
  renderChildren,
  renderMapView,
  type EvalContext,
  type Rendered,
} from './evaluate';
import { bubbleNodes, forEachElement, locatedError } from './mdast';
import { parseMapDsl } from './parse';
import { ELEMENTS, type ElementDef, type MapViewDefinition } from './schema';

export interface CompileOptions {
  mapViews: readonly MapViewDefinition[];
  /** The extensions' elements (`DslModule.elements`). */
  elements?: Record<string, ElementDef>;
  /**
   * An `asset` / `style` value -> the URL the element gets (the site serves
   * the file). Throws when there is no such file. Default: as written.
   */
  resolveAsset?: (path: string, documentPath: string | undefined, kind: 'file' | 'style') => string;
  /** The site's `PUBLIC_` environment variables, for the map views' `envParams`. */
  env?: Record<string, string>;
}

export interface BlockLocation {
  /** The Markdown file (errors name it; relative files are resolved from it). */
  path: string | undefined;
  /** The line of the opening fence: an error's line is counted from it. */
  fenceLine: number;
  /** The map's id when the block gives none: unique in the page. */
  defaultMapId: string;
}

export interface CompiledBlock {
  program: Program;
  mapView: MapViewDefinition;
  /** The evaluation context, with the vars as declared. */
  ctx: EvalContext;
  /** The block's `id`, else `defaultMapId`. */
  mapId: string;
  /** The map view's params (camera, design, `envParams`). */
  mapParams: Record<string, unknown>;
  /** The elements for the vars as declared. */
  children: Rendered[];
  /** Elements with a `content { … }`, each with its Markdown. */
  bubbles: ElementNode[];
  /** Vars or events: the browser runs the program. */
  interactive: boolean;
  /**
   * For the browser (when interactive): the program with each bubble's
   * Markdown taken out (the page renders it) and its files as served.
   */
  shipped: Program | null;
  /** The extension elements the block uses (their definitions, data only). */
  extensionElements: Record<string, ElementDef>;
}

export function compileBlock(source: string, where: BlockLocation, options: CompileOptions): CompiledBlock {
  const elements = { ...ELEMENTS, ...options.elements };
  const resolved = new Map<string, string>();
  const resolveAsset = (path: string, pos: Pos, kind: 'file' | 'style') => {
    const key = `${kind}\u0000${path}`;
    let url = resolved.get(key);
    if (url === undefined) {
      try {
        url = options.resolveAsset ? options.resolveAsset(path, where.path, kind) : path;
      } catch (e) {
        throw new MapDslError(e instanceof Error ? e.message : String(e), pos);
      }
      resolved.set(key, url);
    }
    return url;
  };
  const ctx: EvalContext = { mapId: where.defaultMapId, mapView: null, vars: new Map(), elements, resolveAsset };
  let program: Program;
  let mapView: MapViewDefinition;
  let mapParams: Record<string, unknown>;
  let children: Rendered[];
  try {
    program = parseMapDsl(source);
    mapView = mapViewOf(program, options.mapViews);
    checkProgram(program, mapView, { elements, resolveAsset });
    ctx.mapView = mapView;
    initVars(program, ctx);
    const map = renderMapView(program, ctx);
    if (map.id) ctx.mapId = map.id;
    mapParams = map.params;
    for (const [param, name] of Object.entries(mapView.envParams ?? {})) {
      const value = options.env?.[name];
      if (value && mapParams[param] === undefined) mapParams[param] = value;
    }
    children = renderChildren(program, ctx);
  } catch (e) {
    throw locatedError(e, where.fenceLine, where.path);
  }
  const interactive = isInteractive(program);
  const extensionElements: Record<string, ElementDef> = {};
  let shipped: Program | null = null;
  if (interactive) {
    shipped = JSON.parse(JSON.stringify(program), (key, value) =>
      key === 'content' && value ? { t: 'content', markdown: '', pos: value.pos } : value,
    ) as Program;
    const served = (path: string, type: 'asset' | 'style') => resolved.get(`${type === 'style' ? 'style' : 'file'}\u0000${path}`) ?? path;
    forEachElement(shipped.root.children, (node) => {
      const def = elements[node.name]!;
      if (!(node.name in ELEMENTS)) extensionElements[node.name] = def;
      for (const prop of node.props) {
        const type = def.props[prop.name];
        if ((type === 'asset' || type === 'style') && prop.value.t === 'str') prop.value.v = served(prop.value.v, type);
      }
    });
    forEachCtorFile(shipped.root, (arg, type) => {
      if (arg.t === 'str') arg.v = served(arg.v, type);
    });
  }
  return {
    program,
    mapView,
    ctx,
    mapId: ctx.mapId,
    mapParams,
    children,
    bubbles: bubbleNodes(program),
    interactive,
    shipped,
    extensionElements,
  };
}
