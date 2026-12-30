/**
 * The Markdown side of a block, shared by the site integrations (astro-sdk,
 * docusaurus-sdk): a bubble's Markdown with only the HTML GitHub shows, its
 * `{{ path }}` values, error positions in the file and the block shown as code.
 * Works on minimal mdast shapes (no dependency on @types/mdast).
 */
import { MapDslError, type ChildStmt, type ElementNode, type Program } from './ast';
import { DSL_LANG } from './constants';
import { valueRefs } from './evaluate';
import { HtmlBalancer, readTag } from './html';
import { isAllowedUrl } from './markdown';

export interface MdNode {
  type: string;
  value?: string;
  lang?: string | null;
  meta?: string | null;
  url?: string;
  alt?: string | null;
  children?: MdNode[];
  title?: string | null;
  data?: { hProperties?: Record<string, string> };
  position?: { start: { line: number; column: number } };
  [key: string]: unknown;
}

/** Markdown text -> mdast nodes, with the page's Markdown features. */
export type MarkdownParser = (markdown: string) => MdNode[];

const html = (value: string): MdNode => ({ type: 'html', value });

/**
 * A raw `<img>` with a relative `src`, as a Markdown image: the page's Markdown
 * processing resolves it from the document (and optimizes it), as it does
 * `![](./x.png)`. Its other attributes go with it as properties.
 */
function relativeImage(value: string): MdNode | null {
  const trimmed = value.trim();
  if (!/^<img\b/i.test(trimmed)) return null;
  const tag = readTag(trimmed, 0);
  if (!tag || tag.length !== trimmed.length) return null;
  const src = tag.attributes.find(([n]) => n === 'src')?.[1];
  if (!src || /^([a-zA-Z][a-zA-Z0-9+.-]*:|\/\/|\/|#)/.test(src)) return null;
  const safe = new HtmlBalancer().sanitize(trimmed);
  const props: Record<string, string> = {};
  for (const m of safe.matchAll(/ ([a-z-]+)(?:="([^"]*)")?/g)) {
    if (m[1] !== 'src') props[m[1]!] = (m[2] ?? '').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  }
  const { alt, title, ...rest } = props;
  return { type: 'image', url: src, alt: alt ?? '', title: title ?? null, data: { hProperties: rest } };
}

/**
 * A bubble's Markdown, with the HTML GitHub shows (`./html.ts`): other tags
 * and attributes go, and a link or an image keeps its URL only if it is
 * http(s), mailto or relative.
 */
export function sanitizeMarkdown(nodes: MdNode[]): MdNode[] {
  const balancer = new HtmlBalancer();
  const out = sanitizeNodes(nodes, balancer);
  const rest = balancer.finish();
  if (rest) out.push(html(rest));
  return out;
}

function sanitizeNodes(nodes: MdNode[], balancer: HtmlBalancer): MdNode[] {
  const out: MdNode[] = [];
  for (const node of nodes) {
    const { position: _position, ...plain } = node;
    if (plain.type === 'html') {
      const image = relativeImage(plain.value ?? '');
      if (image) out.push(image);
      else out.push(html(balancer.sanitize(plain.value ?? '')));
      continue;
    }
    if ((plain.type === 'link' || plain.type === 'definition') && plain.url !== undefined && !isAllowedUrl(plain.url)) {
      if (plain.children) out.push(...sanitizeNodes(plain.children, balancer));
      continue;
    }
    if (plain.type === 'image' && plain.url !== undefined && !isAllowedUrl(plain.url)) {
      out.push({ type: 'text', value: plain.alt ?? '' });
      continue;
    }
    if (plain.children) plain.children = sanitizeNodes(plain.children, balancer);
    out.push(plain);
  }
  return out;
}

/**
 * `{{ path }}` in the text of a bubble -> the node `valueNode(path)` makes (the
 * integration's element that shows the var's value and follows it). Only in
 * text: code (`{{ x }}` in backticks) stays as written.
 */
export function insertValues(nodes: MdNode[], valueNode: (path: string) => MdNode): MdNode[] {
  const out: MdNode[] = [];
  for (const node of nodes) {
    if (node.type === 'text' && node.value) {
      let at = 0;
      for (const ref of valueRefs(node.value)) {
        if (!ref.path) continue;
        if (ref.start > at) out.push({ type: 'text', value: node.value.slice(at, ref.start) });
        out.push(valueNode(ref.path));
        at = ref.end;
      }
      out.push(at === 0 ? node : { type: 'text', value: node.value.slice(at) });
      continue;
    }
    out.push(node.children ? { ...node, children: insertValues(node.children, valueNode) } : node);
  }
  return out.filter((n) => n.type !== 'text' || n.value !== '');
}

/** Every element of the block, in every branch (and inside groups). */
export function forEachElement(stmts: ChildStmt[], fn: (node: ElementNode) => void): void {
  for (const s of stmts) {
    if (s.t === 'if') {
      forEachElement(s.then, fn);
      forEachElement(s.else ?? [], fn);
    } else {
      fn(s);
      forEachElement(s.children, fn);
    }
  }
}

/** The elements with a `content { … }` (the bubbles), in every branch. */
export function bubbleNodes(program: Program): ElementNode[] {
  const out: ElementNode[] = [];
  forEachElement(program.root.children, (node) => {
    if (node.content) out.push(node);
  });
  return out;
}

/** Where `e` is in the Markdown file: the block's first line is the line after the fence. */
export function locatedError(e: unknown, fenceLine: number, path: string | undefined): Error {
  if (!(e instanceof MapDslError)) return e as Error;
  const where = e.pos ? `:${fenceLine + e.pos.line}:${e.pos.column}` : '';
  const message = e.message.replace(/ \(line \d+, column \d+\)$/, '');
  const error = new Error(`${path ?? 'Markdown'}${where}: ${message}`);
  error.name = 'MapConductorDslError';
  return error;
}

/** ```mapconductor show-code: the block is also shown as code, below its map. */
export const showsCode = (meta: string | null | undefined): boolean => (meta ?? '').split(/\s+/).includes('show-code');

/** The block as it is written in Markdown, as a code block of the page (highlighted as the page's code). */
export function codeOf(source: string): MdNode {
  const body = source.replace(/\n+$/, '');
  const longest = Math.max(2, ...(body.match(/`{3,}/g) ?? []).map((f) => f.length));
  const fence = '`'.repeat(longest + 1);
  return { type: 'code', lang: 'markdown', meta: null, value: `${fence}${DSL_LANG}\n${body}\n${fence}` };
}
