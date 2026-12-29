import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env';
import { PLANO_PEDIDO } from '../domain/agente/contratos';
import { LIMITES, OPERACAO, PROVEDORES } from '../domain/agente/politicas';
import * as config from '../services/agente/config';
import * as conversas from '../services/agente/conversas';
import * as pesquisas from '../services/agente/pesquisas';
import * as propostas from '../services/agente/propostas';
import type { Sessao } from '../services/auth.service';
import { sessaoDe } from './auth.routes';
import { validar } from './http';

/** Agente de pesquisa. Exige sessão sempre, mesmo com LOGIN_OBRIGATORIO desligado: tudo aqui é de uma pessoa. */
export const agenteRoutes = Router();

const id = z.coerce.number().int().positive();
const eu = (res: Response) => (res.locals.sessao as Sessao).id;

agenteRoutes.use(async (req: Request, res: Response, next: NextFunction) => {
  if (!env.agente.habilitado) return void res.status(404).json({ erro: 'O agente está desabilitado neste servidor.' });
  const s = await sessaoDe(req);
  if (!s) return void res.status(401).json({ erro: 'O agente só funciona com login.' });
  res.locals.sessao = s;
  next();
});

/** Freio das ações que gastam dinheiro no provedor. */
const pedidos = new Map<number, number[]>();
function freio(_req: Request, res: Response, next: NextFunction) {
  const agora = Date.now();
  const l = (pedidos.get(eu(res)) ?? []).filter((t) => t > agora - 600_000);
  if (l.length >= OPERACAO.pedidosPor10Min) return void res.status(429).json({ erro: 'Muitos pedidos em pouco tempo. Espere alguns minutos.' });
  pedidos.set(eu(res), [...l, agora]);
  next();
}

/* ---------- Ajustes ---------- */

const provedor = z.enum(PROVEDORES);

agenteRoutes.get('/config', async (_req, res) => {
  res.json(await config.configDaTela(eu(res)));
});
agenteRoutes.put('/config', async (req, res) => {
  const b = validar(z.strictObject({
    ativo: z.boolean().optional(), provedor: provedor.optional(), modelo: z.string().trim().regex(/^[\w.:\-]{2,100}$/, 'nome de modelo inválido').optional(), limites: LIMITES.optional(), lerCarteira: z.boolean().optional(),
  }), req.body);
  res.json(await config.salvarConfig(eu(res), b));
});
/** A chave só entra: nenhuma rota devolve. */
agenteRoutes.put('/config/chaves/:provedor', async (req, res) => {
  const { chave } = validar(z.strictObject({ chave: z.string().trim().min(16).max(500).regex(/^[\x21-\x7e]+$/, 'a chave tem caracteres inválidos') }), req.body);
  res.json(await config.salvarChave(eu(res), validar(provedor, req.params.provedor), chave));
});
agenteRoutes.delete('/config/chaves/:provedor', async (req, res) => {
  res.json(await config.removerChave(eu(res), validar(provedor, req.params.provedor)));
});
agenteRoutes.post('/config/testar', freio, async (_req, res) => {
  res.json(await config.testarConexao(eu(res)));
});

/* ---------- Pesquisas ---------- */

const limites = z.strictObject({
  custoUsd: z.number().positive().max(1000), chamadas: z.number().int().min(3).max(1000), simulacoes: z.number().int().min(20).max(100_000), experimentos: z.number().int().min(3).max(1000), minutos: z.number().int().min(5).max(10_000),
}).partial();

agenteRoutes.get('/pesquisas', async (req, res) => {
  const q = validar(z.object({
    estado: z.enum(['RASCUNHO', 'ENFILEIRADA', 'EXECUTANDO', 'CONCLUIDA', 'FALHOU', 'CANCELADA', 'LIMITE_ATINGIDO', 'AGUARDANDO_DADOS']).optional(), texto: z.string().trim().max(100).optional(),
    pagina: z.coerce.number().int().min(1).max(10_000).default(1), porPagina: z.coerce.number().int().min(1).max(100).default(20),
  }), req.query);
  res.json(await pesquisas.listarPesquisas(eu(res), q));
});
agenteRoutes.post('/pesquisas', async (req, res) => {
  const b = validar(z.strictObject({ nome: z.string().trim().min(3).max(120), objetivo: z.string().trim().min(10).max(4000), plano: PLANO_PEDIDO, limites: limites.optional(), origemId: id.nullish() }), req.body);
  res.status(201).json(await pesquisas.criarPesquisa(eu(res), b));
});
agenteRoutes.get('/pesquisas/:id', async (req, res) => {
  const pid = validar(id, req.params.id);
  const [pesquisa, lista, acompanhamento] = await Promise.all([pesquisas.detalhePesquisa(eu(res), pid), propostas.listarPropostas(eu(res), pid), propostas.acompanhamentoDa(eu(res), pid)]);
  res.json({ ...pesquisa, propostas: lista, acompanhamento });
});
agenteRoutes.delete('/pesquisas/:id', async (req, res) => {
  await pesquisas.excluirRascunho(eu(res), validar(id, req.params.id));
  res.status(204).end();
});
agenteRoutes.post('/pesquisas/:id/iniciar', freio, async (req, res) => {
  const { impressao } = validar(z.strictObject({ impressao: z.string().length(64) }), req.body);
  res.status(202).json(await pesquisas.iniciarPesquisa(eu(res), validar(id, req.params.id), impressao));
});
agenteRoutes.post('/pesquisas/:id/cancelar', async (req, res) => {
  res.status(202).json(await pesquisas.cancelarPesquisa(eu(res), validar(id, req.params.id)));
});
agenteRoutes.post('/pesquisas/:id/retomar', freio, async (req, res) => {
  const b = validar(z.strictObject({ limites: limites.optional() }), req.body ?? {});
  res.status(202).json(await pesquisas.retomarPesquisa(eu(res), validar(id, req.params.id), b.limites));
});
agenteRoutes.get('/pesquisas/:id/experimentos/:expId', async (req, res) => {
  res.json(await pesquisas.detalheExperimento(eu(res), validar(id, req.params.id), validar(id, req.params.expId)));
});

/* ---------- Propostas ---------- */

agenteRoutes.get('/propostas', async (_req, res) => {
  res.json(await propostas.listarPropostas(eu(res)));
});
/** Aprovar cria um cenário não promovido. Não existe parâmetro para promover. */
agenteRoutes.post('/propostas/:id/aprovar', async (req, res) => {
  const b = validar(z.strictObject({ impressao: z.string().length(64), nome: z.string().trim().min(1).max(120).optional() }), req.body);
  res.json(await propostas.aprovarProposta(eu(res), validar(id, req.params.id), b.impressao, b.nome));
});
agenteRoutes.post('/propostas/:id/rejeitar', async (req, res) => {
  await propostas.rejeitarProposta(eu(res), validar(id, req.params.id));
  res.status(204).end();
});

/* ---------- Conversas ---------- */

const texto = z.string().trim().min(1).max(4000);

agenteRoutes.get('/conversas', async (_req, res) => {
  res.json(await conversas.listarConversas(eu(res)));
});
agenteRoutes.post('/conversas', freio, async (req, res) => {
  const b = validar(z.strictObject({ texto, pesquisaId: id.nullish() }), req.body);
  res.status(202).json({ conversaId: (await conversas.enviarMensagem(eu(res), b)).conversaId });
});
agenteRoutes.get('/conversas/:id', async (req, res) => {
  res.json(await conversas.lerConversa(eu(res), validar(id, req.params.id)));
});
agenteRoutes.post('/conversas/:id/mensagens', freio, async (req, res) => {
  const b = validar(z.strictObject({ texto }), req.body);
  res.status(202).json({ conversaId: (await conversas.enviarMensagem(eu(res), { conversaId: validar(id, req.params.id), texto: b.texto })).conversaId });
});
agenteRoutes.delete('/conversas/:id', async (req, res) => {
  await conversas.excluirConversa(eu(res), validar(id, req.params.id));
  res.status(204).end();
});
