'use strict';
// Regras puras do NBM: sem banco e sem Discord, para dar para testar cada conta sozinha.

const { RegraError } = require('./erros');

// Único lugar com o custo do nível. O CHECK de personagens.xp no banco usa o mesmo fator:
// mudar aqui exige mudar lá.
const XP_POR_NIVEL = 1000;
const XP_MAX_SESSAO = 10000;
const MPB_POR_PB = 10;

const custoDoNivel = nivel => nivel * XP_POR_NIVEL;

// PB ganho ao alcançar o nível.
const pbDoNivel = nivel => 3 + Math.floor(nivel / 10) + (nivel % 10 === 0 ? 1 : 0);

// O multiplicador é uma soma: 1 + rank + XPP das conquistas + streak. Fica em décimos de
// milésimo inteiros porque 1 + 1.25 + 0.05 em ponto flutuante pode dar 2.2999999.
const ESCALA = 10000;
function multiplicadorXp({ rank = 0, xpp = 0, streak = false }) {
  return ESCALA + Math.round(Number(rank) * ESCALA) + Math.round(Number(xpp) * ESCALA / 100) + (streak ? ESCALA / 2 : 0);
}

// A fração é descartada, como nas outras divisões do sistema.
const xpFinal = (valor, multiplicador) => Math.floor(valor * multiplicador / ESCALA);

function somarXp({ nivel, xp }, ganho, pbExtraPorNivel = 0) {
  let pb = 0;
  xp += ganho;
  while (xp >= custoDoNivel(nivel)) {
    xp -= custoDoNivel(nivel);
    nivel += 1;
    pb += pbDoNivel(nivel) + pbExtraPorNivel;
  }
  return { nivel, xp, pb };
}

// MPB negativo desfaz uma entrega errada: a troca de 10 por 1 vale nos dois sentidos.
function somarMpb({ pb, mpb }, valor) {
  const total = mpb + valor;
  const convertidos = Math.floor(total / MPB_POR_PB);
  return { pb: pb + convertidos, mpb: total - convertidos * MPB_POR_PB };
}

const MAX_ENTREGA = 1000000; // segura erro de digitação bem antes do limite do INTEGER
function validarQuantidade(valor, { negativo = false } = {}) {
  if (!Number.isSafeInteger(valor) || valor === 0 || Math.abs(valor) > MAX_ENTREGA) {
    throw new RegraError('A quantidade deve ser um número inteiro diferente de zero, de até 1.000.000.');
  }
  if (valor < 0 && !negativo) throw new RegraError('A quantidade deve ser maior que zero.');
}

module.exports = {
  XP_POR_NIVEL, XP_MAX_SESSAO, ESCALA, custoDoNivel, pbDoNivel, multiplicadorXp, xpFinal, somarXp, somarMpb, validarQuantidade
};
