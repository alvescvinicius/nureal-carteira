import { Router } from 'express';
import { z } from 'zod';
import { testarFonte } from '../services/cotacoes.service';
import { atualizarFonte, buscarFonte, criarFonte, excluirFonte, listarFontesTela, reordenarFontes, TIPOS_FONTE } from '../services/fontes.service';
import { validar } from './http';

/** Fontes de cotações (Configurações): ordem, ligar/desligar, token e teste. */
export const fontesRoutes = Router();

const id = z.coerce.number().int().positive();
const campos = {
  nome: z.string().trim().min(1).max(80),
  token: z.string().trim().max(300).nullable(),
  ativa: z.boolean(),
  usarCotacao: z.boolean(),
  usarHistorico: z.boolean(),
};

fontesRoutes.get('/', (_req, res) => {
  res.json({ tipos: TIPOS_FONTE, fontes: listarFontesTela() });
});

fontesRoutes.post('/', async (req, res) => {
  const body = validar(z.object({ tipo: z.enum(TIPOS_FONTE), ...campos, token: campos.token.optional(), ativa: campos.ativa.optional(), usarCotacao: campos.usarCotacao.optional(), usarHistorico: campos.usarHistorico.optional() }), req.body);
  await criarFonte(body);
  res.status(201).json({ fontes: listarFontesTela() });
});

fontesRoutes.put('/ordem', async (req, res) => {
  const { ids } = validar(z.object({ ids: z.array(id).min(1).max(50) }), req.body);
  await reordenarFontes(ids);
  res.json({ fontes: listarFontesTela() });
});

fontesRoutes.put('/:id', async (req, res) => {
  const body = validar(z.object(campos).partial(), req.body);
  await atualizarFonte(validar(id, req.params.id), body);
  res.json({ fontes: listarFontesTela() });
});

fontesRoutes.delete('/:id', async (req, res) => {
  await excluirFonte(validar(id, req.params.id));
  res.json({ fontes: listarFontesTela() });
});

fontesRoutes.post('/:id/testar', async (req, res) => {
  const f = buscarFonte(validar(id, req.params.id));
  if (!f) throw Object.assign(new Error('Fonte não encontrada.'), { status: 404 });
  const { ticker } = validar(z.object({ ticker: z.string().trim().min(1).max(20).optional() }), req.body ?? {});
  res.json(await testarFonte(f, ticker?.toUpperCase()));
});
