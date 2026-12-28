'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createDb, SCHEMA_SQL } = require('../db');

function fakePool(respond = () => ({ rows: [] })) {
  const calls = [];
  const query = async (text, values = []) => {
    calls.push({ text, values });
    return respond(text, values);
  };
  const client = { query, release() {} };
  return {
    calls,
    pool: { query, connect: async () => client, end: async () => {} }
  };
}

test('esquema inicial contém apenas as três tabelas e garante ficha ativa única', () => {
  assert.match(SCHEMA_SQL, /CREATE TABLE IF NOT EXISTS usuarios/);
  assert.match(SCHEMA_SQL, /CREATE TABLE IF NOT EXISTS personagens/);
  assert.match(SCHEMA_SQL, /CREATE TABLE IF NOT EXISTS status/);
  assert.match(SCHEMA_SQL, /UNIQUE INDEX IF NOT EXISTS personagens_um_ativo_por_usuario/);
  assert.doesNotMatch(SCHEMA_SQL, /REFERENCES racas/);
});

test('create parametriza valores e recusa nomes de campos não permitidos', async () => {
  const { pool, calls } = fakePool();
  const db = createDb(pool);
  const email = "x' OR 1=1 --";

  await db.create('usuarios', { email, senha: 'hash' });
  assert.deepEqual(calls[0].values, [email, 'hash']);
  assert.doesNotMatch(calls[0].text, /x' OR 1=1/);
  await assert.rejects(
    db.create('usuarios', { email, senha: 'hash', 'email"; DROP TABLE usuarios; --': 'x' }),
    /Campo não permitido/
  );
  assert.strictEqual(calls.length, 1);
});

test('cria usuário, personagem e status na mesma transação', async () => {
  const { pool, calls } = fakePool(text => {
    if (text.startsWith('INSERT INTO "usuarios"')) return { rows: [{ id: 7 }] };
    if (text.startsWith('INSERT INTO "personagens"')) return { rows: [{ id: 11, ativo: false }] };
    if (text.startsWith('INSERT INTO "status"')) return { rows: [{ id: 13, id_personagem: 11 }] };
    if (text.includes('SET "ativo" = TRUE')) return { rows: [{ id: 11, ativo: true }] };
    return { rows: [] };
  });
  const db = createDb(pool);

  const created = await db.createUserWithCharacter(
    { email: 'a@example.com', senha: 'hash' },
    { nome: 'Aventureira' },
    {},
    { active: true }
  );

  assert.strictEqual(created.usuario.id, 7);
  assert.strictEqual(created.personagem.id, 11);
  assert.strictEqual(created.status.id_personagem, 11);
  assert.strictEqual(calls[0].text, 'BEGIN');
  assert.strictEqual(calls.at(-1).text, 'COMMIT');
  assert.ok(calls.some(call => call.text.startsWith('INSERT INTO "status"')));
});

test('melhora atributos e desconta o custo correto de PBS', async () => {
  const { pool, calls } = fakePool(text => (
    text.startsWith('UPDATE "status" SET "pontos_bonus"')
      ? { rows: [{ corpo: 1, sorte: 1, pontos_bonus: 4 }] }
      : { rows: [] }
  ));
  const db = createDb(pool);

  await db.upgradeAttributes(42, { corpo: 1, sorte: 1 });

  const update = calls.find(call => call.text.startsWith('UPDATE "status" SET "pontos_bonus"'));
  assert.deepEqual(update.values, [6, 1, 1, 42]);
  await assert.rejects(db.upgradeAttributes(42, { morte: 1 }), /não pode ser melhorado/);
});
