'use strict';
// Parser de recursão descendente para a sintaxe V1 do Rollem.
//
// Precedência (da mais fraca para a mais forte):
//   X#A  <  comparações (<, <=, >, >=, =)  <  << >>  <  + -  <  * /  <  ++ --  <  dados / ( )
//
// Nós da AST:
//   Number {value}                         Paren  {expr}
//   Dice   {count, sides, mods[]}          Binary {op, left, right}
//   Repeat {count, body}                 Percent {expr}  (10%, (5+5)%)
//
// O que sobra depois da expressão ("3d6 STR" -> "STR") vira o rótulo (label).

class ParseError extends Error {
  constructor(message, pos) { super(message); this.name = 'ParseError'; this.pos = pos; }
}

const COMPARE_OPS = ['<', '<=', '>', '>=', '='];

function parseLeading(src) {
  let pos = 0;
  let lastEnd = 0; // fim do último token consumido com sucesso

  const fail = (msg) => { throw new ParseError(msg, pos); };
  const ws = () => { while (pos < src.length && /\s/.test(src[pos])) pos++; };
  const sticky = (re) => { re.lastIndex = pos; return re.exec(src); };

  // tenta executar fn; se der ParseError, restaura a posição e devolve undefined
  function attempt(fn) {
    const savePos = pos, saveEnd = lastEnd;
    try { return fn(); }
    catch (e) {
      if (!(e instanceof ParseError)) throw e;
      pos = savePos; lastEnd = saveEnd;
      return undefined;
    }
  }

  // ---------- dados ----------
  function parseDiceMods() {
    const mods = [];
    for (;;) {
      let m;
      if (src[pos] === '!') {
        pos++;
        const d = sticky(/\d+/y);
        if (d) { pos += d[0].length; mods.push({ name: 'explode', value: parseInt(d[0], 10) }); }
        else mods.push({ name: 'explode', value: null });
        continue;
      }
      if ((m = sticky(/ns/y))) { pos += 2; mods.push({ name: 'ns' }); continue; }
      if ((m = sticky(/(?:daro|taro|aro)/y))) { pos += m[0].length; mods.push({ name: 'aro' }); continue; }
      if ((m = sticky(/(dl|dh|kl|kh|d|k)(\d+)/y))) {
        pos += m[0].length;
        const name = m[1] === 'd' ? 'dl' : m[1] === 'k' ? 'kh' : m[1]; // aliases
        mods.push({ name, value: parseInt(m[2], 10) });
        continue;
      }
      if ((m = sticky(/c(\d+)/y))) { pos += m[0].length; mods.push({ name: 'crit', value: parseInt(m[1], 10) }); continue; }
      break;
    }
    return mods;
  }

  // "%" colado no número ou no parêntese; "20% de 500" vira uma multiplicação.
  function withPercent(node) {
    if (src[pos] !== '%') return node;
    pos++; lastEnd = pos;
    const percent = { type: 'Percent', expr: node };
    const de = sticky(/\s+de\s+/y);
    if (!de) return percent;
    const save = pos;
    pos += de[0].length;
    const right = attempt(perDie);
    if (right === undefined) { pos = save; return percent; } // "10% de dano": "de dano" é rótulo
    return { type: 'Binary', op: 'de', left: percent, right };
  }

  function primary() {
    ws();
    let m;

    if (src[pos] === '(') {
      pos++;
      const expr = compare();
      ws();
      if (src[pos] !== ')') fail('Esperava ")"');
      pos++; lastEnd = pos;
      return withPercent({ type: 'Paren', expr });
    }

    // Burning Wheel: B5, G3!, W2  ->  Xd6 >> Y  (B=4, G=3, W=2)
    if ((m = sticky(/([BGW])(\d+)(!?)(?![A-Za-z0-9])/y))) {
      pos += m[0].length; lastEnd = pos;
      const target = { B: 4, G: 3, W: 2 }[m[1]];
      const mods = m[3] ? [{ name: 'explode', value: null }] : [];
      const dice = { type: 'Dice', count: parseInt(m[2], 10), sides: 6, mods };
      return { type: 'Binary', op: '>>', left: dice, right: { type: 'Number', value: target } };
    }

    // XdY, dY, XdF, dF (+ modificadores)
    if ((m = sticky(/(\d*)[dD](?:(F)(?![A-Za-z])|(\d+))/y))) {
      pos += m[0].length;
      const node = {
        type: 'Dice',
        count: m[1] === '' ? 1 : parseInt(m[1], 10),
        sides: m[2] ? 'F' : parseInt(m[3], 10),
        mods: []
      };
      node.mods = parseDiceMods();
      lastEnd = pos;
      return node;
    }

    if ((m = sticky(/\d+(?:[.,]\d+)?/y))) {
      pos += m[0].length; lastEnd = pos;
      const decimal = /[.,]/.test(m[0]);
      const value = Number(m[0].replace(',', '.'));
      if (!Number.isFinite(value)) fail('Número fora dos limites.');
      return withPercent({
        type: 'Number',
        value,
        decimal,
        raw: m[0]
      });
    }

    return fail('Expressão inesperada');
  }

  // ---------- operadores binários (com retrocesso) ----------
  function binaryLevel(operand, matchOp) {
    let left = operand();
    for (;;) {
      ws();
      const save = pos, saveEnd = lastEnd;
      const op = matchOp();
      if (!op) break;
      const right = attempt(operand);
      if (right === undefined) { pos = save; lastEnd = saveEnd; break; }
      left = { type: 'Binary', op, left, right };
    }
    return left;
  }

  const take = (s) => { pos += s.length; return s; };

  const perDie = () => binaryLevel(primary, () => {
    if (src.startsWith('++', pos)) return take('++');
    if (src.startsWith('--', pos)) return take('--');
    return null;
  });

  const mul = () => binaryLevel(perDie, () => {
    if (src[pos] === '*') return take('*');
    if (src[pos] === '/') return take('/');
    return null;
  });

  const add = () => binaryLevel(mul, () => {
    if (src[pos] === '+' && src[pos + 1] !== '+') return take('+');
    if (src[pos] === '-' && src[pos + 1] !== '-') return take('-');
    return null;
  });

  const count = () => binaryLevel(add, () => {
    if (src.startsWith('<<', pos)) return take('<<');
    if (src.startsWith('>>', pos)) return take('>>');
    return null;
  });

  function compare() {
    const left = count();
    ws();
    const save = pos, saveEnd = lastEnd;
    let op = null;
    if (src.startsWith('<=', pos)) op = take('<=');
    else if (src.startsWith('>=', pos)) op = take('>=');
    else if (src.startsWith('==', pos)) { take('=='); op = '='; }
    else if (src[pos] === '<' && src[pos + 1] !== '<') op = take('<');
    else if (src[pos] === '>' && src[pos + 1] !== '>') op = take('>');
    else if (src[pos] === '=') op = take('=');
    if (!op) return left;
    const right = attempt(count);
    if (right === undefined) { pos = save; lastEnd = saveEnd; return left; }
    return { type: 'Binary', op, left, right };
  }

  function root() {
    const e = compare();
    ws();
    if (src[pos] === '#' && e.type === 'Number') {
      const save = pos, saveEnd = lastEnd;
      pos++;
      const body = attempt(compare);
      if (body === undefined) { pos = save; lastEnd = saveEnd; return e; }
      return { type: 'Repeat', count: e.value, body };
    }
    return e;
  }

  const ast = root();
  const clean = lastEnd >= src.length || /\s/.test(src[lastEnd]);
  return { ast, end: lastEnd, clean, label: src.slice(lastEnd).trim() };
}

// Parse estrito: a string inteira precisa ser uma expressão.
function parse(input) {
  const r = parseLeading(input);
  if (r.label !== '') throw new ParseError('Texto inesperado: ' + r.label, r.end);
  return r.ast;
}

function hasDice(ast) {
  if (!ast) return false;
  switch (ast.type) {
    case 'Dice': return true;
    case 'Paren':
    case 'Percent': return hasDice(ast.expr);
    case 'Binary': return hasDice(ast.left) || hasDice(ast.right);
    case 'Repeat': return hasDice(ast.body);
    default: return false;
  }
}

module.exports = { parse, parseLeading, hasDice, ParseError, COMPARE_OPS };
