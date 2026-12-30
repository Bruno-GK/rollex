'use strict';
// Liga os cadastros do NBM ao bot. Sem DATABASE_URL e NBM_GUILD_ID no .env, nada disto
// é carregado e o Rollex continua sendo só o bot de dados.

const { Events } = require('discord.js');

function ligarNbm(client, env = process.env) {
  const faltando = ['DATABASE_URL', 'NBM_GUILD_ID'].filter(nome => !env[nome]);
  if (faltando.length) {
    console.log(`Cadastros do NBM desligados: falta ${faltando.join(' e ')} no .env.`);
    return false;
  }
  const guildId = env.NBM_GUILD_ID;
  const { getDb } = require('../../db');
  const comandos = require('./comandos');
  const { criarTratador } = require('./interacoes');

  client.on(Events.InteractionCreate, criarTratador({ db: getDb(), guildId }));
  client.once(Events.ClientReady, async () => {
    try {
      // Registrar no servidor vale na hora; o registro global demora e apareceria em outros.
      await client.application.commands.set(comandos, guildId);
      console.log('Cadastros do NBM ligados: /pessoa, /ficha, /cadastro e /entregar.');
    } catch (error) {
      console.error('Não consegui registrar os comandos do NBM. Confira o NBM_GUILD_ID e se o bot foi convidado com o escopo applications.commands:', error.message);
    }
  });
  return true;
}

module.exports = { ligarNbm };
