/**
 * Text -> syntax tree for a ```mapconductor block. MAP_DSL.md is the grammar.
 *
 * Kotlin-like: one statement per line, `{ }` blocks, `//` comments. The body
 * of `content { … }` is Markdown, read raw: it ends at a line holding only `}`
 * at the indentation of the `content` line.
 */
import {
  MapDslError,
  type Arg,
  type Assign,
  type ChildStmt,
  type Content,
  type ElementNode,
  type Event,
  type Expr,
  type Field,
  type HandlerStmt,
  type IfNode,
  type Pos,
  type Program,
  type Prop,
  type VarDecl,
} from './ast';

type TokenKind = 'ident' | 'num' | 'str' | 'punct' | 'nl' | 'eof';
interface Token {
  kind: TokenKind;
  text: string;
  num?: number;
  pos: Pos;
  /** Offset just past the token. */
  end: number;
}

const PUNCT2 = ['==', '!=', '->'];
const PUNCT1 = '{}()[],=.;';

class Lexer {
  private i = 0;
  private line = 1;
  private lineStart = 0;

  private readonly src: string;

  constructor(src: string) {
    this.src = src;
  }

  private pos(): Pos {
    return { line: this.line, column: this.i - this.lineStart + 1 };
  }

  next(): Token {
    const s = this.src;
    for (;;) {
      const c = s[this.i];
      if (c === ' ' || c === '\t' || c === '\r') {
        this.i++;
      } else if (c === '/' && s[this.i + 1] === '/') {
        while (this.i < s.length && s[this.i] !== '\n') this.i++;
      } else {
        break;
      }
    }
    const pos = this.pos();
    if (this.i >= s.length) return { kind: 'eof', text: '', pos, end: this.i };
    const c = s[this.i];
    if (c === '\n') {
      this.i++;
      this.line++;
      this.lineStart = this.i;
      return { kind: 'nl', text: '\n', pos, end: this.i };
    }
    if (c === '"') return this.string(pos);
    if (/[0-9]/.test(c) || (c === '-' && /[0-9]/.test(s[this.i + 1] ?? ''))) {
      const m = /^-?[0-9]+(\.[0-9]+)?([eE][-+]?[0-9]+)?/.exec(s.slice(this.i))!;
      this.i += m[0].length;
      return { kind: 'num', text: m[0], num: Number(m[0]), pos, end: this.i };
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(this.i))!;
      this.i += m[0].length;
      return { kind: 'ident', text: m[0], pos, end: this.i };
    }
    const two = s.slice(this.i, this.i + 2);
    if (PUNCT2.includes(two)) {
      this.i += 2;
      return { kind: 'punct', text: two, pos, end: this.i };
    }
    if (PUNCT1.includes(c)) {
      this.i++;
      return { kind: 'punct', text: c, pos, end: this.i };
    }
    throw new MapDslError(`Unexpected character "${c}"`, pos);
  }

  private string(pos: Pos): Token {
    const s = this.src;
    let out = '';
    this.i++;
    for (;;) {
      const c = s[this.i];
      if (c === undefined || c === '\n') throw new MapDslError('A string is not closed', pos);
      this.i++;
      if (c === '"') break;
      if (c === '\\') {
        const e = s[this.i++];
        out += e === 'n' ? '\n' : e === 't' ? '\t' : e;
      } else {
        out += c;
      }
    }
    return { kind: 'str', text: out, pos, end: this.i };
  }

  /** Leading whitespace of the line `pos` is on. */
  indentOf(pos: Pos): number {
    let start = 0;
    for (let l = 1; l < pos.line; l++) start = this.src.indexOf('\n', start) + 1;
    let n = 0;
    while (this.src[start + n] === ' ' || this.src[start + n] === '\t') n++;
    return n;
  }

  /**
   * The Markdown of `content {` (the `{` just read). Either the rest of this
   * line up to its last `}`, or the lines up to one holding only `}` at
   * `indent`, with `indent + 4` of leading whitespace taken off each.
   */
  rawContent(indent: number, pos: Pos): string {
    const s = this.src;
    const eol = s.indexOf('\n', this.i);
    const rest = s.slice(this.i, eol < 0 ? s.length : eol);
    if (rest.trim() !== '') {
      const close = rest.lastIndexOf('}');
      if (close < 0 || rest.slice(close + 1).trim() !== '') {
        throw new MapDslError('A one-line content { … } must end with } on the same line', pos);
      }
      this.i += close + 1;
      return rest.slice(0, close).trim();
    }
    // Multi-line: from the next line on.
    if (eol < 0) throw new MapDslError('content { is not closed', pos);
    this.i = eol + 1;
    this.line++;
    this.lineStart = this.i;
    const lines: string[] = [];
    for (;;) {
      if (this.i >= s.length) throw new MapDslError('content { is not closed (a line with only } is missing)', pos);
      const end = s.indexOf('\n', this.i);
      const text = s.slice(this.i, end < 0 ? s.length : end).replace(/\r$/, '');
      const lead = /^[ \t]*/.exec(text)![0].length;
      if (text.trim() === '}' && lead === indent) {
        this.i += lead + 1; // leave the rest of the line to the lexer
        return lines.join('\n').replace(/^\n+|\n+$/g, '');
      }
      const strip = Math.min(lead, indent + 4);
      lines.push(text.slice(strip));
      if (end < 0) {
        this.i = s.length;
      } else {
        this.i = end + 1;
        this.line++;
        this.lineStart = this.i;
      }
    }
  }
}

class Parser {
  private readonly lexer: Lexer;
  private buf: Token[] = [];
  private nid = 0;

  constructor(src: string) {
    this.lexer = new Lexer(src);
  }

  private peek(n = 0): Token {
    while (this.buf.length <= n) this.buf.push(this.lexer.next());
    return this.buf[n];
  }

  private take(): Token {
    return this.buf.length ? this.buf.shift()! : this.lexer.next();
  }

  private is(text: string, n = 0): boolean {
    const t = this.peek(n);
    return (t.kind === 'punct' || t.kind === 'ident') && t.text === text;
  }

  private expect(text: string, what = `"${text}"`): Token {
    const t = this.take();
    if ((t.kind === 'punct' || t.kind === 'ident') && t.text === text) return t;
    throw new MapDslError(`Expected ${what}, found ${describe(t)}`, t.pos);
  }

  private skipNl(): void {
    while (this.peek().kind === 'nl' || this.is(';')) this.take();
  }

  /** After a statement: a newline, or the `}` that closes the block. */
  private endStatement(): void {
    const t = this.peek();
    if (t.kind === 'nl' || t.kind === 'eof' || this.is(';')) return this.skipNl();
    if (this.is('}')) return;
    throw new MapDslError(`Expected a new line after the statement, found ${describe(t)}`, t.pos);
  }

  program(): Program {
    this.skipNl();
    const t = this.take();
    if (t.kind !== 'ident') throw new MapDslError('A map view (e.g. MapLibreMapView { … }) is expected', t.pos);
    const root = this.element(t, true);
    this.skipNl();
    const rest = this.peek();
    if (rest.kind !== 'eof') {
      throw new MapDslError('Only one map view per block: write another ```mapconductor block for another map', rest.pos);
    }
    return { root };
  }

  private element(name: Token, isRoot: boolean): ElementNode {
    const node: ElementNode = {
      t: 'element',
      nid: this.nid++,
      name: name.text,
      props: [],
      events: [],
      content: null,
      vars: [],
      children: [],
      pos: name.pos,
    };
    this.expect('{');
    this.skipNl();
    while (!this.is('}')) {
      const t = this.peek();
      if (t.kind === 'eof') throw new MapDslError(`${node.name} { is not closed`, node.pos);
      if (this.is('var')) {
        if (!isRoot) throw new MapDslError('var is written in the map view block', t.pos);
        if (node.children.length) throw new MapDslError('Write var before the elements', t.pos);
        node.vars.push(this.varDecl());
      } else if (this.is('if')) {
        node.children.push(this.childIf());
      } else if (t.kind === 'ident' && this.is('=', 1)) {
        node.props.push(this.prop());
      } else if (t.kind === 'ident' && this.is('{', 1)) {
        this.take();
        if (t.text === 'extra') {
          this.take(); // `{`
          node.props.push({ t: 'prop', name: 'extra', value: this.record(t), pos: t.pos });
        } else if (t.text === 'content') {
          if (node.content) throw new MapDslError('content is written twice', t.pos);
          this.take(); // `{`: nothing past it is buffered, the lexer reads the body raw
          node.content = this.content(t);
        } else if (/^on[A-Z]/.test(t.text)) {
          this.take(); // `{`
          node.events.push(this.event(t));
        } else {
          node.children.push(this.element(t, false));
        }
      } else {
        throw new MapDslError(`Expected a property (name = value), an element, an event or if, found ${describe(t)}`, t.pos);
      }
      this.endStatement();
    }
    this.take();
    return node;
  }

  private varDecl(): VarDecl {
    const kw = this.take();
    const name = this.take();
    if (name.kind !== 'ident') throw new MapDslError('A var needs a name', name.pos);
    this.expect('=');
    return { t: 'var', name: name.text, value: this.expr(), pos: kw.pos };
  }

  private prop(): Prop {
    const name = this.take();
    this.expect('=');
    return { t: 'prop', name: name.text, value: this.expr(), pos: name.pos };
  }

  /**
   * The body of `extra {` (the `{` just read): `name = value` lines, and
   * `name { … }` for named values inside (nested).
   */
  private record(open: Token): Expr {
    const fields: Field[] = [];
    this.skipNl();
    while (!this.is('}')) {
      const t = this.take();
      if (t.kind === 'eof') throw new MapDslError(`${open.text} { is not closed`, open.pos);
      if (t.kind !== 'ident' || !(this.is('=') || this.is('{'))) {
        throw new MapDslError(`Expected name = value in ${open.text} { … }, found ${describe(t)}`, t.pos);
      }
      if (fields.some((f) => f.name === t.text)) throw new MapDslError(`${t.text} is given twice`, t.pos);
      const nested = this.take().text === '{';
      fields.push({ name: t.text, value: nested ? this.record(t) : this.expr(), pos: t.pos });
      this.endStatement();
    }
    this.take();
    return { t: 'record', fields, pos: open.pos };
  }

  private content(name: Token): Content {
    const indent = this.lexer.indentOf(name.pos);
    if (this.buf.length) throw new MapDslError('Internal: tokens buffered past content {', name.pos);
    return { t: 'content', markdown: this.lexer.rawContent(indent, name.pos), pos: name.pos };
  }

  private event(name: Token): Event {
    const params: string[] = [];
    this.skipNlInline();
    // `a ->` or `a, b ->` (a lambda's parameters, as in Kotlin).
    let n = 0;
    while (this.peek(n).kind === 'ident' && (this.is(',', n + 1) || this.is('->', n + 1))) {
      if (this.is('->', n + 1)) {
        for (let i = 0; i <= n; i += 2) params.push(this.peek(i).text);
        for (let i = 0; i <= n + 1; i++) this.take();
        break;
      }
      n += 2;
    }
    const body = this.handlerBlockBody();
    const twice = params.find((p, i) => params.indexOf(p) !== i);
    if (twice) throw new MapDslError(`${name.text} has two parameters named "${twice}"`, name.pos);
    return { t: 'event', name: name.text, params, body, pos: name.pos };
  }

  /** Newlines right after `{` (before an event's parameter). */
  private skipNlInline(): void {
    while (this.peek().kind === 'nl') this.take();
  }

  /** Statements up to and including the closing `}` (the `{` already taken). */
  private handlerBlockBody(): HandlerStmt[] {
    const body: HandlerStmt[] = [];
    this.skipNl();
    while (!this.is('}')) {
      const t = this.peek();
      if (t.kind === 'eof') throw new MapDslError('A block is not closed', t.pos);
      body.push(this.handlerStmt());
      this.endStatement();
    }
    this.take();
    return body;
  }

  private handlerStmt(): HandlerStmt {
    if (this.is('if')) return this.handlerIf();
    const first = this.take();
    if (first.kind !== 'ident') throw new MapDslError(`Expected an assignment (name = value) or if, found ${describe(first)}`, first.pos);
    const target = [first.text];
    while (this.is('.')) {
      this.take();
      const part = this.take();
      if (part.kind !== 'ident') throw new MapDslError('Expected a property name after "."', part.pos);
      target.push(part.text);
    }
    this.expect('=', '"=" (only assignments and if can be written in an event)');
    const assign: Assign = { t: 'assign', target, value: this.expr(), pos: first.pos };
    return assign;
  }

  private ifHead(): { cond: Expr; pos: Pos } {
    const kw = this.take();
    this.expect('(');
    this.skipNl();
    const cond = this.expr();
    this.skipNl();
    this.expect(')');
    return { cond, pos: kw.pos };
  }

  private childIf(): IfNode<ChildStmt> {
    const { cond, pos } = this.ifHead();
    const then = this.childBlock();
    return { t: 'if', cond, then, else: this.elseOf(() => this.childIf(), () => this.childBlock()), pos };
  }

  private handlerIf(): IfNode<HandlerStmt> {
    const { cond, pos } = this.ifHead();
    this.expect('{');
    const then = this.handlerBlockBody();
    return {
      t: 'if',
      cond,
      then,
      else: this.elseOf(() => this.handlerIf(), () => {
        this.expect('{');
        return this.handlerBlockBody();
      }),
      pos,
    };
  }

  /** `else if …` / `else { … }` after an if's block, on the same line or the next. */
  private elseOf<B>(elseIf: () => B, block: () => B[]): B[] | null {
    let n = 0;
    while (this.peek(n).kind === 'nl') n++;
    if (!this.is('else', n)) return null;
    for (let k = 0; k < n; k++) this.take();
    this.take();
    if (this.is('if')) return [elseIf()];
    return block();
  }

  /** `{ elements and ifs }` in a map view's if. */
  private childBlock(): ChildStmt[] {
    this.expect('{');
    const out: ChildStmt[] = [];
    this.skipNl();
    while (!this.is('}')) {
      const t = this.peek();
      if (t.kind === 'eof') throw new MapDslError('An if block is not closed', t.pos);
      if (this.is('if')) {
        out.push(this.childIf());
      } else if (t.kind === 'ident' && this.is('{', 1)) {
        this.take();
        out.push(this.element(t, false));
      } else {
        throw new MapDslError(`Only elements and if can be written in an if of the map view, found ${describe(t)}`, t.pos);
      }
      this.endStatement();
    }
    this.take();
    return out;
  }

  // ---------------------------------------------------------------- expressions

  private expr(): Expr {
    const left = this.primary();
    if (this.is('==') || this.is('!=')) {
      const op = this.take().text as '==' | '!=';
      const right = this.primary();
      return { t: 'cmp', op, left, right, pos: left.pos };
    }
    return left;
  }

  private primary(): Expr {
    const t = this.take();
    if (t.kind === 'num') {
      if (this.is('.') && this.peek(1).kind === 'ident' && this.peek(1).text === 'dp') {
        this.take();
        this.take();
        return { t: 'dp', v: t.num!, pos: t.pos };
      }
      return { t: 'num', v: t.num!, pos: t.pos };
    }
    if (t.kind === 'str') return { t: 'str', v: t.text, pos: t.pos };
    if (t.kind === 'ident') {
      if (t.text === 'true' || t.text === 'false') return { t: 'bool', v: t.text === 'true', pos: t.pos };
      if (t.text === 'null') return { t: 'null', pos: t.pos };
      const path = [t.text];
      while (this.is('.')) {
        this.take();
        const part = this.take();
        if (part.kind !== 'ident') throw new MapDslError('Expected a name after "."', part.pos);
        path.push(part.text);
      }
      if (this.is('(')) {
        this.take();
        return { t: 'call', callee: path.join('.'), args: this.args(), pos: t.pos };
      }
      return { t: 'ref', path, pos: t.pos };
    }
    if (t.kind === 'punct' && t.text === '(') {
      const items = this.items(')');
      if (items.length < 2 || items.length > 3) {
        throw new MapDslError('A coordinate is (latitude, longitude) or (latitude, longitude, altitude)', t.pos);
      }
      return { t: 'tuple', items, pos: t.pos };
    }
    if (t.kind === 'punct' && t.text === '[') return { t: 'list', items: this.items(']'), pos: t.pos };
    throw new MapDslError(`Expected a value, found ${describe(t)}`, t.pos);
  }

  /** Comma-separated expressions up to `close` (taken). A trailing comma is allowed. */
  private items(close: string): Expr[] {
    const items: Expr[] = [];
    this.skipNl();
    while (!this.is(close)) {
      items.push(this.expr());
      this.skipNl();
      if (this.is(',')) {
        this.take();
        this.skipNl();
      } else if (!this.is(close)) {
        throw new MapDslError(`Expected "," or "${close}", found ${describe(this.peek())}`, this.peek().pos);
      }
    }
    this.take();
    return items;
  }

  private args(): Arg[] {
    const args: Arg[] = [];
    this.skipNl();
    while (!this.is(')')) {
      let name: string | null = null;
      if (this.peek().kind === 'ident' && this.is('=', 1)) {
        name = this.take().text;
        this.take();
      }
      args.push({ name, value: this.expr() });
      this.skipNl();
      if (this.is(',')) {
        this.take();
        this.skipNl();
      } else if (!this.is(')')) {
        throw new MapDslError(`Expected "," or ")", found ${describe(this.peek())}`, this.peek().pos);
      }
    }
    this.take();
    return args;
  }
}

function describe(t: Token): string {
  if (t.kind === 'eof') return 'the end of the block';
  if (t.kind === 'nl') return 'a new line';
  if (t.kind === 'str') return `"${t.text}"`;
  return `"${t.text}"`;
}

/** Parses a ```mapconductor block. Throws MapDslError (with line and column). */
export function parseMapDsl(source: string): Program {
  return new Parser(source).program();
}
