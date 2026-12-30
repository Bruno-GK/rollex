'use strict';
// Catálogos do NBM que o mestre mantém pelo /cadastro. É também a lista permitida:
// nome de tabela ou de coluna só chega ao SQL se estiver escrito aqui.
//
//   chave    colunas da chave primária (padrão: id, gerado pelo banco)
//   rotulo   colunas que identificam o registro para quem lê
//   campos   na ordem do formulário; o Discord mostra os 5 primeiros ao criar
//   filhosSemCadastro  tabelas fora daqui que o banco apagaria junto, e a coluna que liga
//   padrao   o banco tem valor padrão: em branco ao criar, vale o dele
//
// Ficam de fora as tabelas com regra própria (personagem_*, sessões, compras, giros...),
// que precisam de um serviço cada, e log_alteracoes, que só se lê.

const { texto, longo, inteiro, decimal, data, opcao, simNao, ref } = require('./campos');

const O = { obrigatorio: true };
const P = { padrao: true };
const nome = (max = 100) => texto('Nome', { obrigatorio: true, max });
const descricao = extra => longo('Descrição', extra);

const TABELAS = {
  racas: { titulo: 'Raças', campos: { nome: nome(50), descricao: descricao(O), secreta: simNao('Secreta?', P) } },
  raca_passivas: {
    titulo: 'Passivas de raça', chave: ['id_raca', 'id_passiva'], rotulo: ['id_raca', 'id_passiva'],
    campos: { id_raca: ref('Raça', 'racas', O), id_passiva: ref('Passiva', 'passivas', O), oculta: simNao('Oculta?', P) }
  },
  magias: {
    titulo: 'Magias',
    campos: {
      nome: nome(), raridade: ref('Raridade', 'raridades', O), descricao: descricao(),
      id_base: ref('Magia de base', 'magias'), id_dono: ref('Personagem dono', 'personagens'),
      id_espirito: ref('Espírito', 'personagens', { filtro: { tipo: 'E' } })
    }
  },
  magia_passivas: {
    titulo: 'Passivas de magia', chave: ['id_magia', 'id_passiva'], rotulo: ['id_magia', 'id_passiva'],
    campos: {
      id_magia: ref('Magia', 'magias', O), id_passiva: ref('Passiva', 'passivas', O),
      categoria: opcao('Categoria', { N: 'normal', C: 'secreta por CM', O: 'secreta oculta', X: 'extra', U: 'custom' }, O),
      cm_minimo: inteiro('CM mínimo (só na secreta por CM)')
    }
  },
  magia_fraquezas: {
    titulo: 'Fraquezas de magia', rotulo: ['id_magia', 'nome'],
    campos: { id_magia: ref('Magia', 'magias', O), nome: nome(), descricao: descricao(), descoberta: simNao('Descoberta?', P) }
  },
  magia_recursos: {
    titulo: 'Recursos de magia', rotulo: ['nome', 'id_magia'],
    campos: {
      id_magia: ref('Magia', 'magias', O), nome: nome(50), oculto: simNao('Oculto?', P),
      custo_obrigatorio: simNao('Custo obrigatório nos ataques?', P)
    }
  },
  magia_recurso_niveis: {
    titulo: 'Níveis de recurso de magia', chave: ['id_recurso', 'cm'], rotulo: ['id_recurso', 'cm'],
    campos: { id_recurso: ref('Recurso', 'magia_recursos', O), cm: inteiro('CM', O), maximo: inteiro('Máximo (vazio = sem limite)') }
  },
  magia_fusao_origens: {
    titulo: 'Origens de magia fundida', chave: ['id_magia_fusao', 'id_magia_origem'], rotulo: ['id_magia_fusao', 'id_magia_origem'],
    campos: { id_magia_fusao: ref('Magia fundida', 'magias', O), id_magia_origem: ref('Magia de origem', 'magias', O) }
  },
  magias_neutras: { titulo: 'Magias neutras', campos: { nome: nome(), descricao: descricao(O), custo_mana: inteiro('Custo de Mana') } },
  passivas: {
    titulo: 'Passivas',
    campos: { nome: nome(), descricao: descricao(), raridade: ref('Raridade', 'raridades'), id_dono: ref('Personagem dono', 'personagens') }
  },
  passiva_bonus: {
    titulo: 'Bônus de passiva', chave: ['id_passiva', 'id_bonus'], rotulo: ['id_passiva', 'id_bonus'],
    campos: { id_passiva: ref('Passiva', 'passivas', O), id_bonus: ref('Bônus', 'bonus', O) }
  },
  passiva_escalas: {
    titulo: 'Escalas de passiva', chave: ['id_passiva', 'chave', 'nivel_minimo'], rotulo: ['id_passiva', 'chave', 'nivel_minimo'],
    campos: {
      id_passiva: ref('Passiva', 'passivas', O), chave: texto('O que muda (ex.: usos_sessao)', { ...O, max: 30 }),
      nivel_minimo: inteiro('Nível mínimo', O), valor: decimal('Valor', O)
    }
  },
  itens: {
    titulo: 'Itens',
    campos: {
      nome: nome(), descricao: descricao(), tipo: opcao('Tipo', { I: 'item', M: 'mochila', D: 'dinheiro' }, P),
      dano: texto('Dano', { max: 50 }), ocupacao: inteiro('Espaço que ocupa', P), capacidade: inteiro('Capacidade', P)
    }
  },
  item_bonus: {
    titulo: 'Bônus de item', chave: ['id_item', 'id_bonus'], rotulo: ['id_item', 'id_bonus'],
    campos: { id_item: ref('Item', 'itens', O), id_bonus: ref('Bônus', 'bonus', O) }
  },
  bonus: {
    titulo: 'Bônus', rotulo: ['alvo', 'tipo', 'valor'],
    campos: {
      tipo: opcao('Tipo', { A: 'valor do atributo', M: 'modificador ou dado', E: 'estatística', V: 'vantagem' }, O),
      alvo: texto('Alvo', { ...O, max: 30 }), valor: decimal('Valor'),
      descricao: texto('Descrição', { max: 200 }), script: longo('Script')
    }
  },
  efeitos: {
    titulo: 'Efeitos',
    campos: { nome: nome(50), tipo: opcao('Tipo', { C: 'combate', D: 'condição' }, P), descricao: descricao(), script: longo('Script') }
  },
  conhecimentos: { titulo: 'Conhecimentos', campos: { nome: nome(), descricao: descricao() } },
  conquistas: {
    titulo: 'Conquistas',
    campos: {
      nome: nome(), descricao: descricao(),
      tipo: opcao('Tipo', { C: 'comum', R: 'rara', E: 'épica', L: 'lendária', M: 'mítica', G: 'genesis', S: 'especial' }, O),
      secreta: simNao('Secreta?', P)
    }
  },
  conquista_recompensas: {
    titulo: 'Recompensas de conquista', rotulo: ['id_conquista', 'tipo', 'valor'],
    campos: {
      id_conquista: ref('Conquista', 'conquistas', O),
      tipo: opcao('Tipo', {
        PB: 'pontos bônus', PBCM: 'PB direto na CM', XP: 'experiência', XPP: '% de XP permanente', VTG: 'vantagens',
        VTL: 'limite de vantagem', MD: 'MD', FOR: 'forçado', LXS: 'limite de XP por sessão', MEDO: 'medo', CARGO: 'cargo',
        VTGTUDO: 'vantagem em tudo', LPACTO: 'limpa pactos', ULT: 'desbloqueia ultimates', FRAG: 'fragmentos de ficha'
      }, O),
      valor: decimal('Valor'), texto: texto('Texto', { max: 200 })
    }
  },
  raridades: {
    titulo: 'Raridades', chave: ['codigo'],
    campos: {
      codigo: texto('Código (1 letra)', { ...O, max: 1 }), nome: nome(30), ordem: inteiro('Ordem', O), peso_roleta: decimal('Peso na roleta')
    }
  },
  ranks: {
    titulo: 'Ranks', chave: ['codigo'], rotulo: ['codigo'],
    campos: {
      codigo: texto('Código', { ...O, max: 10 }), ordem: inteiro('Ordem', O), categoria: texto('Categoria', { ...O, max: 30 }),
      multiplicador_xp: decimal('Multiplicador de XP', P), nivel_minimo: inteiro('Nível mínimo'),
      requisito: longo('Requisito'), id_conquista: ref('Conquista', 'conquistas')
    }
  },
  adicionais: {
    titulo: 'Adicionais de magia',
    campos: { codigo: texto('Código (1 letra)', { ...O, max: 1 }), nome: nome(50), descricao: descricao(O), peso: inteiro('Peso na roleta', P) }
  },
  roletas: {
    titulo: 'Roletas',
    campos: { codigo: texto('Código (1 letra)', { ...O, max: 1 }), nome: nome(50), max_giros: inteiro('Máximo de giros', O) }
  },
  presenca_escalas: {
    titulo: 'Escalas de presença',
    campos: {
      nome: nome(50), sinal: opcao('Sinal', { P: 'positiva', N: 'negativa' }, O), carisma_min: inteiro('Carisma mínimo', O),
      karma_min: inteiro('Karma mínimo'), karma_max: inteiro('Karma máximo'), descricao: descricao()
    }
  },
  vinculo_niveis: {
    titulo: 'Níveis de vínculo',
    campos: { nivel: inteiro('Nível (1 a 7)', O), nome: nome(50), descricao: descricao(), efeito: longo('Efeito') }
  },
  minigames: {
    titulo: 'Minigames',
    campos: { nome: nome(), descricao: descricao(), regras: longo('Regras'), descoberto: simNao('Descoberto?', P) }
  },
  plateia_escalas: {
    titulo: 'Escalas de plateia', rotulo: ['id_minigame', 'nome'],
    campos: {
      id_minigame: ref('Minigame', 'minigames', O), nome: nome(50), pontos_min: inteiro('Pontos mínimos', O),
      pontos_max: inteiro('Pontos máximos'), multiplicador: decimal('Multiplicador', O)
    }
  },
  loja_itens: {
    titulo: 'Itens da loja',
    campos: {
      nome: nome(), descricao: descricao(), preco: decimal('Preço em reais', O), so_demo: simNao('Só para quem está na Demo?', P),
      ativo: simNao('Ativo?', P)
    }
  },
  descontos: {
    titulo: 'Descontos',
    campos: { nome: nome(50), percentual: inteiro('Percentual', O), tokens_necessarios: inteiro('Tokens (vazio = só em evento)') }
  },
  eventos: {
    titulo: 'Eventos',
    campos: {
      nome: nome(), tipo: opcao('Tipo', { T: 'temporário', P: 'periódico', M: 'modo permanente' }, O), descricao: descricao(),
      inicio: data('Início'), fim: data('Fim')
    }
  },
  evento_itens: {
    titulo: 'Itens de evento', rotulo: ['id_evento', 'nome'],
    campos: {
      id_evento: ref('Evento', 'eventos', O), nome: nome(), chance: decimal('Chance (%)'), maximo: inteiro('Máximo por pessoa'),
      recompensas: longo('Recompensas')
    }
  },
  monstropedia: {
    titulo: 'Monstropédia',
    campos: {
      nome: nome(), rank: texto('Rank', { max: 10 }), id_personagem: ref('Ficha do monstro', 'personagens', { filtro: { tipo: 'N' } }),
      spoiler: longo('Spoiler'), derrotado_em: data('Derrotado em')
    }
  },
  monstropedia_derrotas: {
    titulo: 'Derrotas de monstro', rotulo: ['id_monstro', 'id_personagem', 'texto'],
    campos: {
      id_monstro: ref('Monstro', 'monstropedia', O), id_personagem: ref('Personagem que derrotou', 'personagens'),
      texto: texto('Ou nome em texto', { max: 100 }), verbo: texto('Verbo (ex.: Morto)', { max: 30 })
    }
  },
  ranked_temporadas: {
    titulo: 'Temporadas da Ranked',
    filhosSemCadastro: { ranked_participantes: 'id_temporada', ranked_pontos: 'id_temporada' },
    campos: { nome: nome(), id_evento: ref('Evento', 'eventos', O), pontos_max: inteiro('Máximo de pontos', P) }
  },
  ranked_divisoes: {
    titulo: 'Divisões da Ranked', rotulo: ['id_temporada', 'nome'],
    campos: {
      id_temporada: ref('Temporada', 'ranked_temporadas', O), nome: nome(50), ordem: inteiro('Ordem', O),
      pontos_min: inteiro('Pontos mínimos', O), premiada: simNao('Dá prêmio?', P), duelo: simNao('Tem duelo?', P)
    }
  }
};

for (const def of Object.values(TABELAS)) {
  def.chave ??= ['id'];
  def.rotulo ??= ['nome'];
}

// Tabelas que um cadastro pode citar, com a chave e o nome que a pessoa digita.
const REFERENCIAS = { personagens: { chave: 'id', nome: 'nome' } };
for (const [tabela, def] of Object.entries(TABELAS)) {
  if (def.chave.length === 1) {
    REFERENCIAS[tabela] = { chave: def.chave[0], nome: def.campos.nome ? 'nome' : def.rotulo[0] };
  }
}

module.exports = { TABELAS, REFERENCIAS };
