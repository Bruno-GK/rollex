'use strict';
// Trata os comandos de barra do NBM. Aqui só há conversa com o Discord: ler opções, abrir
// formulário e responder. Permissão e regra ficam em services/, que a futura API também usa.
//
// As respostas são só para quem usou o comando, porque catálogo e ficha têm dado oculto.

const { MessageFlags, PermissionFlagsBits, ButtonStyle } = require('discord.js');
const { splitMessage } = require('../split-message');
const { TABELAS } = require('../../services/tabelas');
const { normalizar } = require('../../services/campos');
const { RegraError, mensagemDeErro } = require('../../services/erros');
const cadastro = require('../../services/cadastro');
const pessoas = require('../../services/pessoas');
const fichas = require('../../services/fichas');
const recompensas = require('../../services/recompensas');
const { lerDosCargos } = require('../../services/conquistas');
const telas = require('./telas');

const VALIDADE_MS = 30 * 60 * 1000;
const HISTORIA = ['idade', 'origem', 'personalidade', 'defeito', 'medo'];
const PREFIXO = 'nbm:';
const MEMBRO_DESCONHECIDO = 10007; // código do Discord para quem não está no servidor

function criarTratador({ db, guildId, agora = Date.now }) {
  // O customId do Discord tem só 100 caracteres, então o que o formulário ou o botão vai
  // fazer fica guardado aqui e o customId leva apenas o número desta anotação.
  const pendentes = new Map();

  // `sufixo` separa dois botões da mesma mensagem.
  function anotar(interaction, dados, sufixo = '') {
    for (const [token, p] of pendentes) if (p.expira < agora()) pendentes.delete(token);
    const token = interaction.id + sufixo;
    pendentes.set(token, { ...dados, dono: interaction.user.id, expira: agora() + VALIDADE_MS });
    return PREFIXO + token;
  }

  function retirar(interaction) {
    const token = interaction.customId.slice(PREFIXO.length);
    const p = pendentes.get(token);
    if (!p || p.expira < agora() || p.dono !== interaction.user.id) {
      throw new RegraError('Esse formulário ou botão expirou. Use o comando de novo.');
    }
    pendentes.delete(token);
    return p;
  }

  const dadosDoDiscord = user => ({ discord_id: user.id, nome: user.globalName || user.username, avatar_hash: user.avatar || null });

  async function autorDe(interaction) {
    const { pessoa, nova } = await pessoas.registrar(db, dadosDoDiscord(interaction.user));
    if (pessoa.ativo !== 'S') throw new RegraError('Seu cadastro está inativo. Fale com o mestre.');
    return { ...pessoa, nova };
  }

  async function outraPessoa(user, autor) {
    if (user.bot) throw new RegraError('Bots não têm cadastro.');
    return (await pessoas.registrar(db, dadosDoDiscord(user), autor)).pessoa;
  }

  async function responder(interaction, conteudo, { components } = {}) {
    const partes = splitMessage(conteudo);
    for (const [i, content] of partes.entries()) {
      const mensagem = { content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } };
      if (components && i === partes.length - 1) mensagem.components = components;
      if (i > 0) await interaction.followUp(mensagem);
      else if (interaction.deferred) await interaction.editReply({ ...mensagem, flags: undefined });
      else await interaction.reply(mensagem);
    }
  }

  const adiar = interaction => interaction.deferReply({ flags: MessageFlags.Ephemeral });

  // ---------- /pessoa ----------
  async function tratarPessoa(interaction, sub) {
    await adiar(interaction);
    const autor = await autorDe(interaction);
    const alvo = interaction.options.getUser('pessoa');
    const adminDiscord = interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) || false;

    if (sub === 'ver' && (!alvo || alvo.id === interaction.user.id)) {
      const aviso = autor.nova ? 'Cadastro criado com os dados do seu Discord.\n' : '';
      return responder(interaction, aviso + telas.textoDaPessoa(autor));
    }
    // Só administrador ou mestre passa daqui: senão qualquer um cadastraria os outros.
    if (!(sub === 'editar' && adminDiscord)) pessoas.exigirMestre(autor);
    if (sub === 'ver') {
      const pessoa = await pessoas.buscarPorDiscord(db, alvo.id);
      if (!pessoa) throw new RegraError('Essa pessoa ainda não tem cadastro. Use `/pessoa cadastrar`.');
      return responder(interaction, telas.textoDaPessoa(pessoa));
    }
    const pessoa = await outraPessoa(alvo, autor);
    if (sub === 'cadastrar') return responder(interaction, telas.textoDaPessoa(pessoa));

    const textos = {};
    for (const campo of Object.keys(pessoas.CAMPOS_PESSOA)) {
      const valor = interaction.options.get(campo)?.value;
      if (valor !== undefined) textos[campo] = valor;
    }
    return responder(interaction, telas.textoDaPessoa(await pessoas.editar(db, autor, pessoa.id, textos, { adminDiscord })));
  }

  // ---------- /ficha ----------
  // Quem escolhe na lista manda o id; quem digita e não escolhe manda o nome.
  async function acharFicha(autor, valor) {
    if (!valor) return fichas.buscarAtiva(db, autor);
    if (/^\d+$/.test(valor)) return fichas.buscar(db, autor, valor);
    const iguais = (await fichas.listar(db, autor, { busca: valor, limite: 100 })).filter(f => normalizar(f.nome) === normalizar(valor));
    if (iguais.length !== 1) throw new RegraError('Ficha não encontrada. Escolha uma da lista que aparece ao digitar.');
    return iguais[0];
  }

  async function tratarFicha(interaction, sub) {
    const { options } = interaction;
    if (sub === 'editar') {
      const autor = await autorDe(interaction);
      const ficha = await acharFicha(autor, options.getString('ficha'));
      if (!fichas.podeEditar(autor, ficha)) throw new RegraError('Só o dono ou um mestre edita essa ficha.');
      const campo = options.getString('campo');
      const def = fichas.CAMPOS_LIVRES[campo];
      const valores = { [campo]: ficha[campo] === null ? '' : String(ficha[campo]) };
      const modal = telas.formulario(PREFIXO + interaction.id, ficha.nome, [[campo, def]], valores);
      anotar(interaction, { acao: 'ficha', id: ficha.id, campos: [campo] });
      return interaction.showModal(modal);
    }

    await adiar(interaction);
    const autor = await autorDe(interaction);
    if (sub === 'ver') return responder(interaction, telas.textoDaFicha(await acharFicha(autor, options.getString('ficha'))));
    if (sub === 'situacao') {
      pessoas.exigirMestre(autor);
      const ficha = await acharFicha(autor, options.getString('ficha'));
      const textos = {};
      for (const campo of Object.keys(fichas.CAMPOS_SITUACAO)) {
        const valor = options.getString(campo);
        if (valor) textos[campo] = valor;
      }
      return responder(interaction, telas.textoDaFicha(await fichas.mudarSituacao(db, autor, ficha.id, textos)));
    }
    const donoDiscord = options.getUser('dono');
    if (donoDiscord && donoDiscord.id !== interaction.user.id) pessoas.exigirMestre(autor);
    const ficha = await fichas.criar(db, autor, {
      nome: options.getString('nome'),
      raca: options.getString('raca'),
      tipo: options.getString('tipo') || 'P',
      dono: donoDiscord ? await outraPessoa(donoDiscord, autor) : null
    });
    const customId = anotar(interaction, { acao: 'abrirHistoria', id: ficha.id });
    return responder(interaction, `Ficha criada.\n${telas.textoDaFicha(ficha)}`, { components: [telas.botao(customId, 'Preencher história')] });
  }

  // ---------- /cadastro ----------
  function acharTabela(valor) {
    if (Object.hasOwn(TABELAS, valor)) return valor;
    const achada = Object.keys(TABELAS).find(t => normalizar(TABELAS[t].titulo) === normalizar(valor));
    if (!achada) throw new RegraError('Esse cadastro não existe. Escolha um da lista que aparece ao digitar.');
    return achada;
  }

  async function acharRegistro(autor, tabela, valor) {
    if (valor.startsWith('[')) return cadastro.buscar(db, autor, tabela, valor);
    const { linhas } = await cadastro.listar(db, autor, tabela, { busca: valor, limite: 100 });
    const iguais = linhas.filter(l => normalizar(cadastro.rotular(tabela, l)) === normalizar(valor));
    if (iguais.length !== 1) throw new RegraError('Registro não encontrado. Escolha um da lista que aparece ao digitar.');
    return iguais[0];
  }

  async function tratarCadastro(interaction, sub) {
    const { options } = interaction;
    const abreFormulario = sub === 'criar' || sub === 'editar';
    if (!abreFormulario) await adiar(interaction); // depois de adiar, o Discord não deixa abrir formulário
    const autor = await autorDe(interaction);
    pessoas.exigirMestre(autor);
    const tabela = acharTabela(options.getString('tabela'));
    const { titulo, campos } = cadastro.definicao(tabela);

    if (sub === 'criar') {
      const primeiros = Object.entries(campos).slice(0, telas.MAX_FORMULARIO);
      const customId = anotar(interaction, { acao: 'criar', tabela, campos: primeiros.map(([c]) => c) });
      return interaction.showModal(telas.formulario(customId, titulo, primeiros));
    }
    if (sub === 'listar') {
      const pagina = options.getInteger('pagina') || 1;
      const { linhas, temMais } = await cadastro.listar(db, autor, tabela, { busca: options.getString('busca') || '', pagina });
      if (!linhas.length) return responder(interaction, `${titulo}: nenhum registro encontrado.`);
      const itens = linhas.map(l => `- ${cadastro.rotular(tabela, l)}${l.id === undefined ? '' : ` (nº ${l.id})`}`);
      const rodape = temMais ? `\nHá mais registros: use \`pagina:${pagina + 1}\`.` : '';
      return responder(interaction, `## ${titulo}, página ${pagina}\n${itens.join('\n')}${rodape}`);
    }

    const linha = await acharRegistro(autor, tabela, options.getString('registro'));
    if (sub === 'ver') return responder(interaction, telas.textoDoRegistro(tabela, linha));
    const chave = cadastro.chaveDe(tabela, linha);
    if (sub === 'apagar') {
      const customId = anotar(interaction, { acao: 'apagar', tabela, chave });
      return responder(interaction, `Apagar este registro? Isso não pode ser desfeito pelo bot.\n${telas.textoDoRegistro(tabela, linha)}`,
        { components: [telas.botao(customId, 'Apagar', ButtonStyle.Danger)] });
    }
    const digitado = options.getString('campo');
    const campo = cadastro.camposEditaveis(tabela).find(c => c === digitado || normalizar(campos[c].rotulo) === normalizar(digitado));
    if (!campo) throw new RegraError('Esse campo não pode ser editado. Escolha um da lista que aparece ao digitar.');
    // Referência entra pelo id, que não é ambíguo quando há nomes repetidos.
    const def = campos[campo];
    const mostrado = def.tipo === 'ref' ? linha[campo] : cadastro.mostrar(tabela, linha, campo);
    const vazio = linha[campo] === null;
    const modal = telas.formulario(PREFIXO + interaction.id, cadastro.rotular(tabela, linha) || titulo, [[campo, def]], { [campo]: vazio ? '' : String(mostrado) });
    anotar(interaction, { acao: 'editar', tabela, chave, campos: [campo] });
    return interaction.showModal(modal);
  }

  // ---------- /entregar ----------
  // Ler um membro por vez, direto do Discord, dispensa a Server Members Intent. Pedir essa
  // permissão sem ela estar ligada no portal derrubaria o login do bot, e com ele as rolagens.
  async function cargosDe(guild, discordId) {
    try {
      const membro = await guild.members.fetch({ user: discordId, force: true });
      return membro.roles.cache.map(cargo => cargo.name);
    } catch (error) {
      if (error.code === MEMBRO_DESCONHECIDO) return null;
      throw error;
    }
  }

  async function tratarEntregar(interaction, sub) {
    await adiar(interaction);
    const { options, guild } = interaction;
    const autor = await autorDe(interaction);
    pessoas.exigirMestre(autor);
    const escolhida = options.getString('ficha');
    const ficha = escolhida ? await acharFicha(autor, escolhida) : null;

    if (sub === 'conquistas') {
      const lido = await lerDosCargos(db, autor, {
        idFicha: ficha && ficha.id, cargosDoServidor: guild.roles.cache.map(cargo => cargo.name), buscarCargos: id => cargosDe(guild, id)
      });
      const entregas = lido.fichas.filter(f => f.novas.length).map(f => ({ id: f.id, nome: f.nome, conquistas: f.novas.map(c => c.id) }));
      if (!entregas.length) return responder(interaction, telas.textoDosCargos(lido));
      const comPremio = anotar(interaction, { acao: 'conquistas', entregas, comRecompensas: true }, ':premio');
      const soRegistro = anotar(interaction, { acao: 'conquistas', entregas, comRecompensas: false }, ':registro');
      const aviso = '\n\nSe o prêmio dessas conquistas já está somado na ficha, use **Só registrar**, para não dar em dobro. Nada foi gravado ainda.';
      return responder(interaction, telas.textoDosCargos(lido) + aviso, {
        components: [telas.botoes([comPremio, 'Entregar com recompensas', ButtonStyle.Success], [soRegistro, 'Só registrar'])]
      });
    }
    if (sub === 'pendencias') {
      const { pendencias, ate } = await recompensas.listarPendencias(db, autor, ficha.id);
      const components = pendencias.length
        ? [telas.botao(anotar(interaction, { acao: 'resolver', id: ficha.id, ate }), 'Já apliquei todas')] : undefined;
      return responder(interaction, telas.textoDasPendencias(ficha.nome, pendencias), { components });
    }
    const entrega = { valor: options.getInteger('valor'), motivo: options.getString('motivo') };
    if (sub === 'pb') return responder(interaction, telas.textoDoPb(await recompensas.givePb(db, autor, ficha.id, entrega)));
    if (sub === 'mpb') return responder(interaction, telas.textoDoMpb(await recompensas.giveMpb(db, autor, ficha.id, entrega)));
    return responder(interaction, telas.textoDoXp(await recompensas.giveXp(db, autor, ficha.id, {
      ...entrega, sessao: options.getInteger('sessao'), streak: options.getBoolean('streak') || false
    })));
  }

  // Cada ficha tem a própria transação: o erro em uma não desfaz nem esconde as outras.
  async function entregarConquistas(interaction, p) {
    const autor = await autorDe(interaction);
    const textos = [];
    for (const { id, nome, conquistas } of p.entregas) {
      try {
        textos.push(telas.textoDaEntrega(await recompensas.giveConquista(db, autor, id, conquistas, { comRecompensas: p.comRecompensas })));
      } catch (error) {
        const mensagem = mensagemDeErro(error);
        if (!mensagem) console.error('Erro ao entregar conquistas:', error.message);
        textos.push(`⚠️ **${nome}**: nada foi gravado. ${mensagem || 'Veja o console do bot.'}`);
      }
    }
    const titulo = p.comRecompensas ? 'Conquistas entregues' : 'Conquistas registradas, sem recompensa';
    return responder(interaction, `## ${titulo}\n${textos.join('\n')}`);
  }

  // ---------- formulários e botões ----------
  async function tratarFormulario(interaction) {
    const textos = {};
    try {
      const p = retirar(interaction);
      for (const campo of p.campos) textos[campo] = interaction.fields.getTextInputValue(campo);
      await adiar(interaction);
      const autor = await autorDe(interaction);
      if (p.acao === 'ficha') {
        return await responder(interaction, `Ficha atualizada.\n${telas.textoDaFicha(await fichas.editar(db, autor, p.id, textos))}`);
      }
      if (p.acao === 'editar') {
        const [campo] = p.campos;
        const linha = await cadastro.alterar(db, autor, p.tabela, p.chave, campo, textos[campo]);
        return await responder(interaction, `Registro atualizado.\n${telas.textoDoRegistro(p.tabela, linha)}`);
      }
      const linha = await cadastro.criar(db, autor, p.tabela, textos);
      const { campos } = cadastro.definicao(p.tabela);
      const restantes = Object.keys(campos).filter(c => !p.campos.includes(c)).map(c => campos[c].rotulo);
      const aviso = restantes.length ? `\nO formulário do Discord só tem 5 campos. Para o resto, use \`/cadastro editar\`: ${restantes.join(', ')}.` : '';
      return await responder(interaction, `Registro criado.\n${telas.textoDoRegistro(p.tabela, linha)}${aviso}`);
    } catch (error) {
      // O formulário já fechou: devolver o que foi digitado evita perder um texto longo.
      const digitado = Object.values(textos).filter(Boolean);
      const extra = digitado.length ? `\nO que você digitou:\n${digitado.join('\n')}` : '';
      return falhar(interaction, error, extra);
    }
  }

  async function tratarBotao(interaction) {
    const p = retirar(interaction);
    if (p.acao === 'abrirHistoria') {
      const autor = await autorDe(interaction);
      const ficha = await fichas.buscar(db, autor, p.id);
      const valores = Object.fromEntries(HISTORIA.map(c => [c, ficha[c] === null ? '' : String(ficha[c])]));
      const modal = telas.formulario(PREFIXO + interaction.id, ficha.nome, HISTORIA.map(c => [c, fichas.CAMPOS_LIVRES[c]]), valores);
      anotar(interaction, { acao: 'ficha', id: p.id, campos: HISTORIA });
      // O botão continua na mensagem; se a pessoa fechar o formulário, pode clicar outra vez.
      pendentes.set(interaction.customId.slice(PREFIXO.length), p);
      return interaction.showModal(modal);
    }
    await adiar(interaction);
    if (p.acao === 'conquistas') return entregarConquistas(interaction, p);
    if (p.acao === 'resolver') {
      await recompensas.resolverPendencias(db, await autorDe(interaction), p.id, p.ate);
      return responder(interaction, 'Pendências marcadas como resolvidas.');
    }
    await cadastro.apagar(db, await autorDe(interaction), p.tabela, p.chave);
    return responder(interaction, 'Registro apagado.');
  }

  // ---------- sugestões ao digitar ----------
  async function sugerir(interaction) {
    const { options } = interaction;
    const { name, value } = options.getFocused(true);
    // Só consulta: digitar não deve cadastrar ninguém.
    const autor = await pessoas.buscarPorDiscord(db, interaction.user.id);
    const visitante = { id: '0', cargo: 'J', ativo: 'S' };
    const pessoa = autor || visitante;
    if (pessoa.ativo !== 'S') return [];

    if (name === 'raca') return (await fichas.listarRacas(db, pessoa, value)).map(r => ({ name: r.nome, value: r.id }));
    if (name === 'ficha') {
      const soEditaveis = options.getSubcommand() === 'editar';
      return (await fichas.listar(db, pessoa, { busca: value, soEditaveis }))
        .map(f => ({ name: telas.cortar(f.dono ? `${f.nome} (${f.dono})` : f.nome, 100), value: f.id }));
    }
    if (!pessoas.ehMestre(pessoa)) return [];
    const contem = texto => normalizar(texto).includes(normalizar(value));
    if (name === 'tabela') {
      return Object.entries(TABELAS).filter(([, def]) => contem(def.titulo)).map(([id, def]) => ({ name: def.titulo, value: id }));
    }
    const tabela = acharTabela(options.getString('tabela') || '');
    if (name === 'campo') {
      return cadastro.camposEditaveis(tabela).map(c => ({ name: cadastro.campoDe(tabela, c).rotulo, value: c })).filter(c => contem(c.name));
    }
    const { linhas } = await cadastro.listar(db, pessoa, tabela, { busca: value, limite: 25 });
    return linhas.map(l => ({ name: telas.cortar(cadastro.rotular(tabela, l), 100), value: cadastro.chaveDe(tabela, l) }))
      .filter(s => s.name && s.value.length <= 100);
  }

  async function falhar(interaction, error, extra = '') {
    const mensagem = mensagemDeErro(error);
    if (!mensagem) console.error('Erro em um comando do NBM:', error.message);
    try {
      await responder(interaction, `⚠️ ${mensagem || 'Algo deu errado e nada foi gravado. Veja o console do bot.'}${extra}`);
    } catch (falha) {
      console.error('Não consegui responder no Discord:', falha.message);
    }
  }

  const COMANDOS = { pessoa: tratarPessoa, ficha: tratarFicha, cadastro: tratarCadastro, entregar: tratarEntregar };

  return async function tratar(interaction) {
    if (interaction.isAutocomplete()) {
      let sugestoes = [];
      try {
        if (interaction.guildId === guildId) sugestoes = await sugerir(interaction);
      } catch (error) {
        if (!(error instanceof RegraError)) console.error('Erro nas sugestões do NBM:', error.message);
      }
      return interaction.respond(sugestoes.slice(0, 25)).catch(() => {}); // a pessoa já digitou outra letra
    }
    const ehComando = interaction.isChatInputCommand() && Object.hasOwn(COMANDOS, interaction.commandName);
    const ehNosso = ehComando || ((interaction.isModalSubmit() || interaction.isButton()) && interaction.customId.startsWith(PREFIXO));
    if (!ehNosso) return undefined;
    try {
      // Administrador de outro servidor não pode mandar no banco desta mesa.
      if (interaction.guildId !== guildId) throw new RegraError('Esses comandos só funcionam no servidor da mesa.');
      if (ehComando) return await COMANDOS[interaction.commandName](interaction, interaction.options.getSubcommand());
      if (interaction.isModalSubmit()) return await tratarFormulario(interaction);
      return await tratarBotao(interaction);
    } catch (error) {
      return falhar(interaction, error);
    }
  };
}

module.exports = { criarTratador };
