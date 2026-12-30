'use strict';
// Erro cuja mensagem pode ser mostrada a quem usou o comando. Qualquer outro erro
// vira uma mensagem genérica, para não expor detalhe interno no Discord.
class RegraError extends Error {
  constructor(message) { super(message); this.name = 'RegraError'; }
}

const POSTGRES = {
  23502: 'Faltou preencher um campo obrigatório.',
  23503: 'Esse registro está em uso por outros dados, ou aponta para algo que não existe.',
  23505: 'Já existe um registro com esses dados.',
  23514: 'O banco recusou o valor: ele está fora do permitido para esse campo.',
  22001: 'O texto é maior do que o campo aceita.',
  22003: 'O número é grande demais para esse campo.',
  '42P01': 'Essa tabela não existe neste banco. O SQL do NBM foi rodado por completo?',
  ECONNREFUSED: 'O banco de dados não respondeu. Ele está ligado?'
};

function mensagemDeErro(error) {
  if (error instanceof RegraError) return error.message;
  return POSTGRES[error.code] || null;
}

module.exports = { RegraError, mensagemDeErro };
