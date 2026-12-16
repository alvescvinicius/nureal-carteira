import { createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { env } from '../config/env';
import { pool } from '../db/pool';

const scrypt = promisify(scryptCb) as (senha: string, sal: Buffer, tamanho: number, opcoes: { N: number; r: number; p: number; maxmem: number }) => Promise<Buffer>;
const N = 16384;
const erro = (status: number, msg: string) => Object.assign(new Error(msg), { status });

/* ---------- Senhas ---------- */

export async function hashSenha(senha: string): Promise<string> {
  const sal = randomBytes(16);
  const h = await scrypt(senha, sal, 64, { N, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${N}$${sal.toString('base64')}$${h.toString('base64')}`;
}

export async function conferirSenha(senha: string, guardado: string): Promise<boolean> {
  const [alg, n, sal, hash] = guardado.split('$');
  if (alg !== 'scrypt' || !sal || !hash) return false;
  const esperado = Buffer.from(hash, 'base64');
  const h = await scrypt(senha, Buffer.from(sal, 'base64'), esperado.length, { N: Number(n), r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return h.length === esperado.length && timingSafeEqual(h, esperado);
}

export function validarSenhaNova(senha: string) {
  if (senha.length < 10) throw erro(400, 'A senha precisa ter pelo menos 10 caracteres.');
}

/* ---------- Sessão (token assinado no cookie) ---------- */

export const COOKIE = 'carteira_sessao';

function assinar(dados: string): string {
  if (!env.auth.segredo || env.auth.segredo.length < 32) throw erro(500, 'Configure SESSAO_SEGREDO (32+ caracteres) para usar o login.');
  return createHmac('sha256', env.auth.segredo).update(dados).digest('base64url');
}

export interface Sessao {
  id: number;
  usuario: string;
  /** versão da sessão do usuário (trocar a senha invalida as anteriores) */
  v: number;
  exp: number;
}

export function criarToken(s: Omit<Sessao, 'exp'>): { token: string; maxAge: number } {
  const maxAge = env.auth.diasSessao * 86_400;
  const corpo = Buffer.from(JSON.stringify({ ...s, exp: Math.floor(Date.now() / 1000) + maxAge })).toString('base64url');
  return { token: `${corpo}.${assinar(corpo)}`, maxAge };
}

export function lerToken(token: string | undefined): Sessao | null {
  if (!token) return null;
  const [corpo, assinatura] = token.split('.');
  if (!corpo || !assinatura) return null;
  const certa = Buffer.from(assinar(corpo));
  const veio = Buffer.from(assinatura);
  if (certa.length !== veio.length || !timingSafeEqual(certa, veio)) return null;
  try {
    const s = JSON.parse(Buffer.from(corpo, 'base64url').toString()) as Sessao;
    return s.exp > Date.now() / 1000 ? s : null;
  } catch {
    return null;
  }
}

/** A sessão ainda vale (usuário existe e não trocou a senha depois)? Consulta cacheada por 1 minuto. */
const versoes = new Map<number, { v: number; em: number }>();
export async function sessaoValida(s: Sessao): Promise<boolean> {
  const c = versoes.get(s.id);
  if (c && Date.now() - c.em < 60_000) return c.v === s.v;
  const [rows] = await pool.query<RowDataPacket[]>('SELECT versao_sessao FROM usuarios WHERE id = ?', [s.id]);
  const v = rows[0] ? Number(rows[0].versao_sessao) : -1;
  versoes.set(s.id, { v, em: Date.now() });
  return v === s.v;
}

export function lerCookie(header: string | undefined, nome: string): string | undefined {
  for (const parte of (header ?? '').split(';')) {
    const [k, ...v] = parte.trim().split('=');
    if (k === nome) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

export function cookieSessao(token: string, maxAge: number): string {
  return `${COOKIE}=${encodeURIComponent(token)}; Path=${env.auth.cookieCaminho}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${env.auth.cookieSeguro ? '; Secure' : ''}`;
}
export function cookieSair(): string {
  return `${COOKIE}=; Path=${env.auth.cookieCaminho}; HttpOnly; SameSite=Lax; Max-Age=0${env.auth.cookieSeguro ? '; Secure' : ''}`;
}

/* ---------- Tentativas (contra adivinhação de senha) ---------- */

const tentativas = new Map<string, { falhas: number; desde: number }>();
const JANELA_MS = 15 * 60_000;
const MAX_FALHAS = 8;

export function bloqueado(chave: string): number {
  const t = tentativas.get(chave);
  if (!t || Date.now() - t.desde > JANELA_MS) return 0;
  return t.falhas >= MAX_FALHAS ? Math.ceil((t.desde + JANELA_MS - Date.now()) / 60_000) : 0;
}
function registrarFalha(chave: string) {
  const t = tentativas.get(chave);
  if (!t || Date.now() - t.desde > JANELA_MS) tentativas.set(chave, { falhas: 1, desde: Date.now() });
  else t.falhas++;
}

/* ---------- Login ---------- */

export async function entrar(usuario: string, senha: string, ip: string) {
  const chave = `${ip}|${usuario.toLowerCase()}`;
  const min = Math.max(bloqueado(chave), bloqueado(ip));
  if (min) throw erro(429, `Muitas tentativas erradas. Tente de novo em ${min} minuto(s).`);
  const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM usuarios WHERE usuario = ?', [usuario]);
  const u = rows[0];
  // Confere mesmo sem usuário (tempo parecido nos dois casos)
  const ok = await conferirSenha(senha, u?.senha_hash ?? 'scrypt$16384$AAAAAAAAAAAAAAAAAAAAAA==$AAAA');
  if (!u || !ok) {
    registrarFalha(chave);
    registrarFalha(ip);
    throw erro(401, 'Usuário ou senha incorretos.');
  }
  tentativas.delete(chave);
  await pool.query('UPDATE usuarios SET ultimo_login = NOW() WHERE id = ?', [u.id]);
  return criarToken({ id: u.id, usuario: u.usuario, v: Number(u.versao_sessao) });
}

export async function criarOuTrocarSenha(usuario: string, senha: string): Promise<'criado' | 'alterado'> {
  validarSenhaNova(senha);
  if (!/^[\w.@-]{3,60}$/.test(usuario)) throw erro(400, 'Usuário: 3 a 60 letras, números, ponto, hífen, @ ou _.');
  const hash = await hashSenha(senha);
  const [r] = await pool.query<ResultSetHeader>(
    'UPDATE usuarios SET senha_hash = ?, versao_sessao = versao_sessao + 1 WHERE usuario = ?',
    [hash, usuario],
  );
  versoes.clear();
  if (r.affectedRows) return 'alterado';
  await pool.query('INSERT INTO usuarios (usuario, senha_hash) VALUES (?, ?)', [usuario, hash]);
  return 'criado';
}

export async function trocarPropriaSenha(id: number, atual: string, nova: string) {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM usuarios WHERE id = ?', [id]);
  if (!rows[0] || !(await conferirSenha(atual, rows[0].senha_hash))) throw erro(400, 'A senha atual não confere.');
  await criarOuTrocarSenha(rows[0].usuario, nova);
}

/** Na subida: cria o primeiro usuário a partir de ADMIN_USUARIO/ADMIN_SENHA se ainda não houver nenhum. */
export async function garantirPrimeiroUsuario(): Promise<string | null> {
  const [[c]] = await pool.query<RowDataPacket[]>('SELECT COUNT(*) AS n FROM usuarios');
  if (Number(c.n) > 0) return null;
  if (!env.auth.adminUsuario || !env.auth.adminSenha) {
    return env.auth.obrigatorio ? 'Login obrigatório, mas nenhum usuário existe: defina ADMIN_USUARIO e ADMIN_SENHA ou rode o comando de criar usuário.' : null;
  }
  await criarOuTrocarSenha(env.auth.adminUsuario, env.auth.adminSenha);
  return `Usuário "${env.auth.adminUsuario}" criado.`;
}
