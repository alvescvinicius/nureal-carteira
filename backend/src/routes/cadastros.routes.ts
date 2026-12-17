import { executarPendentes, manterCdiDosCenarios, tickersEmCenarios } from '../services/laboratorio.service';
import { Router } from 'express';
import { z } from 'zod';
import { classificarAtivo } from '../domain/classificacao';
import { CATEGORIAS, TIPOS_ATIVO } from '../domain/types';
import { calcularTudo, registrarSnapshotHoje } from '../services/carteira.service';
import { atualizarCotacoesBrapi, atualizarCotacoesSeAntigas, statusCotacoes } from '../services/cotacoes.service';
import * as repo from '../services/repositorio';
import { validar } from './http';

export const cadastrosRoutes = Router();

/* Ativos */
cadastrosRoutes.get('/ativos', async (_req, res) => {
  res.json([...(await repo.listarAtivos()).values()].sort((a, b) => a.ticker.localeCompare(b.ticker)));
});

const ativoSchema = z.object({
  nome: z.string().max(255).optional(),
  tipo: z.enum(TIPOS_ATIVO as [string, ...string[]]).optional(),
  setor: z.string().max(100).nullish(),
  /** fração: 0.15 = 15%; null limpa */
  aliquotaIr: z.number().min(0).max(1).nullable().optional(),
  /** true remove o ativo da carteira (reversível com false) */
  ignorado: z.boolean().optional(),
});
cadastrosRoutes.put('/ativos/:ticker', async (req, res) => {
  const dados = validar(ativoSchema, req.body);
  await repo.salvarAtivo(String(req.params.ticker).toUpperCase(), dados as never);
  if (dados.ignorado !== undefined) await registrarSnapshotHoje();
  res.json((await repo.listarAtivos()).get(String(req.params.ticker).toUpperCase()));
});

/* Cotações */
cadastrosRoutes.get('/cotacoes', async (_req, res) => {
  res.json(await repo.listarCotacoesDetalhe());
});

cadastrosRoutes.put('/cotacoes/:ticker', async (req, res) => {
  const { preco } = validar(z.object({ preco: z.number().positive() }), req.body);
  await repo.salvarCotacao(String(req.params.ticker).toUpperCase(), preco);
  await registrarSnapshotHoje();
  res.json({ ticker: req.params.ticker, preco });
});

cadastrosRoutes.get('/cotacoes/status', async (_req, res) => {
  res.json(await statusCotacoes());
});

/** Sem corpo: atualiza todas as posições abertas de renda variável. Com `{ tickers: [...] }`: só esses. */
cadastrosRoutes.post('/cotacoes/atualizar', async (req, res) => {
  const { tickers: pedidos } = validar(z.object({ tickers: z.array(z.string().min(1)).max(200).optional() }), req.body ?? {});
  let tickers = pedidos;
  if (!tickers?.length) {
    const { carteira } = await calcularTudo();
    tickers = carteira.posicoes
      .filter((p) => p.quantidade > 0 && ['ACAO', 'FII', 'ETF', 'BDR'].includes(p.tipo))
      .map((p) => p.ticker);
  }
  res.json(await atualizarCotacoesBrapi(tickers));
});

/** Ativos de renda variável das posições abertas e dos cenários: os que a atualização automática mantém em dia. */
async function tickersParaCotar() {
  const { carteira } = await calcularTudo();
  const reais = carteira.posicoes
    .filter((p) => p.quantidade > 0 && ['ACAO', 'FII', 'ETF', 'BDR'].includes(p.tipo))
    .map((p) => p.ticker);
  // Os ativos dos cenários também: o patrimônio deles acompanha o pregão como o da carteira real
  return [...reais, ...(await tickersEmCenarios())];
}

/**
 * O servidor confere a cada 5 min e só busca o que passou da idade máxima (1 h no pregão; fora dele, só o fechamento).
 * Assim as cotações ficam em dia mesmo com o app fechado, e abrir ou recarregar a página não dispara busca.
 */
export function agendarCotacoesAutomaticas() {
  const rodar = () => {
    void tickersParaCotar()
      .then((t) => atualizarCotacoesSeAntigas(t))
      .then((r) => r.executou && console.log(`Cotações automáticas: ${r.atualizadas} atualizada(s)${r.falhas.length ? `, ${r.falhas.length} falha(s)` : ''}${r.motivo ? ` (${r.motivo})` : ''}.`))
      .catch((e) => console.error('Cotações automáticas:', (e as Error).message));
  };
  setTimeout(rodar, 20_000);
  setInterval(rodar, 5 * 60_000).unref();
}

/** Chamado pelo app a cada hora: atualiza só as cotações velhas das posições abertas e dos cenários. */
cadastrosRoutes.post('/cotacoes/atualizar-automatico', async (_req, res) => {
  const r = await atualizarCotacoesSeAntigas(await tickersParaCotar());
  // Com cotações novas, as estratégias avançam e o CDI do caixa fica em dia. Espera terminar para que a tela,
  // ao recarregar, já mostre as operações novas.
  const exec = await executarPendentes({ intervaloMinimoMs: 60_000 });
  const cdi = await manterCdiDosCenarios();
  const mudou = r.atualizadas + (exec?.novas ?? 0) + (cdi ? 1 : 0);
  res.json({ ...r, atualizadas: mudou });
});

/* Movimentações */
cadastrosRoutes.get('/movimentacoes', async (req, res) => {
  const q = validar(
    z.object({
      ticker: z.string().optional(),
      categoria: z.enum(CATEGORIAS as [string, ...string[]]).optional(),
      ano: z.coerce.number().int().optional(),
      mes: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
      limite: z.coerce.number().int().min(1).max(500).default(50),
      pagina: z.coerce.number().int().min(1).default(1),
    }),
    req.query,
  );
  res.json(await repo.buscarMovimentacoes({ ...q, ticker: q.ticker?.toUpperCase(), categoria: q.categoria as never }));
});

const movSchema = z.object({
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  categoria: z.enum(CATEGORIAS as [string, ...string[]]),
  ticker: z.string().min(1).transform((s) => s.trim().toUpperCase()),
  quantidade: z.number().min(0),
  preco: z.number().min(0).nullish(),
  valor: z.number().min(0).nullish(),
  taxas: z.number().min(0).default(0),
  entradaSaida: z.enum(['CREDITO', 'DEBITO']).nullish(),
  instituicao: z.string().max(160).optional(),
  observacao: z.string().max(255).optional(),
  aliquotaIr: z.number().min(0).max(1).nullable().optional(),
});

cadastrosRoutes.post('/movimentacoes', async (req, res) => {
  const m = validar(movSchema, req.body);
  const ativos = await repo.listarAtivos();
  const { aliquotaIr, ...mov } = m;
  if (!ativos.has(m.ticker)) {
    await repo.salvarAtivo(m.ticker, { nome: '', tipo: classificarAtivo(m.ticker, '', m.categoria as never), aliquotaIr });
  } else if (aliquotaIr !== undefined) {
    await repo.salvarAtivo(m.ticker, { aliquotaIr });
  }
  const entradaSaida = m.entradaSaida ?? (['VENDA', 'RESGATE'].includes(m.categoria) ? 'DEBITO' : 'CREDITO');
  const id = await repo.inserirMovimentacaoManual({
    ...mov,
    categoria: m.categoria as never,
    preco: m.preco ?? null,
    valor: m.valor ?? null,
    entradaSaida,
  });
  res.status(201).json({ id });
});

cadastrosRoutes.patch('/movimentacoes/:id', async (req, res) => {
  const d = validar(z.object({ taxas: z.number().min(0), observacao: z.string().max(255).nullish() }), req.body);
  await repo.atualizarTaxas(Number(req.params.id), d.taxas, d.observacao);
  res.status(204).end();
});

cadastrosRoutes.delete('/movimentacoes/:id', async (req, res) => {
  await repo.excluirMovimentacao(Number(req.params.id));
  res.status(204).end();
});
