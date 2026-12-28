const { parse } = require('../parser');
const { evaluateExpression } = require('../roller');
const { formatSingle } = require('./index');

const examples = [
  { expr: '3d6+2d4+5' },
  { expr: 'ataco o orc [1d20+5]' },
  { expr: '4d6dl1' },
  { expr: '6#4d6dl1' },
  { expr: '1d20! + 2' },
  { expr: 'dF + 2' },
  { expr: '4d6--2' }
];

for (const ex of examples) {
  try {
    // if contains brackets, extract inside
    const m = ex.expr.match(/\[([^\]]+)\]/);
    const target = m ? m[1] : ex.expr;
    const ast = parse(target);
    const res = evaluateExpression(ast);
    const label = m ? ex.expr.replace(/\s*\[[^\]]+\]/, '').trim() : target;
    console.log('INPUT:', ex.expr);
    console.log(formatSingle(label, res));
  } catch (err) {
    console.error('Error formatting', ex.expr, err.message);
  }
  console.log('---');
}
