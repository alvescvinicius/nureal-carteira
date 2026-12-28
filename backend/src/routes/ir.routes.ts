import { Router } from 'express';
import { z } from 'zod';
import { calcularTudo } from '../services/carteira.service';
import * as repo from '../services/repositorio';
import { anoQuery, validar } from './http';
import { round2 } from '../domain/util';
import { avisosIR, montarDarfs } from '../domain/relatorioDarf';

export const irRoutes = Router();

irRoutes.get('/ir', async (req, res) => {
  const ano = validar(anoQuery, req.query.ano);
  const { ir, ctx, carteira } = await calcularTudo();
  const anoRef = ano ?? Number(ctx.hoje.slice(0, 4));
  const meses = ir.meses.filter((m) => m.mes.startsWith(String(anoRef)));
  res.json({
    ano: anoRef,
    config: ctx.configIR,
    meses,
    resumo: {
      vendasAcoes: round2(meses.reduce((s, m) => s + m.vendasAcoes, 0)),
      lucroIsento: round2(meses.reduce((s, m) => s + m.lucroIsento, 0)),
      impostoDevido: round2(meses.reduce((s, m) => s + m.impostoDevido, 0)),
      irRendaFixa: round2(meses.reduce((s, m) => s + m.irRendaFixa, 0)),
      impostoTotal: round2(meses.reduce((s, m) => s + m.impostoTotal, 0)),
      darfs: round2(meses.reduce((s, m) => s + m.darf, 0)),
      irrf: round2(meses.reduce((s, m) => s + m.irrf, 0)),
    },
    darfs: montarDarfs(meses, ctx.hoje),
    avisos: avisosIR(carteira.vendas, ctx.movimentacoes, ctx.ativos).filter((a) => a.mes.startsWith(String(anoRef))),
    /** Vendas de bolsa do ano, para conferir o DARF com as notas de corretagem. */
    vendas: carteira.vendas
      .filter((v) => v.mes.startsWith(String(anoRef)) && ['ACAO', 'FII', 'ETF', 'BDR'].includes(v.tipo))
      .map((v) => ({
        data: v.data, mes: v.mes, ticker: v.ticker, tipo: v.tipo, quantidade: v.quantidade, dayTrade: v.dayTrade,
        valorBruto: round2(v.valorBruto ?? v.valorVenda), valorVenda: round2(v.valorVenda), custo: round2(v.custo), lucro: round2(v.lucro),
      })),
    alertasDividendos: ir.alertasDividendos.filter((a) => a.mes.startsWith(String(anoRef))),
  });
});

const configSchema = z.object({
  prejuizoInicialComum: z.number().min(0).optional(),
  prejuizoInicialFII: z.number().min(0).optional(),
  prejuizoInicialDT: z.number().min(0).optional(),
  limiteIsencaoAcoes: z.number().min(0).optional(),
});

irRoutes.get('/configuracoes/ir', async (_req, res) => {
  res.json(await repo.buscarConfigIR());
});

irRoutes.put('/configuracoes/ir', async (req, res) => {
  await repo.salvarConfigIR(validar(configSchema, req.body));
  res.json(await repo.buscarConfigIR());
});
