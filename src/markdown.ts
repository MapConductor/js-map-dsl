/**
 * The Markdown rules of the DSL that are not left to the page's own Markdown
 * processing: one line of an attribution, and which URLs a link may have.
 */

const ALLOWED_PROTOCOLS = ['http:', 'https:', 'mailto:'];

/** `http(s):`, `mailto:` and relative URLs pass; `javascript:` and the like do not. */
export function isAllowedUrl(url: string): boolean {
  const trimmed = url.trim();
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(trimmed);
  if (!scheme) return true; // relative, or a fragment
  return ALLOWED_PROTOCOLS.includes(scheme[1].toLowerCase() + ':');
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * One line of Markdown -> HTML, for an attribution: links, `**strong**` and
 * `*emphasis*`. Everything else is text: an HTML tag written in it shows as
 * written. The web attribution overlay draws HTML, so this is what keeps a
 * page's text from becoming markup.
 */
export function inlineMarkdownToHtml(source: string): string {
  let out = '';
  let i = 0;
  const s = source.replace(/\s*\n\s*/g, ' ');
  while (i < s.length) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length) {
      out += escapeHtml(s[i + 1]);
      i += 2;
      continue;
    }
    if (c === '[') {
      const link = /^\[([^\]]*)\]\(([^)\s]*)\)/.exec(s.slice(i));
      if (link) {
        const text = inlineMarkdownToHtml(link[1]);
        out += isAllowedUrl(link[2])
          ? `<a href="${escapeHtml(link[2])}" target="_blank" rel="noopener">${text}</a>`
          : text;
        i += link[0].length;
        continue;
      }
    }
    if (s.startsWith('**', i)) {
      const end = s.indexOf('**', i + 2);
      if (end > i + 2) {
        out += `<strong>${inlineMarkdownToHtml(s.slice(i + 2, end))}</strong>`;
        i = end + 2;
        continue;
      }
    }
    if (c === '*' || c === '_') {
      const end = s.indexOf(c, i + 1);
      if (end > i + 1) {
        out += `<em>${inlineMarkdownToHtml(s.slice(i + 1, end))}</em>`;
        i = end + 1;
        continue;
      }
    }
    out += escapeHtml(c);
    i++;
  }
  return out;
}
