'use strict';
// Descrição dos comandos de barra do NBM, como o Discord os recebe.

const { SlashCommandBuilder, InteractionContextType } = require('discord.js');
const { CAMPOS_PESSOA } = require('../../services/pessoas');
const { TIPOS, CAMPOS_LIVRES, CAMPOS_SITUACAO } = require('../../services/fichas');

const escolhas = opcoes => Object.entries(opcoes).map(([value, name]) => ({ name, value }));
const comando = (nome, descricao) => new SlashCommandBuilder()
  .setName(nome).setDescription(descricao).setContexts(InteractionContextType.Guild);

const pessoa = comando('pessoa', 'Cadastro de pessoas da mesa')
  .addSubcommand(s => s.setName('ver').setDescription('Mostra o seu cadastro (e cria, se for a primeira vez)')
    .addUserOption(o => o.setName('pessoa').setDescription('De quem ver o cadastro (só mestre)')))
  .addSubcommand(s => s.setName('cadastrar').setDescription('Cadastra outra pessoa do servidor (só mestre)')
    .addUserOption(o => o.setName('pessoa').setDescription('Quem cadastrar').setRequired(true)))
  .addSubcommand(s => s.setName('editar').setDescription('Muda cargo, fase, limite de fichas ou situação (só mestre)')
    .addUserOption(o => o.setName('pessoa').setDescription('Quem editar').setRequired(true))
    .addStringOption(o => o.setName('cargo').setDescription('Mestre ou administrador do servidor').addChoices(...escolhas(CAMPOS_PESSOA.cargo.opcoes)))
    .addStringOption(o => o.setName('fase').setDescription('Fase na mesa').addChoices(...escolhas(CAMPOS_PESSOA.fase.opcoes)))
    .addIntegerOption(o => o.setName('fichas_max').setDescription('Quantas fichas pode ter no total').setMinValue(1).setMaxValue(100))
    .addStringOption(o => o.setName('ativo').setDescription('Desative em vez de apagar').addChoices(...escolhas(CAMPOS_PESSOA.ativo.opcoes))));

const opcaoFicha = descricao => o => o.setName('ficha').setDescription(descricao).setAutocomplete(true);

const ficha = comando('ficha', 'Fichas de personagem')
  .addSubcommand(s => s.setName('criar').setDescription('Cria a sua ficha, no nível 1 e com 10 PB')
    .addStringOption(o => o.setName('nome').setDescription('Nome do personagem').setRequired(true).setMaxLength(100))
    .addStringOption(o => o.setName('raca').setDescription('Raça').setAutocomplete(true))
    .addStringOption(o => o.setName('tipo').setDescription('Outro tipo de ficha (só mestre)').addChoices(...escolhas(TIPOS)))
    .addUserOption(o => o.setName('dono').setDescription('Para quem é a ficha (só mestre)')))
  .addSubcommand(s => s.setName('ver').setDescription('Mostra uma ficha')
    .addStringOption(opcaoFicha('Qual ficha (vazio = a sua ativa)')))
  .addSubcommand(s => s.setName('editar').setDescription('Edita um campo livre da ficha')
    .addStringOption(o => o.setName('campo').setDescription('O que mudar').setRequired(true)
      .addChoices(...Object.entries(CAMPOS_LIVRES).map(([value, c]) => ({ name: c.rotulo, value }))))
    .addStringOption(opcaoFicha('Qual ficha (vazio = a sua ativa)')))
  .addSubcommand(s => s.setName('situacao').setDescription('Muda status ou visibilidade (só mestre); ficha não é apagada')
    .addStringOption(o => opcaoFicha('Qual ficha')(o).setRequired(true))
    .addStringOption(o => o.setName('status').setDescription('Novo status').addChoices(...escolhas(CAMPOS_SITUACAO.status.opcoes)))
    .addStringOption(o => o.setName('visibilidade').setDescription('Quem vê a ficha').addChoices(...escolhas(CAMPOS_SITUACAO.visibilidade.opcoes))));

const tabela = o => o.setName('tabela').setDescription('Qual cadastro, ex.: Magias').setRequired(true).setAutocomplete(true);
const registro = o => o.setName('registro').setDescription('Qual registro').setRequired(true).setAutocomplete(true);

const cadastro = comando('cadastro', 'Catálogos do NBM: magias, raças, itens... (só mestre)')
  .addSubcommand(s => s.setName('listar').setDescription('Lista os registros')
    .addStringOption(tabela)
    .addStringOption(o => o.setName('busca').setDescription('Parte do nome'))
    .addIntegerOption(o => o.setName('pagina').setDescription('Página').setMinValue(1).setMaxValue(10000)))
  .addSubcommand(s => s.setName('ver').setDescription('Mostra um registro completo').addStringOption(tabela).addStringOption(registro))
  .addSubcommand(s => s.setName('criar').setDescription('Abre um formulário para criar um registro').addStringOption(tabela))
  .addSubcommand(s => s.setName('editar').setDescription('Muda um campo de um registro').addStringOption(tabela).addStringOption(registro)
    .addStringOption(o => o.setName('campo').setDescription('O que mudar').setRequired(true).setAutocomplete(true)))
  .addSubcommand(s => s.setName('apagar').setDescription('Apaga um registro, depois de confirmar').addStringOption(tabela).addStringOption(registro));

const quantidade = (descricao, minimo) => o => o.setName('valor').setDescription(descricao).setRequired(true).setMinValue(minimo).setMaxValue(1000000);
const motivo = o => o.setName('motivo').setDescription('Por que está entregando (fica no histórico)').setMaxLength(200);
const fichaObrigatoria = o => opcaoFicha('Para qual ficha')(o).setRequired(true);

const entregar = comando('entregar', 'Entrega XP, PB, MPB e conquistas (só mestre)')
  .addSubcommand(s => s.setName('xp').setDescription('Dá XP; o multiplicador, os níveis e o PB dos níveis entram sozinhos')
    .addStringOption(fichaObrigatoria)
    .addIntegerOption(quantidade('XP antes do multiplicador', 1))
    .addIntegerOption(o => o.setName('sessao').setDescription('Número da sessão, para o limite de XP').setRequired(true).setMinValue(1).setMaxValue(100000))
    .addBooleanOption(o => o.setName('streak').setDescription('Está em streak? Soma 0,5 ao multiplicador'))
    .addStringOption(motivo))
  .addSubcommand(s => s.setName('pb').setDescription('Dá PB; valor negativo tira e pode deixar dívida')
    .addStringOption(fichaObrigatoria).addIntegerOption(quantidade('Quantos PB', -1000000)).addStringOption(motivo))
  .addSubcommand(s => s.setName('mpb').setDescription('Dá MPB; cada 10 viram 1 PB')
    .addStringOption(fichaObrigatoria).addIntegerOption(quantidade('Quantos MPB (negativo desfaz uma entrega)', -1000000)).addStringOption(motivo))
  .addSubcommand(s => s.setName('conquistas').setDescription('Lê os cargos do Discord e mostra as conquistas que faltam nas fichas')
    .addStringOption(opcaoFicha('Só uma ficha (vazio = todas as ativas)')))
  .addSubcommand(s => s.setName('pendencias').setDescription('Recompensas de conquista que o mestre precisa aplicar à mão')
    .addStringOption(fichaObrigatoria));

module.exports = [pessoa, ficha, cadastro, entregar].map(c => c.toJSON());
