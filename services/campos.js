'use strict';
// Tipos de campo dos cadastros: como o texto digitado vira valor do banco e vice-versa.
// Os limites finos (faixas, tamanhos) continuam nos CHECKs do banco, que é a última defesa.

const { RegraError } = require('./erros');

const SIM_NAO = { S: 'sim', N: 'não' };

const texto = (rotulo, extra) => ({ tipo: 'texto', rotulo, ...extra });
const longo = (rotulo, extra) => ({ tipo: 'longo', rotulo, ...extra });
const inteiro = (rotulo, extra) => ({ tipo: 'inteiro', rotulo, ...extra });
const decimal = (rotulo, extra) => ({ tipo: 'decimal', rotulo, ...extra });
const data = (rotulo, extra) => ({ tipo: 'data', rotulo, ...extra });
const opcao = (rotulo, opcoes, extra) => ({ tipo: 'opcao', rotulo, opcoes, ...extra });
const simNao = (rotulo, extra) => opcao(rotulo, SIM_NAO, extra);
const ref = (rotulo, tabela, extra) => ({ tipo: 'ref', rotulo, tabela, ...extra });

const normalizar = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

// Devolve o valor pronto para virar parâmetro do SQL, ou null se veio vazio.
// Referência ('ref') depende do banco e é resolvida em cadastro.js.
function converter(campo, bruto) {
  const valor = String(bruto ?? '').trim();
  if (!valor) {
    if (campo.obrigatorio) throw new RegraError(`Preencha o campo "${campo.rotulo}".`);
    return null;
  }
  switch (campo.tipo) {
    case 'inteiro':
      if (!/^[+-]?\d{1,10}$/.test(valor)) throw new RegraError(`"${campo.rotulo}" deve ser um número inteiro.`);
      return String(Number(valor));
    case 'decimal': {
      const numero = valor.replace(',', '.');
      if (!/^[+-]?\d{1,10}(\.\d{1,6})?$/.test(numero)) throw new RegraError(`"${campo.rotulo}" deve ser um número, como 1,75.`);
      return numero;
    }
    case 'data': {
      const partes = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(valor);
      const iso = partes && `${partes[3]}-${partes[2]}-${partes[1]}`;
      const lida = iso && new Date(`${iso}T00:00:00Z`);
      // new Date aceita 31/02 e empurra para março; comparar de volta pega esse caso.
      if (!iso || Number.isNaN(lida.getTime()) || lida.toISOString().slice(0, 10) !== iso) {
        throw new RegraError(`"${campo.rotulo}" deve ser uma data no formato dd/mm/aaaa.`);
      }
      return iso;
    }
    case 'opcao': {
      const achada = Object.entries(campo.opcoes)
        .find(([codigo, nome]) => normalizar(codigo) === normalizar(valor) || normalizar(nome) === normalizar(valor));
      if (!achada) throw new RegraError(`"${campo.rotulo}" aceita: ${descreverOpcoes(campo)}.`);
      return achada[0];
    }
    default:
      if (campo.max && valor.length > campo.max) {
        throw new RegraError(`"${campo.rotulo}" aceita até ${campo.max} caracteres (veio com ${valor.length}).`);
      }
      return valor;
  }
}

function descreverOpcoes(campo) {
  return Object.entries(campo.opcoes).map(([codigo, nome]) => `${codigo} = ${nome}`).join(', ');
}

function exibir(campo, valor) {
  if (valor === null || valor === undefined || valor === '') return '—';
  if (campo.tipo === 'opcao') return campo.opcoes[valor] || String(valor);
  return String(valor);
}

module.exports = { texto, longo, inteiro, decimal, data, opcao, simNao, ref, converter, exibir, descreverOpcoes, normalizar };
