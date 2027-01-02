'use strict';
// Avalia a AST do parser. Cada nó vira um "resultado":
//   { kind:'number', value, display }
//   { kind:'number', value, percent:true, points, display }  (10% -> value 0.1, points 10)
//   { kind:'dice',   value, entries:[{v,dropped,crit}], fate, notation, display }
// Repeat (X#A) devolve { kind:'repeat', items:[resultados] }.

const { COMPARE_OPS } = require('../parser/parser');

// O processamento é agrupado para manter lotes previsíveis; o total ainda é limitado.
const ROLL_BATCH_SIZE = 1000;
const DEFAULT_LIMITS = { maxDice: 10000, maxRepeat: 100, maxRolls: 10000 };

class RollError extends Error {
  constructor(message) { super(message); this.name = 'RollError'; }
}

const FATE_CHAR = { '-1': '-', '0': '0', '1': '+' };

function renderRolls(entries, fate) {
  const parts = entries.map(e => {
    let t = fate ? FATE_CHAR[String(e.v)] : String(e.v);
    if (e.crit || e.extreme) t = `**${t}**`;
    if (e.dropped) t = `~~${t}~~`;
    return t;
  });
  return `[${parts.join(', ')}]`;
}

function notationOf(node) {
  const sides = node.sides === 'F' ? 'F' : node.sides;
  let s = `${node.count}d${sides}`;
  for (const m of node.mods) {
    if (m.name === 'explode') s += '!' + (m.value === null ? '' : m.value);
    else if (m.name === 'ns') s += 'ns';
    else if (m.name === 'aro') s += 'aro';
    else if (m.name === 'crit') s += 'c' + m.value;
    else s += m.name + m.value; // dl dh kl kh
  }
  return s;
}

function unwrap(n) { while (n.type === 'Paren') n = n.expr; return n; }
function isCompare(n) { n = unwrap(n); return n.type === 'Binary' && COMPARE_OPS.includes(n.op); }

function evaluate(ast, opts = {}) {
  const limits = Object.assign({}, DEFAULT_LIMITS, opts.limits || {});
  const random = opts.random || Math.random;
  const ctx = { dice: 0 };

  const rollDie = (sides) => Math.floor(random() * sides) + 1;
  const rollFate = () => Math.floor(random() * 3) - 1;
  function rollBatch(count, roll) {
    const values = [];
    for (let start = 0; start < count; start += ROLL_BATCH_SIZE) {
      const batchSize = Math.min(ROLL_BATCH_SIZE, count - start);
      for (let i = 0; i < batchSize; i++) values.push(roll());
    }
    return values;
  }

  function evalDice(node) {
    const count = node.count;
    if (!Number.isSafeInteger(count) || count < 0) throw new RollError('Quantidade de dados inválida.');
    ctx.dice += count;
    if (ctx.dice > limits.maxDice) throw new RollError(`Não vou rolar mais de ${limits.maxDice} dados.`);
    const mods = node.mods;
    const has = (n) => mods.find(m => m.name === n);
    const noSort = !!has('ns');
    const notation = notationOf(node);

    // --- Fate ---
    if (node.sides === 'F') {
      if (mods.some(m => m.name !== 'ns')) throw new RollError('Dados Fate só aceitam o modificador ns.');
      const entries = rollBatch(count, rollFate)
        .map(v => ({ v, dropped: false, crit: false, extreme: Math.abs(v) === 1 }));
      if (!noSort) entries.sort((a, b) => b.v - a.v);
      const value = entries.reduce((s, e) => s + e.v, 0);
      return { kind: 'dice', value, entries, fate: true, notation, display: `${renderRolls(entries, true)} ${notation}` };
    }

    const sides = node.sides;
    if (!Number.isSafeInteger(sides) || sides < 2) throw new RollError('Dado inválido: use um número de lados inteiro maior que 1.');

    const keepDrop = mods.filter(m => ['dl', 'dh', 'kl', 'kh'].includes(m.name));
    const crit = has('crit');
    const explode = has('explode');
    const aro = has('aro');
    if (keepDrop.length > 1) throw new RollError('Use só um modificador de keep/drop.');
    if (crit && keepDrop.length) throw new RollError('Crit (c) não pode ser combinado com keep/drop.');
    if (explode && aro) throw new RollError('Não dá para combinar ! com aro.');

    // --- rolagem base ---
    const values = rollBatch(count, () => rollDie(sides));

    if (explode) {
      const from = explode.value === null ? sides : explode.value;
      if (from <= 1) throw new RollError('Essa explosão nunca terminaria.');
      for (let i = 0; i < count; i++) {
        let r = values[i];
        while (r >= from) {
          if (values.length >= limits.maxRolls) throw new RollError('Explosões demais.');
          r = rollDie(sides);
          values.push(r);
        }
      }
    }

    if (aro) {
      if (count < 2) throw new RollError('aro precisa de pelo menos 2 dados.');
      let batch = values.slice(0, count);
      while (batch.every(v => v === batch[0])) {
        if (values.length + count > limits.maxRolls) throw new RollError('Rolagens demais.');
        batch = [];
        for (let i = 0; i < count; i++) batch.push(rollDie(sides));
        values.push(...batch);
      }
    }

    let entries = values.map(v => ({
      v,
      dropped: false,
      crit: crit ? v >= crit.value : false,
      extreme: v === 1 || v === sides
    }));

    // --- keep / drop (marca os índices descartados) ---
    if (keepDrop.length) {
      const m = keepDrop[0];
      const z = Math.min(m.value, entries.length);
      const order = entries.map((e, i) => i).sort((a, b) => entries[a].v - entries[b].v || a - b); // crescente
      let dropIdx;
      if (m.name === 'dl') dropIdx = order.slice(0, z);
      else if (m.name === 'dh') dropIdx = order.slice(order.length - z);
      else if (m.name === 'kh') dropIdx = order.slice(0, order.length - z);
      else dropIdx = order.slice(z); // kl
      for (const i of dropIdx) entries[i].dropped = true;
    }

    // ordem decrescente; em empate, o descartado vai por último
    if (!noSort) entries.sort((a, b) => b.v - a.v || Number(a.dropped) - Number(b.dropped));
    const value = entries.filter(e => !e.dropped).reduce((s, e) => s + e.v, 0);
    return { kind: 'dice', value, entries, fate: false, notation, display: `${renderRolls(entries, false)} ${notation}` };
  }

  function num(n, value, display) { return { kind: 'number', value, display }; }
  function numberResult(value, decimal, display) {
    if (!Number.isFinite(value)) throw new RollError('Resultado fora dos limites numéricos.');
    return { kind: 'number', value, decimal, display };
  }

  // Remove o ruído de ponto flutuante (ex.: 11.000000000000002 -> 11).
  const clean = (v) => Number(v.toPrecision(15));
  function percentResult(points, display) {
    if (!Number.isFinite(points)) throw new RollError('Resultado fora dos limites numéricos.');
    const p = clean(points);
    return { kind: 'number', value: p / 100, percent: true, points: p, display };
  }

  // Contas em que pelo menos um lado é porcentagem:
  //   A + 10% e A - 10%  -> aumenta/diminui A em 10%      A * 10% e 10% de A -> 10% de A
  //   10% + 5%, 10% / 2  -> continuam sendo porcentagem
  function evalPercent(op, L, R) {
    const display = `${L.display} ${op} ${R.display}`;
    const amount = (value) => {
      const v = clean(value);
      const decimal = !!((!L.percent && L.decimal) || (!R.percent && R.decimal));
      return numberResult(v, decimal || !Number.isInteger(v), display);
    };
    const both = L.percent && R.percent;
    if (op === '+' || op === '-') {
      const sign = op === '+' ? 1 : -1;
      if (both) return percentResult(L.points + sign * R.points, display);
      if (R.percent) return amount(L.value + sign * (L.value * R.points / 100));
      return amount(L.value + sign * R.value);
    }
    if (op === '*' || op === 'de') {
      if (both) return percentResult(L.points * R.points / 100, display);
      return amount(L.percent ? L.points * R.value / 100 : L.value * R.points / 100);
    }
    if (op === '/') {
      if (R.value === 0) throw new RollError('Divisão por zero.');
      if (both) return amount(L.points / R.points);
      return L.percent ? percentResult(L.points / R.value, display) : amount(L.value * 100 / R.points);
    }
    if (COMPARE_OPS.includes(op) && both) return null; // mesma unidade: comparação normal
    throw new RollError(`Porcentagem não funciona com ${op}. Use o número sem o %.`);
  }

  function evalBinary(node) {
    const { op } = node;

    // comparações: precisam ser o último operador
    if (COMPARE_OPS.includes(op)) {
      if (isCompare(node.left) || isCompare(node.right)) throw new RollError('Comparação precisa ser o último operador.');
      const L = evalNode(node.left), R = evalNode(node.right);
      if (L.percent || R.percent) evalPercent(op, L, R); // avisa se só um lado for %
      const a = L.value, b = R.value;
      const ok = op === '<' ? a < b : op === '<=' ? a <= b : op === '>' ? a > b : op === '>=' ? a >= b : a === b;
      return numberResult(ok ? 1 : 0, false, `${L.display} ${op} ${R.display}`);
    }

    if (isCompare(node.left) || isCompare(node.right)) throw new RollError('Comparação precisa ser o último operador.');
    const L = evalNode(node.left), R = evalNode(node.right);
    if (L.percent || R.percent) return evalPercent(op, L, R);

    const decimal = !!(L.decimal || R.decimal);
    if (op === '+') return numberResult(L.value + R.value, decimal, `${L.display} + ${R.display}`);
    if (op === '-') return numberResult(L.value - R.value, decimal, `${L.display} - ${R.display}`);
    if (op === '*') return numberResult(L.value * R.value, decimal, `${L.display} * ${R.display}`);
    if (op === '/') {
      if (R.value === 0) throw new RollError('Divisão por zero.');
      const value = L.value / R.value;
      return numberResult(value, decimal || !Number.isInteger(value), `${L.display} / ${R.display}`);
    }

    if (op === '<<' || op === '>>') {
      if (L.kind !== 'dice') throw new RollError(`O lado esquerdo de ${op} precisa ser uma rolagem de dados.`);
      const kept = L.entries.filter(e => !e.dropped);
      const value = kept.filter(e => op === '<<' ? e.v <= R.value : e.v >= R.value).length;
      return { kind: 'number', value, display: `${L.display} ${op} ${R.display}` };
    }

    if (op === '++' || op === '--') {
      if (L.kind !== 'dice') throw new RollError(`O lado esquerdo de ${op} precisa ser uma rolagem de dados.`);
      const delta = op === '++' ? R.value : -R.value;
      const entries = L.entries.map(e => ({
        v: e.v + delta,
        dropped: e.dropped,
        crit: e.crit,
        extreme: e.extreme
      }));
      const value = entries.filter(e => !e.dropped).reduce((s, e) => s + e.v, 0);
      const notation = `${L.notation} ${op} ${R.display}`;
      return { kind: 'dice', value, entries, fate: false, notation, display: `${renderRolls(entries, false)} ${notation}` };
    }

    throw new RollError('Operador não suportado: ' + op);
  }

  function evalNode(node) {
    switch (node.type) {
      case 'Number': return {
        kind: 'number',
        value: node.value,
        decimal: !!node.decimal,
        display: node.decimal ? node.raw.replace('.', ',') : String(node.value)
      };
      case 'Dice': return evalDice(node);
      case 'Paren': { const r = evalNode(node.expr); return Object.assign({}, r, { display: `(${r.display})` }); }
      case 'Percent': { const r = evalNode(node.expr); return percentResult(r.value, `${r.display}%`); }
      case 'Binary': return evalBinary(node);
      case 'Repeat': throw new RollError('O # só funciona no começo da expressão (ex.: 6#4d6dl1).');
      default: throw new RollError('Nó desconhecido: ' + node.type);
    }
  }

  if (ast.type === 'Repeat') {
    if (ast.count > limits.maxRepeat) throw new RollError(`Não vou repetir mais de ${limits.maxRepeat} vezes.`);
    const items = [];
    for (let i = 0; i < ast.count; i++) items.push(evalNode(ast.body));
    return { kind: 'repeat', items };
  }
  return evalNode(ast);
}

module.exports = { evaluate, RollError, DEFAULT_LIMITS };
