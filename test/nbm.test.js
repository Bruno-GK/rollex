'use strict';
// Cadastros do NBM, sem banco e sem Discord.

const test = require('node:test');
const assert = require('node:assert/strict');
const { converter, inteiro, decimal, data, simNao, texto } = require('../services/campos');
const { filtrarParaLeitor } = require('../services/fichas');
const pessoas = require('../services/pessoas');
const cadastro = require('../services/cadastro');
const calculos = require('../services/calculos');
const recompensas = require('../services/recompensas');
const { chaveDoNome, lerDosCargos } = require('../services/conquistas');
const { ligarNbm } = require('../bot/nbm');
const { criarTratador } = require('../bot/nbm/interacoes');
const comandos = require('../bot/nbm/comandos');

const mestre = { id: '1', cargo: 'M', ativo: 'S' };
const jogador = { id: '2', cargo: 'J', ativo: 'S' };
const semBanco = { query() { throw new Error('não deveria consultar'); }, transaction() { throw new Error('não deveria gravar'); } };

test('converter aceita o formato brasileiro e recusa valor inválido', () => {
  assert.strictEqual(converter(decimal('Altura'), ' 1,75 '), '1.75');
  assert.strictEqual(converter(data('Início'), '29/02/2028'), '2028-02-29');
  assert.strictEqual(converter(simNao('Secreta?'), 'NAO'), 'N');
  assert.strictEqual(converter(inteiro('Idade'), ''), null);
  assert.throws(() => converter(data('Início'), '31/02/2027'), /dd\/mm\/aaaa/);
  assert.throws(() => converter(inteiro('Idade'), '1.5'), /inteiro/);
  assert.throws(() => converter(simNao('Secreta?'), 'talvez'), /aceita: S = sim, N = não/);
  assert.throws(() => converter(texto('Nome', { obrigatorio: true }), '  '), /Preencha/);
  assert.throws(() => converter(texto('Nome', { max: 3 }), 'abcd'), /até 3/);
});

test('calculos: PB por nível, multiplicador, níveis e troca de MPB', () => {
  assert.deepEqual([5, 10, 14, 20, 21].map(calculos.pbDoNivel), [3, 5, 4, 6, 5]);
  assert.strictEqual(calculos.multiplicadorXp({}), 10000);
  assert.strictEqual(calculos.multiplicadorXp({ rank: '1.25', xpp: '5.00' }), 23000);
  assert.strictEqual(calculos.multiplicadorXp({ streak: true }), 15000);
  assert.strictEqual(calculos.xpFinal(100, 23000), 230);
  assert.strictEqual(calculos.xpFinal(33, 12500), 41);
  assert.deepEqual(calculos.somarXp({ nivel: 1, xp: 0 }, 3500), { nivel: 3, xp: 500, pb: 6 });
  assert.deepEqual(calculos.somarXp({ nivel: 1, xp: 0 }, 999), { nivel: 1, xp: 999, pb: 0 });
  assert.deepEqual(calculos.somarXp({ nivel: 1, xp: 0 }, 1000, 1), { nivel: 2, xp: 0, pb: 4 });
  assert.deepEqual(calculos.somarMpb({ pb: 2, mpb: 7 }, 13), { pb: 4, mpb: 0 });
  assert.deepEqual(calculos.somarMpb({ pb: 4, mpb: 0 }, -13), { pb: 2, mpb: 7 });
  for (const errado of [0, 1.5, NaN, 1000001]) assert.throws(() => calculos.validarQuantidade(errado, { negativo: true }), /número inteiro/);
  assert.throws(() => calculos.validarQuantidade(-1), /maior que zero/);
});

test('nome de cargo casa com conquista mesmo com enfeite, acento ou caixa diferente', () => {
  assert.strictEqual(chaveDoNome('🏆 UM NÃO-LUGAR '), chaveDoNome('Um não lugar'));
  assert.notStrictEqual(chaveDoNome('Halloween 2026'), chaveDoNome('Halloween 2027'));
});

test('jogador não entrega nada nem vê pendências', async () => {
  for (const operacao of [
    recompensas.giveXp(semBanco, jogador, '1', { valor: 10, sessao: 1 }), recompensas.givePb(semBanco, jogador, '1', { valor: 1 }),
    recompensas.giveMpb(semBanco, jogador, '1', { valor: 1 }), recompensas.giveConquista(semBanco, jogador, '1', ['1']),
    recompensas.listarPendencias(semBanco, jogador, '1'), recompensas.resolverPendencias(semBanco, jogador, '1', '1'),
    lerDosCargos(semBanco, jogador, { cargosDoServidor: [], buscarCargos: async () => [] })
  ]) await assert.rejects(operacao, /Só mestres/);
});

test('cada leitor recebe só o que pode ver da ficha', () => {
  const ficha = { id: '9', id_usuario: '2', visibilidade: 'O', rank: 'F', raca: 'Rara', raca_secreta: 'S' };
  const outro = { id: '3', cargo: 'J', ativo: 'S' };
  assert.strictEqual(filtrarParaLeitor(mestre, ficha).rank, 'F');
  const doDono = filtrarParaLeitor(jogador, ficha);
  assert.ok(!('rank' in doDono));
  assert.strictEqual(doDono.raca, 'Rara');
  assert.strictEqual(filtrarParaLeitor(outro, ficha), null);
  const publica = filtrarParaLeitor(outro, { ...ficha, visibilidade: 'P' });
  assert.ok(!('rank' in publica));
  assert.strictEqual(publica.raca, '???');
});

test('jogador não usa nenhuma operação de catálogo nem edita pessoa', async () => {
  for (const operacao of [
    cadastro.listar(semBanco, jogador, 'magias'), cadastro.buscar(semBanco, jogador, 'magias', '["1"]'),
    cadastro.criar(semBanco, jogador, 'magias', { nome: 'x' }), cadastro.alterar(semBanco, jogador, 'magias', '["1"]', 'nome', 'x'),
    cadastro.apagar(semBanco, jogador, 'magias', '["1"]'), pessoas.editar(semBanco, jogador, '2', { fichas_max: '5' })
  ]) await assert.rejects(operacao, /Só mestres/);
});

test('tabela, campo e chave fora da lista são recusados antes do SQL', async () => {
  await assert.rejects(cadastro.listar(semBanco, mestre, 'usuarios'), /não existe/);
  await assert.rejects(cadastro.criar(semBanco, mestre, 'magias', { 'nome"; DROP TABLE magias; --': 'x' }), /campo não existe/);
  await assert.rejects(cadastro.alterar(semBanco, mestre, 'raridades', '["C"]', 'codigo', 'Z'), /não muda/);
  for (const chave of ['x', '{}', '["1","2"]', '["1 OR 1"]', '[1]']) {
    await assert.rejects(cadastro.buscar(semBanco, mestre, 'magias', chave), /não encontrado/, chave);
  }
});

test('os comandos têm os nomes esperados e nenhum passa do limite de escolhas', () => {
  assert.deepEqual(comandos.map(c => c.name), ['pessoa', 'ficha', 'cadastro', 'entregar']);
  for (const c of comandos) for (const s of c.options) for (const o of s.options || []) assert.ok((o.choices || []).length <= 25);
});

test('sem configuração o NBM não se liga ao bot', () => {
  const client = { on() { throw new Error('não deveria ouvir'); }, once() { throw new Error('não deveria ouvir'); } };
  assert.strictEqual(ligarNbm(client, { DATABASE_URL: 'x' }), false);
  assert.strictEqual(ligarNbm(client, { NBM_GUILD_ID: '1' }), false);
});

test('comando vindo de outro servidor é recusado sem tocar no banco', async () => {
  const respostas = [];
  await criarTratador({ db: semBanco, guildId: '10' })({
    guildId: '11', commandName: 'pessoa', isAutocomplete: () => false, isChatInputCommand: () => true,
    isModalSubmit: () => false, isButton: () => false, reply: async m => respostas.push(m.content)
  });
  assert.match(respostas[0], /só funcionam no servidor da mesa/);
});
