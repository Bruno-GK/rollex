const test = require('node:test');
const assert = require('node:assert');
const { parseLeading } = require('../parser');
const { evaluate, RollError } = require('../roller');
const { formatLines } = require('../formatter');

// RNG fixo: devolve os valores de d6 na ordem (cada v vira (v-1)/6 + epsilon)
function seq(...vals) { let i = 0; return () => (vals[i++ % vals.length] - 1) / 6 + 0.001; }
function roll(expr, random) {
  const p = parseLeading(expr);
  return { out: formatLines(evaluate(p.ast, { random }), p.label), res: evaluate(p.ast, { random }), label: p.label };
}
const line = (expr, random) => { const p = parseLeading(expr); return formatLines(evaluate(p.ast, { random }), p.label).join(' | '); };

test('XdY ordena do maior para o menor', () => {
  assert.strictEqual(line('4d6', seq(2, 6, 3, 1)), '12 ⟵ [**6**, 3, 2, **1**] 4d6');
});
test('máximo e mínimo do dado ficam em negrito', () => {
  assert.strictEqual(line('1d20', () => 0.999), '20 ⟵ [**20**] 1d20');
  assert.strictEqual(line('1d20', () => 0), '1 ⟵ [**1**] 1d20');
});
test('dY equivale a 1dY e soma bônus', () => {
  assert.strictEqual(line('d6+5', seq(4)), '9 ⟵ [4] 1d6 + 5');
});
test('rótulo depois da expressão', () => {
  assert.strictEqual(line('3d6 STR', seq(1, 3, 6)), "'STR', 10 ⟵ [**6**, 3, **1**] 3d6");
});
test('ns não ordena', () => {
  assert.strictEqual(line('4d6ns', seq(2, 6, 3, 1)), '12 ⟵ [2, **6**, 3, **1**] 4d6ns');
});
test('drop lowest (d e dl são iguais)', () => {
  assert.strictEqual(line('4d6d1', seq(6, 6, 4, 2)), '16 ⟵ [**6**, **6**, 4, ~~2~~] 4d6dl1');
  assert.strictEqual(line('4d6dl1', seq(6, 6, 4, 2)), '16 ⟵ [**6**, **6**, 4, ~~2~~] 4d6dl1');
});
test('drop highest, keep highest (k = kh), keep lowest', () => {
  assert.strictEqual(line('4d6dh1', seq(6, 5, 4, 2)), '11 ⟵ [~~**6**~~, 5, 4, 2] 4d6dh1');
  assert.strictEqual(line('4d6k2', seq(6, 5, 4, 2)), '11 ⟵ [**6**, 5, ~~4~~, ~~2~~] 4d6kh2');
  assert.strictEqual(line('4d6kl2', seq(6, 5, 4, 2)), '6 ⟵ [~~**6**~~, ~~5~~, 4, 2] 4d6kl2');
});
test('6#4d6dl1 gera 6 linhas', () => {
  const p = parseLeading('6#4d6dl1');
  assert.strictEqual(formatLines(evaluate(p.ast), p.label).length, 6);
});
test('# tem a menor precedência: 3#2d6+5 repete (2d6+5)', () => {
  const p = parseLeading('3#2d6+5');
  const r = evaluate(p.ast);
  assert.strictEqual(r.items.length, 3);
  for (const it of r.items) assert.ok(it.value >= 7 && it.value <= 17);
});
test('explosão: d6! rola de novo no 6', () => {
  // 6 explode -> 6 explode -> 3
  assert.strictEqual(line('d6!', seq(6, 6, 3)), '15 ⟵ [**6**, **6**, 3] 1d6!');
});
test('explosão a partir de Z: d6!5', () => {
  assert.strictEqual(line('d6!5', seq(5, 2)), '7 ⟵ [5, 2] 1d6!5');
});
test('Fate: valores -1, 0, +1 e símbolos', () => {
  // seq(1,3,6,4) -> -1, 0, +1, 0  (ordenado: +, 0, 0, -)
  const r = evaluate(parseLeading('4dF').ast, { random: seq(1, 3, 6, 4) });
  assert.strictEqual(r.value, 0);
  assert.strictEqual(formatLines(r, '')[0], '0 ⟵ [**+**, 0, 0, **-**] 4dF');
});
test('por dado: 4d6--2 e 4d6++1', () => {
  assert.strictEqual(line('4d6--2', seq(6, 5, 4, 3)), '10 ⟵ [**4**, 3, 2, 1] 4d6 -- 2');
  assert.strictEqual(line('2d6++1', seq(6, 5)), '13 ⟵ [**7**, 6] 2d6 ++ 1');
});
test('contagem: >> e <<', () => {
  assert.strictEqual(evaluate(parseLeading('5d6>>4').ast, { random: seq(6, 5, 4, 3, 1) }).value, 3);
  assert.strictEqual(evaluate(parseLeading('5d6<<3').ast, { random: seq(6, 5, 4, 3, 1) }).value, 2);
});
test('comparações retornam 1/0 e devem ser o último operador', () => {
  assert.strictEqual(evaluate(parseLeading('2>1').ast).value, 1);
  assert.strictEqual(evaluate(parseLeading('2<=1').ast).value, 0);
  assert.strictEqual(evaluate(parseLeading('1<(2*5)').ast).value, 1);
  assert.throws(() => evaluate(parseLeading('(1<2)*5').ast), RollError);
});
test('Burning Wheel: B5 = 5d6>>4, G3! = 3d6!>>3, W2 = 2d6>>2', () => {
  assert.strictEqual(evaluate(parseLeading('B5').ast, { random: seq(6, 5, 4, 3, 1) }).value, 3);
  assert.strictEqual(evaluate(parseLeading('W2').ast, { random: seq(6, 1) }).value, 1);
  assert.match(line('G3!', seq(4, 3, 2)), /3d6! >> 3$/);
});
test('crit: c19 em d20 deixa em negrito', () => {
  const r = evaluate(parseLeading('2d20c19').ast, { random: () => 0.97 }); // 20
  assert.match(formatLines(r, '')[0], /\*\*20\*\*/);
});
test('crit não combina com keep/drop', () => {
  assert.throws(() => evaluate(parseLeading('4d6dl1c5').ast), RollError);
});
test('aro: rola de novo quando todos os dados são iguais', () => {
  // 3,3 (iguais) -> rola 2,5 (diferentes) = total 13
  assert.strictEqual(evaluate(parseLeading('2d6aro').ast, { random: seq(3, 3, 2, 5) }).value, 13);
});
test('limite de 10000 dados (inclusive somando termos e repetições)', () => {
  assert.doesNotThrow(() => evaluate(parseLeading('101d6').ast));
  assert.doesNotThrow(() => evaluate(parseLeading('60d6+60d6').ast));
  assert.throws(() => evaluate(parseLeading('20#501d6').ast), RollError);
  assert.doesNotThrow(() => evaluate(parseLeading('10000d6').ast));
});
test('sem dados de 1 lado e sem explosão infinita', () => {
  assert.throws(() => evaluate(parseLeading('d1').ast), RollError);
  assert.throws(() => evaluate(parseLeading('d6!1').ast), RollError);
});
test('matemática e parênteses', () => {
  assert.strictEqual(evaluate(parseLeading('2*(3+4)').ast).value, 14);
  assert.strictEqual(line('6+6'), '12 ⟵ 6 + 6');
});
test('decimais com vírgula ou ponto calculam e exibem uma casa decimal', () => {
  assert.strictEqual(line('1,5+2,25'), '3,8 ⟵ 1,5 + 2,25');
  assert.strictEqual(line('1.5*2'), '3,0 ⟵ 1,5 * 2');
  assert.strictEqual(line('1/3'), '0,3 ⟵ 1 / 3');
  assert.strictEqual(line('1,5+2'), '3,5 ⟵ 1,5 + 2');
});
test('rolagens maiores são processadas em lotes até o limite total', () => {
  const random = () => 0;
  assert.strictEqual(evaluate(parseLeading('101d1000').ast, { random }).value, 101);
  assert.strictEqual(evaluate(parseLeading('10000d2').ast, { random }).value, 10000);
  assert.throws(() => evaluate(parseLeading('10001d2').ast, { random }), /mais de 10000 dados/);
});
test('rótulo começando com operador vira rótulo (retrocesso)', () => {
  const p = parseLeading('d20 - dano');
  assert.strictEqual(p.label, '- dano');
});
test('porcentagem: aumenta, diminui e calcula uma parte', () => {
  const casos = {
    '200+10%': '220 ⟵ 200 + 10%',
    '200-10%': '180 ⟵ 200 - 10%',
    '200*10%': '20 ⟵ 200 * 10%',
    '20% de 500': '100 ⟵ 20% de 500',
    '20% de 500+50': '150 ⟵ 20% de 500 + 50',
    '100+50+10%': '165 ⟵ 100 + 50 + 10%',
    '100+10%+10%': '121 ⟵ 100 + 10% + 10%',
    '200+12,5%': '225 ⟵ 200 + 12,5%',
    '1000*1,1%': '11 ⟵ 1000 * 1,1%',
    '55+10%': '60,5 ⟵ 55 + 10%',
    '200/50%': '400 ⟵ 200 / 50%',
    '200+(10%+5%)': '230 ⟵ 200 + (10% + 5%)',
    '200+(5+5)%': '220 ⟵ 200 + (5 + 5)%',
    '10%+5%': '15% ⟵ 10% + 5%',
    '5%': '5% ⟵ 5%'
  };
  for (const [expr, esperado] of Object.entries(casos)) assert.strictEqual(line(expr), esperado);
});
test('porcentagem com dados e rótulo', () => {
  assert.strictEqual(line('2d6+10+50% fogo', seq(6, 4)), "'fogo', 30 ⟵ [**6**, 4] 2d6 + 10 + 50%");
  assert.strictEqual(line('50% de 2d6', seq(6, 4)), '5 ⟵ 50% de [**6**, 4] 2d6');
  assert.strictEqual(line('2d6+50% de dano', seq(6, 4)), "'de dano', 15 ⟵ [**6**, 4] 2d6 + 50%");
});
test('porcentagem onde não faz sentido avisa em vez de dar um número errado', () => {
  for (const e of ['1d100<=50%', '4d6>>50%', '4d6++50%']) {
    assert.throws(() => evaluate(parseLeading(e).ast), /Porcentagem não funciona/);
  }
  assert.throws(() => evaluate(parseLeading('5/0%').ast), /Divisão por zero/);
});
test('% separado do número continua sendo rótulo', () => {
  assert.strictEqual(parseLeading('d20+10 % dano').label, '% dano');
  assert.strictEqual(parseLeading('d20 50% de chance').label, '50% de chance');
});
test('"3d6ish" não termina limpo', () => {
  assert.strictEqual(parseLeading('3d6ish').clean, false);
});
