'use strict';
// Confere se o DATABASE_URL do .env abre o banco do NBM. Só lê; não cria nem altera nada.

const { connect } = require('../db');

const ESPERADAS = ['usuarios', 'personagens', 'sessoes', 'racas', 'ranks', 'magias', 'passivas', 'itens', 'conquistas', 'log_alteracoes'];

const DICAS = {
  ECONNREFUSED: 'O PostgreSQL não respondeu. Ele está iniciado, e a porta do DATABASE_URL está certa?',
  ENOTFOUND: 'O endereço do servidor no DATABASE_URL não foi encontrado.',
  '28P01': 'Usuário ou senha incorretos no DATABASE_URL.',
  '3D000': 'Esse banco não existe. Crie-o no pgAdmin ou corrija o nome no DATABASE_URL.',
  ERR_INVALID_URL: 'O DATABASE_URL está mal formado. Se a senha tem caracteres como @ : / #, codifique-os (@ vira %40).'
};

async function verificarBanco(db) {
  const [info] = await db.query(
    "SELECT current_database() AS banco, current_setting('server_version_num')::int AS versao"
  );
  const tabelas = (await db.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'"
  )).map(linha => linha.table_name);
  const problemas = [];
  const faltando = ESPERADAS.filter(tabela => !tabelas.includes(tabela));
  if (faltando.length) problemas.push(`Faltam tabelas: ${faltando.join(', ')}. O SQL do NBM foi rodado neste banco?`);
  // A primeira versão do Rollex também tinha uma tabela usuarios, mas com e-mail e senha.
  if (tabelas.includes('usuarios')) {
    const colunas = await db.query(
      "SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'usuarios' AND column_name = 'discord_id'"
    );
    if (!colunas.length) problemas.push('A tabela usuarios é da versão antiga do Rollex (sem discord_id).');
  }
  if (info.versao < 160000) problemas.push('O NBM foi feito para o PostgreSQL 16 ou superior.');
  return { banco: info.banco, versao: Math.floor(info.versao / 10000), tabelas: tabelas.length, problemas };
}

async function main() {
  let db;
  try {
    db = connect();
    const r = await verificarBanco(db);
    console.log(`Conectado ao banco "${r.banco}" (PostgreSQL ${r.versao}, ${r.tabelas} tabelas).`);
    for (const problema of r.problemas) console.error(`- ${problema}`);
    if (r.problemas.length) process.exitCode = 1;
    else console.log('Tudo certo: as tabelas principais do NBM estão no lugar.');
  } catch (error) {
    // Só a mensagem: o objeto de erro inteiro pode trazer o DATABASE_URL com a senha.
    console.error(`Falha ao verificar o banco: ${DICAS[error.code] || error.message || error.code}`);
    process.exitCode = 1;
  } finally {
    if (db) await db.close();
  }
}

if (require.main === module) main();

module.exports = { verificarBanco };
