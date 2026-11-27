// Run with: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse, compile, derivative, simplify, toString, findRoots, freeVariables, tokenize, MathError } from '../engine.js';

const ev = (src, scope = {}) => compile(parse(src))({ x: 0, ...scope });
const d = src => toString(simplify(derivative(parse(src))));
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('tokenizer handles numbers, names and operators', () => {
  const t = tokenize('2.5e-3*sin(x)**2');
  assert.deepEqual(t.map(k => k.value ?? k.type), [0.0025, '*', 'sin', '(', 'x', ')', '^', 2, 'eof']);
});

test('precedence and associativity', () => {
  close(ev('1 + 2 * 3'), 7);
  close(ev('2 ^ 3 ^ 2'), 512);
  close(ev('-2^2'), -4);
  close(ev('(-2)^2'), 4);
  close(ev('2^-1'), 0.5);
  close(ev('10 - 4 - 3'), 3);
  close(ev('24 / 4 / 2'), 3);
});

test('implicit multiplication', () => {
  close(ev('2x', { x: 3 }), 6);
  close(ev('3(x + 1)', { x: 2 }), 9);
  close(ev('2x^2', { x: 3 }), 18);
  close(ev('x sin(x)', { x: 1 }), Math.sin(1));
  close(ev('2pi'), 2 * Math.PI);
});

test('functions and constants', () => {
  close(ev('sqrt(16) + abs(-3) + log(100) + ln(e)'), 4 + 3 + 2 + 1);
  close(ev('log(8, 2)'), 3);
  close(ev('max(2, 7) - min(2, 7)'), 5);
  close(ev('(-8)^(1/3)'), -2);
});

test('free variables exclude constants', () => {
  assert.deepEqual([...freeVariables(parse('a x^2 + b x + pi'))].sort(), ['a', 'b', 'x']);
});

test('errors are descriptive', () => {
  assert.throws(() => parse('sin x'), MathError);
  assert.throws(() => parse('(1 + 2'), /Missing "\)"/);
  assert.throws(() => parse('1 + '), /ends too early/);
  assert.throws(() => parse('3 $ 4'), /Unexpected character/);
  assert.throws(() => parse('max(1)'), /takes 2 arguments/);
});

test('derivatives simplify to readable forms', () => {
  assert.equal(d('x^2'), '2x');
  assert.equal(d('3x^3 + 2x - 7'), '9x^2 + 2');
  assert.equal(d('sin(x)'), 'cos(x)');
  assert.equal(d('cos(2x)'), '-2sin(2x)');
  assert.equal(d('exp(x^2)'), '2exp(x^2)*x');
  assert.equal(d('ln(x)'), '1/x');
  assert.equal(d('5'), '0');
  assert.equal(d('a x'), 'a');
});

test('derivatives agree with finite differences', () => {
  const cases = ['x^3 - 2x', 'sin(x) cos(x)', 'x / (1 + x^2)', 'sqrt(x^2 + 1)', 'x^x', 'atan(3x)', '2^x', 'tan(x)', 'abs(x - 3)', 'log(x)', 'cbrt(x)'];
  for (const src of cases) {
    const f = compile(parse(src));
    const df = compile(simplify(derivative(parse(src))));
    for (const x of [0.4, 1.3, 2.2]) {
      const h = 1e-6;
      const fd = (f({ x: x + h }) - f({ x: x - h })) / (2 * h);
      assert.ok(Math.abs(fd - df({ x })) < 1e-4, `${src} at ${x}: ${fd} vs ${df({ x })}`);
    }
  }
});

test('printer output parses back to the same function', () => {
  for (const src of ['-(x + 1)^2', '1/(2x)', 'x - (x - 1)', '2^(-x)', '-x^2', 'x*(-3)']) {
    const a = compile(parse(src));
    const b = compile(parse(toString(simplify(parse(src)))));
    for (const x of [-1.5, 0.7, 2]) close(a({ x }), b({ x }), 1e-9);
  }
});

test('root finding', () => {
  const f = compile(parse('x^2 - 2'));
  const r = findRoots(x => f({ x }), -5, 5);
  assert.equal(r.length, 2);
  close(Math.min(...r), -Math.SQRT2, 1e-9);
  close(Math.max(...r), Math.SQRT2, 1e-9);
  // tan has poles that change sign; they must not be reported as roots
  const t = compile(parse('tan(x)'));
  const rt = findRoots(x => t({ x }), -4, 4);
  assert.equal(rt.length, 3);
  // double root found by the touching-root pass
  const g = compile(parse('(x - 1)^2'));
  const rg = findRoots(x => g({ x }), -3, 3.1);
  assert.equal(rg.length, 1);
  close(rg[0], 1, 1e-4);
});
