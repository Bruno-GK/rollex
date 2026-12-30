'use strict';
// Pessoas (tabela usuarios). O cadastro é automático: quem usa um comando do NBM pela
// primeira vez é criado com os dados do Discord, sempre como jogador.

const { registrarLog } = require('./log');
const { RegraError } = require('./erros');
const { opcao, simNao, inteiro, converter } = require('./campos');

const CAMPOS_PESSOA = {
  cargo: opcao('Cargo', { J: 'jogador', M: 'mestre', A: 'mestre auxiliar' }, { obrigatorio: true }),
  fase: opcao('Fase', { D: 'demo', J: 'definitivo' }, { obrigatorio: true }),
  fichas_max: inteiro('Máximo de fichas', { obrigatorio: true }),
  ativo: simNao('Ativo?', { obrigatorio: true })
};

const ehMestre = pessoa => pessoa.cargo === 'M' || pessoa.cargo === 'A';

function exigirMestre(pessoa) {
  if (!pessoa || pessoa.ativo !== 'S' || !ehMestre(pessoa)) throw new RegraError('Só mestres podem usar esse comando.');
}

async function buscarPorDiscord(db, discordId) {
  const [pessoa] = await db.query('SELECT * FROM usuarios WHERE discord_id = $1', [discordId]);
  return pessoa || null;
}

// `autor` vazio quer dizer que a própria pessoa se cadastrou.
async function registrar(db, { discord_id, nome, avatar_hash = null }, autor = null) {
  const nomeCurto = Array.from(nome).slice(0, 100).join('');
  const atual = await buscarPorDiscord(db, discord_id);
  if (atual) {
    if (atual.nome === nomeCurto && atual.avatar_hash === avatar_hash) return { pessoa: atual, nova: false };
    return { pessoa: await db.update('usuarios', atual.id, { nome: nomeCurto, avatar_hash }), nova: false };
  }
  return db.transaction(async client => {
    // Dois comandos ao mesmo tempo podem chegar aqui juntos; o segundo não insere nada.
    const { rows: [criada] } = await client.query(
      `INSERT INTO usuarios AS t (discord_id, nome, avatar_hash) VALUES ($1, $2, $3)
       ON CONFLICT (discord_id) DO NOTHING RETURNING *, to_jsonb(t)::text AS linha_json`,
      [discord_id, nomeCurto, avatar_hash]
    );
    if (!criada) {
      const { rows: [pessoa] } = await client.query('SELECT * FROM usuarios WHERE discord_id = $1', [discord_id]);
      return { pessoa, nova: false };
    }
    const { linha_json: depois, ...pessoa } = criada;
    await registrarLog(client, { autor: autor || pessoa, tabela: 'usuarios', id: pessoa.id, acao: 'I', depois });
    return { pessoa, nova: true };
  });
}

// adminDiscord: administrador do servidor da mesa. É ele quem nomeia o primeiro mestre,
// já que no banco novo ninguém tem esse cargo.
async function editar(db, autor, idPessoa, textos, { adminDiscord = false } = {}) {
  const campos = Object.keys(textos);
  if (!campos.length) throw new RegraError('Escolha ao menos um campo para mudar.');
  const dados = {};
  for (const campo of campos) {
    if (!Object.hasOwn(CAMPOS_PESSOA, campo)) throw new RegraError('Esse campo não existe no cadastro de pessoa.');
    dados[campo] = converter(CAMPOS_PESSOA[campo], textos[campo]);
  }
  if (autor.ativo !== 'S') throw new RegraError('Seu cadastro está inativo.');
  const mandaEmCargo = adminDiscord || autor.cargo === 'M';
  if (campos.some(c => c !== 'cargo')) exigirMestre(autor);

  return db.transaction(async client => {
    const { rows: [antes] } = await client.query(
      'SELECT *, to_jsonb(t)::text AS linha_json FROM usuarios t WHERE id = $1 FOR UPDATE', [idPessoa]
    );
    if (!antes) throw new RegraError('Pessoa não encontrada.');
    if (!mandaEmCargo && (dados.cargo || antes.cargo === 'M')) {
      throw new RegraError('Só o mestre ou um administrador do servidor pode mudar cargo ou editar um mestre.');
    }
    const { rows: [depois] } = await client.query(
      `UPDATE usuarios AS t SET ${campos.map((c, i) => `"${c}" = $${i + 2}`).join(', ')} WHERE id = $1
       RETURNING *, to_jsonb(t)::text AS linha_json`,
      [idPessoa, ...campos.map(c => dados[c])]
    );
    await registrarLog(client, {
      autor, tabela: 'usuarios', id: idPessoa, acao: 'A', antes: antes.linha_json, depois: depois.linha_json
    });
    return depois;
  });
}

module.exports = { CAMPOS_PESSOA, ehMestre, exigirMestre, buscarPorDiscord, registrar, editar };
