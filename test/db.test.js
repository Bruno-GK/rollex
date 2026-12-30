'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createDb, connect, NotFoundError, ConfigError } = require('../db');

function fakePool(respond = () => ({ rows: [] })) {
  const calls = [];
  const releases = [];
  const query = async (text, values = []) => {
    calls.push({ text, values });
    return respond(text, values);
  };
  const client = { query, release(error) { releases.push(error); } };
  return {
    calls,
    releases,
    client,
    pool: { query, connect: async () => client, end: async () => {} }
  };
}

test('create parametriza valores e recusa nomes de campos não permitidos', async () => {
  const { pool, calls } = fakePool();
  const db = createDb(pool);
  const nome = "x' OR 1=1 --";

  await db.create('usuarios', { discord_id: '123456789012345678', nome });
  assert.deepEqual(calls[0].values, ['123456789012345678', nome]);
  assert.doesNotMatch(calls[0].text, /x' OR 1=1/);
  await assert.rejects(
    db.create('usuarios', { nome, 'nome"; DROP TABLE usuarios; --': 'x' }),
    /Campo não permitido/
  );
  await assert.rejects(db.create('pg_user', { nome }), /Tabela não permitida/);
  assert.strictEqual(calls.length, 1);
});

test('campos com regra própria não passam pela escrita genérica', async () => {
  const { pool, calls } = fakePool();
  const db = createDb(pool);
  for (const campo of ['xp', 'pb', 'nivel', 'rank', 'corpo', 'status', 'visibilidade', 'id_usuario']) {
    await assert.rejects(db.update('personagens', '1', { [campo]: 1 }), /Campo não permitido/, campo);
  }
  await assert.rejects(db.update('usuarios', '1', { cargo: 'M' }), /Campo não permitido/);
  assert.strictEqual(calls.length, 0);
});

test('update exige id em string e avisa quando o registro não existe', async () => {
  const { pool } = fakePool();
  const db = createDb(pool);
  await assert.rejects(db.update('personagens', 1, { nome: 'A' }), /id deve ser uma string/);
  await assert.rejects(db.update('personagens', '99', { nome: 'A' }), NotFoundError);
});

test('list recusa filtro, ordenação e limite fora do permitido', async () => {
  const { pool, calls } = fakePool();
  const db = createDb(pool);
  await assert.rejects(db.list('usuarios', { filtros: { 'id = 1 OR 1': 1 } }), /Campo não permitido/);
  await assert.rejects(db.list('usuarios', { orderBy: 'nome; DROP TABLE usuarios' }), /Ordenação não permitida/);
  await assert.rejects(db.list('usuarios', { direction: 'ASC; --' }), /direction/);
  await assert.rejects(db.list('usuarios', { limit: 101 }), /limit/);
  assert.strictEqual(calls.length, 0);
});

test('transaction confirma no sucesso e usa a mesma conexão', async () => {
  const { pool, calls, releases, client } = fakePool(() => ({ rows: [{ id: '7' }] }));
  const db = createDb(pool);
  const criado = await db.transaction(c => {
    assert.strictEqual(c, client);
    return db.create('usuarios', { discord_id: '1', nome: 'A' }, c);
  });
  assert.strictEqual(criado.id, '7');
  assert.strictEqual(calls[0].text, 'BEGIN');
  assert.strictEqual(calls.at(-1).text, 'COMMIT');
  assert.deepEqual(releases, [undefined]);
});

test('transaction desfaz no erro e descarta a conexão se o ROLLBACK falhar', async () => {
  const falha = new Error('falhou no meio');
  const normal = fakePool();
  await assert.rejects(createDb(normal.pool).transaction(async () => { throw falha; }), falha);
  assert.deepEqual(normal.calls.map(c => c.text), ['BEGIN', 'ROLLBACK']);
  assert.deepEqual(normal.releases, [undefined]);

  const quebrada = new Error('conexão caiu');
  const caida = fakePool(text => { if (text === 'ROLLBACK') throw quebrada; return { rows: [] }; });
  await assert.rejects(createDb(caida.pool).transaction(async () => { throw falha; }), falha);
  assert.deepEqual(caida.releases, [quebrada]);
});

test('connect recusa endereço vazio em vez de usar o banco padrão da máquina', () => {
  assert.throws(() => connect(''), ConfigError);
});
