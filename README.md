# Rollex

Bot de dados para Discord que reproduz a sintaxe e o comportamento do [Rollem](https://rollem.rocks/docs/syntax) (V1): ele lê as mensagens, percebe quais são rolagens e rola.

## Como rodar

1. Instale o [Node.js](https://nodejs.org) 18 ou superior e rode `npm install` na pasta do projeto.
2. Para usar o banco, instale e inicie o PostgreSQL e defina `DATABASE_URL` no `.env` (veja `.env.example`).
3. No [Discord Developer Portal](https://discord.com/developers/applications) → sua aplicação → **Bot**:
   - copie o **Token**;
   - ligue **Message Content Intent** (sem isso o bot não enxerga o texto das mensagens e nunca responde).
4. Copie `.env.example` para `.env` e preencha `ROLLEX_TOKEN=` e `DATABASE_URL`. (Ou defina variáveis de ambiente: PowerShell `$env:ROLLEX_TOKEN="..."`, cmd `set ROLLEX_TOKEN=...`, Linux/macOS `export ROLLEX_TOKEN=...`.)
5. Crie as tabelas com `node db.js`.
6. Convite: **OAuth2 → URL Generator**, escopo `bot`, permissões **View Channels**, **Send Messages** e **Read Message History**.
7. `npm start`. Para rodar os testes: `npm test`.

## Quando o bot responde

| Situação | Exemplo |
|---|---|
| Mensagem que **começa** com uma rolagem | `4d20` · `3d6 STR` · `d20+5 acertar o orc` |
| Rolagens **inline** (vários por mensagem) | `I [d20+5 swing at the orc] for [2d6+5 fire damage]` |
| Menção ao bot | `@Rollex 2d20` · `@Rollex help` |
| Matemática pura, só com o prefixo `r` | `r6+6` |
| Cargo com prefixo (desliga o modo sem prefixo) | dê ao bot um cargo chamado `rollex:prefix:/x ` → só responde a `/x 5d6`, inline e menção |

Conversa comum é ignorada em silêncio. O Rollex responde à mensagem original no Discord; o reply notifica o autor sem inserir uma menção no conteúdo. Resultados que excedem 2.000 caracteres são enviados em mensagens contínuas, sem cortar o texto nem acrescentar reticências. O formato Rollem é `'rótulo', total ⟵ [dados] expressão`.

## Sintaxe (X, Y, Z são inteiros; A e B são expressões)

| Sintaxe | Significado |
|---|---|
| `XdY` · `dY` | X dados de Y lados (ordenados do maior para o menor) |
| `dY!` · `dY!Z` | explode ao tirar Y (ou Z ou mais) |
| `ns` | não ordena (`4d6ns`, `4d6!ns`) |
| `dF` · `XdF` | Fate: -1, 0, +1 mostrados como `-`, `0`, `+` |
| `A+B` `A-B` `A*B` `A/B` `(E)` | matemática, parênteses e decimais com vírgula ou ponto (`1,5+2.25` → `3,8`) |
| `A+Z%` `A-Z%` | aumenta/diminui A em Z% (`r200+10%` → `220`, `(2d6+4)-50%`); vale sobre tudo que vem antes |
| `Z% de A` `A*Z%` | Z% de A (`r20% de 500` → `100`). O `%` vem colado no número; não vale em comparações, `<<` `>>` nem `++` `--` |
| `A++B` · `A--B` | soma/subtrai de **cada dado** (`4d6--2`) |
| `A<<B` · `A>>B` | conta dados ≤ B / ≥ B (`10d6>>4`) |
| `A<B` `A<=B` `A>B` `A>=B` `A=B` | comparação (1 ou 0); precisa ser o **último** operador |
| `B5` `G3` `W2` · `B5!` | Burning Wheel: `Xd6>>Y` com B=4, G=3, W=2 (`!` = aberto/explosivo) |
| `X#A` | repete A, X vezes (`6#4d6dl1`) |
| `dl` `dh` / `d` | descarta os Z menores / maiores (`d` = `dl`) |
| `kh` `kl` / `k` | mantém os Z maiores / menores (`k` = `kh`) |
| `cZ` | crit: destaca em negrito dados ≥ Z (não combina com keep/drop) |
| `aro` `daro` `taro` | explode quando **todos** os dados são iguais (Tunnels & Trolls) |

Dados descartados aparecem ~~riscados~~. Rolagens são processadas em lotes de 1.000, até 10.000 dados por expressão (somando termos e repetições); o limite evita consumo ilimitado de CPU/memória. O Discord ainda limita o tamanho da mensagem de resposta. Não são permitidos dados de 1 lado.

## Banco de dados e fichas

`db.js` centraliza SQL parametrizado para PostgreSQL. Os nomes de tabela e coluna dinâmica são validados por listas permitidas; valores são sempre enviados como parâmetros, não concatenados ao SQL.

As tabelas iniciais são `usuarios`, `personagens` e `status`. Cada personagem pertence a um usuário e possui uma linha de status. O índice parcial garante no máximo uma ficha ativa por usuário. `id_raca` foi deixado de fora nesta etapa porque a tabela `racas` ainda não faz parte das três tabelas solicitadas.

Exemplos de uso:

```js
const db = require('./db');

(async () => {
  const ficha = await db.createCharacter(userId, { nome: 'Aventureira' }, {}, { active: true });
  const fichas = await db.listCharacters({ userId });
  const encontrada = await db.getCharacter(ficha.personagem.id);
  await db.applyDamage(ficha.personagem.id, { pv: 4, pd: 2 });
  await db.spendResources(ficha.personagem.id, { mana: 3, stamina: 1 });
  await db.receiveBonusPoints(ficha.personagem.id, 2);
  await db.upgradeAttributes(ficha.personagem.id, { corpo: 1, sorte: 1 });
  await db.remove('personagens', ficha.personagem.id);
  await db.close();
})().catch(console.error);
```

`createUserWithCharacter()` cria usuário, personagem e status atomicamente. `createCharacter()` cria personagem e status na mesma transação. `updateCharacter()` atualiza dados básicos e status juntos; `update()` continua disponível para alterações comuns. `find()` faz busca exata com filtros, `list()` pagina e `listCharacters()` pesquisa fichas com status. PBS custa 1 por ponto de corpo/agilidade/mente/carisma/alma/karma/magia_atributo/pactos, 2 por ponto de `vantagem_max` e 5 por ponto de sorte; `morte` não pode ser melhorada com PBS. Envie `senha` já protegida por hash; este módulo não faz autenticação nem hashing de senha.

## Estrutura

- `docs/MEMORIA_PROJETO.md` — estado compartilhado do que está implementado, pendente e planejado; agentes devem mantê-lo atualizado.
- `.github/copilot-instructions.md` — instruções do workspace para todos os agentes consultarem e sincronizarem a memória.
- `.github/agents/project-memory.agent.md` — agente especializado em manutenção dessa documentação.
- `parser/` — texto → AST (recursão descendente; o que sobra depois da expressão vira o rótulo).
- `roller/` — AST → resultado (rolagem, drop/keep, explosão, limites).
- `formatter/` — resultado → texto no formato do Rollem.
- `db.js` — esquema inicial e operações parametrizadas do PostgreSQL para usuário, ficha e status.
- `bot/handle.js` — decide se uma mensagem é rolagem (sem depender do Discord, por isso é testável).
- `bot/bot.js` — conexão com o Discord (intents, cargo de prefixo, envio da resposta).
- `test/` — testes automatizados (`npm test`).
- `main.js` e `data/guildPrefixes.json` são restos do protótipo e **não são usados** pelo bot.
