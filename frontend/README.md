# Carteira B3 — Frontend (Angular 22)

Telas: Carteira, Ativo, Laboratório (cenários e backtest), Comparador, Imposto de renda, Movimentações, Importar B3 e Minha conta.

## Rodar

```bash
# 1) backend (outro terminal): docker compose up -d && cd backend && npm run dev   # API em :3000
# 2) frontend
npm install
npm start        # http://localhost:4200  (proxy /api -> localhost:3000)
```

Build de produção: `npm run build` (saída em `dist/`).

## Visual (sistema de design)

- **Cores, tipo, espaço, raio e sombra** ficam em `src/styles/_tokens.scss`. Use sempre as variáveis `--cor-*` e as escalas; não escreva cores soltas (`#…`, `rgba(…)`) nos componentes.
- **Pontos de quebra**: `src/styles/_midia.scss`. Use `@include celular { … }` em vez de `@media` solto.
- **Estilos globais** por peça: `src/styles/componentes/` (botões, listas, avisos, abas, painéis…), moldura em `src/styles/_layout.scss`. O `src/styles.scss` só junta tudo, na ordem certa.
- **Gráficos**: as cores vêm dos tokens `--grafico-*`, lidas por `src/app/core/tema.ts`.
- **Ícones**: todos em `src/app/ui/icone.component.ts`. Uso: `<svg appIcone="voltar"></svg>`.

### Conferir que uma mudança de CSS não alterou as telas

Com o app e a API rodando:

```bash
npm i --no-save playwright && npx playwright install chromium   # só na primeira vez
APP_CENARIOS=1 APP_ATIVO=PETR4 node scripts/telas/fotografar.mjs fotos/antes
# … faça a mudança …
APP_CENARIOS=1 APP_ATIVO=PETR4 node scripts/telas/fotografar.mjs fotos/depois
node scripts/telas/comparar.mjs fotos/antes fotos/depois
```

O script fotografa cada tela em celular (390 px), tablet (820 px) e desktop (1440 px) e compara o estilo calculado de cada elemento.
