'use strict';
// Fichas (tabela personagens): criação, leitura, campos livres e situação.
// XP, PB, atributos, rank e karma não são alterados aqui; cada um terá serviço com a regra do jogo.

const { registrarLog } = require('./log');
const { RegraError } = require('./erros');
const { texto, longo, inteiro, decimal, opcao, converter } = require('./campos');
const { ehMestre, exigirMestre } = require('./pessoas');

const PB_INICIAL = 10; // ficha nova: nível 1, atributos em 0 e 10 PB

const TIPOS = { P: 'personagem', N: 'NPC', C: 'companheiro', E: 'espírito' };

// O que o dono pode mudar por conta própria. Mesma lista de `alteracao` em db.js.
const CAMPOS_LIVRES = {
  nome: texto('Nome', { obrigatorio: true, max: 100 }),
  idade: inteiro('Idade'),
  origem: texto('Origem', { max: 100 }),
  personalidade: longo('Personalidade'),
  defeito: longo('Defeito'),
  medo: longo('Medo'),
  altura: decimal('Altura em metros (ex.: 1,75)'),
  peso: decimal('Peso em kg'),
  musica_ambiente: texto('Música ambiente', { max: 200 }),
  musica_combate: texto('Música de combate', { max: 200 })
};

const CAMPOS_SITUACAO = {
  status: opcao('Status', { A: 'ativo', N: 'nocauteado', M: 'morto', R: 'aposentado' }, { obrigatorio: true }),
  visibilidade: opcao('Visibilidade', { O: 'oculta', M: 'só mestres', P: 'pública' }, { obrigatorio: true })
};

const NAO_ENCONTRADA = 'Ficha não encontrada.'; // a mesma resposta para "não existe" e "você não pode ver"

const ehDono = (pessoa, ficha) => ficha.id_usuario !== null && ficha.id_usuario === pessoa.id;
const podeEditar = (pessoa, ficha) => ehMestre(pessoa) || ehDono(pessoa, ficha);

// Único lugar que decide o que alguém recebe de uma ficha; toda leitura passa por aqui.
// O vínculo III, que também libera a ficha, ainda depende de regra em aberto.
function filtrarParaLeitor(pessoa, ficha) {
  if (!podeEditar(pessoa, ficha) && ficha.visibilidade !== 'P') return null;
  const { raca_secreta: racaSecreta, ...visivel } = ficha;
  if (!ehMestre(pessoa)) delete visivel.rank; // jogador vê o nível, não o rank
  if (racaSecreta === 'S' && !podeEditar(pessoa, ficha)) visivel.raca = '???';
  return visivel;
}

const SELECT = `SELECT p.*, r.nome AS raca, r.secreta AS raca_secreta, u.nome AS dono
  FROM personagens p LEFT JOIN racas r ON r.id = p.id_raca LEFT JOIN usuarios u ON u.id = p.id_usuario`;

async function buscar(db, pessoa, id) {
  const [ficha] = /^\d{1,18}$/.test(id) ? await db.query(`${SELECT} WHERE p.id = $1`, [id]) : [];
  const visivel = ficha && filtrarParaLeitor(pessoa, ficha);
  if (!visivel) throw new RegraError(NAO_ENCONTRADA);
  return visivel;
}

async function buscarAtiva(db, pessoa) {
  const [ficha] = await db.query(
    `${SELECT} WHERE p.id_usuario = $1 AND p.tipo = 'P' AND p.status IN ('A', 'N')`, [pessoa.id]
  );
  if (!ficha) throw new RegraError('Você não tem uma ficha ativa. Crie uma com `/ficha criar`.');
  return filtrarParaLeitor(pessoa, ficha);
}

async function listar(db, pessoa, { busca = '', limite = 25, soEditaveis = false } = {}) {
  return db.query(
    `${SELECT} WHERE strpos(lower(p.nome), lower($1)) > 0
       AND ($2 OR p.id_usuario = $3 OR (NOT $4 AND p.visibilidade = 'P'))
     ORDER BY (p.id_usuario IS NOT DISTINCT FROM $3) DESC, p.nome, p.id LIMIT $5`,
    [busca.trim(), ehMestre(pessoa), pessoa.id, soEditaveis, limite]
  ).then(fichas => fichas.map(f => filtrarParaLeitor(pessoa, f)));
}

async function listarRacas(db, pessoa, busca = '', limite = 25) {
  return db.query(
    `SELECT id, nome FROM racas WHERE strpos(lower(nome), lower($1)) > 0 AND (secreta = 'N' OR $2) ORDER BY nome LIMIT $3`,
    [busca.trim(), ehMestre(pessoa), limite]
  );
}

async function criar(db, pessoa, { nome, raca = null, tipo = 'P', dono = null }) {
  const nomeLimpo = converter(CAMPOS_LIVRES.nome, nome);
  if (!Object.hasOwn(TIPOS, tipo)) throw new RegraError('Esse tipo de ficha não existe.');
  if (!ehMestre(pessoa) && (tipo !== 'P' || (dono && dono.id !== pessoa.id))) {
    throw new RegraError('Só mestres criam NPC, companheiro, espírito ou ficha para outra pessoa.');
  }
  if (tipo === 'C' && !dono) throw new RegraError('Informe de quem é o companheiro.');
  // NPC e espírito podem não ter dono; personagem sem dono informado é de quem criou.
  const idDono = dono ? dono.id : tipo === 'P' ? pessoa.id : null;

  const id = await db.transaction(async client => {
    if (tipo === 'P') {
      // Travar a pessoa põe dois "/ficha criar" simultâneos em fila; sem isso os dois
      // contariam o mesmo total e o limite poderia ser furado.
      const { rows: [usuario] } = await client.query('SELECT fichas_max, ativo FROM usuarios WHERE id = $1 FOR UPDATE', [idDono]);
      if (!usuario || usuario.ativo !== 'S') throw new RegraError('O cadastro dessa pessoa está inativo.');
      const { rows: [{ total, ativas }] } = await client.query(
        `SELECT count(*)::int AS total, count(*) FILTER (WHERE status IN ('A', 'N'))::int AS ativas
         FROM personagens WHERE id_usuario = $1 AND tipo = 'P'`, [idDono]
      );
      if (total >= usuario.fichas_max) {
        throw new RegraError(`O limite é de ${usuario.fichas_max} ficha(s), contando as antigas. Um mestre pode aumentar com \`/pessoa editar\`.`);
      }
      if (ativas) throw new RegraError('Já existe uma ficha ativa, e só pode haver uma por vez.');
    }
    const dados = { tipo, nome: nomeLimpo };
    if (idDono) dados.id_usuario = idDono;
    if (raca) {
      const { rows } = await client.query(
        `SELECT id FROM racas WHERE (id::text = $1 OR lower(nome) = lower($1)) AND (secreta = 'N' OR $2)`,
        [raca.trim(), ehMestre(pessoa)]
      );
      if (rows.length !== 1) throw new RegraError('Raça não encontrada. Escolha uma da lista.');
      dados.id_raca = rows[0].id;
    }
    const criada = await db.create('personagens', dados, client);
    const { rows: [{ linha_json: depois }] } = await client.query(
      'UPDATE personagens AS t SET pb = $2 WHERE id = $1 RETURNING to_jsonb(t)::text AS linha_json',
      [criada.id, tipo === 'P' ? PB_INICIAL : criada.pb]
    );
    await registrarLog(client, { autor: pessoa, tabela: 'personagens', id: criada.id, acao: 'I', depois });
    return criada.id;
  });
  return buscar(db, pessoa, id);
}

async function gravar(db, pessoa, id, permitido, alteracao) {
  if (!/^\d{1,18}$/.test(id)) throw new RegraError(NAO_ENCONTRADA);
  await db.transaction(async client => {
    const { rows: [antes] } = await client.query(
      'SELECT *, to_jsonb(t)::text AS linha_json FROM personagens t WHERE id = $1 FOR UPDATE', [id]
    );
    if (!antes || !permitido(antes)) throw new RegraError(NAO_ENCONTRADA);
    await alteracao(client);
    const { rows: [depois] } = await client.query('SELECT to_jsonb(t)::text AS linha_json FROM personagens t WHERE id = $1', [id]);
    await registrarLog(client, {
      autor: pessoa, tabela: 'personagens', id, acao: 'A', antes: antes.linha_json, depois: depois.linha_json
    });
  });
  return buscar(db, pessoa, id);
}

// `textos`: { campo: texto digitado }. Um ou vários campos livres de uma vez.
async function editar(db, pessoa, id, textos) {
  const dados = {};
  for (const [campo, valor] of Object.entries(textos)) {
    if (!Object.hasOwn(CAMPOS_LIVRES, campo)) throw new RegraError('Esse campo não pode ser editado por aqui.');
    dados[campo] = converter(CAMPOS_LIVRES[campo], valor);
  }
  return gravar(db, pessoa, id, ficha => podeEditar(pessoa, ficha), client => db.update('personagens', id, dados, client));
}

// Ficha não se apaga: muda de status, e o histórico continua no banco.
async function mudarSituacao(db, pessoa, id, textos) {
  exigirMestre(pessoa);
  const campos = Object.keys(textos);
  if (!campos.length) throw new RegraError('Escolha o status ou a visibilidade.');
  const valores = campos.map(campo => {
    if (!Object.hasOwn(CAMPOS_SITUACAO, campo)) throw new RegraError('Esse campo não pode ser editado por aqui.');
    return converter(CAMPOS_SITUACAO[campo], textos[campo]);
  });
  try {
    return await gravar(db, pessoa, id, () => true, client => client.query(
      `UPDATE personagens SET ${campos.map((c, i) => `"${c}" = $${i + 2}`).join(', ')}, atualizado_em = now() WHERE id = $1`,
      [id, ...valores]
    ));
  } catch (error) {
    if (error.constraint === 'ux_personagens_ativo') throw new RegraError('Essa pessoa já tem outra ficha ativa.');
    throw error;
  }
}

module.exports = {
  TIPOS, CAMPOS_LIVRES, CAMPOS_SITUACAO, filtrarParaLeitor, podeEditar,
  buscar, buscarAtiva, listar, listarRacas, criar, editar, mudarSituacao
};
