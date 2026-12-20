import { Router } from 'express';
import { z } from 'zod';
import { calcularTudo } from '../services/carteira.service';
import * as repo from '../services/repositorio';
import { anoQuery, validar } from './http';
import { round2 } from '../domain/util';

export const irRoutes = Router();

irRoutes.get('/ir', async (req, res) => {
  const ano = validar(anoQuery, req.query.ano);
  const { ir, ctx } = await calcularTudo();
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
