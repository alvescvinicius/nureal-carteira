import { Router } from 'express';
import { z } from 'zod';
import { hojeISO } from '../domain/util';
import { atualizarCdi } from '../services/cotacoes.service';
import * as rf from '../services/rendaFixa.service';
import { validar } from './http';

export const rendaFixaRoutes = Router();

const registroSchema = z
  .object({
    tituloId: z.number().int().positive().optional(),
    nome: z.string().trim().min(1).max(120).optional(),
    instituicao: z.string().trim().max(120).nullish(),
    tipo: z.string().trim().max(20).optional(),
    /** MANUAL: informa rendimento mensal e IR; CDI: % do CDI (ex.: 100, 120), CDI e IR regressivo vêm do cálculo */
    indexador: z.enum(['MANUAL', 'CDI']).default('MANUAL'),
    percentualCdi: z.number().min(1).max(1000).nullish(),
    isentoIr: z.boolean().optional(),
    data: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD')
      .refine((d) => new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d, 'data inexistente'),
    saldo: z.number().min(0),
    /** rendimento bruto por mês, em % (ex.: 0,95) */
    rendimentoMensalPct: z.number().min(0).max(100).default(0),
    /** IR descontado sobre o rendimento, em % (ex.: 17,5) */
    irPct: z.number().min(0).max(100).default(0),
    /** aporte (+) ou resgate (−) desde o registro anterior */
    aporte: z.number().default(0),
    observacao: z.string().max(255).nullish(),
  })
  .refine((d) => d.tituloId || d.nome, { message: 'informe tituloId ou nome', path: ['nome'] })
  .refine((d) => d.tituloId || d.indexador !== 'CDI' || d.percentualCdi, { message: 'informe o % do CDI (ex.: 100 ou 120)', path: ['percentualCdi'] });

rendaFixaRoutes.get('/', async (_req, res) => {
  res.json(await rf.visaoRendaFixa(hojeISO()));
});

/** Busca o CDI (Banco Central; brapi de reserva) desde a primeira aplicação em títulos CDI (ou dos últimos 60 dias). */
async function sincronizarCdi() {
  const hoje = hojeISO();
  const primeira = (await rf.primeiraAplicacaoCdi()) ?? new Date(Date.parse(hoje) - 60 * 86_400_000).toISOString().slice(0, 10);
  return atualizarCdi(primeira, hoje);
}

rendaFixaRoutes.post('/registros', async (req, res) => {
  const d = validar(registroSchema, req.body);
  const r = await rf.salvarRegistro(d);
  // Título CDI: já traz o CDI para calcular a evolução (se falhar, o registro fica salvo e o aviso orienta)
  let avisoCdi: string | undefined;
  if (d.indexador === 'CDI' || (d.tituloId && (await rf.titulo(d.tituloId))?.indexador === 'CDI')) {
    try {
      await sincronizarCdi();
    } catch (e) {
      avisoCdi = `Registro salvo, mas não consegui buscar o CDI: ${(e as Error).message}`;
    }
  }
  res.status(201).json({ ...r, avisoCdi });
});

rendaFixaRoutes.post('/cdi/atualizar', async (_req, res) => {
  res.json(await sincronizarCdi());
});

rendaFixaRoutes.delete('/registros/:id', async (req, res) => {
  await rf.excluirRegistro(Number(req.params.id));
  res.status(204).end();
});

rendaFixaRoutes.patch('/titulos/:id', async (req, res) => {
  const d = validar(z.object({ nome: z.string().trim().min(1).max(120).optional(), instituicao: z.string().trim().max(120).nullish(), tipo: z.string().trim().max(20).optional() }), req.body);
  await rf.atualizarTitulo(Number(req.params.id), d);
  res.status(204).end();
});

rendaFixaRoutes.delete('/titulos/:id', async (req, res) => {
  await rf.excluirTitulo(Number(req.params.id));
  res.status(204).end();
});
