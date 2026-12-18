import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { env } from '../config/env';
import { pool } from '../db/pool';

/**
 * Fontes de cotações configuradas na tela. Cada busca (preço do dia ou histórico) tenta as fontes ativas na ordem;
 * se uma falha ou não tem o ativo, chama a próxima.
 */
export const TIPOS_FONTE = ['brapi', 'yahoo', 'bolsai'] as const;
/** Tipos que só funcionam com token/chave. */
const PRECISA_TOKEN: TipoFonte[] = ['brapi', 'bolsai'];
export type TipoFonte = (typeof TIPOS_FONTE)[number];
export type Recurso = 'cotacao' | 'historico';

export interface Fonte {
  id: number;
  tipo: TipoFonte;
  nome: string;
  token: string | null;
  ativa: boolean;
  ordem: number;
  usarCotacao: boolean;
  usarHistorico: boolean;
}

/** Em memória: as buscas consultam a lista a toda hora; é recarregada a cada mudança na tela. */
let cache: Fonte[] = [];

/** Sem a tabela (migração ainda não rodou ou testes): só a brapi do .env, como antes. */
function padrao(): Fonte[] {
  return env.brapiToken ? [{ id: 0, tipo: 'brapi', nome: 'brapi', token: null, ativa: true, ordem: 10, usarCotacao: true, usarHistorico: true }] : [];
}

export async function carregarFontes(): Promise<Fonte[]> {
  try {
    const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM fontes_cotacoes ORDER BY ordem, id');
    cache = rows.map((r) => ({
      id: Number(r.id),
      tipo: String(r.tipo) as TipoFonte,
      nome: String(r.nome),
      token: r.token ? String(r.token) : null,
      ativa: Boolean(r.ativa),
      ordem: Number(r.ordem),
      usarCotacao: Boolean(r.usar_cotacao),
      usarHistorico: Boolean(r.usar_historico),
    }));
  } catch (e) {
    console.error('Não consegui carregar as fontes de cotações:', (e as Error).message);
    cache = padrao();
  }
  return cache;
}

/** Token efetivo: o da tela ou, na brapi sem token próprio, o BRAPI_TOKEN do servidor. */
export function tokenDe(f: Fonte): string {
  return f.token || (f.tipo === 'brapi' ? env.brapiToken : '');
}

/** Fontes ativas e utilizáveis para o recurso, na ordem configurada. */
export function fontesPara(recurso: Recurso): Fonte[] {
  const lista = cache.length ? cache : padrao();
  return lista.filter((f) => f.ativa && (recurso === 'cotacao' ? f.usarCotacao : f.usarHistorico) && (!PRECISA_TOKEN.includes(f.tipo) || tokenDe(f)));
}

export const temFonte = (recurso: Recurso) => fontesPara(recurso).length > 0;

const mascarar = (t: string) => (t.length <= 4 ? '••••' : `••••${t.slice(-4)}`);

/** Lista para a tela: o token nunca volta inteiro. */
export function listarFontesTela() {
  return cache.map((f) => ({
    ...f,
    token: undefined,
    tokenMascarado: f.token ? mascarar(f.token) : null,
    usaTokenDoServidor: f.tipo === 'brapi' && !f.token && Boolean(env.brapiToken),
    utilizavel: !PRECISA_TOKEN.includes(f.tipo) || Boolean(tokenDe(f)),
  }));
}

export interface DadosFonte {
  tipo?: TipoFonte;
  nome?: string;
  /** undefined = mantém; '' ou null = apaga (brapi volta ao token do servidor). */
  token?: string | null;
  ativa?: boolean;
  usarCotacao?: boolean;
  usarHistorico?: boolean;
}

export async function criarFonte(d: DadosFonte & { tipo: TipoFonte; nome: string }) {
  const ordem = Math.max(0, ...cache.map((f) => f.ordem)) + 10;
  const [r] = await pool.query<ResultSetHeader>(
    'INSERT INTO fontes_cotacoes (tipo, nome, token, ativa, ordem, usar_cotacao, usar_historico) VALUES (?,?,?,?,?,?,?)',
    [d.tipo, d.nome, d.token || null, d.ativa ?? true, ordem, d.usarCotacao ?? true, d.usarHistorico ?? true],
  );
  await carregarFontes();
  return r.insertId;
}

export async function atualizarFonte(id: number, d: DadosFonte) {
  const campos: string[] = [];
  const valores: unknown[] = [];
  const set = (c: string, v: unknown) => { campos.push(`${c} = ?`); valores.push(v); };
  if (d.nome !== undefined) set('nome', d.nome);
  if (d.token !== undefined) set('token', d.token || null);
  if (d.ativa !== undefined) set('ativa', d.ativa);
  if (d.usarCotacao !== undefined) set('usar_cotacao', d.usarCotacao);
  if (d.usarHistorico !== undefined) set('usar_historico', d.usarHistorico);
  if (campos.length) await pool.query(`UPDATE fontes_cotacoes SET ${campos.join(', ')} WHERE id = ?`, [...valores, id]);
  await carregarFontes();
}

export async function excluirFonte(id: number) {
  await pool.query('DELETE FROM fontes_cotacoes WHERE id = ?', [id]);
  await carregarFontes();
}

/** Nova ordem: os ids na sequência desejada. */
export async function reordenarFontes(ids: number[]) {
  for (const [i, id] of ids.entries()) await pool.query('UPDATE fontes_cotacoes SET ordem = ? WHERE id = ?', [(i + 1) * 10, id]);
  await carregarFontes();
}

export function buscarFonte(id: number): Fonte | undefined {
  return cache.find((f) => f.id === id);
}
