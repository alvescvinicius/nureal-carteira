import { Router } from 'express';
import { z } from 'zod';
import { calcularTudo } from '../services/carteira.service';
import * as repo from '../services/repositorio';
import { validar } from './http';

export const metasRoutes = Router();

const metaSchema = z.object({
  valor: z.number().positive(),
  incluiProventos: z.boolean().default(true),
  incluiLucroRealizado: z.boolean().default(true),
  descontaIR: z.boolean().default(true),
  descricao: z.string().max(255).nullish(),
});

metasRoutes.get('/', async (_req, res) => {
  res.json(await repo.listarMetas());
});

metasRoutes.get('/:ano/progresso', async (req, res) => {
  const ano = Number(req.params.ano);
  const { meta } = await calcularTudo(ano);
  res.json(meta);
});

metasRoutes.put('/:ano', async (req, res) => {
  const ano = z.coerce.number().int().min(2000).max(2100).parse(req.params.ano);
  const dados = validar(metaSchema, req.body);
  await repo.salvarMeta({ ano, ...dados });
  const { meta } = await calcularTudo(ano);
  res.json(meta);
});

metasRoutes.delete('/:ano', async (req, res) => {
  await repo.excluirMeta(Number(req.params.ano));
  res.status(204).end();
});
