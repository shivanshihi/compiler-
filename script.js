/* =================================================================
   MiniLang Compiler — script.js
   Full pipeline: Lexer → Parser → AST → Semantic → IR → Execute
   Only shows final output or errors in the UI.
   =================================================================

   Grammar (BNF):
   ─────────────────────────────────────────────────────────────────
   program     ::= statement*
   statement   ::= assignment | print_stmt | if_stmt
   assignment  ::= IDENTIFIER "=" expr
   print_stmt  ::= "PRINT" (IDENTIFIER | STRING | NUMBER)
   if_stmt     ::= "IF" condition "THEN" statement+ "ENDIF"
   condition   ::= expr comp_op expr
   comp_op     ::= ">" | "<" | "==" | ">=" | "<=" | "!="
   expr        ::= term (("+"|"-") term)*
   term        ::= factor (("*"|"/") factor)*
   factor      ::= NUMBER | IDENTIFIER | "(" expr ")"
   ────────────────────────────────────────────────────────────────
*/

'use strict';

/* ═══════════════════════════════════════════════════════════
   § 1.  TOKEN TYPES
   ═══════════════════════════════════════════════════════════ */
const TT = {
  NUMBER:     'NUMBER',
  STRING:     'STRING',
  IDENTIFIER: 'IDENTIFIER',

  // Keywords
  PRINT: 'PRINT',
  IF:    'IF',
  THEN:  'THEN',
  ENDIF: 'ENDIF',

  // Operators
  ASSIGN: 'ASSIGN',   // =
  EQ:     'EQ',       // ==
  NEQ:    'NEQ',      // !=
  GT:     'GT',       // >
  LT:     'LT',       // <
  GTE:    'GTE',      // >=
  LTE:    'LTE',      // <=
  PLUS:   'PLUS',     // +
  MINUS:  'MINUS',    // -
  STAR:   'STAR',     // *
  SLASH:  'SLASH',    // /
  LPAREN: 'LPAREN',   // (
  RPAREN: 'RPAREN',   // )

  NEWLINE: 'NEWLINE',
  EOF:     'EOF',
};

const KEYWORDS = {
  PRINT: TT.PRINT,
  IF:    TT.IF,
  THEN:  TT.THEN,
  ENDIF: TT.ENDIF,
};

/* ═══════════════════════════════════════════════════════════
   § 2.  LEXER
   ═══════════════════════════════════════════════════════════ */
class LexError extends Error {
  constructor(msg, line) {
    super(msg);
    this.name = 'LexError';
    this.line = line;
  }
}

class Token {
  constructor(type, value, line) {
    this.type  = type;
    this.value = value;
    this.line  = line;
  }
}

class Lexer {
  constructor(src) {
    this.src    = src;
    this.pos    = 0;
    this.line   = 1;
    this.tokens = [];
  }

  ch(n = 0)  { return this.src[this.pos + n]; }
  eat()      { return this.src[this.pos++]; }
  eof()      { return this.pos >= this.src.length; }
  isDigit(c) { return c >= '0' && c <= '9'; }
  isAlpha(c) { return /[a-zA-Z_]/.test(c); }
  isAlNum(c) { return /[a-zA-Z0-9_]/.test(c); }

  tokenize() {
    while (!this.eof()) this._scan();
    this.tokens.push(new Token(TT.EOF, null, this.line));
    return this.tokens;
  }

  _em(type, value) { this.tokens.push(new Token(type, value, this.line)); }

  _scan() {
    const c = this.eat();

    // Skip spaces and tabs
    if (c === ' ' || c === '\t' || c === '\r') return;

    // Newline
    if (c === '\n') {
      this._em(TT.NEWLINE, '\n');
      this.line++;
      return;
    }

    // Comments (#)
    if (c === '#') {
      while (!this.eof() && this.ch() !== '\n') this.eat();
      return;
    }

    // String literal
    if (c === '"') { this._string(); return; }

    // Number
    if (this.isDigit(c)) { this._number(c); return; }

    // Identifier / keyword
    if (this.isAlpha(c)) { this._ident(c); return; }

    // Two-char operators (must check before single-char)
    if (c === '=' && this.ch() === '=') { this.eat(); this._em(TT.EQ,  '=='); return; }
    if (c === '!' && this.ch() === '=') { this.eat(); this._em(TT.NEQ, '!='); return; }
    if (c === '>' && this.ch() === '=') { this.eat(); this._em(TT.GTE, '>='); return; }
    if (c === '<' && this.ch() === '=') { this.eat(); this._em(TT.LTE, '<='); return; }

    // Single-char
    const singles = {
      '=': TT.ASSIGN, '>': TT.GT, '<': TT.LT,
      '+': TT.PLUS,   '-': TT.MINUS,
      '*': TT.STAR,   '/': TT.SLASH,
      '(': TT.LPAREN, ')': TT.RPAREN,
    };
    if (singles[c]) { this._em(singles[c], c); return; }

    throw new LexError(`Unexpected character '${c}'`, this.line);
  }

  _string() {
    const start = this.line;
    let s = '';
    while (!this.eof() && this.ch() !== '"') {
      if (this.ch() === '\n') throw new LexError('Unterminated string literal', start);
      s += this.eat();
    }
    if (this.eof()) throw new LexError('Unterminated string literal', start);
    this.eat();                        // consume closing "
    this._em(TT.STRING, s);
  }

  _number(first) {
    let s = first;
    while (!this.eof() && this.isDigit(this.ch())) s += this.eat();
    if (!this.eof() && this.ch() === '.' && this.isDigit(this.ch(1))) {
      s += this.eat();
      while (!this.eof() && this.isDigit(this.ch())) s += this.eat();
    }
    this._em(TT.NUMBER, parseFloat(s));
  }

  _ident(first) {
    let s = first;
    while (!this.eof() && this.isAlNum(this.ch())) s += this.eat();
    const up = s.toUpperCase();
    this._em(KEYWORDS[up] ?? TT.IDENTIFIER, s);
  }
}

/* ═══════════════════════════════════════════════════════════
   § 3.  AST NODE FACTORY
   ═══════════════════════════════════════════════════════════ */
const N = (type, extra) => ({ type, ...extra });

/* ═══════════════════════════════════════════════════════════
   § 4.  PARSER  (recursive descent)
   ═══════════════════════════════════════════════════════════ */
class ParseError extends Error {
  constructor(msg, line) {
    super(msg);
    this.name = 'ParseError';
    this.line = line;
  }
}

class Parser {
  constructor(tokens) {
    // Strip newlines — we tracked them only for line numbers
    this.toks = tokens.filter(t => t.type !== TT.NEWLINE);
    this.pos  = 0;
  }

  cur()        { return this.toks[this.pos]; }
  eof()        { return this.cur().type === TT.EOF; }
  check(t)     { return !this.eof() && this.cur().type === t; }
  advance()    { const t = this.toks[this.pos]; if (!this.eof()) this.pos++; return t; }

  match(...ts) {
    for (const t of ts) {
      if (this.check(t)) { this.advance(); return true; }
    }
    return false;
  }

  expect(type, msg) {
    if (this.check(type)) return this.advance();
    const g = this.cur();
    throw new ParseError(`${msg} — got '${g.value ?? g.type}'`, g.line);
  }

  /* ── Program ── */
  parse() {
    const body = [];
    while (!this.eof()) body.push(this._stmt());
    return N('Program', { body });
  }

  _stmt() {
    const t = this.cur();
    if (t.type === TT.IF)         return this._ifStmt();
    if (t.type === TT.PRINT)      return this._printStmt();
    if (t.type === TT.IDENTIFIER) return this._assignStmt();
    throw new ParseError(
      `Unexpected token '${t.value ?? t.type}' — expected an assignment, PRINT, or IF`,
      t.line
    );
  }

  /* assignment:  IDENTIFIER = expr */
  _assignStmt() {
    const id   = this.advance();
    this.expect(TT.ASSIGN, `Expected '=' after '${id.value}'`);
    const val  = this._expr();
    return N('Assign', { name: id.value, value: val, line: id.line });
  }

  /* print:  PRINT (IDENTIFIER | STRING | NUMBER | expr) */
  _printStmt() {
    const tok = this.advance();          // PRINT
    const val = this._printArg();
    return N('Print', { value: val, line: tok.line });
  }

  _printArg() {
    // Allow a full expression (so PRINT x + 1 works too)
    return this._expr();
  }

  /* if:  IF condition THEN statement+ ENDIF */
  _ifStmt() {
    const kw    = this.advance();        // IF
    const cond  = this._condition();
    this.expect(TT.THEN, "Expected 'THEN' after condition");
    const body  = [];
    while (!this.eof() && !this.check(TT.ENDIF)) {
      body.push(this._stmt());
    }
    if (body.length === 0) throw new ParseError("IF body must contain at least one statement", kw.line);
    this.expect(TT.ENDIF, "Expected 'ENDIF' to close IF block");
    return N('If', { cond, body, line: kw.line });
  }

  /* condition:  expr comp_op expr */
  _condition() {
    const left  = this._expr();
    const t     = this.cur();
    const OPS   = new Set([TT.GT, TT.LT, TT.EQ, TT.GTE, TT.LTE, TT.NEQ]);
    if (!OPS.has(t.type)) {
      throw new ParseError(
        `Expected a comparison operator (>, <, ==, >=, <=, !=), got '${t.value ?? t.type}'`,
        t.line
      );
    }
    this.advance();
    const right = this._expr();
    return N('CmpOp', { op: t.value, left, right });
  }

  /* ── Expression parsing (with arithmetic precedence) ── */

  /* expr:  term ((+|-) term)* */
  _expr() {
    let left = this._term();
    while (this.check(TT.PLUS) || this.check(TT.MINUS)) {
      const op    = this.advance().value;  // + or -
      const right = this._term();
      left = N('BinOp', { op, left, right });
    }
    return left;
  }

  /* term:  factor ((*|/) factor)* */
  _term() {
    let left = this._factor();
    while (this.check(TT.STAR) || this.check(TT.SLASH)) {
      const op    = this.advance().value;  // * or /
      const right = this._factor();
      left = N('BinOp', { op, left, right });
    }
    return left;
  }

  /* factor:  NUMBER | IDENTIFIER | STRING | "(" expr ")" */
  _factor() {
    const t = this.cur();

    if (t.type === TT.NUMBER)     { this.advance(); return N('NumLit',  { value: t.value, line: t.line }); }
    if (t.type === TT.STRING)     { this.advance(); return N('StrLit',  { value: t.value, line: t.line }); }
    if (t.type === TT.IDENTIFIER) { this.advance(); return N('Var',     { name:  t.value, line: t.line }); }

    if (t.type === TT.LPAREN) {
      this.advance();
      const e = this._expr();
      this.expect(TT.RPAREN, "Expected ')'");
      return e;
    }

    throw new ParseError(
      `Expected a number, variable, or expression, got '${t.value ?? t.type}'`,
      t.line
    );
  }
}

/* ═══════════════════════════════════════════════════════════
   § 5.  SEMANTIC ANALYSER
   ═══════════════════════════════════════════════════════════ */
class SemError extends Error {
  constructor(msg, line) {
    super(msg);
    this.name = 'SemanticError';
    this.line = line;
  }
}

class Semantic {
  constructor(ast) {
    this.ast   = ast;
    this.syms  = new Map();    // varname → type
  }

  run() {
    for (const s of this.ast.body) this._stmt(s);
  }

  _stmt(s) {
    switch (s.type) {
      case 'Assign': this._assign(s); break;
      case 'Print':  this._print(s);  break;
      case 'If':     this._if(s);     break;
    }
  }

  _assign(s) {
    const t = this._typeOf(s.value);
    this.syms.set(s.name, t);
  }

  _print(s) {
    this._checkExpr(s.value);
  }

  _if(s) {
    this._checkCond(s.cond);
    for (const st of s.body) this._stmt(st);
  }

  _checkCond(c) {
    if (c.type === 'CmpOp') {
      this._checkExpr(c.left);
      this._checkExpr(c.right);
      const lt = this._typeOf(c.left);
      const rt = this._typeOf(c.right);
      if (lt && rt && lt !== rt) {
        throw new SemError(`Type mismatch: cannot compare '${lt}' with '${rt}'`, 0);
      }
    }
  }

  _checkExpr(e) {
    if (e.type === 'Var') {
      if (!this.syms.has(e.name)) {
        throw new SemError(`Undefined variable '${e.name}'`, e.line);
      }
    } else if (e.type === 'BinOp') {
      this._checkExpr(e.left);
      this._checkExpr(e.right);
    }
  }

  _typeOf(e) {
    switch (e.type) {
      case 'NumLit': return 'number';
      case 'StrLit': return 'string';
      case 'Var':    return this.syms.get(e.name) ?? null;
      case 'BinOp':  {
        const lt = this._typeOf(e.left);
        const rt = this._typeOf(e.right);
        return lt === rt ? lt : 'number';
      }
      default: return null;
    }
  }
}

/* ═══════════════════════════════════════════════════════════
   § 6.  IR GENERATOR
   Produces a simple instruction list (internal only).
   Ops: STORE, LOAD, ADD, SUB, MUL, DIV,
        PRINT_REG, PRINT_LIT,
        CMP_GT/LT/EQ/GTE/LTE/NEQ, JUMP_FALSE, JUMP, LABEL
   ═══════════════════════════════════════════════════════════ */
class IRGen {
  constructor(ast) {
    this.ast  = ast;
    this.code = [];
    this._tmp = 0;     // temporaries counter
    this._lbl = 0;     // label counter
  }

  newTmp()          { return `$t${this._tmp++}`; }
  newLbl()          { return `L${this._lbl++}`; }
  emit(op, ...args) { this.code.push({ op, args }); }

  generate() {
    for (const s of this.ast.body) this._stmt(s);
    return this.code;
  }

  _stmt(s) {
    switch (s.type) {
      case 'Assign': {
        const tmp = this._expr(s.value);
        this.emit('STORE', s.name, tmp);
        break;
      }
      case 'Print': {
        const tmp = this._expr(s.value);
        this.emit('PRINT_REG', tmp);
        break;
      }
      case 'If': {
        const endL = this.newLbl();
        const tmp  = this._cond(s.cond, endL);
        for (const st of s.body) this._stmt(st);
        this.emit('LABEL', endL);
        break;
      }
    }
  }

  /* Returns name of temporary holding the result of an expression */
  _expr(e) {
    switch (e.type) {
      case 'NumLit': {
        const t = this.newTmp();
        this.emit('LOAD_NUM', t, e.value);
        return t;
      }
      case 'StrLit': {
        const t = this.newTmp();
        this.emit('LOAD_STR', t, e.value);
        return t;
      }
      case 'Var': {
        const t = this.newTmp();
        this.emit('LOAD_VAR', t, e.name);
        return t;
      }
      case 'BinOp': {
        const lt  = this._expr(e.left);
        const rt  = this._expr(e.right);
        const t   = this.newTmp();
        const opMap = { '+': 'ADD', '-': 'SUB', '*': 'MUL', '/': 'DIV' };
        this.emit(opMap[e.op] ?? 'ADD', t, lt, rt);
        return t;
      }
      default: return null;
    }
  }

  /* Emit condition check; jumps to falseLabel if condition is false */
  _cond(c, falseLabel) {
    const lt = this._expr(c.left);
    const rt = this._expr(c.right);
    const opMap = {
      '>':  'CMP_GT', '<':  'CMP_LT',
      '==': 'CMP_EQ', '!=': 'CMP_NEQ',
      '>=': 'CMP_GTE','<=': 'CMP_LTE',
    };
    this.emit(opMap[c.op] ?? 'CMP_GT', lt, rt);
    this.emit('JUMP_FALSE', falseLabel);
  }
}

/* ═══════════════════════════════════════════════════════════
   § 7.  INTERPRETER  (execution engine)
   ═══════════════════════════════════════════════════════════ */
class RunError extends Error {
  constructor(msg) {
    super(msg);
    this.name = 'RuntimeError';
  }
}

class Interpreter {
  constructor(code) {
    this.code   = code;
    this.pc     = 0;
    this.regs   = new Map();    // temporaries   ($t0, $t1, …)
    this.mem    = new Map();    // named variables
    this.flag   = null;         // last comparison result
    this.output = [];
    this._lbls  = this._buildLabelIndex(code);
  }

  _buildLabelIndex(code) {
    const m = new Map();
    code.forEach((ins, i) => { if (ins.op === 'LABEL') m.set(ins.args[0], i); });
    return m;
  }

  run() {
    const LIMIT = 100000;
    let steps   = 0;
    while (this.pc < this.code.length) {
      if (++steps > LIMIT) throw new RunError('Execution limit exceeded (possible infinite loop)');
      const ins = this.code[this.pc++];
      this._exec(ins);
    }
    return this.output;
  }

  _exec({ op, args }) {
    const [a, b, c] = args;

    switch (op) {

      case 'LOAD_NUM':
        this.regs.set(a, b);
        break;

      case 'LOAD_STR':
        this.regs.set(a, b);
        break;

      case 'LOAD_VAR': {
        if (!this.mem.has(b)) throw new RunError(`Undefined variable '${b}'`);
        this.regs.set(a, this.mem.get(b));
        break;
      }

      case 'STORE':
        this.mem.set(a, this.regs.get(b));
        break;

      case 'ADD': this.regs.set(a, this._r(b) + this._r(c)); break;
      case 'SUB': this.regs.set(a, this._r(b) - this._r(c)); break;
      case 'MUL': this.regs.set(a, this._r(b) * this._r(c)); break;
      case 'DIV': {
        if (this._r(c) === 0) throw new RunError('Division by zero');
        this.regs.set(a, this._r(b) / this._r(c));
        break;
      }

      case 'PRINT_REG': {
        const val = this._r(a);
        // Format numbers cleanly (avoid floating-point noise)
        this.output.push(
          typeof val === 'number' && !isNaN(val)
            ? (Number.isInteger(val) ? String(val) : parseFloat(val.toFixed(10)).toString())
            : String(val)
        );
        break;
      }

      case 'CMP_GT':  this.flag = this._r(a) >  this._r(b); break;
      case 'CMP_LT':  this.flag = this._r(a) <  this._r(b); break;
      case 'CMP_EQ':  this.flag = this._r(a) == this._r(b); break;
      case 'CMP_NEQ': this.flag = this._r(a) != this._r(b); break;
      case 'CMP_GTE': this.flag = this._r(a) >= this._r(b); break;
      case 'CMP_LTE': this.flag = this._r(a) <= this._r(b); break;

      case 'JUMP_FALSE':
        if (!this.flag) this._jmp(a);
        break;

      case 'JUMP':
        this._jmp(a);
        break;

      case 'LABEL':
        break;    // no-op

      default:
        throw new RunError(`Unknown IR opcode '${op}'`);
    }
  }

  _r(name) {
    if (!this.regs.has(name)) throw new RunError(`Temp register '${name}' not set`);
    return this.regs.get(name);
  }

  _jmp(lbl) {
    if (!this._lbls.has(lbl)) throw new RunError(`Unknown label '${lbl}'`);
    this.pc = this._lbls.get(lbl) + 1;
  }
}

/* ═══════════════════════════════════════════════════════════
   § 8.  COMPILER DRIVER
   ═══════════════════════════════════════════════════════════ */
function compile(source) {
  /**
   * Returns { output: string[], error: string|null }
   */
  try {
    const tokens = new Lexer(source).tokenize();
    const ast    = new Parser(tokens).parse();

    const sem    = new Semantic(ast);
    sem.run();

    const code   = new IRGen(ast).generate();
    const output = new Interpreter(code).run();

    return { output, error: null };

  } catch (e) {
    const line = e.line ? ` (line ${e.line})` : '';
    return { output: [], error: `${e.name}${line}: ${e.message}` };
  }
}

/* ═══════════════════════════════════════════════════════════
   § 9.  EXAMPLE PROGRAMS
   ═══════════════════════════════════════════════════════════ */
const EXAMPLES = {
  1:
`# Example 1 — Variable assignment and PRINT
x = 10
PRINT x`,

  2:
`# Example 2 — Arithmetic expressions
a = 5 + 3
b = a * 2
PRINT a
PRINT b`,

  3:
`# Example 3 — IF conditional
x = 10
IF x > 5 THEN
  PRINT x
ENDIF`,

  4:
`# Example 4 — Multiple statements
x = 4
y = x + 6
PRINT x
PRINT y
IF y > 8 THEN
  PRINT y
ENDIF`,
};

/* ═══════════════════════════════════════════════════════════
   § 10.  UI CONTROLLER
   ═══════════════════════════════════════════════════════════ */
class UI {
  constructor() {
    this.editor    = document.getElementById('editor');
    this.outputBox = document.getElementById('output-box');
    this.status    = document.getElementById('compile-status');
    this.btnRun    = document.getElementById('btn-compile');
    this.btnClear  = document.getElementById('btn-clear');
    this.exSelect  = document.getElementById('example-select');

    this._bind();
  }

  _bind() {
    this.btnRun.addEventListener('click', () => this._run());

    // Ctrl+Enter shortcut
    this.editor.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        this._run();
      }
      // Tab → 2 spaces
      if (e.key === 'Tab') {
        e.preventDefault();
        const s = this.editor.selectionStart;
        const E = this.editor.selectionEnd;
        this.editor.value = this.editor.value.slice(0, s) + '  ' + this.editor.value.slice(E);
        this.editor.selectionStart = this.editor.selectionEnd = s + 2;
      }
    });

    this.btnClear.addEventListener('click', () => {
      this.editor.value = '';
      this._clearOutput();
    });

    this.exSelect.addEventListener('change', () => {
      const n = this.exSelect.value;
      if (n && EXAMPLES[n]) {
        this.editor.value = EXAMPLES[n];
        this._clearOutput();
      }
      this.exSelect.value = '';   // reset dropdown
    });
  }

  _clearOutput() {
    this.outputBox.innerHTML = '<span class="output-placeholder">Output will appear here after compilation.</span>';
    this.status.textContent  = '';
    this.status.className    = 'compile-status';
  }

  _run() {
    const src = this.editor.value.trim();
    if (!src) {
      this._showError('No input. Please write a MiniLang program first.');
      return;
    }

    // Disable button briefly
    this.btnRun.disabled = true;
    this.btnRun.textContent = 'Running…';

    requestAnimationFrame(() => {
      setTimeout(() => {
        const { output, error } = compile(src);

        if (error) {
          this._showError(error);
        } else {
          this._showOutput(output);
        }

        this.btnRun.disabled = false;
        this.btnRun.innerHTML = '▶ &nbsp;Compile &amp; Run';
      }, 16);
    });
  }

  _showOutput(lines) {
    this.outputBox.innerHTML = '';

    if (lines.length === 0) {
      const s       = document.createElement('span');
      s.className   = 'out-line out-result';
      s.textContent = '(Program ran successfully — no output produced)';
      this.outputBox.appendChild(s);
    } else {
      for (const line of lines) {
        const s       = document.createElement('span');
        s.className   = 'out-line out-result';
        s.textContent = line;
        this.outputBox.appendChild(s);
      }
    }

    // Status badge
    this.status.textContent = '✓ Compilation Successful';
    this.status.className   = 'compile-status success';
  }

  _showError(msg) {
    this.outputBox.innerHTML = '';
    const s       = document.createElement('span');
    s.className   = 'out-line out-error';
    s.textContent = msg;
    this.outputBox.appendChild(s);

    this.status.textContent = '✗ Compilation Failed';
    this.status.className   = 'compile-status error';
  }
}

/* ═══════════════════════════════════════════════════════════
   § 11.  BOOT
   ═══════════════════════════════════════════════════════════ */
document.addEventListener('DOMContentLoaded', () => { new UI(); });
