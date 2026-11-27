// Ganita expression engine.
// Tokenizer -> Pratt parser -> AST -> compiled closures, symbolic derivative, simplifier, printer.
// No eval, no Function constructor.

export class MathError extends Error {
  constructor(message, pos = -1) { super(message); this.name = 'MathError'; this.pos = pos; }
}

/* ---------------- tokenizer ---------------- */
const OPS = new Set(['+', '-', '*', '/', '^', '(', ')', ',']);

export function tokenize(src) {
  const tokens = [];
  let i = 0;
  const s = String(src);
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(s.slice(i));
      if (!m) throw new MathError(`Unexpected "${c}"`, i);
      tokens.push({ type: 'num', value: parseFloat(m[0]), pos: i, text: m[0] });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_πτθ]/.test(c)) {
      const m = /^[A-Za-z_πτθ][A-Za-z_0-9]*/.exec(s.slice(i));
      let name = m[0];
      if (name === 'π') name = 'pi';
      if (name === 'τ') name = 'tau';
      if (name === 'θ') name = 'theta';
      tokens.push({ type: 'id', value: name, pos: i });
      i += m[0].length;
      continue;
    }
    if (c === '*' && s[i + 1] === '*') { tokens.push({ type: 'op', value: '^', pos: i }); i += 2; continue; }
    if (c === '×' || c === '·') { tokens.push({ type: 'op', value: '*', pos: i }); i++; continue; }
    if (c === '−') { tokens.push({ type: 'op', value: '-', pos: i }); i++; continue; }
    if (c === '÷') { tokens.push({ type: 'op', value: '/', pos: i }); i++; continue; }
    if (OPS.has(c)) { tokens.push({ type: 'op', value: c, pos: i }); i++; continue; }
    throw new MathError(`Unexpected character "${c}"`, i);
  }
  tokens.push({ type: 'eof', pos: s.length });
  return tokens;
}

/* ---------------- function table ---------------- */
const sign = Math.sign;
export const FUNCTIONS = {
  sin: { arity: 1, fn: Math.sin }, cos: { arity: 1, fn: Math.cos }, tan: { arity: 1, fn: Math.tan },
  sec: { arity: 1, fn: x => 1 / Math.cos(x) }, csc: { arity: 1, fn: x => 1 / Math.sin(x) }, cot: { arity: 1, fn: x => 1 / Math.tan(x) },
  asin: { arity: 1, fn: Math.asin }, acos: { arity: 1, fn: Math.acos }, atan: { arity: 1, fn: Math.atan },
  sinh: { arity: 1, fn: Math.sinh }, cosh: { arity: 1, fn: Math.cosh }, tanh: { arity: 1, fn: Math.tanh },
  exp: { arity: 1, fn: Math.exp }, ln: { arity: 1, fn: Math.log },
  log: { arity: [1, 2], fn: (x, b) => (b === undefined ? Math.log10(x) : Math.log(x) / Math.log(b)) },
  sqrt: { arity: 1, fn: Math.sqrt }, cbrt: { arity: 1, fn: Math.cbrt }, abs: { arity: 1, fn: Math.abs },
  floor: { arity: 1, fn: Math.floor }, ceil: { arity: 1, fn: Math.ceil }, round: { arity: 1, fn: Math.round },
  sign: { arity: 1, fn: sign }, min: { arity: 2, fn: Math.min }, max: { arity: 2, fn: Math.max },
  pow: { arity: 2, fn: Math.pow },
};
export const CONSTANTS = { pi: Math.PI, e: Math.E, tau: 2 * Math.PI };

/* ---------------- AST constructors ---------------- */
export const num = value => ({ type: 'num', value });
export const vr = name => ({ type: 'var', name });
export const bin = (op, left, right) => ({ type: 'bin', op, left, right });
export const neg = arg => ({ type: 'neg', arg });
export const call = (name, args) => ({ type: 'call', name, args });

/* ---------------- Pratt parser ---------------- */
const BP = { '+': 10, '-': 10, '*': 20, '/': 20, '^': 30 };
const PREFIX_BP = 25;      // unary minus: binds looser than ^, tighter than * so -x^2 = -(x^2)
const IMPLICIT_BP = 20;    // 2x, 3(x+1), x sin(x)

export function parse(src) {
  const tokens = tokenize(src);
  let p = 0;
  const peek = () => tokens[p];
  const next = () => tokens[p++];
  const expectOp = (v) => {
    const t = next();
    if (t.type !== 'op' || t.value !== v) throw new MathError(t.type === 'eof' ? `Missing "${v}"` : `Expected "${v}"`, t.pos);
    return t;
  };

  function nud(t) {
    if (t.type === 'num') return num(t.value);
    if (t.type === 'id') {
      const name = t.value;
      if (FUNCTIONS[name]) {
        const open = peek();
        if (!(open.type === 'op' && open.value === '(')) throw new MathError(`${name} needs parentheses, like ${name}(x)`, t.pos);
        next();
        const args = [];
        if (!(peek().type === 'op' && peek().value === ')')) {
          args.push(expr(0));
          while (peek().type === 'op' && peek().value === ',') { next(); args.push(expr(0)); }
        }
        expectOp(')');
        const ar = FUNCTIONS[name].arity;
        const ok = Array.isArray(ar) ? ar.includes(args.length) : ar === args.length;
        if (!ok) throw new MathError(`${name} takes ${Array.isArray(ar) ? ar.join(' or ') : ar} argument${ar === 1 ? '' : 's'}`, t.pos);
        return call(name, args);
      }
      return vr(name);
    }
    if (t.type === 'op') {
      if (t.value === '-') return neg(expr(PREFIX_BP));
      if (t.value === '+') return expr(PREFIX_BP);
      if (t.value === '(') { const e = expr(0); expectOp(')'); return e; }
    }
    if (t.type === 'eof') throw new MathError('Expression ends too early', t.pos);
    throw new MathError(`Unexpected "${t.value}"`, t.pos);
  }

  function startsOperand(t) {
    return t.type === 'num' || t.type === 'id' || (t.type === 'op' && t.value === '(');
  }

  function expr(rbp) {
    let left = nud(next());
    for (;;) {
      const t = peek();
      if (t.type === 'op' && BP[t.value] !== undefined) {
        const lbp = BP[t.value];
        if (lbp <= rbp) break;
        next();
        // ^ is right-associative
        const right = expr(t.value === '^' ? lbp - 1 : lbp);
        left = bin(t.value, left, right);
        continue;
      }
      if (startsOperand(t)) {
        if (IMPLICIT_BP <= rbp) break;
        const right = expr(IMPLICIT_BP);
        left = bin('*', left, right);
        continue;
      }
      break;
    }
    return left;
  }

  if (peek().type === 'eof') throw new MathError('Type an expression', 0);
  const ast = expr(0);
  const rest = peek();
  if (rest.type !== 'eof') throw new MathError(rest.type === 'op' && rest.value === ')' ? 'Unmatched ")"' : `Unexpected "${rest.value}"`, rest.pos);
  return ast;
}

/* ---------------- analysis ---------------- */
export function freeVariables(ast, out = new Set()) {
  switch (ast.type) {
    case 'var': if (!(ast.name in CONSTANTS)) out.add(ast.name); break;
    case 'bin': freeVariables(ast.left, out); freeVariables(ast.right, out); break;
    case 'neg': freeVariables(ast.arg, out); break;
    case 'call': ast.args.forEach(a => freeVariables(a, out)); break;
  }
  return out;
}

export function dependsOn(ast, name) {
  switch (ast.type) {
    case 'num': return false;
    case 'var': return ast.name === name;
    case 'bin': return dependsOn(ast.left, name) || dependsOn(ast.right, name);
    case 'neg': return dependsOn(ast.arg, name);
    case 'call': return ast.args.some(a => dependsOn(a, name));
  }
  return false;
}

/* ---------------- compile to closures ---------------- */
// Returns (scope) => number. scope is a plain object of variable values.
export function compile(ast) {
  switch (ast.type) {
    case 'num': { const v = ast.value; return () => v; }
    case 'var': {
      const n = ast.name;
      if (n in CONSTANTS) { const v = CONSTANTS[n]; return s => (n in s ? s[n] : v); }
      return s => { const v = s[n]; return v === undefined ? NaN : v; };
    }
    case 'neg': { const a = compile(ast.arg); return s => -a(s); }
    case 'bin': {
      const l = compile(ast.left), r = compile(ast.right);
      switch (ast.op) {
        case '+': return s => l(s) + r(s);
        case '-': return s => l(s) - r(s);
        case '*': return s => l(s) * r(s);
        case '/': return s => l(s) / r(s);
        case '^': return s => powReal(l(s), r(s));
      }
      break;
    }
    case 'call': {
      const f = FUNCTIONS[ast.name].fn;
      const args = ast.args.map(compile);
      if (args.length === 1) { const a = args[0]; return s => f(a(s)); }
      if (args.length === 2) { const [a, b] = args; return s => f(a(s), b(s)); }
      return s => f(...args.map(a => a(s)));
    }
  }
  throw new MathError('Cannot compile node ' + ast.type);
}

// Real-valued power: allow odd roots of negatives, e.g. (-8)^(1/3) = -2.
export function powReal(a, b) {
  if (a >= 0 || Number.isInteger(b)) return Math.pow(a, b);
  // try to read b as p/q with small odd q
  for (let q = 3; q <= 15; q += 2) {
    const p = Math.round(b * q);
    if (Math.abs(p / q - b) < 1e-12) {
      const r = Math.pow(-a, b);
      return p % 2 === 0 ? r : -r;
    }
  }
  return NaN;
}

/* ---------------- structural equality ---------------- */
export function equal(a, b) {
  if (a.type !== b.type) return false;
  switch (a.type) {
    case 'num': return a.value === b.value;
    case 'var': return a.name === b.name;
    case 'neg': return equal(a.arg, b.arg);
    case 'bin': return a.op === b.op && equal(a.left, b.left) && equal(a.right, b.right);
    case 'call': return a.name === b.name && a.args.length === b.args.length && a.args.every((x, i) => equal(x, b.args[i]));
  }
  return false;
}

const isNum = (n, v) => n.type === 'num' && (v === undefined || n.value === v);

/* ---------------- symbolic derivative ---------------- */
export function derivative(ast, x = 'x') {
  const d = n => derivative(n, x);
  const has = n => dependsOn(n, x);
  switch (ast.type) {
    case 'num': return num(0);
    case 'var': return num(ast.name === x ? 1 : 0);
    case 'neg': return neg(d(ast.arg));
    case 'bin': {
      const u = ast.left, v = ast.right;
      switch (ast.op) {
        case '+': return bin('+', d(u), d(v));
        case '-': return bin('-', d(u), d(v));
        case '*':
          if (!has(u)) return bin('*', u, d(v));
          if (!has(v)) return bin('*', d(u), v);
          return bin('+', bin('*', d(u), v), bin('*', u, d(v)));
        case '/':
          if (!has(v)) return bin('/', d(u), v);
          return bin('/', bin('-', bin('*', d(u), v), bin('*', u, d(v))), bin('^', v, num(2)));
        case '^':
          if (!has(v)) {
            // power rule: n u^(n-1) u'
            return bin('*', bin('*', v, bin('^', u, bin('-', v, num(1)))), d(u));
          }
          if (!has(u)) {
            // a^v ln(a) v'
            return bin('*', bin('*', ast, call('ln', [u])), d(v));
          }
          // u^v (v' ln u + v u'/u)
          return bin('*', ast, bin('+', bin('*', d(v), call('ln', [u])), bin('/', bin('*', v, d(u)), u)));
      }
      break;
    }
    case 'call': {
      const [u, w] = ast.args;
      const du = () => d(u);
      const chain = outer => bin('*', outer, du());
      switch (ast.name) {
        case 'sin': return chain(call('cos', [u]));
        case 'cos': return chain(neg(call('sin', [u])));
        case 'tan': return chain(bin('^', call('sec', [u]), num(2)));
        case 'sec': return chain(bin('*', call('sec', [u]), call('tan', [u])));
        case 'csc': return chain(neg(bin('*', call('csc', [u]), call('cot', [u]))));
        case 'cot': return chain(neg(bin('^', call('csc', [u]), num(2))));
        case 'asin': return bin('/', du(), call('sqrt', [bin('-', num(1), bin('^', u, num(2)))]));
        case 'acos': return neg(bin('/', du(), call('sqrt', [bin('-', num(1), bin('^', u, num(2)))])));
        case 'atan': return bin('/', du(), bin('+', num(1), bin('^', u, num(2))));
        case 'sinh': return chain(call('cosh', [u]));
        case 'cosh': return chain(call('sinh', [u]));
        case 'tanh': return chain(bin('-', num(1), bin('^', call('tanh', [u]), num(2))));
        case 'exp': return chain(call('exp', [u]));
        case 'ln': return bin('/', du(), u);
        case 'log':
          if (w === undefined) return bin('/', du(), bin('*', u, call('ln', [num(10)])));
          return d(bin('/', call('ln', [u]), call('ln', [w])));
        case 'sqrt': return bin('/', du(), bin('*', num(2), call('sqrt', [u])));
        case 'cbrt': return bin('/', du(), bin('*', num(3), bin('^', call('cbrt', [u]), num(2))));
        case 'abs': return chain(call('sign', [u]));
        case 'floor': case 'ceil': case 'round': case 'sign':
          return num(0);
        case 'pow': return d(bin('^', u, w));
        case 'min': case 'max':
          throw new MathError(`No symbolic derivative for ${ast.name}`);
      }
    }
  }
  throw new MathError('Cannot differentiate this expression');
}

/* ---------------- simplifier ---------------- */
const cleanNum = v => {
  const r = Math.round(v);
  return Math.abs(v - r) < 1e-12 ? r : v;
};
const isInt = v => Number.isInteger(v);

function simplifyOnce(n) {
  switch (n.type) {
    case 'num': case 'var': return n;
    case 'neg': {
      const a = simplifyOnce(n.arg);
      if (a.type === 'num') return num(cleanNum(-a.value));
      if (a.type === 'neg') return a.arg;
      // -(a - b) -> b - a
      if (a.type === 'bin' && a.op === '-') return bin('-', a.right, a.left);
      // -(k*u) -> (-k)*u
      if (a.type === 'bin' && a.op === '*' && a.left.type === 'num') return bin('*', num(-a.left.value), a.right);
      return neg(a);
    }
    case 'call': {
      const args = n.args.map(simplifyOnce);
      // fold pure numeric calls only for exact results
      if (args.every(a => a.type === 'num')) {
        const v = FUNCTIONS[n.name].fn(...args.map(a => a.value));
        if (Number.isFinite(v) && isInt(cleanNum(v))) return num(cleanNum(v));
      }
      if (n.name === 'ln' && args[0].type === 'call' && args[0].name === 'exp') return args[0].args[0];
      if (n.name === 'exp' && args[0].type === 'call' && args[0].name === 'ln') return args[0].args[0];
      if (n.name === 'ln' && args[0].type === 'var' && args[0].name === 'e') return num(1);
      if (n.name === 'pow') return bin('^', args[0], args[1]);
      return call(n.name, args);
    }
    case 'bin': {
      const l = simplifyOnce(n.left), r = simplifyOnce(n.right);
      const op = n.op;
      // constant folding
      if (l.type === 'num' && r.type === 'num') {
        let v;
        if (op === '+') v = l.value + r.value;
        if (op === '-') v = l.value - r.value;
        if (op === '*') v = l.value * r.value;
        if (op === '/') { v = l.value / r.value; if (!isInt(cleanNum(v))) return reduceFraction(l.value, r.value); }
        if (op === '^') { v = Math.pow(l.value, r.value); if (!isInt(cleanNum(v)) && !isInt(r.value)) v = undefined; }
        if (v !== undefined && Number.isFinite(v)) return num(cleanNum(v));
      }
      switch (op) {
        case '+':
          if (isNum(l, 0)) return r;
          if (isNum(r, 0)) return l;
          if (r.type === 'neg') return bin('-', l, r.arg);
          if (r.type === 'num' && r.value < 0) return bin('-', l, num(-r.value));
          if (l.type === 'neg') return bin('-', r, l.arg);
          if (r.type === 'bin' && r.op === '*' && r.left.type === 'num' && r.left.value < 0) return bin('-', l, bin('*', num(-r.left.value), r.right));
          if (equal(l, r)) return bin('*', num(2), l);
          return combineLike(l, r, 1) || combineInSum(l, r, 1) || bin('+', l, r);
        case '-':
          if (isNum(r, 0)) return l;
          if (isNum(l, 0)) return neg(r);
          if (equal(l, r)) return num(0);
          if (r.type === 'neg') return bin('+', l, r.arg);
          if (r.type === 'num' && r.value < 0) return bin('+', l, num(-r.value));
          if (r.type === 'bin' && r.op === '*' && r.left.type === 'num' && r.left.value < 0) return bin('+', l, bin('*', num(-r.left.value), r.right));
          return combineLike(l, r, -1) || combineInSum(l, r, -1) || bin('-', l, r);
        case '*': {
          if (isNum(l, 0) || isNum(r, 0)) return num(0);
          if (isNum(l, 1)) return r;
          if (isNum(r, 1)) return l;
          if (isNum(l, -1)) return neg(r);
          if (isNum(r, -1)) return neg(l);
          if (l.type === 'neg') return neg(bin('*', l.arg, r));
          if (r.type === 'neg') return neg(bin('*', l, r.arg));
          // keep numeric coefficient on the left
          if (r.type === 'num' && l.type !== 'num') return bin('*', r, l);
          // k * (m * u) -> (k m) * u
          if (l.type === 'num' && r.type === 'bin' && r.op === '*' && r.left.type === 'num') return bin('*', num(cleanNum(l.value * r.left.value)), r.right);
          // (k * u) * v -> k * (u * v)
          if (l.type === 'bin' && l.op === '*' && l.left.type === 'num' && r.type !== 'num') return bin('*', l.left, bin('*', l.right, r));
          // u * (k * v) -> k * (u * v)
          if (r.type === 'bin' && r.op === '*' && r.left.type === 'num' && l.type !== 'num') return bin('*', r.left, bin('*', l, r.right));
          // k * (a / b) with numeric a -> (k a) / b
          if (l.type === 'num' && r.type === 'bin' && r.op === '/' && r.left.type === 'num') return bin('/', num(cleanNum(l.value * r.left.value)), r.right);
          // u * (1 / v) -> u / v
          if (r.type === 'bin' && r.op === '/' && isNum(r.left, 1)) return bin('/', l, r.right);
          if (l.type === 'bin' && l.op === '/' && isNum(l.left, 1)) return bin('/', r, l.right);
          // powers of a common base
          const [bl, el] = baseExp(l), [br, er] = baseExp(r);
          if (equal(bl, br) && l.type !== 'num') return bin('^', bl, bin('+', el, er));
          return bin('*', l, r);
        }
        case '/':
          if (isNum(l, 0)) return num(0);
          if (isNum(r, 1)) return l;
          if (equal(l, r)) return num(1);
          if (l.type === 'neg') return neg(bin('/', l.arg, r));
          if (r.type === 'neg') return neg(bin('/', l, r.arg));
          // (a / b) / c -> a / (b c)
          if (l.type === 'bin' && l.op === '/') return bin('/', l.left, bin('*', l.right, r));
          // (k u) / m with numbers -> (k/m) u when exact
          if (l.type === 'bin' && l.op === '*' && l.left.type === 'num' && r.type === 'num' && isInt(cleanNum(l.left.value / r.value)))
            return bin('*', num(cleanNum(l.left.value / r.value)), l.right);
          // (k u) / m: reduce the numeric fraction k/m
          if (l.type === 'bin' && l.op === '*' && l.left.type === 'num' && r.type === 'num' && isInt(l.left.value) && isInt(r.value) && r.value !== 0) {
            const g = gcd(l.left.value, r.value);
            if (g > 1 || r.value < 0) {
              const s = r.value < 0 ? -1 : 1;
              const k = l.left.value / g * s, m = r.value / g * s;
              return bin('/', k === 1 ? l.right : bin('*', num(k), l.right), num(m));
            }
          }
          // (k u) / (m v): cancel common integer factor of k and m
          {
            const [cl, rl] = coefRest(l), [cr, rr] = coefRest(r);
            if (l.type !== 'num' && r.type !== 'num' && isInt(cl) && isInt(cr) && cr !== 0) {
              const g = gcd(cl, cr);
              if (g > 1 || cr < 0) {
                const s = cr < 0 ? -1 : 1;
                const nl = cl / g * s, nr = cr / g * s;
                const mk = (c, u) => (c === 1 ? u : bin('*', num(c), u));
                return bin('/', mk(nl, rl), mk(nr, rr));
              }
            }
            // (k u) / v -> k (u / v) when u and v share a base
            if (l.type === 'bin' && l.op === '*' && l.left.type === 'num' && r.type !== 'num' && equal(baseExp(l.right)[0], baseExp(r)[0]))
              return bin('*', l.left, bin('/', l.right, r));
          }
          {
            const [bl, el] = baseExp(l), [br, er] = baseExp(r);
            if (equal(bl, br) && l.type !== 'num') return bin('^', bl, bin('-', el, er));
          }
          return bin('/', l, r);
        case '^':
          if (isNum(r, 0)) return num(1);
          if (isNum(r, 1)) return l;
          if (isNum(l, 0) && r.type === 'num' && r.value > 0) return num(0);
          if (isNum(l, 1)) return num(1);
          if (l.type === 'bin' && l.op === '^' && l.right.type === 'num' && r.type === 'num')
            return bin('^', l.left, num(cleanNum(l.right.value * r.value)));
          if (l.type === 'call' && l.name === 'sqrt' && isNum(r, 2)) return l.args[0];
          if (r.type === 'num' && r.value < 0 && isInt(r.value)) return bin('/', num(1), r.value === -1 ? l : bin('^', l, num(-r.value)));
          return bin('^', l, r);
      }
    }
  }
  return n;
}

function gcd(a, b) { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a; }
function reduceFraction(a, b) {
  if (isInt(a) && isInt(b) && b !== 0) {
    const g = gcd(a, b) || 1;
    let p = a / g, q = b / g;
    if (q < 0) { p = -p; q = -q; }
    if (q === 1) return num(p);
    return p < 0 ? neg(bin('/', num(-p), num(q))) : bin('/', num(p), num(q));
  }
  return num(a / b);
}

// Split u into (base, exponent): x^3 -> (x, 3), x -> (x, 1)
function baseExp(n) {
  if (n.type === 'bin' && n.op === '^') return [n.left, n.right];
  return [n, num(1)];
}
// Split u into (coefficient, rest): 3x -> (3, x), x -> (1, x)
function coefRest(n) {
  if (n.type === 'bin' && n.op === '*' && n.left.type === 'num') return [n.left.value, n.right];
  if (n.type === 'neg') { const [c, r] = coefRest(n.arg); return [-c, r]; }
  return [1, n];
}
// a x + b x -> (a+b) x
function combineLike(l, r, s) {
  if (l.type === 'num' || r.type === 'num') return null;
  const [cl, rl] = coefRest(l), [cr, rr] = coefRest(r);
  if (!equal(rl, rr)) return null;
  const c = cleanNum(cl + s * cr);
  if (c === 0) return num(0);
  if (c === 1) return rl;
  return bin('*', num(c), rl);
}

// (A +/- B) +/- C where B and C are like terms -> A +/- (B combined with C)
function combineInSum(l, r, s) {
  if (l.type !== 'bin' || (l.op !== '+' && l.op !== '-')) return null;
  const s1 = l.op === '+' ? 1 : -1;
  const merged = combineLike(l.right, r, s * s1);
  if (merged) return bin(l.op, l.left, merged);
  const deeper = combineInSum(l.left, r, s);
  if (deeper) return bin(l.op, deeper, l.right);
  // A +/- C where A is like C at the head of the sum
  const head = combineLike(l.left, r, s);
  if (head) return bin(l.op, head, l.right);
  return null;
}

export function simplify(ast) {
  let cur = ast;
  for (let i = 0; i < 32; i++) {
    const nxt = simplifyOnce(cur);
    if (equal(nxt, cur)) return nxt;
    cur = nxt;
  }
  return cur;
}

/* ---------------- printer ---------------- */
const PREC = { '+': 1, '-': 1, '*': 2, '/': 2, '^': 4 };
function prec(n) {
  if (n.type === 'bin') return PREC[n.op];
  if (n.type === 'neg') return 3;
  if (n.type === 'num' && n.value < 0) return 3;
  return 5;
}
export function formatNumber(v) {
  if (Number.isInteger(v)) return String(v);
  if (Math.abs(v - Math.PI) < 1e-12) return 'pi';
  const s = Number(v.toPrecision(8)).toString();
  return s;
}
function startsWithLetter(n) {
  if (n.type === 'var' || n.type === 'call') return true;
  if (n.type === 'bin' && (n.op === '^' || n.op === '*')) return startsWithLetter(n.left);
  return false;
}

export function toString(n) {
  switch (n.type) {
    case 'num': return formatNumber(n.value);
    case 'var': return n.name;
    case 'call': return `${n.name}(${n.args.map(toString).join(', ')})`;
    case 'neg': {
      const a = n.arg;
      const inner = toString(a);
      const wrap = (a.type === 'bin' && (a.op === '+' || a.op === '-')) || a.type === 'neg' || inner.startsWith('-');
      return wrap ? `-(${inner})` : `-${inner}`;
    }
    case 'bin': {
      const p = PREC[n.op];
      const { left: l, right: r, op } = n;
      let ls = toString(l), rs = toString(r);
      if (op === '^') {
        if (prec(l) <= 4) ls = `(${ls})`;
        if (prec(r) < 4 || r.type === 'neg') rs = `(${rs})`;
        return `${ls}^${rs}`;
      }
      if (prec(l) < p) ls = `(${ls})`;
      if (r.type === 'neg' || (r.type === 'num' && r.value < 0)) rs = `(${rs})`;
      else if (prec(r) < p || (prec(r) === p && (op === '-' || op === '/'))) rs = `(${rs})`;
      if (op === '*') {
        if (l.type === 'num' && startsWithLetter(r) && !rs.startsWith('(')) return `${ls}${rs}`;
        if (rs.startsWith('(') && l.type === 'num') return `${ls}${rs}`;
        return `${ls}*${rs}`;
      }
      if (op === '/') return `${ls}/${rs}`;
      if (rs.startsWith('-')) rs = `(${rs})`;
      return `${ls} ${op} ${rs}`;
    }
  }
  return '?';
}

/* ---------------- numeric helpers ---------------- */
// Find roots of f on [a, b] by sign-change scan + bisection.
// Rejects sign changes that are really poles (|f| grows when bracket shrinks).
export function findRoots(f, a, b, samples = 800, maxRoots = 60) {
  const roots = [];
  const h = (b - a) / samples;
  let x0 = a, y0 = f(x0);
  for (let i = 1; i <= samples && roots.length < maxRoots; i++) {
    const x1 = a + i * h;
    const y1 = f(x1);
    if (Number.isFinite(y0) && Number.isFinite(y1)) {
      if (y0 === 0) pushRoot(roots, x0, h);
      else if (y0 * y1 < 0) {
        let lo = x0, hi = x1, flo = y0;
        for (let k = 0; k < 60; k++) {
          const m = (lo + hi) / 2;
          const fm = f(m);
          if (!Number.isFinite(fm)) { lo = NaN; break; }
          if (fm === 0) { lo = hi = m; break; }
          if (flo * fm < 0) hi = m; else { lo = m; flo = fm; }
        }
        if (Number.isFinite(lo)) {
          const r = (lo + hi) / 2;
          const fr = f(r);
          const scale = Math.max(1, Math.abs(y0), Math.abs(y1));
          if (Number.isFinite(fr) && Math.abs(fr) < 1e-6 * scale) pushRoot(roots, r, h);
        }
      } else if (i > 1) {
        // touching root: |f| has a local minimum near zero without sign change
        const xm = x0 - h, ym = f(xm);
        if (Number.isFinite(ym) && Math.abs(y0) < Math.abs(ym) && Math.abs(y0) < Math.abs(y1) && Math.sign(ym) === Math.sign(y0) && Math.sign(y1) === Math.sign(y0)) {
          const r = goldenMin(x => Math.abs(f(x)), xm, x1);
          if (Math.abs(f(r)) < 1e-9) pushRoot(roots, r, h);
        }
      }
    }
    x0 = x1; y0 = y1;
  }
  if (Number.isFinite(y0) && y0 === 0) pushRoot(roots, x0, h);
  return roots;
}
function pushRoot(list, r, h) {
  if (!list.some(x => Math.abs(x - r) < h * 0.5)) list.push(Math.abs(r) < 1e-12 ? 0 : r);
}
function goldenMin(g, a, b) {
  const phi = (Math.sqrt(5) - 1) / 2;
  let c = b - phi * (b - a), d = a + phi * (b - a);
  for (let i = 0; i < 80; i++) {
    if (g(c) < g(d)) b = d; else a = c;
    c = b - phi * (b - a); d = a + phi * (b - a);
  }
  return (a + b) / 2;
}
