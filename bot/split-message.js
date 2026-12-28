'use strict';

const DISCORD_MESSAGE_LIMIT = 2000;

function splitMessage(text, limit = DISCORD_MESSAGE_LIMIT) {
  if (typeof text !== 'string') throw new TypeError('A mensagem deve ser texto.');
  if (!Number.isSafeInteger(limit) || limit < 2) throw new TypeError('O limite deve ser um inteiro de pelo menos 2.');

  const chunks = [];
  let remaining = text;

  while (remaining.length > limit) {
    const window = remaining.slice(0, limit);
    const newline = window.lastIndexOf('\n');
    const comma = window.lastIndexOf(', ');
    const whitespace = Math.max(window.lastIndexOf(' '), window.lastIndexOf('\t'));
    let end = newline >= 0 ? newline + 1 : comma >= 0 ? comma + 2 : whitespace >= 0 ? whitespace + 1 : limit;

    if (end > 0 && end < remaining.length) {
      const before = remaining.charCodeAt(end - 1);
      const after = remaining.charCodeAt(end);
      if (before >= 0xD800 && before <= 0xDBFF && after >= 0xDC00 && after <= 0xDFFF) end--;
    }

    chunks.push(remaining.slice(0, end));
    remaining = remaining.slice(end);
  }

  if (remaining || chunks.length === 0) chunks.push(remaining);
  return chunks;
}

module.exports = { splitMessage, DISCORD_MESSAGE_LIMIT };
