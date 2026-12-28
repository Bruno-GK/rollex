Bot instructions

Run:

1. Install deps:

```bash
npm install
```

2. Start bot (set environment token):

```bash
set ROLLEX_TOKEN=your_token_here   # windows powershell: $env:ROLLEX_TOKEN
npm start
```

Commands:
- `!rollem-setprefix <prefix>` (must have Manage Guild) to set/clear a guild prefix.

Behavior:
- Detects inline bracket rolls like `I attack [1d20+5]`.
- Detects plain expressions like `4d6dl1` when no prefix is configured.
- Respects guild prefix if configured.
