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
const recompensas = require('../services/recompensas');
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
  const { sub, opcoes = {}, customId, textos = {}, foco, admin = false, commandName, guild } = extra;
  const i = {
    id: String(proximoId++), guildId: GUILD, guild, commandName, customId, deferred: false, enviados: [], modal: null,
    user: { id: DISCORD[quem], username: quem, globalName: null, avatar: null, bot: false },
    memberPermissions: { has: () => admin },
    isAutocomplete: () => tipo === 'sugestao', isChatInputCommand: () => tipo === 'comando',
    isModalSubmit: () => tipo === 'formulario', isButton: () => tipo === 'botao',
    options: {
      getSubcommand: () => sub, getString: n => opcoes[n] ?? null, getInteger: n => opcoes[n] ?? null, getBoolean: n => opcoes[n] ?? null,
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

// ---------- recompensas ----------
const lerFicha = async (db, id) => (await db.query('SELECT * FROM personagens WHERE id = $1', [id]))[0];
const idDaConquista = async (db, nome) => (await db.query('SELECT id FROM conquistas WHERE nome = $1', [nome]))[0].id;
async function novaConquista(db, nome, premios) {
  const [{ id }] = await db.query("INSERT INTO conquistas (nome, tipo) VALUES ($1, 'C') RETURNING id", [nome]);
  for (const [tipo, valor] of premios) await db.query('INSERT INTO conquista_recompensas (id_conquista, tipo, valor) VALUES ($1, $2, $3)', [id, tipo, valor]);
  return id;
}

test('XP: níveis, PB, multiplicador, limite por sessão e log', async () => {
  await emRollback(async db => {
    const { mestre, jogador } = await pessoasDeTeste(db);
    const { id } = await fichas.criar(db, jogador, { nome: 'Herói' });
    const r = await recompensas.giveXp(db, mestre, id, { valor: 3500, sessao: 1, motivo: 'Missão' });
    assert.deepEqual([r.nivel, r.xp, r.pbGanho, r.pb], [3, 500, 6, 16]);
    const log = await ultimoLog(db);
    assert.deepEqual([log.id_registro, log.antes.nivel, log.depois.nivel, log.depois.entrega.final, log.depois.entrega.motivo], [id, 1, 3, 3500, 'Missão']);

    await db.query("UPDATE personagens SET rank = 'B' WHERE id = $1", [id]);
    const xpp = await novaConquista(db, 'XPP de teste', [['XPP', 5]]);
    await recompensas.giveConquista(db, mestre, id, [xpp], { comRecompensas: false });
    assert.strictEqual((await recompensas.giveXp(db, mestre, id, { valor: 10, sessao: 1 })).final, 23);
    assert.strictEqual((await recompensas.giveXp(db, mestre, id, { valor: 10, sessao: 1, streak: true })).recebido, 3500 + 23 + 28);

    const antes = await lerFicha(db, id);
    await assert.rejects(recompensas.giveXp(db, mestre, id, { valor: 5000, sessao: 1 }), /limite de 10000 XP por sessão: a ficha já recebeu 3551/);
    assert.deepEqual(await lerFicha(db, id), antes);
    assert.strictEqual((await recompensas.giveXp(db, mestre, id, { valor: 10, sessao: 2 })).recebido, 23);
    const lxs = await novaConquista(db, 'LXS de teste', [['LXS', 20000]]);
    await recompensas.giveConquista(db, mestre, id, [lxs]);
    assert.strictEqual((await recompensas.giveXp(db, mestre, id, { valor: 5000, sessao: 1 })).limite, 20000);

    await assert.rejects(recompensas.giveXp(db, mestre, id, { valor: -5, sessao: 1 }), /maior que zero/);
    await db.query("UPDATE personagens SET journey = 'S' WHERE id = $1", [id]);
    await assert.rejects(recompensas.giveXp(db, mestre, id, { valor: 5, sessao: 3 }), /Journey/);
  });
});

test('XP: Humano ganha 1 PB a mais por nível, e o próximo rank só gera aviso', async () => {
  await emRollback(async db => {
    const { mestre, jogador } = await pessoasDeTeste(db);
    const humano = (await fichas.listarRacas(db, jogador, 'Humano'))[0];
    const { id } = await fichas.criar(db, jogador, { nome: 'Herói', raca: humano.id });
    const r = await recompensas.giveXp(db, mestre, id, { valor: 6000, sessao: 1 });
    assert.deepEqual([r.nivel, r.xp, r.pbGanho, r.ranks], [4, 0, 12, ['E']]);
    assert.strictEqual((await lerFicha(db, id)).rank, null);
  });
});

test('XP: banco com o limite antigo é recusado com explicação', async () => {
  await emRollback(async db => {
    const { mestre, jogador } = await pessoasDeTeste(db);
    const { id } = await fichas.criar(db, jogador, { nome: 'Herói' });
    await db.query('ALTER TABLE personagens DROP CONSTRAINT ck_personagens_xp');
    await assert.rejects(recompensas.giveXp(db, mestre, id, { valor: 5, sessao: 1 }), /outro custo de nível/);
  });
});

test('PB e MPB: dívida, troca de 10 por 1 e desfazer', async () => {
  await emRollback(async db => {
    const { mestre, jogador } = await pessoasDeTeste(db);
    const { id } = await fichas.criar(db, jogador, { nome: 'Herói' });
    assert.strictEqual((await recompensas.givePb(db, mestre, id, { valor: -15 })).pb, -5);
    let r = await recompensas.giveMpb(db, mestre, id, { valor: 27 });
    assert.deepEqual([r.pb, r.mpb], [-3, 7]);
    r = await recompensas.giveMpb(db, mestre, id, { valor: -27 });
    assert.deepEqual([r.pb, r.mpb], [-5, 0]);
    await assert.rejects(recompensas.givePb(db, mestre, id, { valor: 0 }), /diferente de zero/);
    await assert.rejects(recompensas.givePb(db, mestre, '999999999', { valor: 1 }), /não encontrada/);
  });
});

test('conquista: aplica, não duplica, guarda pendência e desfaz tudo se falhar', async () => {
  await emRollback(async db => {
    const { mestre, jogador } = await pessoasDeTeste(db);
    const { id } = await fichas.criar(db, jogador, { nome: 'Herói' });
    const c = await novaConquista(db, 'Prêmios de teste', [['PB', 4], ['VTG', 2], ['VTL', 2], ['XP', 200], ['PBCM', 5], ['NOVO', 1], ['LPACTO', null]]);
    await db.query("INSERT INTO personagem_pactos (id_personagem, descricao) VALUES ($1, 'x')", [id]);
    const r = await recompensas.giveConquista(db, mestre, id, [c]);
    assert.deepEqual([r.pb, r.vantagem_atual, r.vantagem_max], [14, 4, 4]);
    assert.deepEqual((await db.query('SELECT ativo FROM personagem_pactos WHERE id_personagem = $1', [id]))[0].ativo, 'N');
    const { pendencias, ate } = await recompensas.listarPendencias(db, mestre, id);
    assert.deepEqual(pendencias.map(p => p.tipo), ['XP', 'PBCM', 'NOVO']);

    assert.deepEqual((await recompensas.giveConquista(db, mestre, id, [c])).entregues, []);
    assert.strictEqual((await lerFicha(db, id)).pb, 14);

    const cheia = await novaConquista(db, 'Vantagem cheia', [['VTG', 1]]);
    await recompensas.giveConquista(db, mestre, id, [cheia]);
    await recompensas.resolverPendencias(db, mestre, id, ate);
    assert.deepEqual((await recompensas.listarPendencias(db, mestre, id)).pendencias.map(p => p.conquista), ['Vantagem cheia']);

    const [{ id: magia }] = await db.query("INSERT INTO magias (nome, raridade) VALUES ('M', 'C') RETURNING id");
    await db.query('INSERT INTO personagem_magias (id_personagem, id_magia) VALUES ($1, $2)', [id, magia]);
    await recompensas.giveConquista(db, mestre, id, [await novaConquista(db, 'CM de teste', [['PBCM', 5]])]);
    assert.strictEqual((await db.query('SELECT pb_investidos FROM personagem_magias WHERE id_personagem = $1', [id]))[0].pb_investidos, 5);

    const boa = await novaConquista(db, 'Desfeita', [['PB', 9]]);
    await assert.rejects(recompensas.giveConquista(db, mestre, id, [boa, '999999999']), /não existe mais/);
    assert.strictEqual((await lerFicha(db, id)).pb, 14);
    assert.deepEqual(await db.query('SELECT 1 FROM personagem_conquistas WHERE id_conquista = $1', [boa]), []);
  });
});

test('duas entregas ao mesmo tempo na mesma ficha não se atropelam', async () => {
  // Precisa de conexões de verdade, então aqui os dados são gravados e apagados no fim.
  const db = createDb(pool);
  const [mestre] = await db.query("INSERT INTO usuarios (discord_id, nome, cargo) VALUES (900719925474099399, 'Simultâneo', 'M') RETURNING *");
  const [{ id }] = await db.query("INSERT INTO personagens (id_usuario, tipo, nome) VALUES ($1, 'P', 'Simultâneo') RETURNING id", [mestre.id]);
  try {
    const conquista = await idDaConquista(db, 'Primeiros Passos'); // dá 1 PB
    await Promise.all([1, 2, 3, 4].map(() => recompensas.giveMpb(db, mestre, id, { valor: 5 })));
    await Promise.all([1, 2].map(() => recompensas.giveConquista(db, mestre, id, [conquista])));
    const xp = await Promise.allSettled([1, 2].map(() => recompensas.giveXp(db, mestre, id, { valor: 6000, sessao: 1 })));
    assert.deepEqual(xp.map(r => r.status).sort(), ['fulfilled', 'rejected']); // juntas passariam de 10.000
    const ganho = xp.find(r => r.value).value.pbGanho;
    const ficha = await lerFicha(db, id);
    assert.deepEqual([ficha.pb, ficha.mpb], [2 + 1 + ganho, 0]);
  } finally {
    await db.query('DELETE FROM log_alteracoes WHERE id_usuario = $1', [mestre.id]);
    await db.query('DELETE FROM personagens WHERE id = $1', [id]);
    await db.query('DELETE FROM usuarios WHERE id = $1', [mestre.id]);
  }
});

test('bot: lê conquistas dos cargos, confirma por botão e lista pendências', async () => {
  await emRollback(async db => {
    const { mestre, jogador } = await pessoasDeTeste(db);
    // As fichas de teste do banco saem da frente: aqui só interessa a do jogador.
    await db.query("UPDATE personagens SET status = 'R' WHERE tipo = 'P'");
    await pessoas.editar(db, mestre, jogador.id, { fichas_max: '3' });
    const antiga = await fichas.criar(db, jogador, { nome: 'Antiga' });
    await recompensas.giveConquista(db, mestre, antiga.id, [await idDaConquista(db, 'Combeiro')]);
    await fichas.mudarSituacao(db, mestre, antiga.id, { status: 'M' });
    const { id } = await fichas.criar(db, jogador, { nome: 'Nova' });
    await fichas.criar(db, mestre, { nome: 'Do mestre' });

    const colecao = nomes => ({ cache: { map: f => nomes.map(name => f({ name })) } });
    const cargos = ['🏆 PRIMEIROS PASSOS', 'Bem vindo ao NBM', 'Combeiro', 'Moderador'];
    const guild = {
      roles: colecao(cargos),
      members: { fetch: async ({ user, force }) => {
        assert.ok(force);
        if (user !== DISCORD.jogador) throw Object.assign(new Error('Unknown Member'), { code: 10007 });
        return { roles: colecao(cargos) };
      } }
    };
    const tratar = criarTratador({ db, guildId: GUILD });
    const rodar = async (...args) => { const i = interacao(...args); await tratar(i); return i; };
    const texto = i => i.enviados.map(m => m.content).join('');
    const entregar = (sub, opcoes = {}) => ({ commandName: 'entregar', sub, opcoes, guild });

    assert.match(texto(await rodar('jogador', 'comando', entregar('conquistas'))), /Só mestres/);
    const lida = await rodar('mestre', 'comando', entregar('conquistas'));
    assert.match(texto(lida), /\*\*Do mestre\*\* \(mestre\): a pessoa não está no servidor/);
    assert.match(texto(lida), /\*\*Nova\*\* \(jogador\): Bem-vindo Ao NBM!, Primeiros Passos\.\n- Fora da entrega[^\n]*Combeiro/);
    assert.strictEqual((await lerFicha(db, id)).pb, 10);
    const [premio, registro] = lida.enviados.at(-1).components[0].toJSON().components.map(b => b.custom_id);
    assert.match(texto(await rodar('jogador', 'botao', { customId: premio })), /expirou/);
    assert.match(texto(await rodar('mestre', 'botao', { customId: premio })), /\*\*PB:\*\* 11[\s\S]*Pendente: CARGO \(Jogadores\)/);
    assert.match(texto(await rodar('mestre', 'botao', { customId: registro })), /já tinha todas/);
    assert.match(texto(await rodar('mestre', 'comando', entregar('conquistas', { ficha: id }))), /\*\*Nova\*\* \(jogador\): nada novo/);

    const lista = await rodar('mestre', 'comando', entregar('pendencias', { ficha: id }));
    const { custom_id: customId } = lista.enviados.at(-1).components[0].toJSON().components[0];
    await rodar('mestre', 'botao', { customId });
    assert.match(texto(await rodar('mestre', 'comando', entregar('pendencias', { ficha: id }))), /não tem recompensa pendente/);

    assert.match(texto(await rodar('mestre', 'comando', entregar('xp', { ficha: id, valor: 1000, sessao: 1, streak: true }))), /1500 XP\*\* \(1000 × 1,5\)[\s\S]*1 → 2[\s\S]*500\/2000/);
    assert.match(texto(await rodar('mestre', 'comando', entregar('pb', { ficha: id, valor: -20 }))), /-20 PB[\s\S]*dívida/);
    assert.match(texto(await rodar('mestre', 'comando', entregar('mpb', { ficha: id, valor: 12 }))), /\+12 MPB\. \*\*MPB:\*\* 2/);
  });
});
