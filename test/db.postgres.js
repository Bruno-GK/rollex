'use strict';
// Testes contra um PostgreSQL real. Rode com: npm run test:db
// Cada teste termina em ROLLBACK, então nada fica gravado.

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadEnv } = require('../bot/env');
const { connect } = require('../db');
const { verificarBanco } = require('../scripts/verificar-banco');

loadEnv();
const url = process.env.DATABASE_URL_TESTE;
if (!url) throw new Error('Defina DATABASE_URL_TESTE no .env (um banco separado, com o SQL do NBM).');
if (url === process.env.DATABASE_URL) throw new Error('DATABASE_URL_TESTE não pode ser o mesmo banco do DATABASE_URL.');

const db = connect(url);
test.after(() => db.close());

const DISCORD_ID = '900719925474099301'; // acima de 2^53: Number arredondaria
const desfazer = new Error('desfazer');

async function emRollback(callback) {
  await assert.rejects(db.transaction(async client => {
    await callback(client);
    throw desfazer;
  }), desfazer);
}

test('o banco tem as tabelas do NBM', async () => {
  assert.deepEqual((await verificarBanco(db)).problemas, []);
});

test('cria, busca, altera e lista, com ids em string', async () => {
  await emRollback(async client => {
    const usuario = await db.create('usuarios', { discord_id: DISCORD_ID, nome: 'Teste' }, client);
    assert.strictEqual(usuario.discord_id, DISCORD_ID);
    const ficha = await db.create('personagens', { id_usuario: usuario.id, tipo: 'P', nome: 'Ficha' }, client);
    assert.strictEqual(ficha.id_usuario, usuario.id);
    assert.strictEqual((await db.update('personagens', ficha.id, { nome: 'Outra' }, client)).nome, 'Outra');
    assert.strictEqual((await db.getById('personagens', ficha.id, client)).nome, 'Outra');
    const fichas = await db.list('personagens', { filtros: { id_usuario: usuario.id } }, client);
    assert.deepEqual(fichas.map(f => f.id), [ficha.id]);
    const semOrigem = await db.list('personagens', { filtros: { id_usuario: usuario.id, id_origem: null } }, client);
    assert.strictEqual(semOrigem.length, 1);
  });
  assert.deepEqual(await db.list('usuarios', { filtros: { discord_id: DISCORD_ID } }), []);
});

test('toda coluna das listas permitidas existe no banco', async () => {
  await emRollback(async client => {
    const usuario = await db.create('usuarios', {
      discord_id: DISCORD_ID, nome: 'Teste', avatar_hash: null, ultimo_login: null
    }, client);
    for (const campo of ['id', 'discord_id', 'nome', 'avatar_hash', 'cargo', 'fase', 'fichas_max', 'ativo', 'criado_em', 'ultimo_login']) {
      await db.list('usuarios', { orderBy: campo }, client);
    }
    const livres = {
      nome: 'Ficha', idade: null, origem: null, personalidade: null, defeito: null, medo: null,
      altura: null, peso: null, musica_ambiente: null, musica_combate: null
    };
    const ficha = await db.create('personagens', { ...livres, id_usuario: usuario.id, tipo: 'P', id_origem: null, id_raca: null }, client);
    await db.update('personagens', ficha.id, livres, client);
    for (const campo of ['id', 'id_usuario', 'tipo', 'status', 'visibilidade', 'id_origem', 'nome', 'id_raca', 'nivel', 'rank', 'criado_em', 'atualizado_em']) {
      await db.list('personagens', { orderBy: campo }, client);
    }
  });
});

test('o banco recusa uma segunda ficha ativa do mesmo jogador', async () => {
  await assert.rejects(db.transaction(async client => {
    const usuario = await db.create('usuarios', { discord_id: DISCORD_ID, nome: 'Teste' }, client);
    await db.create('personagens', { id_usuario: usuario.id, tipo: 'P', nome: 'A' }, client);
    await db.create('personagens', { id_usuario: usuario.id, tipo: 'P', nome: 'B' }, client);
  }), { code: '23505', constraint: 'ux_personagens_ativo' });
});
