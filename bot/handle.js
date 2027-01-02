'use strict';
// Decide se uma mensagem é uma rolagem e monta a resposta. Não depende do discord.js.
//
// Regras (copiadas do Rollem):
//  1. Inline: [d20+5 acertar o orc] em qualquer lugar da mensagem (vários permitidos).
//  2. Sem prefixo configurado: mensagens que COMEÇAM com uma rolagem ("3d6 STR", "4d20").
//     Matemática pura ("6+6") só rola com o prefixo r ("r6+6").
//  3. Com prefixo configurado (cargo "rollex:prefix:XYZ"): só mensagens que começam com o prefixo.
//  4. Mencionar o bot ("@Rollex 2d20") sempre rola. "@Rollex help" mostra a ajuda.
//  5. Mensagens que não são rolagens são ignoradas em silêncio (sem respostas de erro).

const { parseLeading, hasDice, ParseError } = require('../parser');
const { evaluate, RollError } = require('../roller');
const { formatLines } = require('../formatter');

const INLINE_RE = /\[([^\[\]]+)\]/g;
const MAX_INLINE = 20;

const HELP_TEXT = [
  '**Rollex** rola dados do jeito do Rollem. Exemplos:',
  '`4d20` · `3d6 STR` · `d20+5 acertar o orc` · `I [d20+5 acertar] for [2d6+5 fogo]` · `6#4d6dl1` · `r6+6`',
  'Explosão `d6!` `d6!5` · sem ordenar `4d6ns` · Fate `4dF` · drop `4d6dl1` `4d6dh1` · keep `4d6kh3` `4d6kl3`',
  'Crit `d20c19` · por dado `4d6--2` · contar `10d6>>4` `10d6<<3` · Burning Wheel `B5` `G3!` · aro `2d6daro`',
  'Porcentagem `r200+10%` · `r200-10%` · `r20% de 500` · `1d20+10%`',
  'Limites: no máximo 10000 dados por expressão, em lotes; sem dados de 1 lado.'
].join('\n');

// Tenta ler "expressão + rótulo". Devolve { ast, label } ou null se não for rolagem.
function tryParse(text, { allowMath }) {
  let s = text.trim();
  let forced = false;
  const r = /^r(?=[\d(dD])/.exec(s);
  if (r) { forced = true; s = s.slice(1); }
  let parsed;
  try { parsed = parseLeading(s); }
  catch (e) { if (e instanceof ParseError) return null; throw e; }
  if (!parsed.clean) return null;                       // "3d6ish" não é rolagem
  if (!hasDice(parsed.ast) && !(forced || allowMath)) return null; // matemática pura precisa de "r"
  return { ast: parsed.ast, label: parsed.label };
}

function rollJob(job) {
  try {
    return formatLines(evaluate(job.ast), job.label);
  } catch (e) {
    if (e instanceof RollError) return [`⚠️ ${e.message}`];
    throw e;
  }
}

function compose(lines) {
  return lines.join('\n');
}

// Devolve a string de resposta ou null (ignorar a mensagem).
function processMessage({ content, botId, prefix }) {
  if (!content) return null;

  const mentionRe = new RegExp(`<@!?${botId}>`, 'g');
  const addressed = new RegExp(`<@!?${botId}>`).test(content);
  const text = content.replace(mentionRe, ' ').trim();

  if (addressed && (text === '' || /^help\b/i.test(text))) return HELP_TEXT;

  // 1) rolagens inline
  const lines = [];
  let n = 0;
  for (const m of text.matchAll(INLINE_RE)) {
    if (n++ >= MAX_INLINE) break;
    const job = tryParse(m[1], { allowMath: false });
    if (job) lines.push(...rollJob(job));
  }
  if (lines.length) return compose(lines);

  // 2) mensagem inteira
  let body, explicit = false;
  if (prefix) {
    if (text.startsWith(prefix)) { body = text.slice(prefix.length); explicit = true; }
    else if (addressed) { body = text; explicit = true; }
    else return null;
  } else if (addressed) { body = text; explicit = true; }
  else body = text;

  const job = tryParse(body, { allowMath: explicit });
  if (!job) return explicit ? 'Não entendi essa rolagem. Use `@Rollex help` para ver a sintaxe.' : null;
  return compose(rollJob(job));
}

module.exports = { processMessage, tryParse, HELP_TEXT, compose };
