/**
 * The syntax tree of a ```mapconductor block (MAP_DSL.md).
 *
 * Plain JSON: the build writes it into the page for the browser's interpreter.
 */

export interface Pos {
  line: number;
  column: number;
}

export type Expr =
  | { t: 'num'; v: number; pos: Pos }
  | { t: 'str'; v: string; pos: Pos }
  | { t: 'bool'; v: boolean; pos: Pos }
  | { t: 'null'; pos: Pos }
  /** `(lat, lng)` / `(lat, lng, alt)`. */
  | { t: 'tuple'; items: Expr[]; pos: Pos }
  | { t: 'list'; items: Expr[]; pos: Pos }
  /** `a`, `a.b.c`: a var, a property of one, or a constant (`Color.Red`). */
  | { t: 'ref'; path: string[]; pos: Pos }
  /** `4.dp` */
  | { t: 'dp'; v: number; pos: Pos }
  /** `GeoPoint(…)`, `RasterLayerSource.UrlTemplate(…)`. */
  | { t: 'call'; callee: string; args: Arg[]; pos: Pos }
  | { t: 'cmp'; op: '==' | '!='; left: Expr; right: Expr; pos: Pos }
  /** `extra { name = "…" }`: named values, a marker's `extra` (blocks inside it nest). */
  | { t: 'record'; fields: Field[]; pos: Pos };

export interface Field {
  name: string;
  value: Expr;
  pos: Pos;
}

export interface Arg {
  /** null for a positional argument. */
  name: string | null;
  value: Expr;
}

export interface Prop {
  t: 'prop';
  name: string;
  value: Expr;
  pos: Pos;
}

export interface Event {
  t: 'event';
  name: string;
  /** `{ a -> … }` / `{ a, b -> … }`: what the event hands over, in order. */
  params: string[];
  body: HandlerStmt[];
  pos: Pos;
}

export interface Content {
  t: 'content';
  /** The Markdown, with the block's indentation taken off. */
  markdown: string;
  pos: Pos;
}

export interface ElementNode {
  t: 'element';
  /** Sequential in the order written: the key of an element without an `id`. */
  nid: number;
  name: string;
  props: Prop[];
  events: Event[];
  content: Content | null;
  vars: VarDecl[];
  /** Child elements and `if`s, in the order written. */
  children: ChildStmt[];
  pos: Pos;
}

export interface VarDecl {
  t: 'var';
  name: string;
  value: Expr;
  pos: Pos;
}

export interface IfNode<B> {
  t: 'if';
  cond: Expr;
  then: B[];
  /** An `else if` is an `else` holding one `if`. */
  else: B[] | null;
  pos: Pos;
}

export type ChildStmt = ElementNode | IfNode<ChildStmt>;

export interface Assign {
  t: 'assign';
  target: string[];
  value: Expr;
  pos: Pos;
}

export type HandlerStmt = Assign | IfNode<HandlerStmt>;

export interface Program {
  root: ElementNode;
}

export class MapDslError extends Error {
  readonly pos: Pos | null;
  constructor(message: string, pos: Pos | null) {
    super(pos ? `${message} (line ${pos.line}, column ${pos.column})` : message);
    this.name = 'MapDslError';
    this.pos = pos;
  }
}
