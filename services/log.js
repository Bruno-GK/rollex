'use strict';
// Todo cadastro grava em log_alteracoes na mesma transação da mudança: se o log falhar,
// a mudança também não fica. `antes` e `depois` chegam como texto JSON feito pelo
// próprio PostgreSQL, para que nenhum id grande passe por Number.
async function registrarLog(client, { autor, tabela, id = null, acao, antes = null, depois = null }) {
  await client.query(
    'INSERT INTO log_alteracoes (id_usuario, tabela, id_registro, acao, antes, depois) VALUES ($1, $2, $3, $4, $5, $6)',
    [autor ? autor.id : null, tabela, id, acao, antes, depois]
  );
}

module.exports = { registrarLog };
