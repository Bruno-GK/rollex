'use strict';
// Descobre, pelos cargos do Discord, quais conquistas cada ficha ativa ainda não tem.
// Aqui nada é gravado: quem entrega é recompensas.giveConquista, depois que o mestre confirma.

const { exigirMestre } = require('./pessoas');

// "🏆 Um Não-Lugar" e "um nao lugar" são o mesmo nome: cargo costuma ter enfeite.
const chaveDoNome = nome => nome.normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

// buscarCargos(discordId) devolve os nomes dos cargos da pessoa, ou null se ela não está no servidor.
async function lerDosCargos(db, autor, { idFicha = null, cargosDoServidor, buscarCargos }) {
  exigirMestre(autor);
  const conquistas = await db.query('SELECT id, nome FROM conquistas ORDER BY id');
  const fichas = await db.query(
    `SELECT p.id, p.nome, p.id_usuario, u.nome AS dono, u.discord_id FROM personagens p JOIN usuarios u ON u.id = p.id_usuario
     WHERE p.tipo = 'P' AND p.status IN ('A', 'N') AND u.ativo = 'S' AND ($1::bigint IS NULL OR p.id = $1) ORDER BY p.nome`, [idFicha]
  );
  const registradas = await db.query(
    `SELECT pc.id_personagem, pc.id_conquista, p.id_usuario FROM personagem_conquistas pc JOIN personagens p ON p.id = pc.id_personagem
     WHERE p.id_usuario = ANY($1::bigint[])`, [fichas.map(f => f.id_usuario)]
  );
  const resultado = [];
  for (const ficha of fichas) {
    const cargos = await buscarCargos(ficha.discord_id);
    if (!cargos) { resultado.push({ ...ficha, fora: true, novas: [], deOutraFicha: [] }); continue; }
    const chaves = new Set(cargos.map(chaveDoNome));
    const doDono = registradas.filter(r => r.id_usuario === ficha.id_usuario);
    const naFicha = new Set(doDono.filter(r => r.id_personagem === ficha.id).map(r => r.id_conquista));
    const naOutra = new Set(doDono.filter(r => r.id_personagem !== ficha.id).map(r => r.id_conquista));
    const faltando = conquistas.filter(c => chaves.has(chaveDoNome(c.nome)) && !naFicha.has(c.id));
    // O cargo é da pessoa, e a conquista é da ficha: um cargo já usado por uma ficha antiga
    // não prova nada sobre a nova.
    resultado.push({ ...ficha, fora: false, novas: faltando.filter(c => !naOutra.has(c.id)), deOutraFicha: faltando.filter(c => naOutra.has(c.id)) });
  }
  const doServidor = new Set(cargosDoServidor.map(chaveDoNome));
  return { fichas: resultado, semCargo: conquistas.filter(c => !doServidor.has(chaveDoNome(c.nome))).map(c => c.nome) };
}

module.exports = { chaveDoNome, lerDosCargos };
