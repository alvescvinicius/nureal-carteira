import { Router } from 'express';
import { z } from 'zod';
import { calcularCarteira } from '../domain/carteira';
import { calcularIR } from '../domain/imposto';
import { calcularProgressoMeta } from '../domain/metas';
import { planejarMeta, simular } from '../domain/simulacao';
import { mesDe } from '../domain/util';
import { carregarContexto } from '../services/carteira.service';
import { anoQuery, validar } from './http';

export const simulacaoRoutes = Router();

const opSchema = z.object({
  ticker: z.string().min(1).transform((s) => s.trim().toUpperCase()),
  tipo: z.enum(['COMPRA', 'VENDA']),
  quantidade: z.number().positive(),
  preco: z.number().positive().optional(),
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  taxas: z.number().min(0).optional(),
});

const simSchema = z.object({
  ano: z.number().int().optional(),
  operacoes: z.array(opSchema).min(1).max(50),
});

simulacaoRoutes.post('/', async (req, res) => {
  const body = validar(simSchema, req.body);
  const ano = body.ano ?? new Date().getFullYear();
  const ctx = await carregarContexto(ano);
  const operacoes = body.operacoes.map((o) => {
    const preco = o.preco ?? ctx.cotacoes.get(o.ticker);
    if (!preco) throw Object.assign(new Error(`Informe o preço de ${o.ticker} (sem cotação cadastrada).`), { status: 400 });
    return { ...o, preco, data: o.data ?? ctx.hoje };
  });
  res.json(simular(ctx, operacoes, ano));
});

/** Sugestões de venda para atingir a meta do ano, priorizando lucro isento no mês corrente. */
simulacaoRoutes.get('/plano-meta', async (req, res) => {
  const ano = validar(anoQuery, req.query.ano) ?? new Date().getFullYear();
  const ctx = await carregarContexto(ano);
  const carteira = calcularCarteira(ctx.movimentacoes, ctx.ativos, ctx.cotacoes);
  const ir = calcularIR(carteira.vendas, carteira.proventos, ctx.configIR, mesDe(ctx.hoje));
  const progresso = calcularProgressoMeta(ano, ctx.meta, carteira, ir, ctx.hoje);
  const vendasAcoesMes = ir.meses.find((m) => m.mes === mesDe(ctx.hoje))?.vendasAcoes ?? 0;
  const alvo = req.query.alvo !== undefined ? Number(req.query.alvo) : progresso.faltante;
  res.json({ progresso, ...planejarMeta(carteira, vendasAcoesMes, alvo, ctx.configIR) });
});
