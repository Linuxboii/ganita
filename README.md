# Ganita

A function plotter with its own expression engine: hand-written tokenizer and Pratt parser, symbolic derivatives, and numeric roots and intersections. No `eval`, no libraries.

## The name

*Ganita* (गणित) is Sanskrit for mathematics, literally "that which is counted". A plotter is a counting machine at heart: it evaluates, differentiates and solves, one point at a time.

## Features

- **Expression engine** (`engine.js`)
  - Tokenizer for numbers (`2.5e-3`), names, operators, `**` as power, and the symbols `π`, `×`, `÷`, `−`.
  - Pratt parser with correct precedence and associativity: `2^3^2 = 512`, `-x^2 = -(x^2)`, `2^-1 = 0.5`.
  - Implicit multiplication: `2x`, `3(x + 1)`, `x sin(x)`, `2pi`.
  - Functions: `sin cos tan sec csc cot asin acos atan sinh cosh tanh exp ln log sqrt cbrt abs floor ceil round sign min max pow`, plus `log(x, base)`. Constants `pi`, `e`, `tau`.
  - Clear error messages with the character position: `sin needs parentheses, like sin(x)`, `Missing ")"`.
  - The AST compiles to plain closures, so plotting does not re-walk the tree.
  - **Symbolic derivative** of the AST (product, quotient, chain, power and general `u^v` rules, every built-in function), followed by a **simplifier** that folds constants, cancels numeric factors, merges like terms and powers of a common base, and prints with minimal parentheses.
- **Plotter**
  - Up to nine functions, each with its own colour, visibility toggle and optional dashed derivative curve.
  - Any free letter other than `x` becomes a **slider** (`a*exp(-x^2)` gives you an `a` slider).
  - Pan by dragging, zoom with the wheel or a two-finger pinch, or from the keyboard (arrows, `+`, `-`, `0`).
  - **Adaptive sampling**: each pixel span is subdivided until the chord is within a third of a pixel of the curve, the pen lifts at poles and outside the domain (`tan`, `1/x`, `sqrt` and `floor` all draw cleanly).
  - **Roots and intersections** in the visible window, found by sign-change scanning with bisection, plus a pass for touching roots like `(x-1)^2`. Poles are rejected. Points are marked on the graph and listed; click one to center on it.
  - Hover trace showing each function's value at the cursor.
  - Graph paper and chalkboard themes, state remembered between visits, responsive to 375px, respects `prefers-reduced-motion`.

## Run locally

```sh
python -m http.server 8000
# then visit http://localhost:8000
```

ES modules need to be served over HTTP, so use a local server rather than opening the file directly. The folder is GitHub Pages ready as is.

Run the engine tests (Node 18 or newer, no install needed):

```sh
npm test        # or: node --test tests/engine.test.mjs
```

## Usage examples

Type these into a function row and read the derivative printed underneath:

| You type | Shown derivative |
| --- | --- |
| `x^3*sin(x)` | `3x^2*sin(x) + x^3*cos(x)` |
| `x/(1+x^2)` | `(1 - x^2)/(1 + x^2)^2` |
| `sqrt(x^2+1)` | `x/sqrt(x^2 + 1)` |
| `x^x` | `x^x*(ln(x) + 1)` |
| `ln(x^2)` | `2/x` |
| `x^2/4 - 1` | `x/2` |
| `cos(2x)` | `-2sin(2x)` |
| `a*x^2+b*x+c` | `2a*x + b` |

With the default functions `sin(x)`, `x^2/4 - 1` and `a*exp(-x^2)` (a = 1.5), the points panel lists entries such as:

```
g = h  (-2.02472, 0.0248718)
g = 0  (-2, 0)
f = g  (-0.913249, -0.791494)
f = 0  (0, 0)
f = h  (0.837949, 0.743272)
g = 0  (2, 0)
f = g  (2.51746, 0.584397)
```

Using the engine from your own code:

```js
import { parse, compile, derivative, simplify, toString, findRoots } from './engine.js';

const ast = parse('x^3 - 2x');
const f = compile(ast);
f({ x: 2 });                                   // 4
toString(simplify(derivative(ast)));           // "3x^2 - 2"
findRoots(x => f({ x }), -3, 3);               // [-1.41421356..., 0, 1.41421356...]
```

Test run:

```
$ npm test
# tests 10
# pass 10
# fail 0
```

## License

MIT, copyright 2026 Sushanth Kasturi. See [LICENSE](LICENSE).
