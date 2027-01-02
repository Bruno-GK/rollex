const test = require('node:test');
const assert = require('node:assert');
const { processMessage } = require('../bot/handle');
const { splitMessage } = require('../bot/split-message');

const BOT = '999';
const run = (content, prefix = null) => processMessage({ content, botId: BOT, authorId: '1', prefix });

test('rola mensagens que começam com uma rolagem', () => {
  assert.match(run('4d20'), /^\d+ ⟵ \[.*\] 4d20$/);
  assert.match(run('3d6 STR'), /^'STR', \d+ ⟵ /);
});
test('ignora conversa normal (nada de respostas de erro)', () => {
  for (const msg of ['oi pessoal', 'hoje eu rolei 3d6 e tirei 18', '[link aqui]', '[1 +]', 'preciso de 10 maçãs',
    '6+6', '2d', 'd', '!!!', 'o d20 é meu dado favorito', '3d6ish', 'https://x.com/a[1]', '']) {
    assert.strictEqual(run(msg), null, `deveria ignorar: ${JSON.stringify(msg)}`);
  }
});
test('matemática pura só com prefixo r', () => {
  assert.strictEqual(run('6+6'), null);
  assert.strictEqual(run('r6+6'), '12 ⟵ 6 + 6');
});
test('porcentagem: sem dados precisa do prefixo r, como o resto da matemática', () => {
  assert.strictEqual(run('r200+10%'), '220 ⟵ 200 + 10%');
  assert.strictEqual(run('r20% de 500'), '100 ⟵ 20% de 500');
  assert.strictEqual(run(`<@${BOT}> 200-10%`), '180 ⟵ 200 - 10%');
  for (const msg of ['200+10%', '100% certeza', '20% de 500', 'd%', '3d6%', 'r10%3']) assert.strictEqual(run(msg), null, msg);
});
test('inline: um e vários colchetes, com rótulo', () => {
  const out = run('I [d20+5 swing at the orc] for [2d6+5 fire damage]');
  const lines = out.split('\n');
  assert.match(lines[0], /^'swing at the orc', \d+ ⟵ \[\*{0,2}\d+\*{0,2}\] 1d20 \+ 5$/);
  assert.match(lines[1], /^'fire damage', \d+ ⟵ \[\*{0,2}\d+\*{0,2}, \*{0,2}\d+\*{0,2}\] 2d6 \+ 5$/);
});
test('inline ignora colchetes sem dados', () => {
  assert.strictEqual(run('veja [nota 2] e [1+1]'), null);
});
test('# gera várias linhas', () => {
  const out = run('6#4d6d1');
  assert.strictEqual(out.split('\n').length, 6);
});
test('com prefixo: só responde com o prefixo; inline e menção continuam', () => {
  assert.strictEqual(run('5d6 fogo', '/x '), null);
  assert.match(run('/x 5d6 fogo', '/x '), /'fogo'/);
  assert.match(run('I [d20 take a swing]', '/x '), /'take a swing'/);
  assert.match(run(`<@${BOT}> 5d6 fogo`, '/x '), /'fogo'/);
});
test('menção: rola, aceita matemática e mostra ajuda', () => {
  assert.match(run(`<@${BOT}> 2d20`), /2d20$/);
  assert.match(run(`<@!${BOT}> 2+2`), /4 ⟵ 2 \+ 2/);
  assert.match(run(`<@${BOT}> help`), /Rollex/);
  assert.match(run(`<@${BOT}>`), /Rollex/);
  assert.match(run(`<@${BOT}> blá blá`), /Não entendi/);
});
test('erros de limite são avisados quando a rolagem é clara', () => {
  assert.match(run('10001d6'), /mais de 10000 dados/);
});
test('respostas longas são preservadas sem reticências e divididas para o Discord', () => {
  const response = run('100#100d20');
  const chunks = splitMessage(response);

  assert.ok(response.length > 2000);
  assert.ok(!response.includes('…'));
  assert.ok(chunks.every(chunk => chunk.length <= 2000));
  assert.strictEqual(chunks.join(''), response);
});

test('divisão prefere quebras de linha e mantém todos os caracteres', () => {
  const response = `${'linha 1\n'.repeat(300)}fim`;
  const chunks = splitMessage(response, 100);

  assert.ok(chunks.every(chunk => chunk.length <= 100));
  assert.strictEqual(chunks.join(''), response);
});

test('divisão não separa um par substituto Unicode', () => {
  const response = `${'a'.repeat(9)}😀z`;
  const chunks = splitMessage(response, 10);

  assert.deepStrictEqual(chunks, ['aaaaaaaaa', '😀z']);
  assert.throws(() => splitMessage('texto', 1), /pelo menos 2/);
});
