'use strict';
// Cadastros do NBM, sem banco e sem Discord.

const test = require('node:test');
const assert = require('node:assert/strict');
const { converter, inteiro, decimal, data, simNao, texto } = require('../services/campos');
const { filtrarParaLeitor } = require('../services/fichas');
const pessoas = require('../services/pessoas');
const cadastro = require('../services/cadastro');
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
  assert.deepEqual(comandos.map(c => c.name), ['pessoa', 'ficha', 'cadastro']);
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
