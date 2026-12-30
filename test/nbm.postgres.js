'use strict';
// Cadastros do NBM contra um PostgreSQL real, passando pelos mesmos tratadores do bot.
// Rode com: npm run test:db. Tudo termina em ROLLBACK.

const test = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { loadEnv } = require('../bot/env');
const { createDb } = require('../db');
const { TABELAS, REFERENCIAS } = require('../services/tabelas');
const cadastro = require('../services/cadastro');
const pessoas = require('../services/pessoas');
const fichas = require('../services/fichas');
const { criarTratador } = require('../bot/nbm/interacoes');

loadEnv();
const url = process.env.DATABASE_URL_TESTE;
if (!url) throw new Error('Defina DATABASE_URL_TESTE no .env (um banco separado, com o SQL do NBM).');
if (url === process.env.DATABASE_URL) throw new Error('DATABASE_URL_TESTE não pode ser o mesmo banco do DATABASE_URL.');

const pool = new Pool({ connectionString: url });
test.after(() => pool.end());

// Os serviços abrem a própria transação. Aqui elas viram savepoints de uma transação
// maior, que sempre é desfeita no fim.
async function emRollback(callback) {
  const conexao = await pool.connect();
  const trocas = { BEGIN: 'SAVEPOINT s', COMMIT: 'RELEASE SAVEPOINT s', ROLLBACK: 'ROLLBACK TO SAVEPOINT s' };
  const client = { query: (sql, params) => conexao.query(trocas[sql] || sql, params), release() {} };
  try {
    await conexao.query('BEGIN');
    await callback(createDb({ query: client.query, connect: async () => client, end: async () => {} }));
  } finally {
    await conexao.query('ROLLBACK');
    conexao.release();
  }
}

const GUILD = '10';
const DISCORD = { mestre: '900719925474099301', jogador: '900719925474099303', outro: '900719925474099305' };

async function pessoasDeTeste(db) {
  const r = {};
  for (const [nome, discord_id] of Object.entries(DISCORD)) r[nome] = (await pessoas.registrar(db, { discord_id, nome })).pessoa;
  r.mestre = await pessoas.editar(db, r.mestre, r.mestre.id, { cargo: 'M' }, { adminDiscord: true });
  return r;
}

const ultimoLog = async db => (await db.query('SELECT * FROM log_alteracoes ORDER BY id DESC LIMIT 1'))[0];

test('tabelas.js confere com o banco: colunas, chaves, obrigatórios e referências', async () => {
  const consultar = async (sql, params) => (await pool.query(sql, params)).rows;
  for (const [tabela, def] of Object.entries(TABELAS)) {
    const colunas = await consultar(
      `SELECT column_name AS nome, is_nullable = 'NO' AS exige, column_default IS NOT NULL AS padrao, is_identity = 'YES' AS gerada,
              data_type AS tipo, character_maximum_length AS max
       FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`, [tabela]
    );
    assert.deepEqual(Object.keys(def.campos).sort(), colunas.filter(c => !c.gerada).map(c => c.nome).sort(), tabela);
    for (const c of colunas.filter(c => !c.gerada)) {
      const campo = def.campos[c.nome];
      const onde = `${tabela}.${c.nome}`;
      assert.strictEqual(Boolean(campo.obrigatorio), c.exige && !c.padrao, `${onde} obrigatorio`);
      assert.strictEqual(Boolean(campo.padrao), c.exige && c.padrao, `${onde} padrao`);
      if (campo.tipo === 'texto') assert.strictEqual(campo.max, c.max, `${onde} max`);
      if (campo.tipo === 'longo') assert.strictEqual(c.tipo, 'text', onde);
      if (campo.tipo === 'inteiro') assert.match(c.tipo, /integer|smallint/, onde);
      if (campo.tipo === 'decimal') assert.strictEqual(c.tipo, 'numeric', onde);
      if (campo.tipo === 'data') assert.strictEqual(c.tipo, 'date', onde);
    }
    const chaves = await consultar(
      `SELECT c.contype AS tipo, a.attname AS coluna, c.confrelid::regclass::text AS alvo
       FROM pg_constraint c CROSS JOIN LATERAL unnest(c.conkey) k JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k
       WHERE c.conrelid = $1::regclass AND c.contype IN ('p', 'f')`, [tabela]
    );
    assert.deepEqual([...def.chave].sort(), chaves.filter(c => c.tipo === 'p').map(c => c.coluna).sort(), `${tabela} chave`);
    assert.deepEqual(
      Object.entries(def.campos).filter(([, c]) => c.tipo === 'ref').map(([n, c]) => `${n}>${c.tabela}`).sort(),
      chaves.filter(c => c.tipo === 'f').map(c => `${c.coluna}>${c.alvo}`).sort(), `${tabela} referências`
    );
    assert.ok(Object.values(def.campos).slice(5).every(c => !c.obrigatorio), `${tabela}: obrigatório fora do formulário`);
  }
  // Um filho em cascata fora de tabelas.js sumiria sem aviso ao apagar o pai.
  const cascatas = await consultar(
    `SELECT conrelid::regclass::text AS filha, confrelid::regclass::text AS pai FROM pg_constraint WHERE contype = 'f' AND confdeltype IN ('c', 'n')`
  );
  for (const { filha, pai } of cascatas) if (TABELAS[pai]) assert.ok(cadastro.filhosDe(pai).some(f => f.tabela === filha), `${filha} some junto com ${pai}`);
  assert.ok(REFERENCIAS.personagens);
});

test('todo cadastro lista e mostra os registros que já existem', async () => {
  await emRollback(async db => {
    const { mestre } = await pessoasDeTeste(db);
    for (const tabela of Object.keys(TABELAS)) {
      const { linhas } = await cadastro.listar(db, mestre, tabela);
      for (const linha of linhas.slice(0, 3)) {
        assert.ok(cadastro.rotular(tabela, linha), tabela);
        const chave = cadastro.chaveDe(tabela, linha);
        assert.strictEqual(cadastro.chaveDe(tabela, await cadastro.buscar(db, mestre, tabela, chave)), chave);
      }
    }
  });
});

test('magia: cria, edita, protege os filhos e apaga, sempre com log', async () => {
  await emRollback(async db => {
    const { mestre } = await pessoasDeTeste(db);
    const magia = await cadastro.criar(db, mestre, 'magias', { nome: 'Magia de Teste', raridade: 'raro' });
    assert.strictEqual(magia.raridade, 'R');
    assert.strictEqual((await ultimoLog(db)).acao, 'I');
    const chave = cadastro.chaveDe('magias', magia);

    const editada = await cadastro.alterar(db, mestre, 'magias', chave, 'descricao', 'Nova');
    assert.strictEqual(editada.descricao, 'Nova');
    const log = await ultimoLog(db);
    assert.deepEqual([log.acao, log.antes.descricao, log.depois.descricao, log.id_usuario], ['A', null, 'Nova', mestre.id]);

    const passiva = await cadastro.criar(db, mestre, 'passivas', { nome: 'Passiva de Teste' });
    const ligacao = await cadastro.criar(db, mestre, 'magia_passivas', { id_magia: magia.id, id_passiva: 'passiva de teste', categoria: 'normal' });
    await assert.rejects(cadastro.apagar(db, mestre, 'magias', chave), /Passivas de magia \(1\)/);
    await assert.rejects(cadastro.criar(db, mestre, 'magia_passivas', { id_magia: magia.id, id_passiva: passiva.id, categoria: 'N' }), { code: '23505' });

    await cadastro.apagar(db, mestre, 'magia_passivas', cadastro.chaveDe('magia_passivas', ligacao));
    await cadastro.apagar(db, mestre, 'magias', chave);
    assert.strictEqual((await ultimoLog(db)).acao, 'E');
    await assert.rejects(cadastro.buscar(db, mestre, 'magias', chave), /apagado/);

    await cadastro.criar(db, mestre, 'magias', { nome: 'Repetida', raridade: 'C' });
    await cadastro.criar(db, mestre, 'magias', { nome: 'Repetida', raridade: 'C' });
    await assert.rejects(cadastro.criar(db, mestre, 'magias', { nome: 'X', raridade: 'C', id_base: 'Repetida' }), /mais de um/);
  });
});

test('pessoa: cadastro automático e quem pode mudar o quê', async () => {
  await emRollback(async db => {
    const { mestre, jogador, outro } = await pessoasDeTeste(db);
    assert.strictEqual(jogador.discord_id, DISCORD.jogador);
    assert.strictEqual(jogador.cargo, 'J');
    const denovo = await pessoas.registrar(db, { discord_id: DISCORD.jogador, nome: 'Nome novo' });
    assert.deepEqual([denovo.nova, denovo.pessoa.id, denovo.pessoa.nome], [false, jogador.id, 'Nome novo']);

    await assert.rejects(pessoas.editar(db, jogador, jogador.id, { cargo: 'M' }), /Só o mestre/);
    const auxiliar = await pessoas.editar(db, mestre, outro.id, { cargo: 'A' });
    await assert.rejects(pessoas.editar(db, auxiliar, auxiliar.id, { cargo: 'M' }), /Só o mestre/);
    await assert.rejects(pessoas.editar(db, auxiliar, mestre.id, { ativo: 'N' }), /Só o mestre/);
    assert.strictEqual((await pessoas.editar(db, auxiliar, jogador.id, { fichas_max: 2 })).fichas_max, 2);
  });
});

test('ficha: criação, limites, campos livres e situação', async () => {
  await emRollback(async db => {
    const { mestre, jogador, outro } = await pessoasDeTeste(db);
    const [raca] = await fichas.listarRacas(db, jogador);
    const ficha = await fichas.criar(db, jogador, { nome: 'Herói', raca: raca.id });
    assert.deepEqual([ficha.nivel, ficha.pb, ficha.corpo, ficha.raca], [1, 10, 0, raca.nome]);
    await assert.rejects(fichas.criar(db, jogador, { nome: 'Outra' }), /limite é de 1/);
    await pessoas.editar(db, mestre, jogador.id, { fichas_max: '2' });
    await assert.rejects(fichas.criar(db, jogador, { nome: 'Outra' }), /ficha ativa/);

    const secreta = await cadastro.criar(db, mestre, 'racas', { nome: 'Raça Oculta de Teste', descricao: 'x', secreta: 'S' });
    await assert.rejects(fichas.criar(db, outro, { nome: 'Z', raca: secreta.id }), /Raça não encontrada/);
    assert.deepEqual(await fichas.listarRacas(db, outro, 'Raça Oculta de Teste'), []);
    await assert.rejects(fichas.criar(db, jogador, { nome: 'NPC', tipo: 'N' }), /Só mestres/);

    const editada = await fichas.editar(db, jogador, ficha.id, { altura: '1,80', medo: 'Altura' });
    assert.deepEqual([editada.altura, editada.medo], ['1.80', 'Altura']);
    await assert.rejects(fichas.editar(db, jogador, ficha.id, { pb: '99' }), /não pode ser editado/);
    await assert.rejects(fichas.editar(db, outro, ficha.id, { medo: 'x' }), /não encontrada/);
    await assert.rejects(fichas.buscar(db, outro, ficha.id), /não encontrada/);

    await assert.rejects(fichas.mudarSituacao(db, jogador, ficha.id, { status: 'R' }), /Só mestres/);
    await fichas.mudarSituacao(db, mestre, ficha.id, { status: 'R', visibilidade: 'P' });
    assert.strictEqual((await fichas.buscar(db, outro, ficha.id)).status, 'R');
    await fichas.criar(db, jogador, { nome: 'Segunda' });
    await assert.rejects(fichas.mudarSituacao(db, mestre, ficha.id, { status: 'A' }), /outra ficha ativa/);
  });
});

// ---------- conversa completa com um Discord de mentira ----------
let proximoId = 1;
function interacao(quem, tipo, extra = {}) {
  const { sub, opcoes = {}, customId, textos = {}, foco, admin = false, commandName } = extra;
  const i = {
    id: String(proximoId++), guildId: GUILD, commandName, customId, deferred: false, enviados: [], modal: null,
    user: { id: DISCORD[quem], username: quem, globalName: null, avatar: null, bot: false },
    memberPermissions: { has: () => admin },
    isAutocomplete: () => tipo === 'sugestao', isChatInputCommand: () => tipo === 'comando',
    isModalSubmit: () => tipo === 'formulario', isButton: () => tipo === 'botao',
    options: {
      getSubcommand: () => sub, getString: n => opcoes[n] ?? null, getInteger: n => opcoes[n] ?? null,
      getUser: n => opcoes[n] ?? null, get: n => (opcoes[n] === undefined ? null : { value: opcoes[n] }), getFocused: () => foco
    },
    fields: { getTextInputValue: n => textos[n] ?? '' },
    deferReply: async () => { i.deferred = true; }, reply: async m => i.enviados.push(m), editReply: async m => i.enviados.push(m),
    followUp: async m => i.enviados.push(m), showModal: async m => { assert.ok(!i.deferred); i.modal = m.toJSON(); },
    respond: async s => { i.sugestoes = s; }
  };
  return i;
}

test('bot: cadastra magia por formulário, sugere, edita e apaga com confirmação', async () => {
  await emRollback(async db => {
    const tratar = criarTratador({ db, guildId: GUILD });
    const rodar = async (...args) => { const i = interacao(...args); await tratar(i); return i; };
    const texto = i => i.enviados.map(m => m.content).join('');
    const usuario = quem => ({ id: DISCORD[quem], username: quem, avatar: null, bot: false });
    const cad = (sub, opcoes) => ({ commandName: 'cadastro', sub, opcoes });

    assert.match(texto(await rodar('mestre', 'comando', cad('listar', { tabela: 'magias' }))), /Só mestres/);
    assert.deepEqual((await rodar('jogador', 'sugestao', { ...cad('ver', {}), foco: { name: 'tabela', value: 'mag' } })).sugestoes, []);
    await rodar('mestre', 'comando', { commandName: 'pessoa', sub: 'editar', admin: true, opcoes: { pessoa: usuario('mestre'), cargo: 'M' } });

    for (const tabela of Object.keys(TABELAS)) {
      assert.ok((await rodar('mestre', 'comando', cad('criar', { tabela }))).modal, tabela);
    }
    const { modal } = await rodar('mestre', 'comando', cad('criar', { tabela: 'magias' }));
    assert.strictEqual(modal.components.length, 5);
    const roubo = await rodar('jogador', 'formulario', { customId: modal.custom_id, textos: { nome: 'X', raridade: 'C' } });
    assert.match(texto(roubo), /expirou/);
    const longo = 'Descrição. '.repeat(330);
    const criada = await rodar('mestre', 'formulario', { customId: modal.custom_id, textos: { nome: 'Fogo de Teste', raridade: 'comum', descricao: longo } });
    assert.match(texto(criada), /Registro criado/);
    assert.ok(criada.enviados.length > 1 && criada.enviados.every(m => m.content.length <= 2000 && m.allowedMentions.parse.length === 0));

    const { sugestoes } = await rodar('mestre', 'sugestao', { ...cad('ver', { tabela: 'magias' }), foco: { name: 'registro', value: 'fogo de t' } });
    assert.strictEqual(sugestoes[0].name, 'Fogo de Teste');
    const registro = sugestoes[0].value;
    const edicao = await rodar('mestre', 'comando', cad('editar', { tabela: 'magias', registro, campo: 'nome' }));
    assert.strictEqual(edicao.modal.components[0].components[0].value, 'Fogo de Teste');
    const falha = await rodar('mestre', 'formulario', { customId: edicao.modal.custom_id, textos: { nome: 'x'.repeat(101) } });
    assert.match(texto(falha), /até 100[\s\S]*O que você digitou:\nx{101}/);

    const pedido = await rodar('mestre', 'comando', cad('apagar', { tabela: 'magias', registro }));
    const { custom_id: customId } = pedido.enviados.at(-1).components[0].toJSON().components[0];
    assert.match(texto(await rodar('mestre', 'botao', { customId })), /Registro apagado/);
    assert.match(texto(await rodar('mestre', 'comando', cad('ver', { tabela: 'magias', registro }))), /não encontrado/);
  });
});

test('bot: jogador cria a ficha, preenche a história e não vê o rank', async () => {
  await emRollback(async db => {
    const tratar = criarTratador({ db, guildId: GUILD });
    const rodar = async (...args) => { const i = interacao(...args); await tratar(i); return i; };
    const ficha = (sub, opcoes = {}) => ({ commandName: 'ficha', sub, opcoes });
    const criada = await rodar('jogador', 'comando', ficha('criar', { nome: 'Herói' }));
    assert.match(criada.enviados[0].content, /Ficha criada[\s\S]*\*\*PB:\*\* 10/);
    const { custom_id: customId } = criada.enviados[0].components[0].toJSON().components[0];
    await rodar('jogador', 'botao', { customId }); // fechou o formulário e clicou de novo
    const { modal } = await rodar('jogador', 'botao', { customId });
    const salva = await rodar('jogador', 'formulario', { customId: modal.custom_id, textos: { idade: '20', medo: 'Altura' } });
    assert.match(salva.enviados[0].content, /\*\*Idade:\*\* 20[\s\S]*\*\*Medo:\*\* Altura/);
    const vista = await rodar('jogador', 'comando', ficha('ver'));
    assert.doesNotMatch(vista.enviados[0].content, /Rank/);
    const edicao = await rodar('jogador', 'comando', ficha('editar', { campo: 'medo' }));
    assert.strictEqual(edicao.modal.components[0].components[0].value, 'Altura');
    const { sugestoes } = await rodar('outro', 'sugestao', { ...ficha('ver'), foco: { name: 'ficha', value: 'Herói' } });
    assert.deepEqual(sugestoes, []);
  });
});
