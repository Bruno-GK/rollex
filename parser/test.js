const { parse } = require('./index');

const examples = [
  '3d6+2d4+5',
  'd20+5',
  '4d6dl1',
  '6#4d6dl1',
  '1d20! + 2',
  'dF + 2'
];

for (const ex of examples) {
  try {
    const ast = parse(ex);
    console.log('EXPR:', ex);
    console.log(JSON.stringify(ast, null, 2));
  } catch (err) {
    console.error('Error parsing', ex, err.message);
  }
  console.log('---');
}
