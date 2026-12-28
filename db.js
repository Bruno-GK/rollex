'use strict';

const { Pool } = require('pg');
const { loadEnv } = require('./bot/env');

loadEnv();

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS usuarios (
    id             SERIAL PRIMARY KEY,
    email          VARCHAR(255) NOT NULL UNIQUE,
    dcid           VARCHAR(32) UNIQUE,
    senha          VARCHAR(255) NOT NULL,
    criado_em      TIMESTAMP NOT NULL DEFAULT NOW(),
    atualizado_em  TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS personagens (
    id             SERIAL PRIMARY KEY,
    id_usuario     INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    nome           VARCHAR(100) NOT NULL,
    historia       TEXT,
    idade          INT,
    personalidade  TEXT,
    defeito        TEXT,
    medo           TEXT,
    altura         NUMERIC(5,2),
    peso           NUMERIC(6,2),
    ativo          BOOLEAN NOT NULL DEFAULT FALSE,
    criado_em      TIMESTAMP NOT NULL DEFAULT NOW(),
    atualizado_em  TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS personagens_um_ativo_por_usuario
    ON personagens (id_usuario) WHERE ativo = TRUE;

CREATE TABLE IF NOT EXISTS status (
    id              SERIAL PRIMARY KEY,
    id_personagem   INT NOT NULL UNIQUE REFERENCES personagens(id) ON DELETE CASCADE,
    nivel           INT NOT NULL DEFAULT 1,
    xp              INT NOT NULL DEFAULT 0,
    corpo           INT NOT NULL DEFAULT 0,
    agilidade       INT NOT NULL DEFAULT 0,
    mente           INT NOT NULL DEFAULT 0,
    carisma         INT NOT NULL DEFAULT 0,
    alma            INT NOT NULL DEFAULT 0,
    sorte           INT NOT NULL DEFAULT 0,
    morte           INT NOT NULL DEFAULT 0,
    vantagem        INT NOT NULL DEFAULT 0,
    vantagem_max    INT NOT NULL DEFAULT 0,
    karma           INT NOT NULL DEFAULT 0,
    rank            CHAR(3),
    magia_atributo  INT NOT NULL DEFAULT 0,
    pactos          INT NOT NULL DEFAULT 0,
    pv_atual        INT NOT NULL DEFAULT 0,
    ps_atual        INT NOT NULL DEFAULT 0,
    pd_atual        INT NOT NULL DEFAULT 0,
    mana_atual      INT NOT NULL DEFAULT 0,
    pontos_bonus    INT NOT NULL DEFAULT 0
);
`;

const COLUMNS = Object.freeze({
  usuarios: new Set(['id', 'email', 'dcid', 'senha', 'criado_em', 'atualizado_em']),
  personagens: new Set([
    'id', 'id_usuario', 'nome', 'historia', 'idade', 'personalidade', 'defeito',
    'medo', 'altura', 'peso', 'ativo', 'criado_em', 'atualizado_em'
  ]),
  status: new Set([
    'id', 'id_personagem', 'nivel', 'xp', 'corpo', 'agilidade', 'mente', 'carisma',
    'alma', 'sorte', 'morte', 'vantagem', 'vantagem_max', 'karma', 'rank',
    'magia_atributo', 'pactos', 'pv_atual', 'ps_atual', 'pd_atual', 'mana_atual',
    'pontos_bonus'
  ])
});

const INSERTABLE = Object.freeze({
  usuarios: new Set(['email', 'dcid', 'senha']),
  personagens: new Set([
    'id_usuario', 'nome', 'historia', 'idade', 'personalidade', 'defeito', 'medo', 'altura', 'peso'
  ]),
  status: new Set([
    'id_personagem', 'nivel', 'xp', 'corpo', 'agilidade', 'mente', 'carisma', 'alma',
    'sorte', 'morte', 'vantagem', 'vantagem_max', 'karma', 'rank', 'magia_atributo',
    'pactos', 'pv_atual', 'ps_atual', 'pd_atual', 'mana_atual', 'pontos_bonus'
  ])
});

const UPDATABLE = Object.freeze({
  usuarios: INSERTABLE.usuarios,
  personagens: new Set([...INSERTABLE.personagens].filter(field => field !== 'id_usuario')),
  status: new Set([...INSERTABLE.status].filter(field => field !== 'id_personagem'))
});

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;
const ATTRIBUTE_COSTS = Object.freeze({
  corpo: 1,
  agilidade: 1,
  mente: 1,
  carisma: 1,
  alma: 1,
  karma: 1,
  magia_atributo: 1,
  pactos: 1,
  sorte: 5,
  vantagem_max: 2
});

class NotFoundError extends Error {
  constructor(message) { super(message); this.name = 'NotFoundError'; }
}

class InsufficientResourceError extends Error {
  constructor(message) { super(message); this.name = 'InsufficientResourceError'; }
}

class InsufficientBonusPointsError extends Error {
  constructor(message) { super(message); this.name = 'InsufficientBonusPointsError'; }
}

function validateTable(table) {
  if (!Object.hasOwn(COLUMNS, table)) throw new TypeError(`Tabela não permitida: ${table}`);
}

function validateRecord(table, data, allowed, allowEmpty = false) {
  validateTable(table);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new TypeError('Os dados devem ser um objeto.');
  }
  const keys = Object.keys(data);
  if (!keys.length && !allowEmpty) throw new TypeError('Informe ao menos um campo.');
  for (const key of keys) {
    if (!IDENTIFIER.test(key) || !allowed[table].has(key)) {
      throw new TypeError(`Campo não permitido em ${table}: ${key}`);
    }
    if (data[key] === undefined) throw new TypeError(`Valor indefinido para: ${key}`);
  }
}

function positiveInteger(value, name, allowZero = false) {
  if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1)) {
    throw new TypeError(`${name} deve ser ${allowZero ? 'um inteiro não negativo' : 'um inteiro positivo'}.`);
  }
}

function normalizeLimit(value, name, fallback, max = 100) {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new TypeError(`${name} deve ser um inteiro entre 1 e ${max}.`);
  }
  return value;
}

function createDb(pool) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new TypeError('O pool PostgreSQL deve implementar query() e connect().');
  }

  async function transaction(callback) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await callback(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        error.rollbackError = rollbackError;
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async function insertWith(client, table, data, allowEmpty = false) {
    validateRecord(table, data, INSERTABLE, allowEmpty);
    const columns = Object.keys(data);
    const values = columns.map(column => data[column]);
    const sql = columns.length
      ? `INSERT INTO "${table}" (${columns.map(column => `"${column}"`).join(', ')}) VALUES (${values.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`
      : `INSERT INTO "${table}" DEFAULT VALUES RETURNING *`;
    const { rows } = await client.query(sql, values);
    return rows[0];
  }

  async function updateWith(client, table, id, data) {
    positiveInteger(id, 'id');
    validateRecord(table, data, UPDATABLE);
    const values = Object.values(data);
    const assignments = Object.keys(data).map((column, i) => `"${column}" = $${i + 1}`);
    if (table === 'usuarios' || table === 'personagens') assignments.push('"atualizado_em" = NOW()');
    values.push(id);
    const { rows } = await client.query(
      `UPDATE "${table}" SET ${assignments.join(', ')} WHERE "id" = $${values.length} RETURNING *`,
      values
    );
    if (!rows[0]) throw new NotFoundError(`${table} id=${id} não encontrado.`);
    return rows[0];
  }

  async function createCharacterWith(client, userId, characterData, statusData = {}, { active = false } = {}) {
    positiveInteger(userId, 'id_usuario');
    if (typeof active !== 'boolean') throw new TypeError('active deve ser boolean.');
    if (active) {
      await client.query(
        'UPDATE "personagens" SET "ativo" = FALSE WHERE "id_usuario" = $1 AND "ativo" = TRUE',
        [userId]
      );
    }
    const character = await insertWith(client, 'personagens', { ...characterData, id_usuario: userId });
    const status = await insertWith(client, 'status', { ...statusData, id_personagem: character.id });
    if (!active) return { personagem: character, status };
    const { rows } = await client.query(
      'UPDATE "personagens" SET "ativo" = TRUE WHERE "id" = $1 RETURNING *',
      [character.id]
    );
    return { personagem: rows[0], status };
  }

  async function initializeSchema() {
    await pool.query(SCHEMA_SQL);
  }

  async function create(table, data) {
    return insertWith(pool, table, data, table === 'status');
  }

  async function createCharacter(userId, characterData, statusData, options) {
    return transaction(client => createCharacterWith(client, userId, characterData, statusData, options));
  }

  async function createUserWithCharacter(userData, characterData, statusData, options) {
    return transaction(async client => {
      const usuario = await insertWith(client, 'usuarios', userData);
      const ficha = await createCharacterWith(client, usuario.id, characterData, statusData, options);
      return { usuario, ...ficha };
    });
  }

  async function update(table, id, data) {
    return updateWith(pool, table, id, data);
  }

  async function updateCharacter(characterId, { personagem, status } = {}) {
    positiveInteger(characterId, 'id_personagem');
    if (!personagem && !status) throw new TypeError('Informe alterações para a ficha ou para os status.');
    return transaction(async client => {
      const updated = {};
      if (personagem) updated.personagem = await updateWith(client, 'personagens', characterId, personagem);
      if (status) {
        validateRecord('status', status, UPDATABLE);
        const values = Object.values(status);
        const assignments = Object.keys(status).map((field, i) => `"${field}" = $${i + 1}`).join(', ');
        values.push(characterId);
        const { rows } = await client.query(
          `UPDATE "status" SET ${assignments} WHERE "id_personagem" = $${values.length} RETURNING *`,
          values
        );
        if (!rows[0]) throw new NotFoundError(`Status da ficha id=${characterId} não encontrado.`);
        updated.status = rows[0];
      }
      return updated;
    });
  }

  async function getById(table, id) {
    validateTable(table);
    positiveInteger(id, 'id');
    const { rows } = await pool.query(`SELECT * FROM "${table}" WHERE "id" = $1`, [id]);
    return rows[0] || null;
  }

  async function find(table, filters) {
    validateTable(table);
    if (!filters || typeof filters !== 'object' || Array.isArray(filters) || !Object.keys(filters).length) {
      throw new TypeError('Informe ao menos um filtro.');
    }
    const values = [];
    const conditions = Object.entries(filters).map(([column, value]) => {
      if (!COLUMNS[table].has(column) || !IDENTIFIER.test(column)) {
        throw new TypeError(`Campo de busca não permitido em ${table}: ${column}`);
      }
      if (value === undefined) throw new TypeError(`Filtro indefinido para: ${column}`);
      values.push(value);
      return `"${column}" = $${values.length}`;
    });
    const { rows } = await pool.query(
      `SELECT * FROM "${table}" WHERE ${conditions.join(' AND ')}`,
      values
    );
    return rows;
  }

  async function list(table, { limit, offset = 0, orderBy = 'id', direction = 'ASC' } = {}) {
    validateTable(table);
    const boundedLimit = normalizeLimit(limit, 'limit', 50);
    if (!Number.isSafeInteger(offset) || offset < 0) throw new TypeError('offset deve ser um inteiro não negativo.');
    if (!COLUMNS[table].has(orderBy) || !IDENTIFIER.test(orderBy)) throw new TypeError(`Ordenação não permitida: ${orderBy}`);
    const order = String(direction).toUpperCase();
    if (order !== 'ASC' && order !== 'DESC') throw new TypeError('direction deve ser ASC ou DESC.');
    const { rows } = await pool.query(
      `SELECT * FROM "${table}" ORDER BY "${orderBy}" ${order} LIMIT $1 OFFSET $2`,
      [boundedLimit, offset]
    );
    return rows;
  }

  async function listCharacters({ userId, name, active, limit, offset = 0 } = {}) {
    const values = [];
    const conditions = [];
    if (userId !== undefined) {
      positiveInteger(userId, 'id_usuario');
      values.push(userId);
      conditions.push(`p."id_usuario" = $${values.length}`);
    }
    if (name !== undefined) {
      if (typeof name !== 'string') throw new TypeError('name deve ser texto.');
      values.push(`%${name.replace(/[\\%_]/g, '\\$&')}%`);
      conditions.push(`p."nome" ILIKE $${values.length} ESCAPE '\\'`);
    }
    if (active !== undefined) {
      if (typeof active !== 'boolean') throw new TypeError('active deve ser boolean.');
      values.push(active);
      conditions.push(`p."ativo" = $${values.length}`);
    }
    const boundedLimit = normalizeLimit(limit, 'limit', 50);
    if (!Number.isSafeInteger(offset) || offset < 0) throw new TypeError('offset deve ser um inteiro não negativo.');
    values.push(boundedLimit, offset);
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const { rows } = await pool.query(
      `SELECT p.*, to_jsonb(s) AS status FROM "personagens" p LEFT JOIN "status" s ON s."id_personagem" = p."id" ${where} ORDER BY p."id" LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );
    return rows;
  }

  async function getCharacter(id) {
    positiveInteger(id, 'id_personagem');
    const { rows } = await pool.query(
      'SELECT p.*, to_jsonb(s) AS status FROM "personagens" p LEFT JOIN "status" s ON s."id_personagem" = p."id" WHERE p."id" = $1',
      [id]
    );
    return rows[0] || null;
  }

  async function remove(table, id) {
    validateTable(table);
    positiveInteger(id, 'id');
    const { rows } = await pool.query(`DELETE FROM "${table}" WHERE "id" = $1 RETURNING *`, [id]);
    return rows[0] || null;
  }

  async function activateCharacter(userId, characterId) {
    positiveInteger(userId, 'id_usuario');
    positiveInteger(characterId, 'id_personagem');
    return transaction(async client => {
      await client.query(
        'UPDATE "personagens" SET "ativo" = FALSE WHERE "id_usuario" = $1 AND "ativo" = TRUE',
        [userId]
      );
      const { rows } = await client.query(
        'UPDATE "personagens" SET "ativo" = TRUE WHERE "id" = $1 AND "id_usuario" = $2 RETURNING *',
        [characterId, userId]
      );
      if (!rows[0]) throw new NotFoundError(`Ficha id=${characterId} não pertence ao usuário id=${userId}.`);
      return rows[0];
    });
  }

  async function applyDamage(characterId, { pv = 0, pd = 0 } = {}) {
    positiveInteger(characterId, 'id_personagem');
    positiveInteger(pv, 'pv', true);
    positiveInteger(pd, 'pd', true);
    if (pv === 0 && pd === 0) throw new TypeError('Informe dano de PV ou PD.');
    const { rows } = await pool.query(
      'UPDATE "status" SET "pv_atual" = GREATEST(0, "pv_atual" - $1), "pd_atual" = GREATEST(0, "pd_atual" - $2) WHERE "id_personagem" = $3 RETURNING *',
      [pv, pd, characterId]
    );
    if (!rows[0]) throw new NotFoundError(`Status da ficha id=${characterId} não encontrado.`);
    return rows[0];
  }

  async function spendResources(characterId, { mana = 0, stamina = 0 } = {}) {
    positiveInteger(characterId, 'id_personagem');
    positiveInteger(mana, 'mana', true);
    positiveInteger(stamina, 'stamina', true);
    if (mana === 0 && stamina === 0) throw new TypeError('Informe mana ou stamina para gastar.');
    return transaction(async client => {
      const { rows } = await client.query(
        'UPDATE "status" SET "mana_atual" = "mana_atual" - $1, "ps_atual" = "ps_atual" - $2 WHERE "id_personagem" = $3 AND "mana_atual" >= $1 AND "ps_atual" >= $2 RETURNING *',
        [mana, stamina, characterId]
      );
      if (rows[0]) return rows[0];
      const { rows: existing } = await client.query(
        'SELECT 1 FROM "status" WHERE "id_personagem" = $1',
        [characterId]
      );
      if (!existing[0]) throw new NotFoundError(`Status da ficha id=${characterId} não encontrado.`);
      throw new InsufficientResourceError('Mana ou stamina insuficiente.');
    });
  }

  async function receiveBonusPoints(characterId, amount) {
    positiveInteger(characterId, 'id_personagem');
    positiveInteger(amount, 'amount');
    const { rows } = await pool.query(
      'UPDATE "status" SET "pontos_bonus" = "pontos_bonus" + $1 WHERE "id_personagem" = $2 RETURNING *',
      [amount, characterId]
    );
    if (!rows[0]) throw new NotFoundError(`Status da ficha id=${characterId} não encontrado.`);
    return rows[0];
  }

  async function upgradeAttributes(characterId, improvements) {
    positiveInteger(characterId, 'id_personagem');
    if (!improvements || typeof improvements !== 'object' || Array.isArray(improvements) || !Object.keys(improvements).length) {
      throw new TypeError('Informe ao menos um atributo para melhorar.');
    }
    let cost = 0;
    for (const [attribute, amount] of Object.entries(improvements)) {
      if (!Object.hasOwn(ATTRIBUTE_COSTS, attribute)) {
        throw new TypeError(`Atributo não pode ser melhorado com PBS: ${attribute}`);
      }
      positiveInteger(amount, attribute);
      cost += ATTRIBUTE_COSTS[attribute] * amount;
    }
    return transaction(async client => {
      const values = [cost];
      const assignments = Object.entries(improvements).map(([attribute, amount]) => {
        values.push(amount);
        return `"${attribute}" = "${attribute}" + $${values.length}`;
      });
      values.push(characterId);
      const { rows } = await client.query(
        `UPDATE "status" SET "pontos_bonus" = "pontos_bonus" - $1, ${assignments.join(', ')} WHERE "id_personagem" = $${values.length} AND "pontos_bonus" >= $1 RETURNING *`,
        values
      );
      if (rows[0]) return rows[0];
      const { rows: existing } = await client.query(
        'SELECT 1 FROM "status" WHERE "id_personagem" = $1',
        [characterId]
      );
      if (!existing[0]) throw new NotFoundError(`Status da ficha id=${characterId} não encontrado.`);
      throw new InsufficientBonusPointsError('Pontos bônus insuficientes.');
    });
  }

  async function close() {
    await pool.end();
  }

  return {
    initializeSchema,
    create,
    createCharacter,
    createUserWithCharacter,
    update,
    updateCharacter,
    getById,
    find,
    list,
    listCharacters,
    getCharacter,
    remove,
    activateCharacter,
    applyDamage,
    spendResources,
    receiveBonusPoints,
    upgradeAttributes,
    close
  };
}

const pool = new Pool(process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : undefined);

module.exports = {
  ...createDb(pool),
  createDb,
  pool,
  SCHEMA_SQL,
  NotFoundError,
  InsufficientResourceError,
  InsufficientBonusPointsError
};

if (require.main === module) {
  (async () => {
    try {
      await module.exports.initializeSchema();
      console.log('Esquema PostgreSQL inicializado.');
    } catch (error) {
      console.error('Falha ao inicializar o esquema PostgreSQL:', error);
      process.exitCode = 1;
    }
    try {
      await module.exports.close();
    } catch (error) {
      console.error('Falha ao fechar a conexão PostgreSQL:', error);
      process.exitCode = 1;
    }
  })();
}
