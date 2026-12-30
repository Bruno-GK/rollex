'use strict';
// Textos e formulários que os comandos do NBM mostram no Discord.

const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { exibir, descreverOpcoes } = require('../../services/campos');
const cadastro = require('../../services/cadastro');
const { CAMPOS_PESSOA } = require('../../services/pessoas');
const { TIPOS, CAMPOS_LIVRES, CAMPOS_SITUACAO } = require('../../services/fichas');
const { RegraError } = require('../../services/erros');

const MAX_FORMULARIO = 5;    // limites do Discord
const MAX_TEXTO = 4000;
const cortar = (texto, max) => (texto.length > max ? `${texto.slice(0, max - 1)}…` : texto);

function dica(def) {
  if (def.tipo === 'opcao') return descreverOpcoes(def);
  if (def.tipo === 'ref') return 'Nome exato ou número do registro';
  if (def.tipo === 'data') return 'dd/mm/aaaa';
  return def.padrao ? 'Em branco usa o valor padrão' : '';
}

function formulario(customId, titulo, campos, valores = {}) {
  const modal = new ModalBuilder().setCustomId(customId).setTitle(cortar(titulo, 45));
  for (const [id, def] of campos) {
    const max = Math.min(def.max || MAX_TEXTO, MAX_TEXTO);
    const entrada = new TextInputBuilder().setCustomId(id).setLabel(cortar(def.rotulo, 45))
      .setStyle(def.tipo === 'longo' ? TextInputStyle.Paragraph : TextInputStyle.Short)
      .setRequired(Boolean(def.obrigatorio)).setMaxLength(max);
    if (dica(def)) entrada.setPlaceholder(cortar(dica(def), 100));
    const atual = valores[id];
    if (atual) {
      // Abrir o formulário com o texto cortado faria a pessoa salvar por cima e perder o resto.
      if (atual.length > max) throw new RegraError(`Esse texto tem mais de ${max} caracteres e não cabe no formulário do Discord.`);
      entrada.setValue(atual);
    }
    modal.addComponents(new ActionRowBuilder().addComponents(entrada));
  }
  return modal;
}

const botao = (customId, texto, estilo = ButtonStyle.Secondary) =>
  new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(customId).setLabel(texto).setStyle(estilo));

function textoDaPessoa(p) {
  const linhas = Object.entries(CAMPOS_PESSOA).map(([campo, def]) => `**${def.rotulo}:** ${exibir(def, p[campo])}`);
  return [`## ${p.nome}`, ...linhas].join('\n');
}

function textoDaFicha(f) {
  const linhas = [
    `## ${f.nome}`,
    [TIPOS[f.tipo], f.raca, f.dono && `de ${f.dono}`].filter(Boolean).join(' · '),
    `**Status:** ${exibir(CAMPOS_SITUACAO.status, f.status)} · **Visibilidade:** ${exibir(CAMPOS_SITUACAO.visibilidade, f.visibilidade)}`,
    `**Nível:** ${f.nivel} · **XP:** ${f.xp} · **PB:** ${f.pb} · **MPB:** ${f.mpb} · **Karma:** ${f.karma}`
  ];
  if (f.rank !== undefined) linhas.push(`**Rank:** ${f.rank || '—'}`);
  linhas.push(
    `**PV:** ${f.pv_atual} · **PS:** ${f.ps_atual} · **PD:** ${f.pd_atual} · **Mana:** ${f.mana_atual}`,
    `**Corpo:** ${f.corpo} · **Agilidade:** ${f.agilidade} · **Mente:** ${f.mente} · **Carisma:** ${f.carisma} · **Alma:** ${f.alma} · **Sorte:** ${f.sorte} · **Morte:** ${f.morte}`,
    `**Crítico:** ${f.crit} · **Vantagem:** ${f.vantagem_atual}/${f.vantagem_max}`
  );
  for (const [campo, def] of Object.entries(CAMPOS_LIVRES)) {
    if (campo !== 'nome' && f[campo] !== null) linhas.push(`**${def.rotulo.replace(/ \(.*/, '')}:** ${exibir(def, f[campo])}`);
  }
  return linhas.join('\n');
}

function textoDoRegistro(tabela, linha) {
  const { titulo, campos } = cadastro.definicao(tabela);
  const numero = linha.id === undefined ? '' : ` (nº ${linha.id})`;
  return [
    `## ${titulo}: ${cadastro.rotular(tabela, linha)}${numero}`,
    ...Object.entries(campos).map(([campo, def]) => `**${def.rotulo}:** ${cadastro.mostrar(tabela, linha, campo)}`)
  ].join('\n');
}

module.exports = { MAX_FORMULARIO, cortar, formulario, botao, textoDaPessoa, textoDaFicha, textoDoRegistro };
