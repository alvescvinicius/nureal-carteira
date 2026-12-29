/** Congela os dados de uma pesquisa: cotações, CDI, desdobramentos e a partida. É a única parte que lê o mercado ao vivo. */
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { gunzip as gunzipCb, gzip as gzipCb } from 'node:zlib';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../../db/pool';
import { canonico, Partida, Plano } from '../../domain/agente/contratos';
import { coberturaDe } from '../../domain/agente/estatistica';
import { COBERTURA_MINIMA, Composicao, DadosPesquisa } from '../../domain/agente/simulacao';
import { classificarAtivo } from '../../domain/classificacao';
import { criarIndiceCdi, reproduzir } from '../../domain/laboratorio';
import { pregoesAntes } from '../../domain/estrategias';
import { planoClone } from '../../domain/serieReal';
import type { TipoAtivo } from '../../domain/types';
import { hojeISO, round2 } from '../../domain/util';
import { carregarContexto } from '../carteira.service';
import { buscarCarteira, carregarBase, carregarPrecos, carregarRendaFixa, garantirDados, listarOps } from '../laboratorio.service';
import { listarCdi } from '../rendaFixa.service';

const gzip = promisify(gzipCb) as (b: Buffer) => Promise<Buffer>;
const gunzip = promisify(gunzipCb) as (b: Buffer) => Promise<Buffer>;

/** Pregões guardados antes do início, para as médias e os momentos mais longos do catálogo. */
const AQUECIMENTO = 300;

/** Ainda não há cotação para o período: a pesquisa espera. */
export class FaltamDados extends Error {}

/** A carteira ou o cenário como está hoje. Vira a partida de cada janela (retrospectiva, não o que havia na época). */
export async function composicaoDe(p: Partida): Promise<Composicao> {
  if (p.tipo === 'CAPITAL' || p.tipo === 'ALOCACAO') return p;
  const hoje = hojeISO();
  if (p.tipo === 'CENARIO') {
    const [cv, ops, cdi] = await Promise.all([buscarCarteira(p.cenarioId), listarOps(p.cenarioId), listarCdi()]);
    const { livro } = reproduzir(ops, criarIndiceCdi(cdi, cv.caixaPctCdi), hoje);
    return { tipo: 'POSICOES', origem: 'CENARIO', caixa: round2(livro.caixa), posicoes: [...livro.posicoes].filter(([, x]) => x.quantidade > 0).map(([ticker, x]) => ({ ticker, quantidade: x.quantidade })) };
  }
  const [ctx, precos, cdi, rendaFixa] = await Promise.all([carregarContexto(), carregarPrecos(hoje), listarCdi(), carregarRendaFixa()]);
  const [aporte, ...compras] = planoClone({ movimentacoes: ctx.movimentacoes, ativos: ctx.ativos, precos, cotacoesAtuais: ctx.cotacoes, cdi, rendaFixa, data: hoje, hoje, caixaExtra: 0 }).operacoes;
  return {
    tipo: 'POSICOES', origem: 'REAL', caixa: round2(aporte.valor - compras.reduce((s, o) => s + o.valor, 0)),
    posicoes: compras.map((o) => ({ ticker: o.ticker!, quantidade: o.quantidade })),
  };
}

export const tickersDaComposicao = (c: Composicao): string[] => (c.tipo === 'POSICOES' ? c.posicoes.map((x) => x.ticker) : c.tipo === 'ALOCACAO' ? c.alocacao.map((x) => x.ticker) : []);

/** Busca o que falta pelos caminhos de sempre, confere e grava o snapshot. Devolve o id e os avisos. */
export async function capturar(plano: Plano): Promise<{ id: number; hash: string; dados: DadosPesquisa; avisos: string[] }> {
  const composicao = await composicaoDe(plano.partida);
  const tickers = [...new Set([...plano.universo, ...tickersDaComposicao(composicao)])].sort();
  const desde = pregoesAntes(plano.inicio, AQUECIMENTO);
  const { avisos: avisosBusca } = await garantirDados(tickers, plano.inicio, await carregarBase(), desde, 5 * 60_000);
  const [precos, cdi, ctx] = await Promise.all([carregarPrecos(hojeISO(), true), listarCdi(), carregarContexto()]);

  const avisos: string[] = [];
  const cobertura = tickers.map((t) => coberturaDe(precos, t, plano.inicio, plano.fim));
  const faltam = cobertura.filter((c) => plano.universo.includes(c.ticker) && (c.comCotacao === 0 || c.ultima! < plano.janelas.TESTE.inicio));
  if (faltam.length) throw new FaltamDados(`Sem cotação suficiente no período: ${faltam.map((c) => c.ticker).join(', ')}.${avisosBusca.length ? ` ${avisosBusca.slice(0, 3).join(' ')}` : ''}`);
  if (!cdi.some((o) => o.data >= plano.inicio && o.data <= plano.fim)) throw new FaltamDados('Sem CDI no período.');
  for (const c of cobertura) if (c.cobertura < COBERTURA_MINIMA) avisos.push(`${c.ticker}: cotação em ${Math.floor(c.cobertura * 100)}% dos pregões do período (de ${c.primeira ?? '—'} a ${c.ultima ?? '—'}).`);

  const dados: DadosPesquisa = {
    capturadoEm: hojeISO(), composicao,
    precos: Object.fromEntries(tickers.map((t) => [t, precos.pontos(t, desde, plano.fim).map((p): [string, number] => [p.data, p.preco])])),
    cdi: cdi.filter((o) => o.data >= desde && o.data <= plano.fim).map((o) => [o.data, o.valor]),
    eventos: Object.fromEntries(tickers.flatMap((t) => (precos.eventos(t).length ? [[t, precos.eventos(t).map(({ data, fator }) => ({ data, fator }))]] : []))),
    tipos: Object.fromEntries(tickers.map((t): [string, TipoAtivo] => [t, ctx.ativos.get(t)?.tipo ?? classificarAtivo(t, '')])),
  };
  const texto = canonico(dados);
  const hash = createHash('sha256').update(texto).digest('hex');
  const manifesto = { capturadoEm: dados.capturadoEm, desde, fim: plano.fim, cobertura, fonte: 'histórico de fechamentos da Nureal (B3 e fontes configuradas) e CDI do Banco Central', avisos: avisosBusca.slice(0, 20) };
  const [r] = await pool.query<ResultSetHeader>(
    'INSERT INTO agente_snapshots (hash, manifesto, dados) VALUES (?,?,?) ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)', [hash, JSON.stringify(manifesto), await gzip(Buffer.from(texto))],
  );
  return { id: r.insertId, hash, dados, avisos };
}

export async function lerSnapshot(id: number): Promise<{ hash: string; dados: DadosPesquisa; manifesto: Record<string, unknown> }> {
  const [[r]] = await pool.query<RowDataPacket[]>('SELECT hash, manifesto, dados FROM agente_snapshots WHERE id = ?', [id]);
  if (!r) throw Object.assign(new Error('Dados da pesquisa não encontrados.'), { status: 404 });
  const texto = (await gunzip(r.dados as Buffer)).toString('utf8');
  if (createHash('sha256').update(texto).digest('hex') !== r.hash) throw Object.assign(new Error('Os dados guardados da pesquisa não conferem com a assinatura deles.'), { status: 409 });
  return { hash: r.hash, dados: JSON.parse(texto) as DadosPesquisa, manifesto: typeof r.manifesto === 'string' ? JSON.parse(r.manifesto) : r.manifesto };
}

export const rotuloPartida = (p: Partida, c?: Composicao): string => {
  if (p.tipo === 'CAPITAL') return 'capital em caixa';
  if (p.tipo === 'ALOCACAO') return 'alocação montada no plano';
  const n = c?.tipo === 'POSICOES' ? ` (${c.posicoes.length} ativos)` : '';
  return `${p.tipo === 'REAL' ? 'composição atual da carteira real' : `composição atual do cenário ${p.cenarioId}`}${n}, levada ao início de cada janela; não é a composição que existia na época`;
};
