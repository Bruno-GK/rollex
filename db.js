'use strict';
// Conexão com o PostgreSQL do NBM. Aqui não entra regra do jogo: isso fica em services/.
//
// BIGINT chega do pg como string e deve continuar string: Number perde precisão
// acima de 2^53, e um discord_id é maior que isso.

const { Pool } = require('pg');
const { loadEnv } = require('./bot/env');

// Nome de coluna não pode ser enviado como parâmetro ($1), então os nomes dinâmicos só
// podem sair destas listas. Tabela nova entra aqui quando um serviço precisar dela.
// XP, PB, atributos, rank, cargo e status ficam de fora da escrita de propósito: têm regra
// própria e só devem mudar pelo serviço correspondente.
const TABELAS = Object.freeze({
  usuarios: {
    leitura: new Set([
      'id', 'discord_id', 'nome', 'avatar_hash', 'cargo', 'fase', 'fichas_max', 'ativo',
      'criado_em', 'ultimo_login'
    ]),
    insercao: new Set(['discord_id', 'nome', 'avatar_hash', 'ultimo_login']),
    alteracao: new Set(['nome', 'avatar_hash', 'ultimo_login'])
  },
  personagens: {
    leitura: new Set([
      'id', 'id_usuario', 'tipo', 'status', 'visibilidade', 'id_origem', 'nome', 'id_raca',
      'nivel', 'rank', 'criado_em', 'atualizado_em'
    ]),
    insercao: new Set([
      'id_usuario', 'tipo', 'id_origem', 'nome', 'id_raca', 'idade', 'origem', 'personalidade',
      'defeito', 'medo', 'altura', 'peso', 'musica_ambiente', 'musica_combate'
    ]),
    alteracao: new Set([
      'nome', 'idade', 'origem', 'personalidade', 'defeito', 'medo', 'altura', 'peso',
      'musica_ambiente', 'musica_combate'
    ]),
    marcaAtualizacao: true
  }
});

class NotFoundError extends Error {
  constructor(message) { super(message); this.name = 'NotFoundError'; }
}

class ConfigError extends Error {
  constructor(message) { super(message); this.name = 'ConfigError'; }
}

function obterTabela(tabela) {
  if (!Object.hasOwn(TABELAS, tabela)) throw new TypeError(`Tabela não permitida: ${tabela}`);
  return TABELAS[tabela];
}

function validarCampos(tabela, dados, permitidos) {
  if (!dados || typeof dados !== 'object' || Array.isArray(dados)) {
    throw new TypeError('Os dados devem ser um objeto.');
  }
  const campos = Object.keys(dados);
  if (!campos.length) throw new TypeError('Informe ao menos um campo.');
  for (const campo of campos) {
    if (!permitidos.has(campo)) throw new TypeError(`Campo não permitido em ${tabela}: ${campo}`);
    if (dados[campo] === undefined) throw new TypeError(`Valor indefinido para: ${campo}`);
  }
  return campos;
}

function validarId(id) {
  if (typeof id !== 'string' || !/^[1-9]\d{0,18}$/.test(id)) {
    throw new TypeError('id deve ser uma string com um inteiro positivo.');
  }
}

function createDb(pool) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new TypeError('O pool PostgreSQL deve implementar query() e connect().');
  }

  async function query(sql, params = []) {
    const { rows } = await pool.query(sql, params);
    return rows;
  }

  // Uma transação precisa usar sempre a mesma conexão. Por isso o callback recebe `client`
  // e tudo dentro dele deve usar esse client, nunca o pool.
  async function transaction(callback) {
    const client = await pool.connect();
    let conexaoQuebrada;
    try {
      await client.query('BEGIN');
      const resultado = await callback(client);
      await client.query('COMMIT');
      return resultado;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        error.rollbackError = rollbackError;
        conexaoQuebrada = rollbackError;
      }
      throw error;
    } finally {
      // Com um erro no argumento, o pool descarta a conexão em vez de reutilizá-la.
      client.release(conexaoQuebrada);
    }
  }

  // As funções abaixo aceitam um `client` no fim para participar de uma transação aberta,
  // por exemplo para gravar a alteração e o log_alteracoes juntos.

  async function create(tabela, dados, client = pool) {
    const campos = validarCampos(tabela, dados, obterTabela(tabela).insercao);
    const { rows } = await client.query(
      `INSERT INTO "${tabela}" (${campos.map(c => `"${c}"`).join(', ')}) VALUES (${campos.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
      campos.map(c => dados[c])
    );
    return rows[0];
  }

  async function update(tabela, id, dados, client = pool) {
    const { alteracao, marcaAtualizacao } = obterTabela(tabela);
    validarId(id);
    const campos = validarCampos(tabela, dados, alteracao);
    const valores = campos.map(c => dados[c]);
    const atribuicoes = campos.map((c, i) => `"${c}" = $${i + 1}`);
    if (marcaAtualizacao) atribuicoes.push('"atualizado_em" = now()');
    valores.push(id);
    const { rows } = await client.query(
      `UPDATE "${tabela}" SET ${atribuicoes.join(', ')} WHERE "id" = $${valores.length} RETURNING *`,
      valores
    );
    if (!rows[0]) throw new NotFoundError(`${tabela} id=${id} não encontrado.`);
    return rows[0];
  }

  async function getById(tabela, id, client = pool) {
    obterTabela(tabela);
    validarId(id);
    const { rows } = await client.query(`SELECT * FROM "${tabela}" WHERE "id" = $1`, [id]);
    return rows[0] || null;
  }

  async function list(tabela, { filtros, limit = 50, offset = 0, orderBy = 'id', direction = 'ASC' } = {}, client = pool) {
    const { leitura } = obterTabela(tabela);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      throw new TypeError('limit deve ser um inteiro entre 1 e 100.');
    }
    if (!Number.isSafeInteger(offset) || offset < 0) throw new TypeError('offset deve ser um inteiro não negativo.');
    if (!leitura.has(orderBy)) throw new TypeError(`Ordenação não permitida: ${orderBy}`);
    const ordem = String(direction).toUpperCase();
    if (ordem !== 'ASC' && ordem !== 'DESC') throw new TypeError('direction deve ser ASC ou DESC.');

    const campos = filtros === undefined ? [] : validarCampos(tabela, filtros, leitura);
    const valores = campos.map(c => filtros[c]);
    // "= NULL" nunca é verdadeiro em SQL; IS NOT DISTINCT FROM também encontra os nulos.
    const where = campos.length
      ? ` WHERE ${campos.map((c, i) => `"${c}" IS NOT DISTINCT FROM $${i + 1}`).join(' AND ')}`
      : '';
    valores.push(limit, offset);
    const { rows } = await client.query(
      `SELECT * FROM "${tabela}"${where} ORDER BY "${orderBy}" ${ordem} LIMIT $${valores.length - 1} OFFSET $${valores.length}`,
      valores
    );
    return rows;
  }

  async function close() {
    await pool.end();
  }

  return { query, transaction, create, update, getById, list, close };
}

// Sem DATABASE_URL o pg tentaria os padrões da máquina e poderia abrir o banco errado.
function connect(url) {
  if (url === undefined) {
    loadEnv();
    url = process.env.DATABASE_URL;
  }
  if (!url) throw new ConfigError('DATABASE_URL não definida. Copie .env.example para .env e preencha.');
  const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 5000 });
  // Uma conexão ociosa que cai emite 'error'; sem este ouvinte, o processo inteiro cairia.
  pool.on('error', error => console.error('Conexão com o PostgreSQL perdida:', error.message));
  return createDb(pool);
}

// Um único pool por processo, criado só no primeiro uso.
let compartilhado;
function getDb() {
  if (!compartilhado) compartilhado = connect();
  return compartilhado;
}

module.exports = { createDb, connect, getDb, NotFoundError, ConfigError };
