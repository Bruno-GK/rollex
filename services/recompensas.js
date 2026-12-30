'use strict';
// Entrega de XP, PB, MPB e conquistas. Só mestre entrega.
//
// Cada entrega trava a ficha (FOR UPDATE), muda e grava o log na mesma transação. O log leva
// também os dados da entrega em `depois.entrega`: é dali que saem o XP já recebido na sessão
// e as recompensas pendentes, porque o banco ainda não tem tabelas próprias para isso.

const { registrarLog } = require('./log');
const { RegraError } = require('./erros');
const { exigirMestre } = require('./pessoas');
const calculos = require('./calculos');

const PASSIVA_PB_POR_NIVEL = 'Dos 0 aos 100 anos'; // +1 PB por nível

async function travar(client, id) {
  const { rows: [ficha] } = /^\d{1,18}$/.test(id)
    ? await client.query('SELECT *, to_jsonb(t)::text AS linha_json FROM personagens t WHERE id = $1 FOR UPDATE', [id])
    : { rows: [] };
  if (!ficha) throw new RegraError('Ficha não encontrada.');
  return ficha;
}

// `campos` vem sempre do código deste arquivo, nunca do que a pessoa digitou.
async function gravar(client, autor, ficha, campos, entrega) {
  const nomes = Object.keys(campos);
  const { rows: [{ linha_json: depois }] } = await client.query(
    `UPDATE personagens AS t SET ${nomes.map((c, i) => `"${c}" = $${i + 3}, `).join('')}atualizado_em = now() WHERE id = $1
     RETURNING (to_jsonb(t) || jsonb_build_object('entrega', $2::jsonb))::text AS linha_json`,
    [ficha.id, JSON.stringify(entrega), ...nomes.map(c => campos[c])]
  );
  await registrarLog(client, { autor, tabela: 'personagens', id: ficha.id, acao: 'A', antes: ficha.linha_json, depois });
}

// XPP e LXS nunca são copiados para a ficha: valem enquanto a conquista estiver nela.
async function bonusDeConquistas(client, idFicha) {
  const { rows: [bonus] } = await client.query(
    `SELECT COALESCE(sum(r.valor) FILTER (WHERE r.tipo = 'XPP'), 0) AS xpp, max(r.valor) FILTER (WHERE r.tipo = 'LXS') AS lxs
     FROM personagem_conquistas pc JOIN conquista_recompensas r ON r.id_conquista = pc.id_conquista WHERE pc.id_personagem = $1`,
    [idFicha]
  );
  return { xpp: Number(bonus.xpp), limite: Math.max(calculos.XP_MAX_SESSAO, Number(bonus.lxs)) };
}

// O SQL original do NBM limitava o XP a nível x 100. Conferir antes evita gravar por sorte
// (XP baixo passa nos dois limites) e só falhar no meio da campanha.
async function conferirLimiteDoBanco(client) {
  const { rows } = await client.query(
    `SELECT 1 FROM pg_constraint WHERE conrelid = 'personagens'::regclass AND contype = 'c'
       AND strpos(pg_get_constraintdef(oid), $1) > 0`, [`xp <= (nivel * ${calculos.XP_POR_NIVEL})`]
  );
  if (!rows.length) throw new RegraError(`O banco ainda usa outro custo de nível. Rode nele o SQL que muda o limite para nível x ${calculos.XP_POR_NIVEL}. Nada foi entregue.`);
}

async function giveXp(db, autor, idFicha, { valor, sessao, streak = false, motivo = null }) {
  exigirMestre(autor);
  calculos.validarQuantidade(valor);
  if (!Number.isSafeInteger(sessao) || sessao < 1) throw new RegraError('Informe o número da sessão.');
  return db.transaction(async client => {
    const ficha = await travar(client, idFicha);
    await conferirLimiteDoBanco(client);
    // TODO(regra): o 2x XP do Journey entra na soma do multiplicador ou dobra o total?
    if (ficha.journey === 'S') throw new RegraError('Essa ficha está no Modo Journey, e falta definir como o 2x XP dele entra na conta. Nada foi entregue.');

    const { rows: [extra] } = await client.query(
      `SELECT COALESCE((SELECT multiplicador_xp FROM ranks WHERE codigo = $1), 0) AS rank,
              EXISTS (SELECT 1 FROM raca_passivas rp JOIN passivas p ON p.id = rp.id_passiva WHERE rp.id_raca = $2 AND p.nome = $3) AS pb_por_nivel,
              COALESCE((SELECT sum((depois->'entrega'->>'final')::int) FROM log_alteracoes
                WHERE tabela = 'personagens' AND id_registro = $4 AND depois->'entrega'->>'tipo' = 'XP'
                  AND (depois->'entrega'->>'sessao')::int = $5), 0)::int AS recebido`,
      [ficha.rank, ficha.id_raca, PASSIVA_PB_POR_NIVEL, ficha.id, sessao]
    );
    const { xpp, limite } = await bonusDeConquistas(client, ficha.id);
    const multiplicador = calculos.multiplicadorXp({ rank: extra.rank, xpp, streak });
    const final = calculos.xpFinal(valor, multiplicador);
    // TODO(regra): o XP acima do limite é perdido ou guardado? Até saber, a entrega é recusada inteira.
    if (extra.recebido + final > limite) {
      throw new RegraError(`Passa do limite de ${limite} XP por sessão: a ficha já recebeu ${extra.recebido} na sessão ${sessao}, e esta entrega daria ${final} com o multiplicador. Nada foi entregue.`);
    }
    const { nivel, xp, pb } = calculos.somarXp(ficha, final, extra.pb_por_nivel ? 1 : 0);
    await gravar(client, autor, ficha, { nivel, xp, pb: ficha.pb + pb }, { tipo: 'XP', valor, multiplicador: multiplicador / calculos.ESCALA, final, sessao, streak, motivo });

    // O rank é do mestre: o sistema só avisa quando o nível mínimo é alcançado agora.
    const { rows: ranks } = await client.query(
      `SELECT codigo FROM ranks WHERE ordem > COALESCE((SELECT ordem FROM ranks WHERE codigo = $1), 0)
         AND nivel_minimo > $2 AND nivel_minimo <= $3 ORDER BY ordem`, [ficha.rank, ficha.nivel, nivel]
    );
    return {
      nome: ficha.nome, valor, multiplicador: multiplicador / calculos.ESCALA, final, sessao, recebido: extra.recebido + final, limite,
      nivelAntes: ficha.nivel, nivel, xp, custo: calculos.custoDoNivel(nivel), pbGanho: pb, pb: ficha.pb + pb, ranks: ranks.map(r => r.codigo)
    };
  });
}

async function givePb(db, autor, idFicha, { valor, motivo = null }) {
  exigirMestre(autor);
  calculos.validarQuantidade(valor, { negativo: true });
  return db.transaction(async client => {
    const ficha = await travar(client, idFicha);
    const pb = ficha.pb + valor;
    await gravar(client, autor, ficha, { pb }, { tipo: 'PB', valor, motivo });
    return { nome: ficha.nome, valor, pb, mpb: ficha.mpb };
  });
}

async function giveMpb(db, autor, idFicha, { valor, motivo = null }) {
  exigirMestre(autor);
  calculos.validarQuantidade(valor, { negativo: true });
  return db.transaction(async client => {
    const ficha = await travar(client, idFicha);
    const { pb, mpb } = calculos.somarMpb(ficha, valor);
    await gravar(client, autor, ficha, { pb, mpb }, { tipo: 'MPB', valor, motivo });
    return { nome: ficha.nome, valor, pb, mpb, pbAntes: ficha.pb };
  });
}

// ---------- conquistas ----------
// Cada função muda `campos` (o que será gravado na ficha) e devolve null, ou devolve o
// motivo de a recompensa ficar para o mestre. Tipo sem função aqui também fica pendente.
const APLICAR = {
  PB: ({ campos, valor }) => { campos.pb += valor; return null; },
  VTL: ({ campos, valor }) => { campos.vantagem_max += valor; return null; },
  VTG: ({ campos, valor }) => {
    // TODO(regra): com a Vantagem no limite, a recompensa se perde ou o limite sobe?
    if (campos.vantagem_atual + valor > campos.vantagem_max) return 'passa do limite de Vantagem da ficha';
    campos.vantagem_atual += valor;
    return null;
  },
  PBCM: async ({ client, autor, ficha, valor }) => {
    // TODO(regra): com duas magias principais, vale inteiro para as duas?
    const { rows } = await client.query(
      "SELECT id_magia, to_jsonb(t)::text AS linha_json FROM personagem_magias t WHERE id_personagem = $1 AND natureza = 'N' FOR UPDATE", [ficha.id]
    );
    if (rows.length !== 1) return rows.length ? 'a ficha tem mais de uma magia natural' : 'a ficha não tem magia natural';
    const { rows: [depois] } = await client.query(
      `UPDATE personagem_magias AS t SET pb_investidos = pb_investidos + $3 WHERE id_personagem = $1 AND id_magia = $2
       RETURNING to_jsonb(t)::text AS linha_json`, [ficha.id, rows[0].id_magia, valor]
    );
    await registrarLog(client, { autor, tabela: 'personagem_magias', id: ficha.id, acao: 'A', antes: rows[0].linha_json, depois: depois.linha_json });
    return null;
  },
  LPACTO: async ({ client, autor, ficha }) => {
    const { rows } = await client.query(
      `UPDATE personagem_pactos AS t SET ativo = 'N' WHERE id_personagem = $1 AND ativo = 'S'
       RETURNING id, to_jsonb(t)::text AS depois, (to_jsonb(t) || '{"ativo":"S"}')::text AS antes`, [ficha.id]
    );
    for (const { id, antes, depois } of rows) await registrarLog(client, { autor, tabela: 'personagem_pactos', id, acao: 'A', antes, depois });
    return null;
  },
  XPP: () => null, // calculados a partir das conquistas, em bonusDeConquistas
  LXS: () => null,
  // TODO(regra): passa pelo multiplicador? Conta no limite da sessão?
  XP: () => 'falta definir se passa pelo multiplicador e se conta no limite da sessão'
};
const EXIGEM_VALOR = new Set(['PB', 'VTL', 'VTG', 'PBCM']);
// VTL antes de VTG: a mesma conquista pode subir o limite e dar a Vantagem.
const ORDEM = { VTL: -1 };

async function aplicarRecompensas(client, autor, ficha, campos, recompensas) {
  const resultado = [];
  for (const { tipo, valor, texto } of [...recompensas].sort((a, b) => (ORDEM[a.tipo] || 0) - (ORDEM[b.tipo] || 0))) {
    const numero = valor === null ? null : Number(valor);
    let pendente = 'o mestre aplica à mão';
    if (EXIGEM_VALOR.has(tipo) && !(Number.isSafeInteger(numero) && numero > 0)) pendente = 'o valor cadastrado não é um inteiro positivo';
    else if (Object.hasOwn(APLICAR, tipo)) pendente = await APLICAR[tipo]({ client, autor, ficha, campos, valor: numero });
    resultado.push({ tipo, valor: numero, texto, pendente });
  }
  return resultado;
}

// comRecompensas = false só registra a conquista: serve para quem já recebeu o prêmio à mão.
// Uma conquista que a ficha já tem é ignorada, então repetir a chamada não dá nada em dobro.
async function giveConquista(db, autor, idFicha, idsConquistas, { comRecompensas = true } = {}) {
  exigirMestre(autor);
  return db.transaction(async client => {
    const ficha = await travar(client, idFicha);
    const campos = { pb: ficha.pb, vantagem_atual: ficha.vantagem_atual, vantagem_max: ficha.vantagem_max };
    const entregues = [];
    for (const idConquista of idsConquistas) {
      const { rows: [conquista] } = await client.query('SELECT id, nome FROM conquistas WHERE id = $1', [idConquista]);
      if (!conquista) throw new RegraError('Essa conquista não existe mais no cadastro.');
      const { rows: [nova] } = await client.query(
        `INSERT INTO personagem_conquistas AS t (id_personagem, id_conquista) VALUES ($1, $2)
         ON CONFLICT DO NOTHING RETURNING to_jsonb(t)::text AS linha_json`, [ficha.id, idConquista]
      );
      if (!nova) continue;
      await registrarLog(client, { autor, tabela: 'personagem_conquistas', id: ficha.id, acao: 'I', depois: nova.linha_json });
      const { rows } = await client.query('SELECT tipo, valor, texto FROM conquista_recompensas WHERE id_conquista = $1 ORDER BY id', [idConquista]);
      entregues.push({ nome: conquista.nome, recompensas: comRecompensas ? await aplicarRecompensas(client, autor, ficha, campos, rows) : [] });
    }
    if (entregues.length) await gravar(client, autor, ficha, campos, { tipo: 'CONQUISTAS', comRecompensas, conquistas: entregues });
    return { nome: ficha.nome, entregues, ...campos };
  });
}

// Pendente = o que ficou para o mestre desde a última vez que ele marcou tudo como resolvido.
async function listarPendencias(db, autor, idFicha) {
  exigirMestre(autor);
  const linhas = await db.query(
    `SELECT id, depois->'entrega' AS entrega FROM log_alteracoes
     WHERE tabela = 'personagens' AND id_registro = $1 AND depois->'entrega'->>'tipo' = 'CONQUISTAS'
       AND id > COALESCE((SELECT max((depois->'entrega'->>'ate')::bigint) FROM log_alteracoes
         WHERE tabela = 'personagens' AND id_registro = $1 AND depois->'entrega'->>'tipo' = 'RESOLVIDAS'), 0)
     ORDER BY id`, [idFicha]
  );
  const pendencias = linhas.flatMap(l => l.entrega.conquistas.flatMap(c => c.recompensas.filter(r => r.pendente).map(r => ({ conquista: c.nome, ...r }))));
  return { pendencias, ate: linhas.length ? linhas.at(-1).id : null };
}

// `ate` vem da lista que o mestre viu: uma pendência criada depois dela continua aberta.
async function resolverPendencias(db, autor, idFicha, ate) {
  exigirMestre(autor);
  return db.transaction(async client => gravar(client, autor, await travar(client, idFicha), {}, { tipo: 'RESOLVIDAS', ate }));
}

module.exports = { giveXp, givePb, giveMpb, giveConquista, listarPendencias, resolverPendencias };
