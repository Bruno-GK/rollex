const { parse } = require('../parser');
const { evaluateExpression } = require('./index');

const examples = ['3d6+2d4+5','d20+5','4d6dl1','6#4d6dl1','1d20!+2','dF+2','4d6--2'];

for (const ex of examples) {
  try {
    const ast = parse(ex);
    const res = evaluateExpression(ast);
    console.log('EXPR:', ex);
    console.log(JSON.stringify(res, null, 2));
  } catch (err) {
    console.error('Error evaluating', ex, err.message);
  }
  console.log('---');
}
