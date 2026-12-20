import { Router } from 'express';
import { z } from 'zod';
import { TIPOS_OP_VIRTUAL } from '../domain/laboratorio';
import * as lab from '../services/laboratorio.service';
import { validar } from './http';

export const laboratorioRoutes = Router();

const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'data no formato AAAA-MM-DD');
const id = z.coerce.number().int().positive();
const nome = z.string().trim().min(1).max(120);

/** Fatia do patrimônio de uma estratégia: % do patrimônio ou valor fixo em R$. */
const fatia = z.object({ tipo: z.enum(['PCT', 'VALOR']), valor: z.number().positive() }).refine((f) => f.tipo !== 'PCT' || f.valor <= 100, {
  message: 'a fatia em % vai até 100', path: ['valor'],
});

/* ---------- Estratégias ---------- */

laboratorioRoutes.get('/estrategias/tipos', (_req, res) => {
  res.json(lab.tiposEstrategia());
});

/** Explica em português o que a estratégia faz com estes parâmetros (atualiza enquanto se edita). */
laboratorioRoutes.post('/estrategias/explicar', (req, res) => {
  const b = validar(z.object({ tipo: z.string(), parametros: z.unknown() }), req.body);
  res.json(lab.explicarEstrategia(b.tipo, b.parametros));
});

laboratorioRoutes.get('/estrategias', async (_req, res) => {
  res.json(await lab.listarEstrategias());
});

laboratorioRoutes.post('/estrategias', async (req, res) => {
  const body = validar(
    z.object({ nome, tipo: z.string().min(1), descricao: z.string().max(500).nullish(), parametros: z.unknown() }),
    req.body,
  );
  res.status(201).json(await lab.criarEstrategia(body));
});

/** Altera a estratégia. Padrão: refaz desde o início os cenários que a usam (`reprocessar: false` = daqui para frente). */
laboratorioRoutes.put('/estrategias/:id', async (req, res) => {
  const body = validar(
    z.object({ nome: nome.optional(), descricao: z.string().max(500).nullish(), parametros: z.unknown(), reprocessar: z.boolean().default(true) }),
    req.body,
  );
  res.json(await lab.atualizarEstrategia(validar(id, req.params.id), body));
});

/** Cópia da estratégia (mesmo tipo e parâmetros), com nome "<nome> (cópia)" se não vier outro. */
laboratorioRoutes.post('/estrategias/:id/duplicar', async (req, res) => {
  const body = validar(z.object({ nome: nome.optional(), parametros: z.record(z.string(), z.unknown()).optional() }), req.body ?? {});
  res.status(201).json(await lab.duplicarEstrategia(validar(id, req.params.id), body.nome, body.parametros));
});

/** Desativa/reativa a estratégia em todos os cenários que a usam. */
laboratorioRoutes.post('/estrategias/:id/desativar', async (req, res) => {
  res.json(await lab.ativarEstrategia(validar(id, req.params.id), false));
});
laboratorioRoutes.post('/estrategias/:id/reativar', async (req, res) => {
  res.json(await lab.ativarEstrategia(validar(id, req.params.id), true));
});

laboratorioRoutes.delete('/estrategias/:id', async (req, res) => {
  await lab.excluirEstrategia(validar(id, req.params.id));
  res.status(204).end();
});

/* ---------- Carteiras virtuais (cenários) ---------- */

/** Backtest dos últimos 12 meses de cada cenário (carteira de hoje + estratégias ativas), para os cartões. */
laboratorioRoutes.get('/carteiras/backtest-anual', async (_req, res) => {
  res.json(await lab.backtestAnual());
});

laboratorioRoutes.get('/carteiras', async (_req, res) => {
  await lab.pendentesSemTravar(); // estratégias em dia antes de mostrar (só trabalha se fechou pregão novo)
  res.json(await lab.resumoCarteiras());
});

/** Ordens das estratégias: as decididas no último fechamento e a prévia com as cotações de agora (não grava nada). */
laboratorioRoutes.get('/sinais', async (_req, res) => {
  res.json(await lab.previaSinais());
});

/** Histórico das ordens já executadas pelas estratégias (padrão: últimos 90 dias). */
laboratorioRoutes.get('/ordens-executadas', async (req, res) => {
  const q = validar(z.object({ desde: data.optional(), limite: z.coerce.number().int().min(1).max(2000).optional() }), req.query);
  const desde = q.desde ?? new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
  res.json(await lab.ordensExecutadas(desde, q.limite));
});

/** Situação da execução automática das estratégias. */
laboratorioRoutes.get('/execucao-automatica', async (_req, res) => {
  res.json(lab.statusExecucaoAutomatica());
});

laboratorioRoutes.post('/carteiras', async (req, res) => {
  const body = validar(
    z.object({
      nome,
      descricao: z.string().max(500).nullish(),
      origem: z.enum(['ZERADA', 'CLONE']),
      dataInicio: data.optional(),
      capitalInicial: z.number().positive().optional(),
      caixaExtra: z.number().min(0).optional(),
      caixaPctCdi: z.number().min(0).max(300).optional(),
      custoOperacaoPct: z.number().min(0).max(10).optional(),
      carenciaVendaDias: z.number().int().min(0).max(365).optional(), valorMinimoOperacao: z.number().min(0).max(1_000_000).optional(),
      estrategiaVersaoId: z.number().int().positive().nullish(),
      estrategiaVersaoIds: z.array(z.number().int().positive()).max(20).optional(),
      fatias: z.record(z.string(), fatia.nullable()).optional(),
      incluirRendaFixa: z.boolean().optional(),
      buscarCotacoes: z.boolean().optional(),
      acompanharReal: z.boolean().optional(),
    }),
    req.body,
  );
  res.status(201).json(await lab.criarCarteira(body));
});

laboratorioRoutes.get('/carteiras/:id', async (req, res) => {
  await lab.pendentesSemTravar();
  res.json(await lab.detalheCarteira(validar(id, req.params.id)));
});

laboratorioRoutes.put('/carteiras/:id', async (req, res) => {
  const body = validar(
    z.object({
      nome: nome.optional(), descricao: z.string().max(500).nullish(), arquivada: z.boolean().optional(),
      caixaPctCdi: z.number().min(0).max(300).optional(), custoOperacaoPct: z.number().min(0).max(10).optional(),
      carenciaVendaDias: z.number().int().min(0).max(365).optional(), valorMinimoOperacao: z.number().min(0).max(1_000_000).optional(),
      reprocessar: z.boolean().optional(),
    }),
    req.body,
  );
  await lab.atualizarCarteira(validar(id, req.params.id), body);
  res.json(await lab.detalheCarteira(validar(id, req.params.id)));
});

laboratorioRoutes.delete('/carteiras/:id', async (req, res) => {
  await lab.excluirCarteira(validar(id, req.params.id));
  res.status(204).end();
});

/** Cópia exata do cenário (configuração, estratégias, operações). Nome opcional; sem ele, "<nome> (cópia)". */
laboratorioRoutes.post('/carteiras/:id/duplicar', async (req, res) => {
  const body = validar(z.object({ nome: nome.optional() }), req.body ?? {});
  res.status(201).json(await lab.duplicarCarteira(validar(id, req.params.id), body.nome));
});

laboratorioRoutes.get('/carteiras/:id/limite-compra', async (req, res) => {
  const q = validar(z.object({ data: data.optional(), ticker: z.string().trim().max(80).optional() }), req.query);
  res.json(await lab.limiteDeCompra(validar(id, req.params.id), q));
});

laboratorioRoutes.post('/carteiras/:id/operacoes', async (req, res) => {
  const body = validar(
    z.object({
      data: data.optional(),
      tipo: z.enum(TIPOS_OP_VIRTUAL as [string, ...string[]]),
      ticker: z.string().trim().max(80).nullish(),
      quantidade: z.number().positive().optional(),
      preco: z.number().positive().optional(),
      valor: z.number().positive().optional(),
      motivo: z.string().max(255).nullish(),
    }),
    req.body,
  );
  res.status(201).json(await lab.registrarOperacao(validar(id, req.params.id), body as lab.NovaOperacao));
});

/** Edita operação manual ou posição copiada (refaz as estratégias desde o início se o cenário tiver). */
laboratorioRoutes.put('/carteiras/:id/operacoes/:opId', async (req, res) => {
  const body = validar(
    z.object({
      data: data.optional(),
      quantidade: z.number().positive().optional(),
      preco: z.number().positive().optional(),
      valor: z.number().positive().optional(),
      motivo: z.string().max(255).nullish(),
    }),
    req.body,
  );
  res.json(await lab.editarOperacao(validar(id, req.params.id), validar(id, req.params.opId), body));
});

/** Cenário copiado da carteira real vira fictício: as posições copiadas passam a ser operações editáveis. */
laboratorioRoutes.post('/carteiras/:id/tornar-ficticio', async (req, res) => {
  res.json(await lab.tornarFicticio(validar(id, req.params.id)));
});

/** Cenário copiado da carteira real: traz (de novo) tudo o que a carteira real fez depois da data de início. */
laboratorioRoutes.post('/carteiras/:id/acompanhar-real', async (req, res) => {
  res.json(await lab.acompanharCarteiraReal(validar(id, req.params.id)));
});

/** `?refazer=true`: recalcula as estratégias sem a operação excluída. */
laboratorioRoutes.delete('/carteiras/:id/operacoes/:opId', async (req, res) => {
  await lab.excluirOperacao(validar(id, req.params.id), validar(id, req.params.opId), req.query.refazer === 'true');
  res.status(204).end();
});

/** Adiciona uma estratégia ao cenário. `desde`: AAAA-MM-DD, 'inicio' (desde o início do cenário) ou omitido (hoje). */
laboratorioRoutes.post('/carteiras/:id/estrategias', async (req, res) => {
  const body = validar(
    z.object({ estrategiaVersaoId: z.number().int().positive(), desde: z.union([data, z.literal('inicio'), z.literal('hoje')]).nullish(), fatia: fatia.nullish() }),
    req.body,
  );
  res.status(201).json(await lab.adicionarEstrategia(validar(id, req.params.id), body.estrategiaVersaoId, body.desde ?? null, body.fatia ?? null));
});

/** Define (ou tira, com `fatia: null`) a fatia do patrimônio de uma estratégia do cenário. Refaz o cenário desde o início. */
laboratorioRoutes.put('/carteiras/:id/estrategias/:ceId/fatia', async (req, res) => {
  const body = validar(z.object({ fatia: fatia.nullable() }), req.body);
  res.json(await lab.definirFatia(validar(id, req.params.id), validar(id, req.params.ceId), body.fatia));
});

/** Altera os parâmetros da estratégia a partir do cenário. `desde`: 'inicio' (padrão, refaz os cenários que a usam) ou 'hoje'. */
laboratorioRoutes.post('/carteiras/:id/estrategias/:ceId/parametros', async (req, res) => {
  const body = validar(z.object({ parametros: z.unknown(), desde: z.enum(['inicio', 'hoje']).nullish() }), req.body);
  res.json(await lab.trocarParametros(validar(id, req.params.id), validar(id, req.params.ceId), body.parametros, body.desde ?? 'inicio'));
});

/** Desativa a estratégia no cenário (para de decidir; as operações feitas por ela continuam no livro). */
laboratorioRoutes.delete('/carteiras/:id/estrategias/:ceId', async (req, res) => {
  await lab.desativarEstrategia(validar(id, req.params.id), validar(id, req.params.ceId));
  res.status(204).end();
});

laboratorioRoutes.post('/carteiras/:id/executar', async (req, res) => {
  res.json(await lab.executar(validar(id, req.params.id)));
});

laboratorioRoutes.post('/carteiras/:id/reprocessar', async (req, res) => {
  res.json(await lab.reprocessar(validar(id, req.params.id)));
});

laboratorioRoutes.get('/carteiras/:id/proposta', async (req, res) => {
  res.json(await lab.proposta(validar(id, req.params.id)));
});

/** Busca cotações/CDI na brapi para tudo o que os cenários usam e roda todas as estratégias. */
laboratorioRoutes.post('/atualizar', async (_req, res) => {
  res.json(await lab.atualizarEExecutar());
});

/** Só roda as estratégias com os dados que já estão no banco (rápido; não chama a brapi). */
laboratorioRoutes.post('/executar', async (_req, res) => {
  res.json(await lab.executarTodas());
});

/** Backtest de simulação: como as estratégias teriam se comportado desde `inicio`. Não grava nada. */
const configBacktest = z
  .object({
    periodo: z.enum(['1m', '3m', '6m', 'ano', '1a', '2a', '3a', '5a', 'data']).optional(),
    inicio: data.optional(),
    versaoIds: z.array(z.number().int().positive()).max(20).default([]),
    partida: z.enum(['REAL', 'CENARIO', 'CAPITAL', 'ALOCACAO']),
    cenarioId: z.number().int().positive().optional(),
    capital: z.number().positive().optional(),
    alocacao: z.array(z.object({ ticker: z.string().trim().toUpperCase().min(2).max(20), percentual: z.number().positive().max(100) })).max(40).optional(),
    caixaPctCdi: z.number().min(0).max(300).optional(),
    custoOperacaoPct: z.number().min(0).max(10).optional(),
    carenciaVendaDias: z.number().int().min(0).max(365).optional(), valorMinimoOperacao: z.number().min(0).max(1_000_000).optional(),
    parametros: z.record(z.string(), z.unknown()).optional(),
    fatias: z.record(z.string(), fatia.nullable()).optional(),
    ativos: z.array(z.string().trim().toUpperCase().min(2).max(20)).max(60).optional(),
  })
  .refine((c) => (c.periodo && c.periodo !== 'data') || c.inicio, { message: 'informe a data de início', path: ['inicio'] })
  .refine((c) => c.partida !== 'CAPITAL' || c.versaoIds.length > 0, { message: 'com capital só em caixa, escolha ao menos uma estratégia', path: ['versaoIds'] });

/** Simulação avulsa (nada é gravado). */
laboratorioRoutes.post('/backtest', async (req, res) => {
  const c = validar(configBacktest, req.body);
  res.json(await lab.backtest({ ...c, inicio: lab.resolverInicio(c) }));
});

/** Guarda a configuração da tela de backtest do cenário (usada no backtest do cartão). */
laboratorioRoutes.put('/carteiras/:id/config-backtest', async (req, res) => {
  const c = validar(configBacktest, req.body);
  await lab.salvarConfigBacktest(validar(id, req.params.id), c);
  res.status(204).end();
});

/** Procura a combinação de estratégia e parâmetros que mais rendeu no período (nada é gravado). */
laboratorioRoutes.post('/otimizar', async (req, res) => {
  const b = validar(
    z.object({
      config: configBacktest,
      tipos: z.array(z.string()).min(1).max(10),
      ativos: z.array(z.string().trim().toUpperCase().min(2).max(20)).min(1).max(10),
      maximoPorTipo: z.number().int().min(10).max(1000).optional(),
    }),
    req.body,
  );
  res.json(await lab.otimizar(b));
});

/** Começa a testar as combinações das estratégias salvas (e, se pedido, dos parâmetros delas); a tela acompanha pelo id. */
laboratorioRoutes.post('/combinar', async (req, res) => {
  const b = validar(
    z.object({
      config: configBacktest,
      versaoIds: z.array(z.number().int().positive()).min(1).max(lab.MAXIMO_COMBINAR),
      aplicarAosAtivos: z.boolean().default(true),
      ajustarParametros: z.boolean().default(false),
      ajustarCenario: z.boolean().default(false),
      atuais: z.array(z.number().int().positive()).max(50).optional(),
    }),
    req.body,
  );
  res.status(202).json({ id: lab.iniciarCombinacao(b) });
});

laboratorioRoutes.get('/combinar/:id', async (req, res) => {
  res.json(lab.estadoCombinacao(String(req.params.id)));
});

/* ---------- Simulações salvas ---------- */

const backtestSalvo = z.object({ nome, descricao: z.string().max(500).nullish(), config: configBacktest });

laboratorioRoutes.get('/backtests', async (_req, res) => {
  res.json(await lab.listarBacktests());
});
laboratorioRoutes.post('/backtests', async (req, res) => {
  res.status(201).json(await lab.salvarBacktest(validar(backtestSalvo, req.body)));
});
laboratorioRoutes.put('/backtests/:id', async (req, res) => {
  res.json(await lab.salvarBacktest(validar(backtestSalvo, req.body), validar(id, req.params.id)));
});
laboratorioRoutes.delete('/backtests/:id', async (req, res) => {
  await lab.excluirBacktest(validar(id, req.params.id));
  res.status(204).end();
});
laboratorioRoutes.post('/backtests/:id/simular', async (req, res) => {
  res.json(await lab.simularBacktestSalvo(validar(id, req.params.id)));
});
/** Cria um cenário com a partida e as estratégias da simulação (passa a ser acompanhado a cada pregão). */
laboratorioRoutes.post('/backtest/cenario', async (req, res) => {
  res.status(201).json(await lab.cenarioDeBacktest(validar(z.object({ nome, descricao: z.string().max(500).nullish(), config: configBacktest }), req.body)));
});

/* ---------- Comparação e ranking ---------- */

/**
 * `?ids=real,3,5&ativos=BOVA11,IBOV&cdi=100&de=AAAA-MM-DD&rendaFixa=true`
 * ids = carteira real e cenários; ativos = qualquer ticker da B3 ou índice (IBOV); cdi = % do CDI (0 = sem linha).
 * Sem `de`, compara desde a carteira mais antiga escolhida.
 */
laboratorioRoutes.get('/comparar', async (req, res) => {
  const q = validar(
    z.object({
      ids: z.string().default('real'),
      ativos: z.string().default(''),
      cdi: z.coerce.number().min(0).max(300).default(100),
      de: data.optional(),
      rendaFixa: z.enum(['true', 'false']).default('true'),
    }),
    req.query,
  );
  const ids = q.ids.split(',').map((s) => s.trim()).filter(Boolean).map((s) => (s === 'real' ? 'real' : validar(id, s))) as lab.IdComparacao[];
  const ativos = q.ativos.split(',').map((s) => s.trim().toUpperCase()).filter((s) => /^[A-Z0-9^]{2,12}$/.test(s));
  await lab.pendentesSemTravar(); // todas as telas com as estratégias no mesmo ponto
  res.json(await lab.comparar({ carteiras: ids, ativos, cdiPct: q.cdi, de: q.de ?? null, incluirRendaFixa: q.rendaFixa === 'true' }));
});

/** Rentabilidade por período, mês a mês e por ativo. `:serie` = real ou id do cenário. */
laboratorioRoutes.get('/rentabilidade/:serie', async (req, res) => {
  const s = String(req.params.serie);
  await lab.pendentesSemTravar();
  res.json(await lab.rentabilidade(s === 'real' ? 'real' : validar(id, s)));
});

laboratorioRoutes.get('/ranking', async (req, res) => {
  const { janela, de } = validar(z.object({ janela: z.enum(['mes', '3m', '6m', '12m', 'ano', 'total']).default('total'), de: data.optional() }), req.query);
  await lab.pendentesSemTravar();
  res.json(await lab.ranking(janela, de));
});
