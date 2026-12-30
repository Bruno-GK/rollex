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

const botoes = (...lista) => new ActionRowBuilder().addComponents(
  lista.map(([customId, texto, estilo = ButtonStyle.Secondary]) => new ButtonBuilder().setCustomId(customId).setLabel(texto).setStyle(estilo))
);
const botao = (...definicao) => botoes(definicao);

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

const comSinal = n => (n > 0 ? `+${n}` : String(n));

function textoDoXp(r) {
  const linhas = [
    `**${r.nome}** recebeu **${r.final} XP** (${r.valor} × ${String(r.multiplicador).replace('.', ',')}).`,
    `**Nível:** ${r.nivel === r.nivelAntes ? r.nivel : `${r.nivelAntes} → ${r.nivel}`} · **XP:** ${r.xp}/${r.custo} · **PB:** ${r.pb}${r.pbGanho ? ` (+${r.pbGanho} pelos níveis)` : ''}`,
    `**Sessão ${r.sessao}:** ${r.recebido} de ${r.limite} XP.`
  ];
  if (r.ranks.length) linhas.push(`Alcançou o nível mínimo do rank ${r.ranks.join(' e do ')}. A promoção é decisão do mestre.`);
  return linhas.join('\n');
}

const textoDoPb = r => `**${r.nome}**: ${comSinal(r.valor)} PB. **PB:** ${r.pb}${r.pb < 0 ? ' (dívida)' : ''} · **MPB:** ${r.mpb}`;
const textoDoMpb = r => `**${r.nome}**: ${comSinal(r.valor)} MPB. **MPB:** ${r.mpb} · **PB:** ${r.pb}${r.pb === r.pbAntes ? '' : ` (${comSinal(r.pb - r.pbAntes)} pela troca)`}`;

function textoDosCargos({ fichas, semCargo }) {
  const linhas = ['## Conquistas nos cargos'];
  for (const f of fichas) {
    const quem = `**${f.nome}** (${f.dono})`;
    if (f.fora) linhas.push(`${quem}: a pessoa não está no servidor.`);
    else linhas.push(`${quem}: ${f.novas.length ? f.novas.map(c => c.nome).join(', ') : 'nada novo'}.`);
    if (f.deOutraFicha.length) linhas.push(`- Fora da entrega, porque já estão em outra ficha dessa pessoa: ${f.deOutraFicha.map(c => c.nome).join(', ')}.`);
  }
  if (!fichas.length) linhas.push('Nenhuma ficha ativa de jogador.');
  if (semCargo.length) linhas.push(`\nSem cargo de mesmo nome no servidor (${semCargo.length}): ${semCargo.join(', ')}.`);
  return linhas.join('\n');
}

function textoDaRecompensa({ tipo, valor, texto, pendente }) {
  const nome = [tipo, valor, texto && `(${texto})`].filter(v => v !== null && v !== '').join(' ');
  return pendente ? `${nome}: ${pendente}` : nome;
}

function textoDaEntrega(r) {
  if (!r.entregues.length) return `**${r.nome}**: já tinha todas.`;
  const linhas = [`**${r.nome}** · **PB:** ${r.pb} · **Vantagem:** ${r.vantagem_atual}/${r.vantagem_max}`];
  for (const { nome, recompensas } of r.entregues) {
    const feitas = recompensas.filter(x => !x.pendente);
    const pendentes = recompensas.filter(x => x.pendente);
    linhas.push(`- ${nome}${feitas.length ? `: ${feitas.map(textoDaRecompensa).join(', ')}` : ''}`);
    for (const p of pendentes) linhas.push(`  - ⏳ Pendente: ${textoDaRecompensa(p)}`);
  }
  return linhas.join('\n');
}

function textoDasPendencias(nome, pendencias) {
  if (!pendencias.length) return `**${nome}** não tem recompensa pendente.`;
  return [`## Pendências de ${nome}`, ...pendencias.map(p => `- ${p.conquista}: ${textoDaRecompensa(p)}`)].join('\n');
}

module.exports = {
  textoDoXp, textoDoPb, textoDoMpb, textoDosCargos, textoDaEntrega, textoDasPendencias, botoes,
  MAX_FORMULARIO, cortar, formulario, botao, textoDaPessoa, textoDaFicha, textoDoRegistro
};
