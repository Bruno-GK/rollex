'use strict';
// CRUD comum dos catálogos descritos em tabelas.js. Não conhece Discord nem HTTP:
// recebe texto e devolve linhas, para o bot e a futura API usarem o mesmo código.

const { TABELAS, REFERENCIAS } = require('./tabelas');
const { converter, exibir } = require('./campos');
const { registrarLog } = require('./log');
const { RegraError } = require('./erros');
const { exigirMestre } = require('./pessoas');

const POR_PAGINA = 20;

function definicao(tabela) {
  if (!Object.hasOwn(TABELAS, tabela)) throw new RegraError('Esse cadastro não existe. Escolha um da lista.');
  return TABELAS[tabela];
}

function campoDe(tabela, campo) {
  const { campos } = definicao(tabela);
  if (!Object.hasOwn(campos, campo)) throw new RegraError('Esse campo não existe nesse cadastro. Escolha um da lista.');
  return campos[campo];
}

const camposEditaveis = tabela => {
  const { campos, chave } = definicao(tabela);
  return Object.keys(campos).filter(c => !chave.includes(c));
};

// Monta o SELECT com o nome de cada referência ao lado do id ("id_magia" e "id_magia__nome").
function montarSelect(tabela) {
  const { campos } = definicao(tabela);
  const colunas = ['t.*'];
  const joins = [];
  const nomes = {};
  for (const [campo, def] of Object.entries(campos)) {
    nomes[campo] = `t."${campo}"::text`;
    if (def.tipo === 'data') colunas.push(`to_char(t."${campo}", 'DD/MM/YYYY') AS "${campo}"`);
    if (def.tipo !== 'ref') continue;
    const alvo = REFERENCIAS[def.tabela];
    const alias = `r${joins.length}`;
    joins.push(`LEFT JOIN "${def.tabela}" ${alias} ON ${alias}."${alvo.chave}" = t."${campo}"`);
    nomes[campo] = `${alias}."${alvo.nome}"::text`;
    colunas.push(`${nomes[campo]} AS "${campo}__nome"`);
  }
  return { sql: `SELECT ${colunas.join(', ')} FROM "${tabela}" t ${joins.join(' ')}`, nomes };
}

// O valor de um campo como a pessoa lê e digita: o nome no lugar do id, a letra por extenso.
function mostrar(tabela, linha, campo) {
  const def = campoDe(tabela, campo);
  return exibir(def, def.tipo === 'ref' ? linha[`${campo}__nome`] : linha[campo]);
}

function rotular(tabela, linha) {
  return definicao(tabela).rotulo.map(c => mostrar(tabela, linha, c)).filter(v => v !== '—').join(' · ');
}

// A chave viaja pelo Discord como texto: '["12"]' ou '["3","7"]'.
const chaveDe = (tabela, linha) => JSON.stringify(definicao(tabela).chave.map(c => String(linha[c])));

function condicaoDaChave(tabela, chave, alias = '') {
  const { chave: colunas, campos } = definicao(tabela);
  let valores;
  try { valores = JSON.parse(chave); } catch { valores = null; }
  const valida = Array.isArray(valores) && valores.length === colunas.length && valores.every((v, i) => {
    if (typeof v !== 'string') return false;
    const def = campos[colunas[i]];
    const numerica = !def || def.tipo === 'inteiro' || (def.tipo === 'ref' && REFERENCIAS[def.tabela].chave === 'id');
    return !numerica || /^\d{1,18}$/.test(v);
  });
  if (!valida) throw new RegraError('Registro não encontrado. Escolha um da lista que aparece ao digitar.');
  return { where: colunas.map((c, i) => `${alias}"${c}" = $${i + 1}`).join(' AND '), valores };
}

async function listar(db, autor, tabela, { busca = '', pagina = 1, limite = POR_PAGINA } = {}) {
  exigirMestre(autor);
  const def = definicao(tabela);
  const { sql, nomes } = montarSelect(tabela);
  const textoDoRotulo = `concat_ws(' ', ${def.rotulo.map(c => nomes[c]).join(', ')})`;
  // strpos em vez de LIKE: % e _ digitados na busca são só caracteres.
  const linhas = await db.query(
    `${sql} WHERE strpos(lower(${textoDoRotulo}), lower($1)) > 0
     ORDER BY ${def.rotulo.map(c => nomes[c]).join(', ')}, ${def.chave.map(c => `t."${c}"`).join(', ')}
     LIMIT $2 OFFSET $3`,
    [busca.trim(), limite + 1, (pagina - 1) * limite] // uma linha a mais revela se há próxima página
  );
  return { linhas: linhas.slice(0, limite), temMais: linhas.length > limite };
}

async function buscar(db, autor, tabela, chave) {
  exigirMestre(autor);
  const { where, valores } = condicaoDaChave(tabela, chave, 't.');
  const [linha] = await db.query(`${montarSelect(tabela).sql} WHERE ${where}`, valores);
  if (!linha) throw new RegraError('Registro não encontrado. Ele pode ter sido apagado.');
  return linha;
}

// Aceita o id ou o nome. Nomes de magia e passiva podem se repetir no banco; nesse caso
// a pessoa precisa dizer qual, em vez de o sistema escolher por ela.
async function resolverReferencia(client, def, valor) {
  const alvo = REFERENCIAS[def.tabela];
  const filtros = Object.entries(def.filtro || {});
  const extra = filtros.map(([coluna], i) => ` AND "${coluna}" = $${i + 2}`).join('');
  const consultar = async condicao => (await client.query(
    `SELECT "${alvo.chave}"::text AS chave, "${alvo.nome}"::text AS nome FROM "${def.tabela}" WHERE ${condicao}${extra} ORDER BY 1 LIMIT 6`,
    [valor, ...filtros.map(([, v]) => v)]
  )).rows;

  let achados = await consultar(`"${alvo.chave}"::text = $1`);
  if (!achados.length) achados = await consultar(`lower("${alvo.nome}"::text) = lower($1)`);
  if (!achados.length) throw new RegraError(`"${def.rotulo}": não encontrei "${valor.slice(0, 100)}".`);
  if (achados.length > 1) {
    throw new RegraError(`"${def.rotulo}": há mais de um registro com esse nome. Digite o número: ${achados.map(a => a.chave).join(', ')}.`);
  }
  return achados[0].chave;
}

async function prepararValor(client, def, bruto) {
  const valor = converter(def, bruto);
  return def.tipo === 'ref' && valor !== null ? resolverReferencia(client, def, valor) : valor;
}

const idParaLog = linha => (linha.id === undefined ? null : linha.id);

async function criar(db, autor, tabela, textos) {
  exigirMestre(autor);
  const { campos } = definicao(tabela);
  for (const campo of Object.keys(textos)) campoDe(tabela, campo);
  const chave = await db.transaction(async client => {
    const dados = {};
    for (const [campo, def] of Object.entries(campos)) {
      const valor = await prepararValor(client, def, textos[campo]);
      if (valor !== null) dados[campo] = valor; // omitir deixa valer o padrão do banco
    }
    const nomes = Object.keys(dados);
    const { rows: [linha] } = await client.query(
      `INSERT INTO "${tabela}" AS t (${nomes.map(c => `"${c}"`).join(', ')})
       VALUES (${nomes.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *, to_jsonb(t)::text AS linha_json`,
      Object.values(dados)
    );
    await registrarLog(client, { autor, tabela, id: idParaLog(linha), acao: 'I', depois: linha.linha_json });
    return chaveDe(tabela, linha);
  });
  return buscar(db, autor, tabela, chave);
}

// Trava a linha: duas edições ao mesmo tempo entram em fila e o "antes" do log fica certo.
async function travar(client, tabela, chave) {
  const { where, valores } = condicaoDaChave(tabela, chave);
  const { rows: [linha] } = await client.query(
    `SELECT *, to_jsonb(t)::text AS linha_json FROM "${tabela}" t WHERE ${where} FOR UPDATE`, valores
  );
  if (!linha) throw new RegraError('Registro não encontrado. Ele pode ter sido apagado.');
  return { linha, where, valores };
}

async function alterar(db, autor, tabela, chave, campo, texto) {
  exigirMestre(autor);
  const def = campoDe(tabela, campo);
  if (!camposEditaveis(tabela).includes(campo)) {
    throw new RegraError(`"${def.rotulo}" identifica o registro e não muda. Apague e crie outro.`);
  }
  await db.transaction(async client => {
    const { linha: antes, where, valores } = await travar(client, tabela, chave);
    const valor = await prepararValor(client, def, texto);
    if (valor === null && def.padrao) throw new RegraError(`"${def.rotulo}" não pode ficar vazio.`);
    const { rows: [depois] } = await client.query(
      `UPDATE "${tabela}" AS t SET "${campo}" = $${valores.length + 1} WHERE ${where} RETURNING to_jsonb(t)::text AS linha_json`,
      [...valores, valor]
    );
    await registrarLog(client, {
      autor, tabela, id: idParaLog(antes), acao: 'A', antes: antes.linha_json, depois: depois.linha_json
    });
  });
  return buscar(db, autor, tabela, chave);
}

// Vários filhos têm ON DELETE CASCADE: apagar uma magia levaria junto passivas e fraquezas,
// sem log. Por isso os filhos são conferidos antes e precisam ser apagados primeiro.
function filhosDe(tabela) {
  const filhos = Object.entries(definicao(tabela).filhosSemCadastro || {})
    .map(([filha, campo]) => ({ tabela: filha, campo, titulo: filha }));
  for (const [filha, def] of Object.entries(TABELAS)) {
    for (const [campo, c] of Object.entries(def.campos)) {
      if (c.tipo === 'ref' && c.tabela === tabela) filhos.push({ tabela: filha, campo, titulo: def.titulo });
    }
  }
  return filhos;
}

async function apagar(db, autor, tabela, chave) {
  exigirMestre(autor);
  const def = definicao(tabela);
  await db.transaction(async client => {
    const { linha, where, valores } = await travar(client, tabela, chave);
    if (def.chave.length === 1) {
      const emUso = [];
      for (const filho of filhosDe(tabela)) {
        const { rows: [{ total }] } = await client.query(
          `SELECT count(*)::int AS total FROM "${filho.tabela}" WHERE "${filho.campo}" = $1`, [linha[def.chave[0]]]
        );
        if (total) emUso.push(`${filho.titulo} (${total})`);
      }
      if (emUso.length) throw new RegraError(`Não apaguei: o registro ainda é usado em ${emUso.join(', ')}.`);
    }
    await client.query(`DELETE FROM "${tabela}" WHERE ${where}`, valores);
    await registrarLog(client, { autor, tabela, id: idParaLog(linha), acao: 'E', antes: linha.linha_json });
  });
}

module.exports = {
  listar, buscar, criar, alterar, apagar, mostrar, rotular, chaveDe, camposEditaveis, campoDe, definicao, filhosDe
};
