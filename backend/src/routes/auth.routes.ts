import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env';
import * as auth from '../services/auth.service';
import { validar } from './http';

export const authRoutes = Router();

/** Quem está logado (e se o login é exigido). Público: a tela de login usa. */
authRoutes.get('/eu', async (req, res) => {
  const s = await sessaoDe(req);
  res.json({ exigido: env.auth.obrigatorio, usuario: s?.usuario ?? null });
});

authRoutes.post('/login', async (req, res) => {
  const b = validar(z.object({ usuario: z.string().trim().min(1).max(60), senha: z.string().min(1).max(200) }), req.body);
  const { token, maxAge } = await auth.entrar(b.usuario, b.senha, req.ip ?? '?');
  res.setHeader('Set-Cookie', auth.cookieSessao(token, maxAge));
  res.json({ usuario: b.usuario });
});

authRoutes.post('/logout', (_req, res) => {
  res.setHeader('Set-Cookie', auth.cookieSair());
  res.json({ ok: true });
});

authRoutes.post('/senha', async (req, res) => {
  const s = await sessaoDe(req);
  if (!s) return res.status(401).json({ erro: 'Faça login.' });
  const b = validar(z.object({ atual: z.string().min(1), nova: z.string().min(1).max(200) }), req.body);
  await auth.trocarPropriaSenha(s.id, b.atual, b.nova);
  // a troca invalida as sessões antigas: entra de novo com a senha nova
  const { token, maxAge } = auth.criarToken({ id: s.id, usuario: s.usuario, v: s.v + 1 });
  res.setHeader('Set-Cookie', auth.cookieSessao(token, maxAge));
  res.json({ ok: true });
});

export async function sessaoDe(req: Request): Promise<auth.Sessao | null> {
  if (!env.auth.segredo) return null;
  const s = auth.lerToken(auth.lerCookie(req.headers.cookie, auth.COOKIE));
  return s && (await auth.sessaoValida(s)) ? s : null;
}

/** Protege a API quando LOGIN_OBRIGATORIO=true (deixa passar só /api/auth e /api/health). */
export async function exigirLogin(req: Request, res: Response, next: NextFunction) {
  if (!env.auth.obrigatorio || req.path.startsWith('/auth/') || req.path === '/health') return next();
  try {
    if (await sessaoDe(req)) return next();
  } catch (e) {
    return next(e);
  }
  res.status(401).json({ erro: 'Faça login.' });
}
