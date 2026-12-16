# Carteira B3 — Frontend (Angular 22)

Telas: Painel, Carteira, Ativo, Metas, Simulador, Imposto de renda, Movimentações e Importar B3.

## Rodar

```bash
# 1) backend (outro terminal): docker compose up -d && cd backend && npm run dev   # API em :3000
# 2) frontend
npm install
npm start        # http://localhost:4200  (proxy /api -> localhost:3000)
```

Build de produção: `npm run build` (saída em `dist/`).
