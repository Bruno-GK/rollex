'use strict';
const { Client, GatewayIntentBits, Partials, Events } = require('discord.js');
const { loadEnv } = require('./env');
const { processMessage } = require('./handle');
const { splitMessage } = require('./split-message');
const { ligarNbm } = require('./nbm');

loadEnv();

const PREFIX_ROLE = 'rollex:prefix:'; // cargo do bot, ex.: "rollex:prefix:!r" -> só responde a "!r 2d6"

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent // ligue também no Developer Portal > Bot > Message Content Intent
  ],
  partials: [Partials.Channel] // necessário para receber DMs
});

async function getGuildPrefix(guild) {
  if (!guild) return null;
  let me = guild.members.me;
  if (!me) { try { me = await guild.members.fetchMe(); } catch { return null; } }
  const role = me.roles.cache.find(r => r.name.toLowerCase().startsWith(PREFIX_ROLE));
  const prefix = role ? role.name.slice(PREFIX_ROLE.length) : '';
  return prefix || null;
}

client.on(Events.MessageCreate, async (message) => {
  try {
    if (message.author.bot) return;
    const response = processMessage({
      content: message.content,
      botId: client.user.id,
      prefix: await getGuildPrefix(message.guild)
    });
    if (!response) return;
    const [reply, ...continuations] = splitMessage(response);
    await message.reply({ content: reply, allowedMentions: { repliedUser: true } });
    for (const content of continuations) {
      await message.channel.send({ content, allowedMentions: { parse: [] } });
    }
  } catch (err) {
    console.error('Erro ao tratar mensagem:', err);
  }
});

ligarNbm(client);

client.on(Events.Error, (err) => console.error('Erro do cliente:', err));
client.once(Events.ClientReady, () => console.log(`Rollex online como ${client.user.tag}`));
process.on('unhandledRejection', (err) => console.error('Promise rejeitada:', err));

const token = process.env.ROLLEX_TOKEN || process.env.DISCORD_TOKEN;
if (!token) {
  console.error('Token não encontrado. Defina ROLLEX_TOKEN (variável de ambiente ou arquivo .env).');
  process.exit(1);
}
client.login(token).catch((err) => {
  console.error('Falha ao conectar no Discord (token inválido ou sem internet?):', err.message);
  process.exit(1);
});
