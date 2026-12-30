# Rollex

Bot de dados para Discord que reproduz a sintaxe e o comportamento do [Rollem](https://rollem.rocks/docs/syntax) (V1): ele lê as mensagens, percebe quais são rolagens e rola.

## Como rodar

1. Instale o [Node.js](https://nodejs.org) 18 ou superior e rode `npm install` na pasta do projeto.
2. O banco só é necessário para o NBM; as rolagens funcionam sem ele. Veja [Banco de dados](#banco-de-dados-nbm).
3. No [Discord Developer Portal](https://discord.com/developers/applications) → sua aplicação → **Bot**:
   - copie o **Token**;
   - ligue **Message Content Intent** (sem isso o bot não enxerga o texto das mensagens e nunca responde).
4. Copie `.env.example` para `.env` e preencha `ROLLEX_TOKEN=`. (Ou defina variáveis de ambiente: PowerShell `$env:ROLLEX_TOKEN="..."`, cmd `set ROLLEX_TOKEN=...`, Linux/macOS `export ROLLEX_TOKEN=...`.)
5. Convite: **OAuth2 → URL Generator**, escopo `bot`, permissões **View Channels**, **Send Messages** e **Read Message History**.
6. `npm start`. Para rodar os testes: `npm test`.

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

## Banco de dados (NBM)

O banco é um PostgreSQL 16. O SQL que cria as tabelas não está neste repositório, que é público.

1. Crie um banco vazio, por exemplo `nbm`, e rode nele o SQL do NBM. **Esse SQL apaga tudo o que houver no schema `public` do banco conectado.**
2. Preencha `DATABASE_URL` no `.env`. Se a senha tiver caracteres como `@`, `:`, `/` ou `#`, codifique-os (`@` vira `%40`).
3. Rode `npm run db:check`. Ele só lê: confere a conexão, a versão e as tabelas principais.

Para `npm run test:db`, crie um segundo banco com o mesmo SQL e preencha `DATABASE_URL_TESTE`. O `npm test` comum não precisa de banco.

```js
const { getDb } = require('./db');
const db = getDb(); // um pool por processo, aberto só no primeiro uso

await db.query('SELECT nome FROM racas WHERE secreta = $1', ['N']);
await db.list('personagens', { filtros: { id_usuario: idUsuario }, limit: 20 });

// Dentro da transação, passe sempre o client: ou grava tudo, ou nada.
await db.transaction(async client => {
  await db.update('personagens', idPersonagem, { medo: 'Altura' }, client);
  await client.query('INSERT INTO log_alteracoes (tabela, id_registro, acao) VALUES ($1, $2, $3)', ['personagens', idPersonagem, 'A']);
});
```

Valores sempre vão como parâmetros (`$1`), e nomes dinâmicos de tabela e coluna só passam se estiverem na lista permitida de `db.js`. Ids são `string`, porque um `discord_id` não cabe em `Number`. XP, PB, atributos, rank, cargo e status não passam pela escrita genérica: terão serviços próprios.

## Cadastros do NBM no Discord

Com `DATABASE_URL` e `NBM_GUILD_ID` no `.env`, o bot liga quatro comandos de barra, só no servidor da mesa. Sem um dos dois, ele continua sendo só o bot de dados.

| Comando | Quem usa | O que faz |
|---|---|---|
| `/pessoa ver` | todos | mostra o cadastro; quem usa qualquer comando pela primeira vez é cadastrado sozinho |
| `/pessoa cadastrar` · `editar` | mestre | cadastra outra pessoa; muda cargo, fase, limite de fichas e se está ativa |
| `/ficha criar` · `ver` · `editar` | todos | ficha própria: nível 1, 10 PB, e os campos livres (história, aparência, músicas) |
| `/ficha situacao` | mestre | muda status e visibilidade; ficha não é apagada |
| `/cadastro listar` · `ver` · `criar` · `editar` · `apagar` | mestre | catálogos: magias, passivas, raças, itens, conquistas, eventos... |
| `/entregar xp` · `pb` · `mpb` | mestre | entrega para uma ficha; o XP já aplica multiplicador, limite da sessão, níveis e o PB de cada nível |
| `/entregar conquistas` | mestre | lê os cargos de cada pessoa e mostra as conquistas que faltam na ficha; nada é gravado antes de confirmar |
| `/entregar pendencias` | mestre | recompensas de conquista que precisam ser aplicadas à mão |

- **Conquistas:** o cargo precisa ter o mesmo nome da conquista no cadastro. Maiúsculas, acentos, espaços e emojis não importam.
- **Primeiro mestre:** um administrador do servidor usa `/pessoa editar pessoa:@alguém cargo:mestre`. Depois, só mestre ou administrador muda cargo.
- **Convite:** o bot precisa do escopo `applications.commands`, além de `bot`.
- As respostas só aparecem para quem usou o comando, e toda alteração fica em `log_alteracoes`.
- Atributos, rank e karma ainda não mudam por comando: dependem dos serviços com as regras do jogo.
- O custo do nível está em `XP_POR_NIVEL`, em `services/calculos.js`, e precisa ser igual ao do CHECK de `personagens.xp` no banco.
- Para incluir um catálogo, descreva a tabela em `services/tabelas.js`; `npm run test:db` confere a descrição com o banco.

## Estrutura

- `docs/MEMORIA_PROJETO.md` — estado compartilhado do que está implementado, pendente e planejado; agentes devem mantê-lo atualizado.
- `.github/copilot-instructions.md` — instruções do workspace para todos os agentes consultarem e sincronizarem a memória.
- `.github/agents/project-memory.agent.md` — agente especializado em manutenção dessa documentação.
- `parser/` — texto → AST (recursão descendente; o que sobra depois da expressão vira o rótulo).
- `roller/` — AST → resultado (rolagem, drop/keep, explosão, limites).
- `formatter/` — resultado → texto no formato do Rollem.
- `db.js` — conexão, consultas parametrizadas e transações do PostgreSQL do NBM.
- `services/` — regras do NBM (pessoas, fichas, catálogos, recompensas), sem depender do Discord.
- `bot/nbm/` — comandos de barra do NBM: definição, telas e tratamento.
- `scripts/verificar-banco.js` — confere a conexão e as tabelas (`npm run db:check`).
- `bot/handle.js` — decide se uma mensagem é rolagem (sem depender do Discord, por isso é testável).
- `bot/bot.js` — conexão com o Discord (intents, cargo de prefixo, envio da resposta).
- `test/` — testes automatizados (`npm test`; com PostgreSQL real, `npm run test:db`).
- `main.js` e `data/guildPrefixes.json` são restos do protótipo e **não são usados** pelo bot.
