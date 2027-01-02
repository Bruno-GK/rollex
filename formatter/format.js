'use strict';
// Formato do Rollem:  [rótulo, ]total ⟵ [dados] expressão
const ARROW = '⟵';

function formatTotal(result) {
  if (result.percent) return `${String(Number(result.points.toFixed(2))).replace('.', ',')}%`;
  if (result.decimal || !Number.isInteger(result.value)) return result.value.toFixed(1).replace('.', ',');
  return String(result.value);
}

function formatOne(result, label) {
  const prefix = label ? `'${label}', ` : '';
  return `${prefix}${formatTotal(result)} ${ARROW} ${result.display}`;
}

// Devolve um array de linhas (um resultado, ou vários no caso de X#A)
function formatLines(result, label) {
  if (result.kind === 'repeat') return result.items.map(it => formatOne(it, label));
  return [formatOne(result, label)];
}

module.exports = { formatLines, formatOne, ARROW };
