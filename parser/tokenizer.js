// Simple tokenizer for dice expressions
const TokenType = {
  NUMBER: 'NUMBER',
  IDENT: 'IDENT',
  OP: 'OP',
  PAREN: 'PAREN',
  EOF: 'EOF'
};

function isDigit(ch) { return /[0-9]/.test(ch); }
function isAlpha(ch) { return /[a-zA-Z]/.test(ch); }

function tokenize(input) {
  let i = 0;
  const tokens = [];
  while (i < input.length) {
    const ch = input[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue; }

    // numbers
    if (isDigit(ch)) {
      let j = i+1;
      while (j < input.length && isDigit(input[j])) j++;
      tokens.push({ type: TokenType.NUMBER, value: input.slice(i, j) });
      i = j; continue;
    }

    // multi-char operators and identifiers
    const two = input.slice(i, i+2);
    // operators: ++, --, <<, >>, <=, >=
    if (two === '++' || two === '--' || two === '<<' || two === '>>' || two === '<=' || two === '>=' ) {
      tokens.push({ type: TokenType.OP, value: two }); i += 2; continue;
    }
    if (input[i] === '#') { tokens.push({ type: TokenType.OP, value: '#' }); i++; continue; }

    // single-char ops
    if ('+-*/()<>!=,'.includes(ch)) {
      if (ch === '(' || ch === ')') tokens.push({ type: TokenType.PAREN, value: ch });
      else tokens.push({ type: TokenType.OP, value: ch });
      i++; continue;
    }

    // letters (identifiers / modifiers like d, F, ns, kh, dl, etc.)
    if (isAlpha(ch)) {
      let j = i+1;
      while (j < input.length && /[a-zA-Z]/.test(input[j])) j++;
      tokens.push({ type: TokenType.IDENT, value: input.slice(i, j) });
      i = j; continue;
    }

    // exclamation or other single chars
    if (ch === '!') { tokens.push({ type: TokenType.OP, value: '!' }); i++; continue; }
    if (ch === '[' || ch === ']') { tokens.push({ type: TokenType.OP, value: ch }); i++; continue; }

    // unknown char -> treat as single-char op
    tokens.push({ type: TokenType.OP, value: ch }); i++;
  }
  tokens.push({ type: TokenType.EOF });
  return tokens;
}

module.exports = { tokenize, TokenType };
