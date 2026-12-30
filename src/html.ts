/**
 * The HTML a bubble's Markdown may have: what GitHub shows of a README
 * (its sanitization allowlist), and nothing else.
 *
 * - An element not on the list loses its tags and keeps its text; the text of
 *   `<script>`, `<style>` and the like goes too.
 * - An attribute not on the list goes (`style`, `class`, `id`, `on…`).
 * - A URL keeps only http(s), mailto (links) and relative URLs.
 * - `name` gets GitHub's `user-content-` prefix, so it cannot shadow a
 *   property of `document` (`<img name="querySelector">`).
 * - The tags are balanced over the whole bubble: a stray `</div>` is dropped and
 *   what is left open is closed at the end, so the bubble cannot close the
 *   elements around it.
 */
import { escapeHtml } from './markdown';

export const ALLOWED_ELEMENTS: ReadonlySet<string> = new Set([
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'h7', 'h8', 'br', 'b', 'i', 'strong', 'em', 'a', 'pre', 'code', 'img', 'tt',
  'div', 'ins', 'del', 'sup', 'sub', 'p', 'ol', 'ul', 'table', 'thead', 'tbody', 'tfoot', 'blockquote', 'dl', 'dt',
  'dd', 'kbd', 'q', 'samp', 'var', 'hr', 'ruby', 'rt', 'rp', 'li', 'tr', 'td', 'th', 's', 'strike', 'summary',
  'details', 'caption', 'figure', 'figcaption', 'abbr', 'bdo', 'cite', 'dfn', 'mark', 'small', 'span', 'time', 'wbr',
  'picture', 'source',
]);

const GLOBAL_ATTRIBUTES: ReadonlySet<string> = new Set([
  'abbr', 'accept', 'accept-charset', 'accesskey', 'action', 'align', 'alt', 'aria-describedby', 'aria-hidden',
  'aria-label', 'aria-labelledby', 'axis', 'border', 'cellpadding', 'cellspacing', 'char', 'charoff', 'charset',
  'checked', 'clear', 'cols', 'colspan', 'color', 'compact', 'coords', 'datetime', 'dir', 'disabled', 'enctype',
  'for', 'frame', 'headers', 'height', 'hreflang', 'hspace', 'ismap', 'label', 'lang', 'maxlength', 'media',
  'method', 'multiple', 'name', 'nohref', 'noshade', 'nowrap', 'open', 'progress', 'prompt', 'readonly', 'rel',
  'rev', 'role', 'rows', 'rowspan', 'rules', 'scope', 'selected', 'shape', 'size', 'span', 'start', 'summary',
  'tabindex', 'target', 'title', 'type', 'usemap', 'valign', 'value', 'vspace', 'width', 'itemprop',
]);

const ELEMENT_ATTRIBUTES: Readonly<Record<string, readonly string[]>> = {
  a: ['href'],
  img: ['src', 'longdesc', 'srcset'],
  source: ['srcset'],
  div: ['itemscope', 'itemtype'],
  blockquote: ['cite'],
  del: ['cite'],
  ins: ['cite'],
  q: ['cite'],
};

/** Attribute -> the schemes it may have (a relative URL always may). */
const URL_SCHEMES: Readonly<Record<string, readonly string[]>> = {
  href: ['http', 'https', 'mailto'],
  src: ['http', 'https'],
  longdesc: ['http', 'https'],
  cite: ['http', 'https'],
  srcset: ['http', 'https'],
  itemtype: ['http', 'https'],
};

const VOID_ELEMENTS: ReadonlySet<string> = new Set(['br', 'hr', 'img', 'wbr', 'source']);

/** Elements whose text goes with them. */
const DROPPED_WITH_TEXT: ReadonlySet<string> = new Set([
  'script', 'style', 'textarea', 'title', 'iframe', 'xmp', 'noembed', 'noframes', 'noscript', 'plaintext',
  'template', 'svg', 'math', 'object',
]);

function urlAllowed(url: string, schemes: readonly string[]): boolean {
  // Browsers ignore control characters and whitespace in a scheme ("java\tscript:").
  const compact = url.replace(/[\u0000- \u007f]/g, '');
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(compact);
  return !scheme || schemes.includes(scheme[1].toLowerCase());
}

function srcsetAllowed(srcset: string): boolean {
  return srcset.split(',').every((candidate) => urlAllowed(candidate.trim().split(/\s+/)[0] ?? '', URL_SCHEMES.srcset));
}

/** A start or end tag, read from `<`. */
export interface Tag {
  name: string;
  end: boolean;
  attributes: [string, string | null][];
  selfClosing: boolean;
  length: number;
}

const decodeEntities = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot|apos|tab|newline|colon);?/gi, (m, e: string) => {
    const k = e.toLowerCase();
    if (k.startsWith('#x')) return String.fromCodePoint(parseInt(k.slice(2), 16) || 0xfffd);
    if (k.startsWith('#')) return String.fromCodePoint(parseInt(k.slice(1), 10) || 0xfffd);
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", tab: '\t', newline: '\n', colon: ':' } as Record<string, string>)[k] ?? m;
  });

export function readTag(html: string, at: number): Tag | null {
  const head = /^<(\/?)([a-zA-Z][a-zA-Z0-9-]*)/.exec(html.slice(at));
  if (!head) return null;
  let i = at + head[0].length;
  const attributes: [string, string | null][] = [];
  const attr = /^\s*([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/;
  for (;;) {
    const rest = html.slice(i);
    const close = /^\s*(\/?)>/.exec(rest);
    if (close) {
      return { name: head[2].toLowerCase(), end: head[1] === '/', attributes, selfClosing: close[1] === '/', length: i + close[0].length - at };
    }
    const m = attr.exec(rest);
    if (!m) {
      // `/` between attributes, or the tag never ends.
      const slash = /^\s*\/(?!>)/.exec(rest);
      if (!slash) return null;
      i += slash[0].length;
      continue;
    }
    const value = m[2] ?? m[3] ?? m[4];
    attributes.push([m[1].toLowerCase(), value === undefined ? null : decodeEntities(value)]);
    i += m[0].length;
  }
}

/** The attributes `tag` keeps, written out. */
function attributesOf(tag: Tag): string {
  const own = ELEMENT_ATTRIBUTES[tag.name] ?? [];
  let out = '';
  const seen = new Set<string>();
  for (const [name, raw] of tag.attributes) {
    if (seen.has(name) || !(GLOBAL_ATTRIBUTES.has(name) || own.includes(name))) continue;
    seen.add(name);
    let value = raw;
    if (name === 'srcset' ? value !== null && !srcsetAllowed(value) : URL_SCHEMES[name] && !urlAllowed(value ?? '', URL_SCHEMES[name])) continue;
    if (name === 'name' && value) value = `user-content-${value}`;
    out += value === null ? ` ${name}` : ` ${name}="${escapeHtml(value)}"`;
  }
  return out;
}

/** The elements open so far in one bubble, across its HTML pieces. */
export class HtmlBalancer {
  private readonly open: string[] = [];

  /** One piece of HTML of the bubble -> what of it is allowed. */
  sanitize(html: string): string {
    let out = '';
    let i = 0;
    while (i < html.length) {
      const lt = html.indexOf('<', i);
      if (lt < 0) {
        out += html.slice(i);
        break;
      }
      out += html.slice(i, lt);
      i = lt;
      if (html.startsWith('<!--', i)) {
        const end = html.indexOf('-->', i + 4);
        i = end < 0 ? html.length : end + 3;
        continue;
      }
      if (/^<[!?]/.test(html.slice(i, i + 2))) {
        const end = html.indexOf('>', i);
        i = end < 0 ? html.length : end + 1;
        continue;
      }
      const tag = readTag(html, i);
      if (!tag) {
        out += '&lt;';
        i++;
        continue;
      }
      i += tag.length;
      if (!tag.end && DROPPED_WITH_TEXT.has(tag.name)) {
        const close = new RegExp(`</${tag.name}\\s*>`, 'i').exec(html.slice(i));
        i = close ? i + close.index + close[0].length : html.length;
        continue;
      }
      if (!ALLOWED_ELEMENTS.has(tag.name)) continue;
      out += tag.end ? this.close(tag.name) : this.start(tag);
    }
    return out;
  }

  private start(tag: Tag): string {
    if (!VOID_ELEMENTS.has(tag.name)) this.open.push(tag.name);
    return `<${tag.name}${attributesOf(tag)}>`;
  }

  private close(name: string): string {
    const at = this.open.lastIndexOf(name);
    if (at < 0) return '';
    return this.open.splice(at).reverse().map((n) => `</${n}>`).join('');
  }

  /** Closes what is still open. */
  finish(): string {
    return this.open.splice(0).reverse().map((n) => `</${n}>`).join('');
  }
}
