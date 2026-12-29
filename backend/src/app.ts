import cors from 'cors';
import express from 'express';
import { env } from './config/env';
import { cadastrosRoutes } from './routes/cadastros.routes';
import { fontesRoutes } from './routes/fontes.routes';
import { carteiraRoutes } from './routes/carteira.routes';
import { tratarErros } from './routes/http';
import { agenteRoutes } from './routes/agente.routes';
import { authRoutes, exigirLogin } from './routes/auth.routes';
import { importacaoRoutes } from './routes/importacao.routes';
import { irRoutes } from './routes/ir.routes';
import { laboratorioRoutes } from './routes/laboratorio.routes';

export function criarApp() {
  const app = express();
  app.set('trust proxy', env.confiarProxies); // atrás do proxy (nginx/Caddy): IP real do visitante para o limite de tentativas
  app.disable('x-powered-by');
  app.use(cors({ origin: env.corsOrigin.split(','), credentials: true }));
  app.use(express.json({ limit: '2mb' }));

  // Respostas da API sempre frescas: o navegador nunca reaproveita uma resposta antiga
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  app.use('/api/auth', authRoutes);
  app.use('/api', exigirLogin); // com LOGIN_OBRIGATORIO=true, o resto da API só com sessão
  app.use('/api/agente', agenteRoutes); // sessão sempre obrigatória, conferida na própria rota
  app.use('/api/importacoes', importacaoRoutes);
  app.use('/api', carteiraRoutes);
  app.use('/api', irRoutes);
  app.use('/api/laboratorio', laboratorioRoutes);
  app.use('/api/fontes-cotacoes', fontesRoutes);
  app.use('/api', cadastrosRoutes);

  app.use(tratarErros);
  return app;
}
