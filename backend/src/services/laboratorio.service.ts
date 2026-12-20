import { pedirHistoricoB3Desde } from './b3Automatico.service';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { randomUUID } from 'node:crypto';
import { pool } from '../db/pool';
import { calcularCarteira } from '../domain/carteira';
import { ObsCdi } from '../domain/cdi';
import { ConfigFatia, Fatia, LIVRE, reproduzirFatiado, validarFatias } from '../domain/fatias';
import { comEventosDaSerie, definicao, ESTRATEGIAS, EVIDENCIAS, executarEstrategias, gerarCombinacoes, MemoriaExecucao, pregoesAntes } from '../domain/estrategias';
import {
  amostrar, auditarSimulacao, caixaParaCompra, diasBase, decomporResultado, evolucaoAtivos, calcularCotas, calcularMetricas, comPontoDePartida, criarIndiceCdi, diasUteis, diaUtilAnterior, Livro, Metricas, OperacaoVirtual, ordenarOps, PontoCota,
  INDICES, janelasRentabilidade, rebasear, serieCdi, rentabilidadeMensal, rentabilidadePorJanela, reproduzir, serieIndiceCdi, seriePreco, serieVirtual,
  juntarCotacaoAtual, TabelaPrecos, TipoOpVirtual, variacaoAtivoPorJanela,
} from '../domain/laboratorio';
import { RegistroRF, TituloRF } from '../domain/rendaFixa';
import { movimentosReaisDepois, planoClone, prepararRendaFixa, RendaFixaManual, serieReal } from '../domain/serieReal';
import { hojeISO, round2 } from '../domain/util';
import { conferirIndependente } from '../domain/verificacao';
import { env } from '../config/env';
import { carregarContexto } from './carteira.service';
import { atualizarCdi, atualizarHistorico } from './cotacoes.service';
import { temFonte } from './fontes.service';
import { esperarNoMaximo, FilaUnica, umaPorVez } from './fila';
import { listarCdi } from './rendaFixa.service';
import * as repo from './repositorio';

const erro = (status: number, msg: string) => Object.assign(new Error(msg), { status });
const json = <T>(v: unknown): T | null => (v === null || v === undefined ? null : typeof v === 'string' ? JSON.parse(v) : (v as T));
const dataStr = (v: unknown) => (v ? String(v).slice(0, 10) : null);

/* ---------- Leitura ---------- */

/** Estratégia associada a um cenário (um cenário pode ter várias). */
export interface EstrategiaDoCenario {
  /** id da associação (vai em cada operação feita por ela). */
  id: number;
  versaoId: number;
  estrategiaId: number;
  nome: string;
  tipo: string;
  versao: number;
  parametros: unknown;
  desde: string;
  ativa: boolean;
  memoria: MemoriaExecucao | null;
  /** Parte do patrimônio só desta estratégia (null = divide a parte livre com as outras sem fatia). */
  fatia: ConfigFatia | null;
}

export interface CarteiraVirtual {
  id: number;
  nome: string;
  descricao: string | null;
  origem: 'ZERADA' | 'CLONE';
  dataInicio: string;
  caixaPctCdi: number;
  custoOperacaoPct: number;
  /** Dias corridos que o dinheiro de uma venda fica no caixa (após D+2) antes de voltar a comprar; 0 = sem carência. */
  carenciaVendaDias: number;
  /** Valor mínimo (R$) de cada compra ou venda das estratégias; 0 = sem mínimo. */
  valorMinimoOperacao: number;
  processadoAte: string | null;
  arquivada: boolean;
  estrategias: EstrategiaDoCenario[];
  /** Última configuração usada na tela de backtest do cenário (o cartão mostra o mesmo backtest). */
  configBacktest: ConfigBacktest | null;
}

const mapCarteira = (r: RowDataPacket, estrategias: EstrategiaDoCenario[]): CarteiraVirtual => ({
  id: r.id,
  nome: r.nome,
  descricao: r.descricao,
  origem: r.origem,
  dataInicio: dataStr(r.data_inicio)!,
  caixaPctCdi: Number(r.caixa_pct_cdi),
  custoOperacaoPct: Number(r.custo_operacao_pct),
  carenciaVendaDias: Number(r.carencia_venda_dias ?? 0),
  valorMinimoOperacao: Number(r.valor_minimo_operacao ?? 0),
  processadoAte: dataStr(r.processado_ate),
  arquivada: !!r.arquivada,
  estrategias,
  configBacktest: json<ConfigBacktest>(r.config_backtest),
});

const mapOp = (r: RowDataPacket): OperacaoVirtual & { criadoEm: string } => ({
  id: r.id,
  data: dataStr(r.data)!,
  tipo: r.tipo,
  ticker: r.ticker,
  quantidade: Number(r.quantidade),
  preco: r.preco === null ? null : Number(r.preco),
  valor: Number(r.valor),
  taxas: Number(r.taxas),
  custo: r.custo === null || r.custo === undefined ? null : Number(r.custo),
  origem: r.origem,
  estrategiaId: r.cenario_estrategia_id ?? null,
  motivo: r.motivo,
  criadoEm: String(r.criado_em),
});

type Conn = PoolConnection | typeof pool;

async function estrategiasDosCenarios(ids: number[], conn: Conn = pool): Promise<Map<number, EstrategiaDoCenario[]>> {
  const mapa = new Map<number, EstrategiaDoCenario[]>();
  if (!ids.length) return mapa;
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT ce.*, v.versao, v.parametros, e.id AS estrategia_id, e.nome AS estrategia_nome, e.tipo AS estrategia_tipo
     FROM cenario_estrategias ce
     JOIN estrategia_versoes v ON v.id = ce.estrategia_versao_id
     JOIN estrategias e ON e.id = v.estrategia_id
     WHERE ce.carteira_id IN (?) ORDER BY ce.ordem, ce.id`,
    [ids],
  );
  for (const r of rows) {
    const l = mapa.get(r.carteira_id) ?? [];
    l.push({
      id: r.id, versaoId: r.estrategia_versao_id, estrategiaId: r.estrategia_id, nome: r.estrategia_nome, tipo: r.estrategia_tipo,
      versao: r.versao, parametros: json(r.parametros), desde: dataStr(r.desde)!, ativa: !!r.ativa, memoria: json<MemoriaExecucao>(r.memoria),
      fatia: r.fatia_tipo ? { tipo: r.fatia_tipo, valor: Number(r.fatia_valor) } : null,
    });
    mapa.set(r.carteira_id, l);
  }
  return mapa;
}

async function buscarCarteira(id: number, conn: Conn = pool, travar = false): Promise<CarteiraVirtual> {
  if (travar) await conn.query('SELECT id FROM carteiras_virtuais WHERE id = ? FOR UPDATE', [id]);
  const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM carteiras_virtuais WHERE id = ?', [id]);
  if (!rows[0]) throw erro(404, 'Carteira virtual não encontrada.');
  const est = await estrategiasDosCenarios([id], conn);
  return mapCarteira(rows[0], est.get(id) ?? []);
}

export async function listarCarteiras(incluirArquivadas = false): Promise<CarteiraVirtual[]> {
  const [rows] = await pool.query<RowDataPacket[]>(`SELECT * FROM carteiras_virtuais ${incluirArquivadas ? '' : 'WHERE arquivada = 0'} ORDER BY nome`);
  const est = await estrategiasDosCenarios(rows.map((r) => r.id));
  return rows.map((r) => mapCarteira(r, est.get(r.id) ?? []));
}

const ativas = (cv: CarteiraVirtual) => cv.estrategias.filter((e) => e.ativa);
/** Fatias de todas as estratégias do cenário (as desativadas continuam donas do que compraram). */
const fatiasDo = (cv: CarteiraVirtual): Fatia[] =>
  cv.estrategias.flatMap((e) => (e.fatia ? [{ id: e.id, desde: e.desde, tipo: e.fatia.tipo, valor: e.fatia.valor }] : []));
const descreverFatia = (f: ConfigFatia) =>
  f.tipo === 'PCT' ? `${String(f.valor).replace('.', ',')}% do patrimônio` : `R$ ${f.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Código curto e sequencial da estratégia (o id dela): E1, E2… Aparece junto do nome para identificar e reproduzir. */
export const codigoEstrategia = (id: number) => `E${id}`;
const rotulo = (e: { estrategiaId: number; nome: string }) => `${codigoEstrategia(e.estrategiaId)} ${e.nome}`;
const rotuloEstrategias = (cv: CarteiraVirtual) =>
  ativas(cv).length ? ativas(cv).map(rotulo).join(' + ') : 'Manual';

async function listarOps(carteiraId: number, conn: Conn = pool) {
  const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM operacoes_virtuais WHERE carteira_id = ? ORDER BY data, id', [carteiraId]);
  return rows.map(mapOp);
}

async function inserirOps(conn: Conn, carteiraId: number, ops: OperacaoVirtual[]) {
  const LOTE = 500;
  for (let i = 0; i < ops.length; i += LOTE) {
    const parte = ops.slice(i, i + LOTE);
    await conn.query(
      `INSERT INTO operacoes_virtuais (carteira_id, data, tipo, ticker, quantidade, preco, valor, taxas, custo, origem, cenario_estrategia_id, motivo)
       VALUES ${parte.map(() => '(?,?,?,?,?,?,?,?,?,?,?,?)').join(',')}`,
      parte.flatMap((o) => [
        carteiraId, o.data, o.tipo, o.ticker, o.quantidade, o.preco, round2(o.valor), round2(o.taxas),
        o.custo === null || o.custo === undefined ? null : round2(o.custo), o.origem, o.estrategiaId ?? null, o.motivo?.slice(0, 255) ?? null,
      ]),
    );
  }
}

async function emTransacao<T>(fn: (c: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const r = await fn(conn);
    await conn.commit();
    return r;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

async function carregarRendaFixa(): Promise<RendaFixaManual> {
  const [ts] = await pool.query<RowDataPacket[]>('SELECT * FROM renda_fixa_titulos');
  const [rs] = await pool.query<RowDataPacket[]>('SELECT * FROM renda_fixa_registros ORDER BY data, id');
  const titulos: TituloRF[] = ts.map((t) => ({
    id: t.id, nome: t.nome, instituicao: t.instituicao, tipo: t.tipo, indexador: t.indexador === 'CDI' ? 'CDI' : 'MANUAL',
    percentualCdi: t.percentual_cdi === null ? null : Number(t.percentual_cdi), isentoIr: !!t.isento_ir,
  }));
  const registros: RegistroRF[] = rs.map((r) => ({
    id: r.id, tituloId: r.titulo_id, data: dataStr(r.data)!, saldo: Number(r.saldo), rendimentoMensalPct: Number(r.rendimento_mensal_pct),
    irPct: Number(r.ir_pct), aporte: Number(r.aporte), observacao: r.observacao,
  }));
  return { titulos, registros };
}

/**
 * Cotações históricas + a cotação atual como ponto de hoje. `preferirFechamento` (execução das estratégias): só os
 * fechamentos do histórico, nunca a última cotação salva, que pode ser do meio da tarde.
 */
export async function carregarPrecos(hoje: string, preferirFechamento = false): Promise<TabelaPrecos> {
  const [hist, atuais] = await Promise.all([tickersDeInteresse().then((t) => repo.listarHistoricoCotacoes(t)), repo.listarCotacoesComData()]);
  return new TabelaPrecos(juntarCotacaoAtual(hist, atuais, hoje, preferirFechamento, temFonte('historico')));
}

/** Ativos pedidos nesta execução do servidor (backtests, buscas, comparações) além dos que o banco já cita. */
const tickersPedidos = new Set<string>();
/** Marca ativos como usados; devolve os que ainda não estavam (o histórico deles precisa ser carregado). */
function registrarTickers(tickers: Iterable<string>): string[] {
  const novos: string[] = [];
  for (const t of tickers) {
    const x = String(t ?? '').trim().toUpperCase();
    if (x && !tickersPedidos.has(x)) {
      tickersPedidos.add(x);
      novos.push(x);
    }
  }
  return novos;
}

/** Códigos de ativo citados dentro de um JSON (parâmetros de estratégia, simulações salvas). */
function tickersNoJson(v: unknown): string[] {
  const texto = typeof v === 'string' ? v : JSON.stringify(v ?? null);
  return [...texto.matchAll(/"([A-Z]{4}\d{1,2}[A-Z]?)"/g)].map((m) => m[1]);
}

/**
 * Ativos cujo histórico as telas e simulações podem precisar: os da carteira real, dos cenários, das cotações, das
 * buscas já feitas, os citados em estratégias e simulações salvas e os pedidos desde que o servidor subiu.
 * O resto da série da B3 fica no banco e entra assim que algum desses caminhos pedir o ativo.
 */
async function tickersDeInteresse(): Promise<string[]> {
  const [[linhas], [jsons]] = await Promise.all([
    pool.query<RowDataPacket[]>(
      `SELECT ticker FROM movimentacoes UNION SELECT ticker FROM operacoes_virtuais WHERE ticker IS NOT NULL
       UNION SELECT ticker FROM cotacoes UNION SELECT ticker FROM historico_cobertura UNION SELECT ticker FROM buscas_historico`,
    ),
    pool.query<RowDataPacket[]>(
      `SELECT parametros AS j FROM estrategia_versoes UNION ALL SELECT config FROM backtests
       UNION ALL SELECT config_backtest FROM carteiras_virtuais WHERE config_backtest IS NOT NULL`,
    ),
  ]);
  const todos = new Set<string>(tickersPedidos);
  for (const r of linhas) if (r.ticker) todos.add(String(r.ticker).toUpperCase());
  for (const r of jsons) for (const t of tickersNoJson(r.j)) todos.add(t);
  return [...todos];
}

/* ---------- Estratégias ---------- */

/** A estratégia em português com estes parâmetros (o que faz, exemplo com números, cuidados). */
export function explicarEstrategia(tipo: string, parametros: unknown) {
  const d = definicao(tipo);
  const r = d.schema.safeParse(parametros);
  if (!r.success) return { regras: [], exemplo: [], atencao: [], erro: r.error.issues.map((i) => `${i.path.join('.') || 'parâmetros'}: ${i.message}`).join('; ') };
  return d.explicar(r.data);
}

export function tiposEstrategia() {
  return ESTRATEGIAS.map((e) => ({ tipo: e.tipo, nome: e.nome, descricao: e.descricao, padrao: e.padrao, campos: e.campos, evidencia: EVIDENCIAS[e.tipo] ?? null }));
}

export async function listarEstrategias() {
  const [es] = await pool.query<RowDataPacket[]>('SELECT * FROM estrategias ORDER BY nome');
  const [vs] = await pool.query<RowDataPacket[]>(
    `SELECT v.*, (SELECT COUNT(DISTINCT ce.carteira_id) FROM cenario_estrategias ce WHERE ce.estrategia_versao_id = v.id) AS cenarios
     FROM estrategia_versoes v ORDER BY v.estrategia_id, v.versao DESC`,
  );
  // Em quais cenários cada estratégia está (e se lá ela está decidindo)
  const [us] = await pool.query<RowDataPacket[]>(
    `SELECT v.estrategia_id, cv.id, cv.nome, cv.arquivada, MAX(ce.ativa) AS ativa
     FROM cenario_estrategias ce JOIN estrategia_versoes v ON v.id = ce.estrategia_versao_id JOIN carteiras_virtuais cv ON cv.id = ce.carteira_id
     GROUP BY v.estrategia_id, cv.id, cv.nome, cv.arquivada ORDER BY cv.nome`,
  );
  return es.map((e) => {
    const versoes = vs
      .filter((v) => v.estrategia_id === e.id)
      .map((v) => ({ id: v.id, versao: v.versao, parametros: json(v.parametros), criadoEm: String(v.criado_em), cenarios: Number(v.cenarios) }));
    const cenarios = us.filter((u) => u.estrategia_id === e.id).map((u) => ({ id: Number(u.id), nome: String(u.nome), arquivado: !!u.arquivada, ativa: !!Number(u.ativa) }));
    return {
      id: e.id, codigo: codigoEstrategia(e.id), nome: e.nome, tipo: e.tipo, descricao: e.descricao, ativa: e.ativa === undefined ? true : !!e.ativa,
      criadoEm: String(e.criado_em), atual: versoes[0] ?? null, versoes, cenarios,
    };
  });
}

export async function criarEstrategia(d: { nome: string; tipo: string; descricao?: string | null; parametros: unknown }) {
  const parametros = definicao(d.tipo).schema.parse(d.parametros);
  return emTransacao(async (c) => {
    const [dup] = await c.query<RowDataPacket[]>('SELECT id FROM estrategias WHERE nome = ?', [d.nome]);
    if (dup.length) throw erro(409, `Já existe uma estratégia chamada "${d.nome}".`);
    const [r] = await c.query<ResultSetHeader>('INSERT INTO estrategias (nome, tipo, descricao) VALUES (?,?,?)', [d.nome, d.tipo, d.descricao ?? null]);
    const [v] = await c.query<ResultSetHeader>('INSERT INTO estrategia_versoes (estrategia_id, versao, parametros) VALUES (?,1,?)', [r.insertId, JSON.stringify(parametros)]);
    return { id: r.insertId, versaoId: v.insertId };
  });
}

/**
 * Ids de versão → os da linha atual de cada estratégia (sem repetir, na mesma ordem). Estratégias não têm mais versões:
 * referências antigas (simulações salvas, chamadas antigas) caem sempre nos parâmetros atuais.
 */
async function versoesAtuais(ids: number[], c: Pick<PoolConnection, 'query'> = pool): Promise<number[]> {
  if (!ids.length) return [];
  const [rows] = await c.query<RowDataPacket[]>(
    `SELECT v.id AS pedido, (SELECT MAX(u.id) FROM estrategia_versoes u WHERE u.estrategia_id = v.estrategia_id) AS atual
     FROM estrategia_versoes v WHERE v.id IN (?)`,
    [ids],
  );
  const mapa = new Map(rows.map((r) => [Number(r.pedido), Number(r.atual)]));
  const faltam = ids.filter((id) => !mapa.has(id));
  if (faltam.length) throw erro(400, 'Estratégia não encontrada (foi excluída?).');
  return [...new Set(ids.map((id) => mapa.get(id)!))];
}

/**
 * Altera a estratégia (nome, descrição e parâmetros) no lugar. Vale para todos os cenários e simulações que a usam.
 * Padrão: refaz cada cenário desde o início com os parâmetros novos; `reprocessar: false` = só daqui para frente.
 */
export async function atualizarEstrategia(id: number, d: { parametros: unknown; descricao?: string | null; nome?: string; reprocessar?: boolean }) {
  const r = await emTransacao(async (c) => {
    const [es] = await c.query<RowDataPacket[]>('SELECT * FROM estrategias WHERE id = ? FOR UPDATE', [id]);
    if (!es[0]) throw erro(404, 'Estratégia não encontrada.');
    const parametros = definicao(es[0].tipo).schema.parse(d.parametros);
    if (d.nome !== undefined && d.nome !== es[0].nome) {
      const [dup] = await c.query<RowDataPacket[]>('SELECT id FROM estrategias WHERE nome = ? AND id <> ?', [d.nome, id]);
      if (dup.length) throw erro(409, `Já existe uma estratégia chamada "${d.nome}".`);
    }
    await c.query('UPDATE estrategias SET nome = COALESCE(?, nome), descricao = ? WHERE id = ?', [d.nome ?? null, d.descricao === undefined ? es[0].descricao : d.descricao, id]);
    const [[ult]] = await c.query<RowDataPacket[]>('SELECT id, parametros FROM estrategia_versoes WHERE estrategia_id = ? ORDER BY id DESC LIMIT 1', [id]);
    const mudou = JSON.stringify(json(ult.parametros)) !== JSON.stringify(parametros);
    if (mudou) await c.query('UPDATE estrategia_versoes SET parametros = ? WHERE id = ?', [JSON.stringify(parametros), ult.id]);
    const [cens] = await c.query<RowDataPacket[]>(
      `SELECT DISTINCT ce.carteira_id FROM cenario_estrategias ce JOIN carteiras_virtuais cv ON cv.id = ce.carteira_id
       JOIN estrategia_versoes v ON v.id = ce.estrategia_versao_id WHERE v.estrategia_id = ? AND ce.ativa = 1 AND cv.arquivada = 0`,
      [id],
    );
    return { id, versaoId: ult.id as number, mudou, cenarios: cens.map((x) => Number(x.carteira_id)) };
  });
  const reprocessados: number[] = [];
  if (d.reprocessar !== false && r.mudou) {
    for (const cid of r.cenarios) {
      await reprocessar(cid);
      reprocessados.push(cid);
    }
  }
  return { ...r, reprocessados };
}

/** Nome livre a partir de "<nome> (cópia)", "(cópia 2)"… */
async function nomeDeCopia(c: Conn, tabela: 'estrategias' | 'carteiras_virtuais', nome: string): Promise<string> {
  const raiz = nome.replace(/ \(cópia(?: \d+)?\)$/, '');
  for (let n = 1; ; n++) {
    const candidato = `${raiz} (cópia${n > 1 ? ` ${n}` : ''})`.slice(0, 120);
    const [dup] = await c.query<RowDataPacket[]>(`SELECT id FROM ${tabela} WHERE nome = ?`, [candidato]);
    if (!dup.length) return candidato;
  }
}

/** Nova estratégia com o mesmo tipo e parâmetros (para variar uma que já está em uso sem mexer nos cenários dela). */
export async function duplicarEstrategia(id: number, nome?: string, parametros?: unknown) {
  const [[e]] = await pool.query<RowDataPacket[]>('SELECT * FROM estrategias WHERE id = ?', [id]);
  if (!e) throw erro(404, 'Estratégia não encontrada.');
  const [[v]] = await pool.query<RowDataPacket[]>('SELECT parametros FROM estrategia_versoes WHERE estrategia_id = ? ORDER BY id DESC LIMIT 1', [id]);
  const novo = nome?.trim() || (await nomeDeCopia(pool, 'estrategias', e.nome));
  // A cópia nasce ativa, com os parâmetros pedidos (ex.: os ajustados numa simulação) ou os da estratégia original
  const r = await criarEstrategia({ nome: novo, tipo: e.tipo, descricao: e.descricao, parametros: parametros ?? json(v?.parametros) ?? definicao(e.tipo).padrao });
  return { ...r, nome: novo, codigo: codigoEstrategia(r.id) };
}

/**
 * Desativa (ou reativa) a estratégia em todo lugar: desativada, ela para de decidir em todos os cenários que a usam
 * (as ordens pendentes dela são canceladas; as operações já feitas ficam) e some da lista para novos cenários.
 * Reativar volta a ligar só os cenários que foram pausados por aqui, a partir do próximo pregão.
 */
export async function ativarEstrategia(id: number, ativa: boolean) {
  return emTransacao(async (c) => {
    const [[e]] = await c.query<RowDataPacket[]>('SELECT * FROM estrategias WHERE id = ? FOR UPDATE', [id]);
    if (!e) throw erro(404, 'Estratégia não encontrada.');
    await c.query('UPDATE estrategias SET ativa = ? WHERE id = ?', [ativa ? 1 : 0, id]);
    const [ces] = await c.query<RowDataPacket[]>(
      `SELECT ce.id, ce.carteira_id, ce.memoria FROM cenario_estrategias ce JOIN estrategia_versoes v ON v.id = ce.estrategia_versao_id
       WHERE v.estrategia_id = ? AND ${ativa ? 'ce.pausada_pela_estrategia = 1' : 'ce.ativa = 1'}`,
      [id],
    );
    for (const ce of ces) {
      if (ativa) {
        await c.query('UPDATE cenario_estrategias SET ativa = 1, pausada_pela_estrategia = 0 WHERE id = ?', [ce.id]);
      } else {
        const mem = json<MemoriaExecucao>(ce.memoria);
        await c.query('UPDATE cenario_estrategias SET ativa = 0, pausada_pela_estrategia = 1, memoria = ? WHERE id = ?', [
          mem ? JSON.stringify({ ...mem, pendentes: [] }) : null, ce.id,
        ]);
      }
    }
    return { id, ativa, cenarios: [...new Set(ces.map((x) => Number(x.carteira_id)))] };
  });
}

async function exigirAtivas(versaoIds: number[]) {
  if (!versaoIds.length) return;
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT e.id, e.nome FROM estrategia_versoes v JOIN estrategias e ON e.id = v.estrategia_id WHERE v.id IN (?) AND e.ativa = 0', [versaoIds],
  );
  if (rows.length) {
    const nomes = rows.map((r) => `${codigoEstrategia(r.id)} ${r.nome}`).join(', ');
    throw erro(409, `${nomes}: ${rows.length > 1 ? 'estratégias desativadas' : 'estratégia desativada'}. Reative em Laboratório › Estratégias (grupo "Desativadas") ou use uma cópia ativa dela.`);
  }
}

export async function excluirEstrategia(id: number) {
  const [[uso]] = await pool.query<RowDataPacket[]>(
    'SELECT COUNT(*) n FROM cenario_estrategias ce JOIN estrategia_versoes v ON v.id = ce.estrategia_versao_id WHERE v.estrategia_id = ?', [id],
  );
  if (Number(uso.n) > 0) throw erro(409, 'A estratégia está em uso por cenários. Exclua ou arquive os cenários antes.');
  await pool.query('DELETE FROM estrategias WHERE id = ?', [id]);
}

/* ---------- Dados de mercado ---------- */

/** Desde quando buscar cotações: `inicio`, recuado do que as estratégias precisam olhar para trás já no primeiro dia. */
function inicioCotacoes(inicio: string, estrategias: { tipo: string; parametros: unknown }[]): string {
  return pregoesAntes(inicio, Math.max(0, ...estrategias.map((e) => {
    const d = definicao(e.tipo);
    return d.aquecimento?.(d.schema.parse(e.parametros)) ?? 0;
  })));
}

/**
 * Busca na brapi o histórico dos ativos usados nos cenários (e na carteira real) e o CDI, desde `inicio`.
 * Sem token, não faz nada (as telas usam o que já houver no banco).
 */
export async function atualizarDadosMercado(tickers: string[], inicio: string, hoje = hojeISO(), desdeCotacoes = inicio) {
  registrarTickers(tickers);
  const avisos: string[] = [];
  let historico = null;
  let cdi = null;
  const lista = [...new Set(tickers)].filter(Boolean);
  // A série oficial da B3 cobre todos os ativos: se o período começa antes do que já foi baixado, busca os anos que faltam
  void pedirHistoricoB3Desde(desdeCotacoes).catch((e) => console.error('Histórico da B3:', (e as Error).message));
  if (!temFonte('historico')) avisos.push('Nenhuma fonte de histórico ativa (Configurações → Fontes de cotações): usando apenas as cotações que já estão no banco.');
  else if (lista.length) {
    try {
      // Só o que ainda não foi buscado hoje cobrindo o período e o último pregão fechado
      historico = await buscarHistorico(() => lista.filter((t) => !jaBuscado(t, desdeCotacoes, hoje)), desdeCotacoes, hoje);
      if (!historico) avisos.push(AVISO_PAUSA);
      else {
        if (historico.limitadoPeloPlano) avisos.push('O plano da brapi limitou o histórico (3 meses no gratuito). O backtest começa onde há cotações.');
        for (const f of historico.falhas) avisos.push(`${f.ticker}: ${f.erro}`);
        if (historico.interrompidoPor) avisos.push(`Busca de cotações interrompida: ${historico.interrompidoPor}`);
      }
    } catch (e) {
      avisos.push(`Cotações: ${(e as Error).message}`);
    }
  }
  try {
    cdi = await atualizarCdi(inicio, hoje);
  } catch (e) {
    avisos.push(`CDI: ${(e as Error).message}`);
  }
  return { avisos, historico, cdi };
}

/* ---------- Carteiras virtuais ---------- */

export interface NovaCarteira {
  nome: string;
  descricao?: string | null;
  origem: 'ZERADA' | 'CLONE';
  dataInicio?: string;
  capitalInicial?: number;
  caixaExtra?: number;
  caixaPctCdi?: number;
  custoOperacaoPct?: number;
  carenciaVendaDias?: number;
  valorMinimoOperacao?: number;
  /** Uma ou mais estratégias (versões); todas valem desde a data de início. */
  estrategiaVersaoIds?: number[];
  /** Compatibilidade: uma estratégia só. */
  estrategiaVersaoId?: number | null;
  /** Fatia de cada estratégia, pelo id da versão (sem entrada = sem fatia). */
  fatias?: Record<string, ConfigFatia | null>;
  incluirRendaFixa?: boolean;
  buscarCotacoes?: boolean;
  /**
   * Cópia da carteira: traz também tudo o que a carteira real fez depois da data de início (compras com dinheiro novo,
   * vendas, eventos da B3, renda fixa), para o cenário chegar ao valor de hoje da carteira real. Padrão: sim.
   */
  acompanharReal?: boolean;
}

/** Fatias pedidas por id de versão (o pedido pode citar uma versão antiga): devolve pela versão atual. */
async function fatiasPorVersao(pedido: Record<string, ConfigFatia | null | undefined> | undefined): Promise<Map<number, ConfigFatia>> {
  const out = new Map<number, ConfigFatia>();
  for (const [k, f] of Object.entries(pedido ?? {})) {
    const n = Number(k);
    if (!f || !Number.isInteger(n)) continue;
    const [atual] = await versoesAtuais([n]).catch(() => [undefined]);
    if (atual) out.set(atual, { tipo: f.tipo, valor: Number(f.valor) });
  }
  return out;
}

/** Tipo e parâmetros das versões de estratégia (valida que existem). */
async function configDasVersoes(versaoIds: number[]): Promise<{ tipo: string; parametros: unknown }[]> {
  if (!versaoIds.length) return [];
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT v.id, v.parametros, e.tipo FROM estrategia_versoes v JOIN estrategias e ON e.id = v.estrategia_id WHERE v.id IN (?)', [versaoIds],
  );
  if (rows.length !== new Set(versaoIds).size) throw erro(400, 'Versão de estratégia não encontrada.');
  return rows.map((v) => ({ tipo: v.tipo as string, parametros: definicao(v.tipo).schema.parse(json(v.parametros)) }));
}
const tickersDe = (l: { tipo: string; parametros: unknown }[]) => l.flatMap((e) => definicao(e.tipo).tickers(e.parametros));

export async function criarCarteira(d: NovaCarteira) {
  const hoje = hojeISO();
  const dataInicio = d.dataInicio ?? hoje;
  if (dataInicio > hoje) throw erro(400, 'A data de início não pode ser no futuro.');
  const avisos: string[] = [];

  const versoes = await versoesAtuais([...new Set([...(d.estrategiaVersaoIds ?? []), ...(d.estrategiaVersaoId ? [d.estrategiaVersaoId] : [])])]);
  await exigirAtivas(versoes);
  const configs = await configDasVersoes(versoes);
  const tickersEstrategia = tickersDe(configs);

  // Backtest no passado: garante o histórico antes de montar a carteira
  const ctx = await carregarContexto();
  const acompanhar = d.origem === 'CLONE' && d.acompanharReal !== false;
  const posicoesReais = d.origem === 'CLONE'
    ? [
      ...calcularCarteira(ctx.movimentacoes.filter((m) => m.data <= dataInicio), ctx.ativos, new Map()).posicoes
        .filter((p) => !['RENDA_FIXA', 'TESOURO'].includes(p.tipo)).map((p) => p.ticker),
      ...(acompanhar ? tickersNegociadosDepois(ctx, dataInicio) : []),
    ]
    : [];
  if (d.buscarCotacoes !== false && (tickersEstrategia.length || posicoesReais.length) && (dataInicio < hoje || tickersEstrategia.length)) {
    const r = await atualizarDadosMercado([...tickersEstrategia, ...posicoesReais], dataInicio, hoje, inicioCotacoes(dataInicio, configs));
    avisos.push(...r.avisos);
  }

  let ops: OperacaoVirtual[];
  let conferencia: Conferencia | null = null;
  if (d.origem === 'CLONE') {
    const [precos, cdi, rf] = await Promise.all([carregarPrecos(hoje), listarCdi(), d.incluirRendaFixa === false ? null : carregarRendaFixa()]);
    const plano = planoClone({
      movimentacoes: ctx.movimentacoes, ativos: ctx.ativos, precos, cotacoesAtuais: ctx.cotacoes, cdi, rendaFixa: rf,
      data: dataInicio, hoje, caixaExtra: d.caixaExtra ?? 0,
    });
    ops = plano.operacoes;
    avisos.push(...plano.avisos);
    if (acompanhar) {
      ops.push(...movimentosReaisDepois({ movimentacoes: ctx.movimentacoes, ativos: ctx.ativos, rendaFixa: rf, de: dataInicio, ate: hoje, precos }));
      conferencia = conferirComReal(ops, ctx, rf, precos, cdi, d.caixaPctCdi ?? 100, hoje);
      avisos.push(conferencia.aviso);
    }
  } else {
    if (!(d.capitalInicial && d.capitalInicial > 0)) throw erro(400, 'Informe o capital inicial.');
    ops = [{ data: dataInicio, tipo: 'APORTE', ticker: null, quantidade: 0, preco: null, valor: d.capitalInicial, taxas: 0, origem: 'MANUAL', motivo: 'Capital inicial' }];
  }

  const fatias = await fatiasPorVersao(d.fatias);
  const id = await gravarNovaCarteira({ ...d, dataInicio }, ops, versoes, fatias);
  const execucao = versoes.length ? await executar(id, hoje) : null;
  return { id, avisos, execucao, conferencia: conferencia && { cenario: conferencia.cenario, real: conferencia.real, diferenca: conferencia.diferenca } };
}

type Contexto = Awaited<ReturnType<typeof carregarContexto>>;

/** Cenário copiado da carteira real (não de outro cenário): a fotografia do início traz o motivo da carteira real. */
function ehCloneDaReal(cv: CarteiraVirtual, ops: OperacaoVirtual[]): boolean {
  return cv.origem === 'CLONE' && ops.some((o) => o.origem === 'CLONE' && o.data === cv.dataInicio && /carteira real/i.test(o.motivo ?? ''));
}

/** Ativos de renda variável negociados na carteira real depois de `data` (precisam de cotações no cenário). */
function tickersNegociadosDepois(ctx: Contexto, data: string): string[] {
  return [...new Set(ctx.movimentacoes
    .filter((m) => m.data > data && (m.categoria === 'COMPRA' || m.categoria === 'VENDA') && !['RENDA_FIXA', 'TESOURO'].includes(ctx.ativos.get(m.ticker)?.tipo ?? 'OUTRO'))
    .map((m) => m.ticker))];
}

interface Conferencia {
  cenario: number;
  real: number;
  diferenca: number;
  aviso: string;
}

/**
 * Valor de hoje do cenário só com as operações da carteira real (sem estratégias) contra o valor de hoje da carteira
 * real. A diferença que sobra vem da renda fixa, que no cenário é caixa rendendo o % do CDI configurado.
 */
function conferirComReal(
  ops: OperacaoVirtual[], ctx: Contexto, rf: RendaFixaManual | null, precos: TabelaPrecos, cdi: ObsCdi[], caixaPctCdi: number, hoje: string,
): Conferencia {
  const cenario = round2(serieVirtual(ops, criarIndiceCdi(cdi, caixaPctCdi), precos, hoje).at(-1)?.valor ?? 0);
  const real = round2(serieReal({ movimentacoes: ctx.movimentacoes, ativos: ctx.ativos, precos, cdi, rendaFixa: rf, fim: hoje }).at(-1)?.valor ?? 0);
  const diferenca = round2(cenario - real);
  const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const aviso = Math.abs(diferenca) >= 1
    ? `Sem estratégias, o cenário chega hoje a ${brl(cenario)} e a carteira real vale ${brl(real)} (diferença de ${brl(diferenca)}). ` +
      `A diferença vem da renda fixa, que no cenário é caixa rendendo ${caixaPctCdi}% do CDI, e de ativos sem cotação recente.`
    : `Sem estratégias, o cenário chega hoje a ${brl(cenario)}, o mesmo valor da carteira real.`;
  return { cenario, real, diferenca, aviso };
}

/**
 * Traz para um cenário copiado da carteira real tudo o que a carteira real fez depois da data de início (refaz essa
 * parte a cada chamada: serve para cenários antigos e para depois de importar extratos novos). Com estratégias, o
 * passado mudou: o que elas fizeram é apagado e refeito desde o início.
 */
export async function acompanharCarteiraReal(carteiraId: number) {
  const hoje = hojeISO();
  const cv = await buscarCarteira(carteiraId);
  if (cv.origem !== 'CLONE') throw erro(400, 'Só cenários copiados da carteira real acompanham a carteira real.');
  const opsAtuais = await listarOps(carteiraId);
  if (!ehCloneDaReal(cv, opsAtuais)) throw erro(400, 'Este cenário foi copiado de outro cenário, não da carteira real.');
  const avisos: string[] = [];
  const ctx = await carregarContexto();
  const novos = tickersNegociadosDepois(ctx, cv.dataInicio);
  if (novos.length) avisos.push(...(await atualizarDadosMercado(novos, cv.dataInicio, hoje)).avisos);
  const [precos, cdi, rfManual] = await Promise.all([carregarPrecos(hoje), listarCdi(), carregarRendaFixa()]);
  // A renda fixa lançada à mão entrou no clone? Descobre pelo aporte da fotografia.
  const aporteFoto = opsAtuais.find((o) => o.origem === 'CLONE' && o.tipo === 'APORTE' && o.data === cv.dataInicio)?.valor ?? 0;
  const foto = (rf: RendaFixaManual | null) => {
    try {
      return planoClone({ movimentacoes: ctx.movimentacoes, ativos: ctx.ativos, precos, cotacoesAtuais: ctx.cotacoes, cdi, rendaFixa: rf, data: cv.dataInicio, hoje, caixaExtra: 0 }).operacoes[0].valor;
    } catch {
      return 0;
    }
  };
  const rf = Math.abs(foto(rfManual) - aporteFoto) <= Math.abs(foto(null) - aporteFoto) ? rfManual : null;
  const depois = movimentosReaisDepois({ movimentacoes: ctx.movimentacoes, ativos: ctx.ativos, rendaFixa: rf, de: cv.dataInicio, ate: hoje, precos });
  const comEstrategias = ativas(cv).length > 0 || opsAtuais.some((o) => o.origem === 'ESTRATEGIA');
  // Nada mudou na carteira real desde a última vez: não refaz as estratégias à toa
  const chave = (o: OperacaoVirtual) => [o.data, o.tipo, o.ticker ?? '', round2(o.quantidade * 1e6) / 1e6, round2(o.valor), round2(o.taxas)].join('|');
  const antes = opsAtuais.filter((o) => o.origem === 'CLONE' && o.data > cv.dataInicio).map(chave).sort().join('\n');
  const igual = antes === depois.map(chave).sort().join('\n');
  if (igual) {
    const c0 = conferirComReal(opsAtuais.filter((o) => o.origem !== 'ESTRATEGIA'), ctx, rf, precos, cdi, cv.caixaPctCdi, hoje);
    avisos.push(c0.aviso);
    return { operacoes: depois.length, refeito: false, avisos, execucao: null, conferencia: { cenario: c0.cenario, real: c0.real, diferenca: c0.diferenca }, semMudancas: true };
  }
  await emTransacao(async (c) => {
    await buscarCarteira(carteiraId, c, true);
    await c.query("DELETE FROM operacoes_virtuais WHERE carteira_id = ? AND origem = 'CLONE' AND data > ?", [carteiraId, cv.dataInicio]);
    await inserirOps(c, carteiraId, depois);
    if (comEstrategias) await apagarExecucao(c, carteiraId);
  });
  const base = [...opsAtuais.filter((o) => o.origem !== 'ESTRATEGIA' && !(o.origem === 'CLONE' && o.data > cv.dataInicio)), ...depois];
  const conferencia = conferirComReal(base, ctx, rf, precos, cdi, cv.caixaPctCdi, hoje);
  avisos.push(conferencia.aviso);
  const execucao = ativas(cv).length ? await executar(carteiraId, hoje) : null;
  return {
    operacoes: depois.length, refeito: comEstrategias, avisos, execucao,
    conferencia: { cenario: conferencia.cenario, real: conferencia.real, diferenca: conferencia.diferenca }, semMudancas: false,
  };
}

/**
 * Depois de importar (ou excluir) extratos: os cenários copiados da carteira real recebem o que mudou. Roda em segundo
 * plano; erros de um cenário não param os outros.
 */
export async function acompanharTodosClonesDaReal() {
  const out: { id: number; nome: string; operacoes?: number; erro?: string }[] = [];
  for (const cv of await listarCarteiras()) {
    if (cv.origem !== 'CLONE') continue;
    if (!ehCloneDaReal(cv, await listarOps(cv.id))) continue;
    try {
      const r = await acompanharCarteiraReal(cv.id);
      out.push({ id: cv.id, nome: cv.nome, operacoes: r.operacoes });
    } catch (e) {
      out.push({ id: cv.id, nome: cv.nome, erro: (e as Error).message });
    }
  }
  return out;
}

/** Grava um cenário novo com as operações iniciais e as estratégias (todas valendo desde a data de início). */
async function gravarNovaCarteira(
  d: { nome: string; descricao?: string | null; origem: 'ZERADA' | 'CLONE'; dataInicio: string; caixaPctCdi?: number; custoOperacaoPct?: number; carenciaVendaDias?: number; valorMinimoOperacao?: number },
  ops: OperacaoVirtual[], versoes: number[], fatias: Map<number, ConfigFatia> = new Map(),
): Promise<number> {
  const e = validarFatias(versoes.map((v) => fatias.get(v)));
  if (e) throw erro(400, e);
  return emTransacao(async (c) => {
    const [dup] = await c.query<RowDataPacket[]>('SELECT id FROM carteiras_virtuais WHERE nome = ?', [d.nome]);
    if (dup.length) throw erro(409, `Já existe um cenário chamado "${d.nome}".`);
    const [r] = await c.query<ResultSetHeader>(
      `INSERT INTO carteiras_virtuais (nome, descricao, origem, data_inicio, caixa_pct_cdi, custo_operacao_pct, carencia_venda_dias, valor_minimo_operacao)
       VALUES (?,?,?,?,?,?,?,?)`,
      [d.nome, d.descricao ?? null, d.origem, d.dataInicio, d.caixaPctCdi ?? 100, d.custoOperacaoPct ?? 0, d.carenciaVendaDias ?? 0, d.valorMinimoOperacao ?? 0],
    );
    await inserirOps(c, r.insertId, ops);
    for (const [ordem, v] of versoes.entries()) {
      const f = fatias.get(v);
      await c.query('INSERT INTO cenario_estrategias (carteira_id, estrategia_versao_id, desde, ordem, fatia_tipo, fatia_valor) VALUES (?,?,?,?,?,?)', [
        r.insertId, v, d.dataInicio, ordem, f?.tipo ?? null, f?.valor ?? null,
      ]);
    }
    return r.insertId;
  });
}

/**
 * Duplica um cenário exatamente como está: configuração, estratégias (com a versão, a data em que passaram a valer,
 * se estão ativas e a memória delas), todas as operações e até onde já foi processado. A cópia anda sozinha a partir daí.
 */
export async function duplicarCarteira(id: number, nome?: string) {
  return emTransacao(async (c) => {
    const cv = await buscarCarteira(id, c, true);
    let novoNome = nome?.trim() || `${cv.nome} (cópia)`;
    if (!nome?.trim()) {
      for (let n = 2; ; n++) {
        const [dup] = await c.query<RowDataPacket[]>('SELECT id FROM carteiras_virtuais WHERE nome = ?', [novoNome]);
        if (!dup.length) break;
        novoNome = `${cv.nome} (cópia ${n})`;
      }
    } else {
      const [dup] = await c.query<RowDataPacket[]>('SELECT id FROM carteiras_virtuais WHERE nome = ?', [novoNome]);
      if (dup.length) throw erro(409, `Já existe um cenário chamado "${novoNome}".`);
    }
    const [r] = await c.query<ResultSetHeader>(
      `INSERT INTO carteiras_virtuais (nome, descricao, origem, data_inicio, caixa_pct_cdi, custo_operacao_pct, carencia_venda_dias, valor_minimo_operacao, processado_ate)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      [novoNome, cv.descricao, cv.origem, cv.dataInicio, cv.caixaPctCdi, cv.custoOperacaoPct, cv.carenciaVendaDias, cv.valorMinimoOperacao, cv.processadoAte],
    );
    const novoId = r.insertId;
    // As operações das estratégias apontam para a estratégia do cenário: mapeia os ids antigos para os novos
    const ids = new Map<number, number>();
    for (const e of cv.estrategias) {
      const [ins] = await c.query<ResultSetHeader>(
        'INSERT INTO cenario_estrategias (carteira_id, estrategia_versao_id, desde, ativa, memoria, ordem, fatia_tipo, fatia_valor) VALUES (?,?,?,?,?,?,?,?)',
        [novoId, e.versaoId, e.desde, e.ativa ? 1 : 0, e.memoria ? JSON.stringify(e.memoria) : null, ids.size, e.fatia?.tipo ?? null, e.fatia?.valor ?? null],
      );
      ids.set(e.id, ins.insertId);
    }
    const ops = await listarOps(id, c);
    await inserirOps(c, novoId, ops.map((o) => ({ ...o, estrategiaId: o.estrategiaId ? ids.get(o.estrategiaId) ?? null : null })));
    return { id: novoId, nome: novoNome, operacoes: ops.length, estrategias: cv.estrategias.length };
  });
}

export interface EdicaoCarteira {
  nome?: string;
  descricao?: string | null;
  arquivada?: boolean;
  caixaPctCdi?: number;
  custoOperacaoPct?: number;
  carenciaVendaDias?: number;
  valorMinimoOperacao?: number;
  /** Refaz as operações das estratégias desde o início com as novas configurações. */
  reprocessar?: boolean;
}

/**
 * Edita o cenário. % do CDI do caixa vale para todo o histórico (o rendimento do caixa é recalculado sempre);
 * o custo por operação vale para as próximas operações — ou para todas, com `reprocessar`.
 * A data de início não muda: o histórico do cenário está ancorado nela (para outra data, use o backtest).
 */
export async function atualizarCarteira(id: number, d: EdicaoCarteira) {
  await buscarCarteira(id);
  if (d.nome) {
    const [dup] = await pool.query<RowDataPacket[]>('SELECT id FROM carteiras_virtuais WHERE nome = ? AND id <> ?', [d.nome, id]);
    if (dup.length) throw erro(409, `Já existe um cenário chamado "${d.nome}".`);
  }
  await pool.query(
    `UPDATE carteiras_virtuais SET nome = COALESCE(?, nome), descricao = IF(?, ?, descricao), arquivada = COALESCE(?, arquivada),
       caixa_pct_cdi = COALESCE(?, caixa_pct_cdi), custo_operacao_pct = COALESCE(?, custo_operacao_pct),
       carencia_venda_dias = COALESCE(?, carencia_venda_dias),
       valor_minimo_operacao = COALESCE(?, valor_minimo_operacao) WHERE id = ?`,
    [d.nome ?? null, d.descricao !== undefined, d.descricao ?? null, d.arquivada === undefined ? null : d.arquivada ? 1 : 0,
      d.caixaPctCdi ?? null, d.custoOperacaoPct ?? null, d.carenciaVendaDias ?? null, d.valorMinimoOperacao ?? null, id],
  );
  return d.reprocessar ? reprocessar(id) : null;
}

export async function excluirCarteira(id: number) {
  const [r] = await pool.query<ResultSetHeader>('DELETE FROM carteiras_virtuais WHERE id = ?', [id]);
  if (!r.affectedRows) throw erro(404, 'Carteira virtual não encontrada.');
}

export interface NovaOperacao {
  data?: string;
  tipo: TipoOpVirtual;
  ticker?: string | null;
  quantidade?: number;
  preco?: number;
  valor?: number;
  motivo?: string | null;
}

/** Operação manual: valida reproduzindo o livro inteiro (caixa e posição nunca ficam negativos em nenhuma data). */
export async function registrarOperacao(carteiraId: number, d: NovaOperacao) {
  const hoje = hojeISO();
  const data = d.data ?? hoje;
  if (data > hoje) throw erro(400, 'A data não pode ser no futuro.');
  const ticker = d.ticker?.trim().toUpperCase() || null;
  let op: OperacaoVirtual;
  if (d.tipo === 'COMPRA' || d.tipo === 'VENDA') {
    if (!ticker) throw erro(400, 'Informe o ativo.');
    if (!(d.quantidade && d.quantidade > 0)) throw erro(400, 'Informe a quantidade.');
    let preco = d.preco ?? null;
    if (!preco) {
      const precos = await carregarPrecos(hoje);
      preco = precos.em(ticker, data);
      if (!preco) throw erro(400, `Sem cotação de ${ticker} em ${data}. Informe o preço.`);
    }
    const valor = round2(d.quantidade * preco);
    op = { data, tipo: d.tipo, ticker, quantidade: d.quantidade, preco, valor, taxas: 0, origem: 'MANUAL', motivo: d.motivo ?? null };
  } else {
    if (!(d.valor && d.valor > 0)) throw erro(400, 'Informe o valor.');
    op = { data, tipo: d.tipo, ticker: d.tipo === 'PROVENTO' ? ticker : null, quantidade: 0, preco: null, valor: round2(d.valor), taxas: 0, origem: 'MANUAL', motivo: d.motivo ?? null };
  }

  return emTransacao(async (c) => {
    const cv = await buscarCarteira(carteiraId, c, true);
    if (data < cv.dataInicio) throw erro(400, `A carteira começa em ${cv.dataInicio}.`);
    if (op.tipo === 'COMPRA' || op.tipo === 'VENDA') {
      op.taxas = round2((op.valor * cv.custoOperacaoPct) / 100);
    }
    const ops = await listarOps(carteiraId, c);
    const cdi = criarIndiceCdi(await listarCdi(), cv.caixaPctCdi);
    const { erro: e } = reproduzir([...ops, op], cdi);
    if (e) throw erro(400, `Operação recusada. ${e}`);
    await inserirOps(c, carteiraId, [op]);
    return op;
  });
}

/** Dados para comprar por valor: cotação do dia (null se não houver), custo do cenário e quanto do caixa dá para usar. */
export async function limiteDeCompra(carteiraId: number, d: { data?: string; ticker?: string }) {
  const hoje = hojeISO();
  const data = d.data ?? hoje;
  if (data > hoje) throw erro(400, 'A data não pode ser no futuro.');
  const cv = await buscarCarteira(carteiraId);
  if (data < cv.dataInicio) throw erro(400, `A carteira começa em ${cv.dataInicio}.`);
  const ticker = d.ticker?.trim().toUpperCase();
  const [ops, cdi, precos] = await Promise.all([listarOps(carteiraId), listarCdi(), ticker ? carregarPrecos(hoje) : null]);
  return {
    ...caixaParaCompra(ops, criarIndiceCdi(cdi, cv.caixaPctCdi), data),
    custoOperacaoPct: cv.custoOperacaoPct,
    preco: (ticker && precos?.em(ticker, data)) || null,
    dataPreco: (ticker && precos?.dataEm(ticker, data)) || null,
  };
}

/**
 * Exclui (estorna) uma operação manual. Com `refazer`, as operações das estratégias também saem e são recalculadas sem
 * ela: é o que permite estornar, por exemplo, um aporte que as estratégias já gastaram.
 */
export async function excluirOperacao(carteiraId: number, opId: number, refazer = false) {
  await emTransacao(async (c) => {
    const cv = await buscarCarteira(carteiraId, c, true);
    const ops = await listarOps(carteiraId, c);
    const op = ops.find((o) => o.id === opId);
    if (!op) throw erro(404, 'Operação não encontrada.');
    if (op.origem === 'ESTRATEGIA') throw erro(400, 'Operações das estratégias não podem ser excluídas. Para refazer a estratégia, use "Refazer desde o começo".');
    const restantes = ops.filter((o) => o.id !== opId && !(refazer && o.origem === 'ESTRATEGIA'));
    const { erro: e } = reproduzir(restantes, criarIndiceCdi(await listarCdi(), cv.caixaPctCdi));
    if (e) throw erro(400, `Sem essa operação o livro fica inválido: ${e}`);
    await c.query('DELETE FROM operacoes_virtuais WHERE id = ? AND carteira_id = ?', [opId, carteiraId]);
    if (refazer) await apagarExecucao(c, carteiraId);
  });
  if (refazer) await executar(carteiraId);
}

export interface EdicaoOperacao {
  data?: string;
  quantidade?: number;
  preco?: number;
  valor?: number;
  motivo?: string | null;
}

/**
 * Edita uma operação manual ou uma posição copiada da carteira (não as das estratégias). Como o passado muda, o que as
 * estratégias fizeram é apagado e refeito desde o início com o livro novo.
 */
export async function editarOperacao(carteiraId: number, opId: number, d: EdicaoOperacao) {
  const hoje = hojeISO();
  const refazer = await emTransacao(async (c) => {
    const cv = await buscarCarteira(carteiraId, c, true);
    const ops = await listarOps(carteiraId, c);
    const op = ops.find((o) => o.id === opId);
    if (!op) throw erro(404, 'Operação não encontrada.');
    if (op.origem === 'ESTRATEGIA') throw erro(400, 'Operações das estratégias não podem ser editadas: mude os parâmetros da estratégia.');
    const data = d.data ?? op.data;
    if (data > hoje) throw erro(400, 'A data não pode ser no futuro.');
    if (data < cv.dataInicio) throw erro(400, `O cenário começa em ${br(cv.dataInicio)}.`);
    const nova: OperacaoVirtual = { ...op, data, motivo: d.motivo === undefined ? op.motivo : d.motivo };
    if (op.tipo === 'COMPRA' || op.tipo === 'VENDA') {
      const quantidade = d.quantidade ?? op.quantidade;
      const preco = d.preco ?? op.preco!;
      if (!(quantidade > 0)) throw erro(400, 'Informe a quantidade.');
      if (!(preco > 0)) throw erro(400, 'Informe o preço.');
      nova.quantidade = quantidade;
      nova.preco = preco;
      nova.valor = round2(quantidade * preco);
      nova.taxas = op.valor > 0 ? round2((op.taxas * nova.valor) / op.valor) : round2((nova.valor * cv.custoOperacaoPct) / 100);
      // Custo contábil (preço médio real do clone): acompanha a quantidade; com preço novo, vale o preço digitado
      nova.custo = op.custo != null && preco === op.preco ? round2((op.custo * quantidade) / op.quantidade) : null;
    } else {
      const valor = d.valor ?? op.valor;
      if (!(valor > 0)) throw erro(400, 'Informe o valor.');
      nova.valor = round2(valor);
    }
    const temEstrategia = ops.some((o) => o.origem === 'ESTRATEGIA') || ativas(cv).length > 0;
    const restantes = ops.filter((o) => o.id !== opId && o.origem !== 'ESTRATEGIA');
    const { erro: e } = reproduzir([...restantes, nova], criarIndiceCdi(await listarCdi(), cv.caixaPctCdi));
    if (e) throw erro(400, `Alteração recusada. ${e}${/caixa/.test(e) ? ' Aumente o aporte inicial ou lance um aporte antes dessa data.' : ''}`);
    await c.query('UPDATE operacoes_virtuais SET data = ?, quantidade = ?, preco = ?, valor = ?, taxas = ?, custo = ?, motivo = ? WHERE id = ? AND carteira_id = ?', [
      nova.data, nova.quantidade, nova.preco, nova.valor, nova.taxas, nova.custo ?? null, nova.motivo?.slice(0, 255) ?? null, opId, carteiraId,
    ]);
    if (temEstrategia) await apagarExecucao(c, carteiraId);
    return temEstrategia;
  });
  const execucao = refazer ? await executar(carteiraId) : null;
  return { refeito: refazer, execucao };
}

/**
 * Transforma um cenário copiado da carteira real em fictício: as posições copiadas viram operações manuais, que dá
 * para editar e excluir como qualquer outra. Nada muda nos valores.
 */
export async function tornarFicticio(carteiraId: number) {
  return emTransacao(async (c) => {
    const cv = await buscarCarteira(carteiraId, c, true);
    if (cv.origem !== 'CLONE') throw erro(400, 'O cenário já é fictício.');
    await c.query("UPDATE carteiras_virtuais SET origem = 'ZERADA' WHERE id = ?", [carteiraId]);
    const [r] = await c.query<ResultSetHeader>(
      `UPDATE operacoes_virtuais SET origem = 'MANUAL', motivo = COALESCE(motivo, ?) WHERE carteira_id = ? AND origem = 'CLONE'`,
      [`Copiada da carteira real em ${br(cv.dataInicio)}`, carteiraId],
    );
    return { operacoes: r.affectedRows };
  });
}

/** Apaga o que as estratégias fizeram e a memória delas: a próxima execução começa do início do cenário. */
async function apagarExecucao(c: PoolConnection, carteiraId: number) {
  await c.query("DELETE FROM operacoes_virtuais WHERE carteira_id = ? AND origem = 'ESTRATEGIA'", [carteiraId]);
  await c.query('UPDATE cenario_estrategias SET memoria = NULL WHERE carteira_id = ?', [carteiraId]);
  await c.query('UPDATE carteiras_virtuais SET processado_ate = NULL WHERE id = ?', [carteiraId]);
}

/**
 * Clones criados antes do custo contábil existir: preenche o custo das compras do clone com o preço médio real da
 * carteira na data do clone (roda na subida da API; idempotente).
 */
export async function preencherCustoDosClones() {
  const [pend] = await pool.query<RowDataPacket[]>(
    `SELECT o.id, o.ticker, o.quantidade, c.data_inicio FROM operacoes_virtuais o JOIN carteiras_virtuais c ON c.id = o.carteira_id
     WHERE o.origem = 'CLONE' AND o.tipo = 'COMPRA' AND o.custo IS NULL`,
  );
  if (!pend.length) return 0;
  const ctx = await carregarContexto();
  const porData = new Map<string, Map<string, number>>();
  let n = 0;
  for (const r of pend) {
    const data = dataStr(r.data_inicio)!;
    if (!porData.has(data)) {
      const c = calcularCarteira(ctx.movimentacoes.filter((m) => m.data <= data), ctx.ativos, new Map());
      porData.set(data, new Map(c.posicoes.map((p) => [p.ticker, p.precoMedio])));
    }
    const pm = porData.get(data)!.get(r.ticker);
    if (pm === undefined) continue;
    await pool.query('UPDATE operacoes_virtuais SET custo = ? WHERE id = ?', [round2(Number(r.quantidade) * pm), r.id]);
    n++;
  }
  return n;
}

/* ---------- Execução das estratégias ---------- */

/**
 * Avalia todas as estratégias ATIVAS do cenário até o último pregão fechado, num único laço (mesmo caixa e posições).
 * Idempotente e seguro sob concorrência (trava a linha do cenário).
 */
/**
 * Último pregão com fechamento definitivo: hoje a partir das 19h (horário local) em dia útil; senão, o dia útil anterior.
 * As estratégias decidem com o fechamento e executam no pregão seguinte, então só avançam até ele.
 */
export function ultimoPregaoFechado(agora = new Date()): string {
  const hoje = hojeISO();
  const dow = agora.getDay();
  return dow !== 0 && dow !== 6 && agora.getHours() >= 19 ? hoje : diaUtilAnterior(hoje);
}

export async function executar(carteiraId: number, hoje = hojeISO()) {
  const [precos, cdiObs] = await Promise.all([carregarPrecos(hoje, true), listarCdi()]);
  return emTransacao(async (c) => {
    const cv = await buscarCarteira(carteiraId, c, true);
    const lista = ativas(cv);
    if (!lista.length) return { novas: 0, processadoAte: cv.processadoAte, diasProcessados: 0 };
    let ate = hoje === hojeISO() ? ultimoPregaoFechado() : diaUtilAnterior(hoje);
    const ops = await listarOps(carteiraId, c);
    // O pregão de hoje só é decidido com o fechamento oficial buscado depois do fechamento. Sem ele (brapi fora,
    // busca interrompida), espera a próxima checagem em vez de decidir com uma cotação do meio da tarde.
    if (ate === hojeISO() && temFonte('historico')) {
      const { livro } = reproduzir(ops, criarIndiceCdi([], 0));
      const usados = new Set([...lista.flatMap((e) => definicao(e.tipo).tickers(e.parametros)), ...[...livro.posicoes].filter(([, p]) => p.quantidade > 0).map(([t]) => t)]);
      if ([...usados].some((t) => !fechamentoConfirmado(t, ate) || precos.exato(t, ate) === null)) ate = diaUtilAnterior(ate);
    }
    if (cv.processadoAte && cv.processadoAte >= ate) return { novas: 0, processadoAte: cv.processadoAte, diasProcessados: 0 };
    const r = executarEstrategias({
      estrategias: lista.map((e) => ({ id: e.id, definicao: definicao(e.tipo), parametros: e.parametros, memoria: e.memoria, desde: e.desde })),
      operacoes: ops,
      cdi: criarIndiceCdi(cdiObs, cv.caixaPctCdi),
      cdiReferencia: criarIndiceCdi(cdiObs, 100),
      precos,
      inicio: cv.dataInicio,
      processadoAte: cv.processadoAte,
      ate,
      custoOperacaoPct: cv.custoOperacaoPct,
      carenciaVendaDias: cv.carenciaVendaDias, valorMinimoOperacao: cv.valorMinimoOperacao,
      fatias: fatiasDo(cv),
    });
    await inserirOps(c, carteiraId, r.novas);
    for (const [id, mem] of r.memorias) await c.query('UPDATE cenario_estrategias SET memoria = ? WHERE id = ?', [JSON.stringify(mem), id]);
    await c.query('UPDATE carteiras_virtuais SET processado_ate = ? WHERE id = ?', [r.processadoAte, carteiraId]);
    return { novas: r.novas.length, processadoAte: r.processadoAte, diasProcessados: r.diasProcessados };
  });
}

export interface SinalEstrategia {
  cenarioId: number;
  cenario: string;
  estrategia: string;
  tipo: 'COMPRA' | 'VENDA' | 'APORTE';
  ticker: string | null;
  quantidade: number;
  valor: number | null;
  motivo: string;
}

/**
 * O que as estratégias mandam fazer, sem gravar nada:
 *  - `confirmados`: ordens já decididas com o último fechamento, para executar no próximo pregão;
 *  - `previa`: o que cada estratégia decidiria se o pregão fechasse agora, com as cotações do momento. Muda ao longo do
 *    dia e só vira ordem de verdade com o fechamento (às 19h).
 */
export async function previaSinais(agora = new Date()) {
  const hoje = hojeISO();
  const dow = agora.getDay();
  const pregaoAberto = dow !== 0 && dow !== 6 && ultimoPregaoFechado(agora) < hoje;
  const [precos, cdiObs, cotacoes] = await Promise.all([carregarPrecos(hoje, false), listarCdi(), repo.idadeCotacoes()]);
  const confirmados: SinalEstrategia[] = [];
  const previa: SinalEstrategia[] = [];
  const nomeDe = (cv: CarteiraVirtual, id: number) => {
    const e = cv.estrategias.find((x) => x.id === id);
    return e ? rotulo(e) : 'Estratégia';
  };
  const sinal = (cv: CarteiraVirtual, id: number, o: { tipo: SinalEstrategia['tipo']; ticker: string | null; quantidade: number; valor?: number | null; motivo: string }): SinalEstrategia => ({
    cenarioId: cv.id, cenario: cv.nome, estrategia: nomeDe(cv, id), tipo: o.tipo, ticker: o.ticker || null, quantidade: o.quantidade, valor: o.valor ?? null, motivo: o.motivo,
  });
  const usados = new Set<string>();
  for (const cv of await listarCarteiras()) {
    const lista = ativas(cv);
    if (!lista.length) continue;
    // Decididas no último fechamento já processado: valem para o próximo pregão
    if (cv.processadoAte && cv.processadoAte >= ultimoPregaoFechado(agora)) {
      for (const e of lista) for (const o of e.memoria?.pendentes ?? []) confirmados.push(sinal(cv, e.id, o));
    }
    if (!pregaoAberto || (cv.processadoAte && cv.processadoAte >= hoje)) continue;
    for (const e of lista) definicao(e.tipo).tickers(e.parametros).forEach((t) => usados.add(t));
    try {
      const r = executarEstrategias({
        estrategias: lista.map((e) => ({ id: e.id, definicao: definicao(e.tipo), parametros: e.parametros, memoria: e.memoria, desde: e.desde })),
        operacoes: await listarOps(cv.id),
        cdi: criarIndiceCdi(cdiObs, cv.caixaPctCdi),
        cdiReferencia: criarIndiceCdi(cdiObs, 100),
        precos,
        inicio: cv.dataInicio,
        processadoAte: cv.processadoAte,
        ate: hoje,
        custoOperacaoPct: cv.custoOperacaoPct,
        carenciaVendaDias: cv.carenciaVendaDias, valorMinimoOperacao: cv.valorMinimoOperacao,
        fatias: fatiasDo(cv),
      });
      if (r.processadoAte !== hoje) continue; // sem preço de hoje: nada a prever
      for (const [id, mem] of r.memorias) for (const o of mem.pendentes) previa.push(sinal(cv, id, o));
    } catch (e) {
      console.error(`Prévia de sinais (${cv.nome}):`, (e as Error).message);
    }
  }
  // Hora das cotações usadas na prévia (a mais antiga): diz quão "ao vivo" ela está
  const horas = [...usados].map((t) => cotacoes.get(t)?.atualizadoEm).filter((x): x is string => !!x).sort();
  return { pregaoAberto, cotacoesDe: horas[0] ?? null, confirmados, previa };
}

/** Histórico das ordens que as estratégias executaram nos cenários (não arquivados), da mais recente para a mais antiga. */
export async function ordensExecutadas(desde: string, limite = 500) {
  await pendentesSemTravar();
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT o.id, o.carteira_id, o.data, o.tipo, o.ticker, o.quantidade, o.preco, o.valor, o.taxas, o.motivo,
            cv.nome AS cenario, e.id AS estrategia_id, e.nome AS estrategia_nome
     FROM operacoes_virtuais o
     JOIN carteiras_virtuais cv ON cv.id = o.carteira_id AND cv.arquivada = 0
     LEFT JOIN cenario_estrategias ce ON ce.id = o.cenario_estrategia_id
     LEFT JOIN estrategia_versoes v ON v.id = ce.estrategia_versao_id
     LEFT JOIN estrategias e ON e.id = v.estrategia_id
     WHERE o.origem = 'ESTRATEGIA' AND o.data >= ?
     ORDER BY o.data DESC, o.id DESC
     LIMIT ?`,
    [desde, limite],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    cenarioId: Number(r.carteira_id),
    cenario: String(r.cenario),
    estrategia: r.estrategia_id ? rotulo({ estrategiaId: Number(r.estrategia_id), nome: String(r.estrategia_nome) }) : 'Estratégia',
    data: dataStr(r.data)!,
    tipo: r.tipo as 'APORTE' | 'RETIRADA' | 'COMPRA' | 'VENDA' | 'PROVENTO',
    ticker: r.ticker ? String(r.ticker) : null,
    quantidade: Number(r.quantidade),
    preco: r.preco === null ? null : Number(r.preco),
    valor: Number(r.valor),
    taxas: Number(r.taxas),
    motivo: r.motivo ? String(r.motivo) : null,
  }));
}

/**
 * Apaga o que as estratégias fizeram e roda de novo desde o início, com as estratégias ATIVAS de agora
 * (ex.: depois de buscar mais histórico ou de adicionar uma estratégia "desde o início"). Operações manuais ficam.
 */
export async function reprocessar(carteiraId: number) {
  await emTransacao(async (c) => {
    await buscarCarteira(carteiraId, c, true);
    await apagarExecucao(c, carteiraId);
  });
  return executar(carteiraId);
}

/**
 * Associa mais uma estratégia ao cenário. `desde`: data a partir da qual ela decide (padrão: 'inicio' = desde o início
 * do cenário; 'hoje' = daqui para frente). Se essa data já foi processada, o cenário é refeito do início para incluí-la.
 */
export async function adicionarEstrategia(carteiraId: number, versaoPedida: number, desde: string | 'inicio' | 'hoje' | null, fatia: ConfigFatia | null = null) {
  const hoje = hojeISO();
  const [versaoId] = await versoesAtuais([versaoPedida]);
  await exigirAtivas([versaoId]);
  const configs = await configDasVersoes([versaoId]);
  const cv = await buscarCarteira(carteiraId);
  const data = !desde || desde === 'inicio' ? cv.dataInicio : desde === 'hoje' ? hoje : desde;
  if (data > hoje) throw erro(400, 'A data não pode ser no futuro.');
  if (data < cv.dataInicio) throw erro(400, `O cenário começa em ${cv.dataInicio}.`);
  if (ativas(cv).some((e) => e.versaoId === versaoId)) throw erro(409, 'Essa estratégia já está ativa neste cenário.');
  const ef = validarFatias([...ativas(cv).map((e) => e.fatia), fatia]);
  if (ef) throw erro(400, ef);
  // Estratégia que vale para "todos os ativos da carteira" e olha para trás também precisa do histórico deles
  const daCarteira = definicao(configs[0].tipo).aquecimento ? (await listarOps(carteiraId)).flatMap((o) => (o.ticker ? [o.ticker] : [])) : [];
  const avisos = (await atualizarDadosMercado([...tickersDe(configs), ...daCarteira], data, hoje, inicioCotacoes(data, configs))).avisos.filter((a) => !a.startsWith('Sem BRAPI_TOKEN'));
  const ordem = cv.estrategias.length;
  await pool.query('INSERT INTO cenario_estrategias (carteira_id, estrategia_versao_id, desde, ordem, fatia_tipo, fatia_valor) VALUES (?,?,?,?,?,?)', [
    carteiraId, versaoId, data, ordem, fatia?.tipo ?? null, fatia?.valor ?? null,
  ]);
  const precisaReprocessar = !!cv.processadoAte && data <= cv.processadoAte;
  const execucao = precisaReprocessar ? await reprocessar(carteiraId) : await executar(carteiraId, hoje);
  return { reprocessado: precisaReprocessar, execucao, avisos };
}

/**
 * "Editar parâmetros" na tela do cenário: altera a própria estratégia (vale para todos os cenários que a usam).
 * Padrão (`desde = 'inicio'`): refaz desde o início todos os cenários que a usam; `'hoje'` = só daqui para frente.
 */
export async function trocarParametros(carteiraId: number, ceId: number, parametros: unknown, desde: 'inicio' | 'hoje' = 'inicio') {
  const cv = await buscarCarteira(carteiraId);
  const e = cv.estrategias.find((x) => x.id === ceId);
  if (!e) throw erro(404, 'Estratégia não encontrada neste cenário.');
  const r = await atualizarEstrategia(e.estrategiaId, { parametros, reprocessar: desde === 'inicio' });
  if (!r.mudou) throw erro(400, 'Os parâmetros são iguais aos atuais.');
  const reprocessado = desde === 'inicio';
  const execucao = await executar(carteiraId, hojeISO()); // com reprocessar, o cenário já foi refeito acima
  return { reprocessado, execucao, outrosCenarios: r.cenarios.filter((x) => x !== carteiraId).length };
}

/**
 * Muda a fatia de uma estratégia do cenário (null = sem fatia). Como muda de quem é o dinheiro desde o começo, o que as
 * estratégias fizeram é apagado e refeito desde o início.
 */
export async function definirFatia(carteiraId: number, ceId: number, fatia: ConfigFatia | null) {
  await emTransacao(async (c) => {
    const cv = await buscarCarteira(carteiraId, c, true);
    const e = cv.estrategias.find((x) => x.id === ceId);
    if (!e) throw erro(404, 'Estratégia não encontrada neste cenário.');
    const ef = validarFatias([...ativas(cv).filter((x) => x.id !== ceId).map((x) => x.fatia), fatia]);
    if (ef) throw erro(400, ef);
    await c.query('UPDATE cenario_estrategias SET fatia_tipo = ?, fatia_valor = ? WHERE id = ?', [fatia?.tipo ?? null, fatia?.valor ?? null, ceId]);
    await apagarExecucao(c, carteiraId);
  });
  return executar(carteiraId);
}

/** Desativa uma estratégia do cenário: ela para de decidir e as ordens pendentes dela são canceladas. As operações já feitas ficam. */
export async function desativarEstrategia(carteiraId: number, ceId: number) {
  return emTransacao(async (c) => {
    const cv = await buscarCarteira(carteiraId, c, true);
    const e = cv.estrategias.find((x) => x.id === ceId);
    if (!e) throw erro(404, 'Estratégia não encontrada neste cenário.');
    const mem = e.memoria ? { ...e.memoria, pendentes: [] } : null;
    await c.query('UPDATE cenario_estrategias SET ativa = 0, memoria = ? WHERE id = ?', [mem ? JSON.stringify(mem) : null, ceId]);
  });
}

export async function executarTodas(hoje = hojeISO()) {
  const resultados = [];
  for (const cv of await listarCarteiras()) {
    if (!ativas(cv).length) continue;
    try {
      resultados.push({ id: cv.id, nome: cv.nome, ...(await executar(cv.id, hoje)) });
    } catch (e) {
      resultados.push({ id: cv.id, nome: cv.nome, erro: (e as Error).message });
    }
  }
  return resultados;
}

/* ---------- Execução automática ---------- */

export interface ExecucaoAutomatica {
  em: string;
  ate: string;
  cenarios: { id: number; nome: string; novas: number; erro?: string }[];
  novas: number;
  avisos: string[];
}

let execucaoEmAndamento: Promise<ExecucaoAutomatica | null> | null = null;
let ultimaExecucaoAutomatica: ExecucaoAutomatica | null = null;
let ultimaVerificacao = 0;

/** Última rodada automática (para a tela mostrar o que entrou sozinho). */
export function statusExecucaoAutomatica() {
  return { ultima: ultimaExecucaoAutomatica, ultimoPregaoFechado: ultimoPregaoFechado() };
}

/**
 * Estratégias rodam sozinhas: para cada cenário com estratégia ativa que ainda não avaliou o último pregão fechado,
 * garante os fechamentos oficiais e o CDI desde onde parou e insere as operações em que as regras bateram.
 * Uma execução por vez; sem pendência, não faz nada (barato para chamar a cada abertura de tela).
 */
export async function executarPendentes(opcoes: { intervaloMinimoMs?: number } = {}): Promise<ExecucaoAutomatica | null> {
  if (execucaoEmAndamento) return execucaoEmAndamento;
  if (Date.now() - ultimaVerificacao < (opcoes.intervaloMinimoMs ?? 0)) return null;
  execucaoEmAndamento = (async () => {
    try {
      ultimaVerificacao = Date.now();
      const ate = ultimoPregaoFechado();
      const pendentes = (await listarCarteiras()).filter((cv) => ativas(cv).length && (!cv.processadoAte || cv.processadoAte < ate));
      if (!pendentes.length) return null;
      const tickers = new Set<string>();
      let inicio = ate;
      for (const cv of pendentes) {
        const desde = cv.processadoAte ?? cv.dataInicio;
        if (desde < inicio) inicio = desde;
        for (const e of ativas(cv)) definicao(e.tipo).tickers(e.parametros).forEach((t) => tickers.add(t));
        for (const o of await listarOps(cv.id)) if (o.ticker && (o.tipo === 'COMPRA' || o.tipo === 'VENDA')) tickers.add(o.ticker);
      }
      const g = await garantirDados([...tickers], inicio, await carregarBase(), inicioCotacoes(inicio, pendentes.flatMap(ativas)));
      const cenarios: ExecucaoAutomatica['cenarios'] = [];
      for (const cv of pendentes) {
        try {
          const r = await executar(cv.id);
          cenarios.push({ id: cv.id, nome: cv.nome, novas: r.novas });
        } catch (e) {
          cenarios.push({ id: cv.id, nome: cv.nome, novas: 0, erro: (e as Error).message });
        }
      }
      const res: ExecucaoAutomatica = { em: new Date().toISOString(), ate, cenarios, novas: cenarios.reduce((s2, c) => s2 + c.novas, 0), avisos: g.avisos };
      ultimaExecucaoAutomatica = res;
      if (res.novas) console.log(`Estratégias: ${res.novas} operação(ões) nova(s) até ${ate} (${cenarios.filter((c) => c.novas).map((c) => c.nome).join(', ')}).`);
      return res;
    } catch (e) {
      console.error('Execução automática das estratégias falhou:', e);
      return null;
    } finally {
      execucaoEmAndamento = null;
    }
  })();
  return execucaoEmAndamento;
}

/**
 * Ativos com posição aberta em algum cenário não arquivado e os que as estratégias ativas operam. Entram na atualização
 * automática de cotações junto com a carteira real: sem isso, um ativo que só existe num cenário ficava com o último
 * fechamento e o patrimônio do cenário não acompanhava o pregão.
 */
export async function tickersEmCenarios(): Promise<string[]> {
  const tickers = new Set<string>();
  const semCdi = criarIndiceCdi([], 0);
  for (const cv of await listarCarteiras()) {
    for (const e of ativas(cv)) definicao(e.tipo).tickers(e.parametros).forEach((t) => tickers.add(t));
    const { livro } = reproduzir(await listarOps(cv.id), semCdi);
    for (const [t, p] of livro.posicoes) if (p.quantidade > 0) tickers.add(t);
  }
  return [...tickers];
}

let ultimaBuscaCdiCenarios = 0;
/**
 * O caixa dos cenários rende CDI: garante o CDI publicado desde o início do cenário mais antigo, mesmo nos cenários
 * sem estratégia (que a execução automática não visita). No máximo uma busca a cada 30 minutos. Devolve true se buscou.
 */
export async function manterCdiDosCenarios(hoje = hojeISO()): Promise<boolean> {
  const cenarios = await listarCarteiras();
  if (!cenarios.length || Date.now() - ultimaBuscaCdiCenarios < 30 * 60_000) return false;
  const inicio = cenarios.reduce((m, c) => (c.dataInicio < m ? c.dataInicio : m), hoje);
  if (cdiCobre(await listarCdi(), inicio, hoje)) return false;
  ultimaBuscaCdiCenarios = Date.now();
  try {
    await atualizarCdi(inicio, hoje);
    return true;
  } catch (e) {
    console.error('CDI dos cenários:', (e as Error).message);
    return false;
  }
}

/** Quanto uma tela espera por dados da brapi antes de abrir com o que já está no banco. */
const ESPERA_TELA_MS = 1_500;
const ESPERA_ATIVO_NOVO_MS = 20_000;

/**
 * Para as telas: dispara as estratégias pendentes, mas não fica refém da brapi (no limite por minuto, a busca dos
 * fechamentos leva minutos). Passado o prazo, a tela abre com o último pregão processado e a execução segue sozinha.
 */
export async function pendentesSemTravar(): Promise<void> {
  await esperarNoMaximo(executarPendentes({ intervaloMinimoMs: 60_000 }), ESPERA_TELA_MS);
}

/** Verifica a cada 15 minutos se fechou um pregão novo (com o backend ligado). */
export function agendarExecucaoAutomatica() {
  const rodar = () => void executarPendentes();
  setTimeout(rodar, 5_000);
  setInterval(rodar, 15 * 60_000).unref();
}

/** Botão "Atualizar e executar": busca cotações/CDI dos ativos envolvidos e roda todas as estratégias. */
export const atualizarEExecutar = umaPorVez(async () => {
  const hoje = hojeISO();
  const carteiras = await listarCarteiras();
  const tickers = new Set<string>();
  let inicio = hoje;
  for (const cv of carteiras) {
    const desde = cv.processadoAte ?? cv.dataInicio;
    if (desde < inicio) inicio = desde;
    for (const e of ativas(cv)) definicao(e.tipo).tickers(e.parametros).forEach((t) => tickers.add(t));
    for (const o of await listarOps(cv.id)) if (o.ticker && (o.tipo === 'COMPRA' || o.tipo === 'VENDA')) tickers.add(o.ticker);
  }
  const ctx = await carregarContexto();
  for (const p of calcularCarteira(ctx.movimentacoes, ctx.ativos, ctx.cotacoes).posicoes) {
    if (!['RENDA_FIXA', 'TESOURO'].includes(p.tipo)) tickers.add(p.ticker);
  }
  const dados = await atualizarDadosMercado([...tickers], inicio, hoje, inicioCotacoes(inicio, carteiras.flatMap(ativas)));
  const execucoes = await executarTodas(hoje);
  return { avisos: dados.avisos, execucoes, tickers: tickers.size };
});

/* ---------- Séries, detalhe e comparação ---------- */

interface Base {
  hoje: string;
  precos: TabelaPrecos;
  cdiObs: ObsCdi[];
  cdi100: ReturnType<typeof criarIndiceCdi>;
}

async function carregarBase(): Promise<Base> {
  const hoje = hojeISO();
  const [precos, cdiObs] = await Promise.all([carregarPrecos(hoje), listarCdi()]);
  return { hoje, precos, cdiObs, cdi100: criarIndiceCdi(cdiObs, 100) };
}

async function cotasVirtual(cv: CarteiraVirtual, base: Base, ops?: OperacaoVirtual[]): Promise<PontoCota[]> {
  const lista = ops ?? (await listarOps(cv.id));
  return comPontoDePartida(calcularCotas(serieVirtual(lista, criarIndiceCdi(base.cdiObs, cv.caixaPctCdi), base.precos, base.hoje)));
}

async function cotasReal(base: Base, incluirRendaFixa = true): Promise<PontoCota[]> {
  const ctx = await carregarContexto();
  const rf = incluirRendaFixa ? await carregarRendaFixa() : null;
  return calcularCotas(serieReal({ movimentacoes: ctx.movimentacoes, ativos: ctx.ativos, precos: base.precos, cdi: base.cdiObs, rendaFixa: rf, fim: base.hoje }));
}

export async function resumoCarteiras() {
  const base = await carregarBase();
  const carteiras = await listarCarteiras(true);
  const out = [];
  for (const cv of carteiras) {
    const ops = await listarOps(cv.id);
    const cotas = await cotasVirtual(cv, base, ops);
    const { livro } = reproduzir(ops, criarIndiceCdi(base.cdiObs, cv.caixaPctCdi), base.hoje);
    out.push({
      ...cv,
      estrategias: cv.estrategias.map(({ memoria: _m, ...e }) => e),
      patrimonio: round2(livro.patrimonio((t) => base.precos.em(t, base.hoje))),
      caixa: round2(livro.caixa),
      operacoes: ops.length,
      metricas: calcularMetricas(cotas, base.cdi100),
      pendentes: ativas(cv).reduce((n, e) => n + (e.memoria?.pendentes?.length ?? 0), 0),
    });
  }
  return out;
}

export async function detalheCarteira(id: number) {
  const base = await carregarBase();
  const cv = await buscarCarteira(id);
  const ops = await listarOps(id);
  const cdi = criarIndiceCdi(base.cdiObs, cv.caixaPctCdi);
  const { livro } = reproduzir(ops, cdi, base.hoje);
  const preco = (t: string) => base.precos.em(t, base.hoje);
  const patrimonio = livro.patrimonio(preco);
  const ativos = await repo.listarAtivos();
  const avisos: string[] = [];

  const posicoes = [...livro.posicoes.entries()].map(([ticker, p]) => {
    const cot = preco(ticker);
    const dataCot = base.precos.dataEm(ticker, base.hoje);
    if (cot === null) avisos.push(`${ticker}: sem cotação; avaliado pelo preço médio.`);
    const valor = p.quantidade * (cot ?? p.custo / p.quantidade);
    return {
      ticker, nome: ativos.get(ticker)?.nome ?? '', quantidade: p.quantidade, precoMedio: p.custo / p.quantidade, custo: round2(p.custo),
      cotacao: cot, dataCotacao: dataCot, valor: round2(valor), resultado: round2(valor - p.custo),
      rentabilidade: p.custo > 0 ? valor / p.custo - 1 : 0, peso: patrimonio > 0 ? valor / patrimonio : 0,
    };
  }).sort((a, b) => b.valor - a.valor);

  const cotas = await cotasVirtual(cv, base, ops);
  const bases = diasBase(cotas.map((p) => p.data), base.hoje);
  for (const e of ativas(cv)) {
    for (const t of definicao(e.tipo).tickers(e.parametros)) {
      const p0 = base.precos.primeiraData(t);
      if (!p0) avisos.push(`${rotulo(e)} · ${t}: sem histórico de cotações. Use "Atualizar cotações e executar".`);
      else if (p0 > e.desde) avisos.push(`${rotulo(e)} · ${t}: histórico de cotações só a partir de ${p0}; a estratégia só age a partir daí.`);
    }
  }
  // Duas estratégias ativas no mesmo ativo podem desfazer uma o que a outra faz
  const donos = new Map<string, string[]>();
  for (const e of ativas(cv)) for (const t of definicao(e.tipo).tickers(e.parametros)) donos.set(t, [...(donos.get(t) ?? []), rotulo(e)]);
  for (const [t, nomes] of donos) {
    if (nomes.length > 1) avisos.push(`${nomes.join(' e ')} operam o mesmo ativo (${t}): uma pode desfazer o que a outra faz (ex.: o rebalanceamento recompra o que a venda escalonada vendeu).`);
  }
  if (cv.caixaPctCdi > 0 && livro.caixa > 0 && (!base.cdiObs.length || base.cdiObs[base.cdiObs.length - 1].data < cv.dataInicio)) {
    avisos.push('Sem CDI no banco para o período: o caixa ficou sem rendimento. Use "Atualizar cotações e executar".');
  }

  // Lucro/prejuízo de cada venda (pelo preço médio na hora da venda) e totais por estratégia
  const lucroPorOp = new Map<number, number>();
  {
    const l = new Livro(cdi);
    for (const o of ordenarOps(ops)) {
      const pm = o.tipo === 'VENDA' && o.ticker ? l.precoMedio(o.ticker) : 0;
      if (!l.aplicar(o) && o.tipo === 'VENDA' && o.id) lucroPorOp.set(o.id, round2(o.valor - o.taxas - pm * o.quantidade));
    }
  }
  const nomeEstrategia = new Map(cv.estrategias.map((e) => [e.id, rotulo(e)]));
  // Fatias: cada estratégia com fatia tem caixa, posições e rentabilidade próprios
  const fatias = fatiasDo(cv);
  const fatiado = fatias.length ? reproduzirFatiado(ops, cdi, fatias, base.precos, base.hoje) : null;
  const parte = (id: number) => {
    if (!fatiado) return null;
    const cotasParte = calcularCotas(serieVirtual(fatiado.ops.get(id) ?? [], cdi, base.precos, base.hoje));
    return { ...fatiado.resumo(id, preco), pago: fatiado.pagas.get(id) ?? null, metricas: calcularMetricas(cotasParte, base.cdi100) };
  };
  if (fatiado) {
    avisos.push(...fatiado.avisos);
    for (const e of ativas(cv)) {
      if (e.fatia && e.tipo === 'APORTES' && (e.parametros as { destino?: string })?.destino === 'CAIXA') {
        avisos.push(`${rotulo(e)} tem fatia própria: o dinheiro que ela deixa em caixa fica só na fatia dela (as outras estratégias não usam).`);
      }
    }
  }
  const estrategias = cv.estrategias.map((e) => {
    const dela = ops.filter((o) => o.estrategiaId === e.id);
    const d = definicao(e.tipo);
    return {
      id: e.id, versaoId: e.versaoId, estrategiaId: e.estrategiaId, codigo: codigoEstrategia(e.estrategiaId), nome: e.nome, tipo: e.tipo, versao: e.versao, parametros: e.parametros,
      desde: e.desde, ativa: e.ativa, nomeTipo: d.nome, descricaoTipo: d.descricao,
      fatia: e.fatia, descricaoFatia: e.fatia ? descreverFatia(e.fatia) : null, parte: e.fatia ? parte(e.id) : null,
      pendentes: e.ativa ? (e.memoria?.pendentes ?? []) : [],
      operacoes: dela.length,
      compras: dela.filter((o) => o.tipo === 'COMPRA').length,
      vendas: dela.filter((o) => o.tipo === 'VENDA').length,
      lucroRealizado: round2(dela.reduce((s2, o) => s2 + (lucroPorOp.get(o.id!) ?? 0), 0)),
      ultimaOperacao: dela.length ? dela[dela.length - 1].data : null,
    };
  });

  return {
    carteira: { ...cv, estrategias: undefined },
    evolucaoAtivos: evolucaoAtivos(ops, cdi, base.precos, base.hoje),
    estrategias,
    /** Parte que não é de nenhuma fatia (manual, clone e estratégias sem fatia). Só quando há fatias. */
    parteLivre: parte(LIVRE),
    resumo: {
      patrimonio: round2(patrimonio), caixa: round2(livro.caixa), investido: round2(patrimonio - livro.caixa),
      aportes: round2(livro.aportes), retiradas: round2(livro.retiradas), proventos: round2(livro.proventos), taxas: round2(livro.taxas),
      lucroRealizado: round2(livro.lucroRealizado), rendimentoCaixa: round2(livro.rendimentoCaixa),
      pesoCaixa: patrimonio > 0 ? livro.caixa / patrimonio : 0,
    },
    posicoes,
    operacoes: [...ops].reverse().map((o) => ({
      ...o,
      estrategia: o.estrategiaId ? nomeEstrategia.get(o.estrategiaId) ?? 'Estratégia removida' : null,
      lucro: o.id ? lucroPorOp.get(o.id) ?? null : null,
    })),
    metricas: calcularMetricas(cotas, base.cdi100),
    serie: amostrar(cotas, 600, (p) => bases.has(p.data)).map((p) => ({ data: p.data, cota: p.cota, valor: round2(p.valor) })),
    avisos,
  };
}

export type IdComparacao = 'real' | number;

export interface SerieComparada {
  id: string;
  tipo: 'carteira' | 'cenario' | 'ativo' | 'indice';
  nome: string;
  inicio: string | null;
  pontos: { data: string; cota: number; valor: number }[];
  metricas: Metricas | null;
}

/**
 * Por ticker: dia e data inicial da última busca de fechamentos oficiais. Buscar de novo uma vez por dia corrige
 * (1) dias em que o app não foi aberto (sem cotação = linha reta seguida de um degrau) e (2) preços do meio do
 * pregão que ficaram gravados como se fossem o fechamento do dia.
 */
const buscasHistorico = new Map<string, { dia: string; desde: string; ate: string }>();
/** O histórico deste ativo foi buscado depois que o pregão `ate` fechou (o fechamento gravado é o oficial)? */
function fechamentoConfirmado(t: string, ate: string): boolean {
  const b = buscasHistorico.get(t);
  return !!b && b.dia === hojeISO() && b.ate >= ate;
}
function registrarBusca(tickers: string[], hoje: string, desde: string) {
  const ate = ultimoPregaoFechado();
  const linhas: (string)[][] = [];
  for (const t of tickers) {
    const b = buscasHistorico.get(t);
    // A busca incremental (só desde o fim da anterior) continua a série já gravada: o começo é o da busca anterior
    const novo = { dia: hoje, desde: b && b.desde < desde ? b.desde : desde, ate };
    buscasHistorico.set(t, novo);
    linhas.push([t, novo.dia, novo.desde, novo.ate]);
  }
  // Guarda no banco: reiniciar a API (publicação) não faz buscar tudo de novo na brapi
  if (linhas.length) {
    pool.query(
      `INSERT INTO buscas_historico (ticker, dia, desde, ate) VALUES ${linhas.map(() => '(?,?,?,?)').join(',')}
       ON DUPLICATE KEY UPDATE dia = VALUES(dia), desde = VALUES(desde), ate = VALUES(ate)`,
      linhas.flat(),
    ).catch((e) => console.error('Não consegui guardar as buscas de histórico:', (e as Error).message));
  }
}

/** Folga ao continuar uma série: repete alguns dias para corrigir fechamentos gravados no meio do pregão. */
const FOLGA_INCREMENTAL_DIAS = 7;
/**
 * De onde pedir o histórico de `t`: se uma busca anterior (de qualquer dia) já cobriu desde `desde`, só o trecho novo
 * (fim da anterior menos uma folga). Antes, a cada dia novo, o ano inteiro de todos os ativos era pedido de novo.
 */
export function inicioIncremental(t: string, desde: string): string {
  const b = buscasHistorico.get(t);
  if (!b || b.desde > desde) return desde;
  const continuar = new Date(Date.parse(b.ate) - FOLGA_INCREMENTAL_DIAS * 86_400_000).toISOString().slice(0, 10);
  return continuar > desde ? continuar : desde;
}

/** Histórico de `t` já buscado hoje desde `desde` e depois do último pregão fechado: não precisa pedir à brapi. */
function jaBuscado(t: string, desde: string, hoje = hojeISO()): boolean {
  const b = buscasHistorico.get(t);
  return !!b && b.dia === hoje && b.desde <= desde && b.ate >= ultimoPregaoFechado();
}

/** Na subida da API: recupera quando cada histórico foi buscado (o de hoje evita repetir; os antigos permitem buscar só o trecho novo). */
export async function carregarBuscasHistorico() {
  try {
    const [rows] = await pool.query<RowDataPacket[]>('SELECT ticker, dia, desde, ate FROM buscas_historico');
    for (const r of rows) buscasHistorico.set(String(r.ticker), { dia: dataStr(r.dia)!, desde: dataStr(r.desde)!, ate: dataStr(r.ate)! });
    return rows.length;
  } catch (e) {
    console.error('Não consegui carregar as buscas de histórico:', (e as Error).message);
    return 0;
  }
}
/** Todas as buscas de histórico na brapi, uma de cada vez: telas abertas juntas não multiplicam os pedidos. */
const filaHistorico = new FilaUnica();
const PAUSA_LIMITE_MS = 60_000;
/** Ativo que a brapi não devolveu: não pede de novo a cada abertura de tela. */
const falhasHistorico = new Map<string, number>();
const REPETIR_FALHA_MS = 10 * 60_000;
const AVISO_PAUSA = 'A brapi atingiu o limite de consultas; as cotações que faltam serão buscadas em instantes.';

/** `tickers` é avaliado quando chega a vez na fila: o que outra busca acabou de trazer não é pedido de novo. `null` = em pausa. */
function buscarHistorico(tickers: () => string[], desde: string, hoje: string) {
  return filaHistorico.executar(async () => {
    // Base local primeiro: só as lacunas do banco são pedidas às fontes (na ordem da tela de configurações)
    const r = await atualizarHistorico(tickers(), desde, hoje);
    if (hoje === hojeISO()) registrarBusca(r.atualizados.map((a) => a.ticker), hoje, desde);
    for (const f of r.falhas) falhasHistorico.set(f.ticker, Date.now());
    for (const a of r.atualizados) falhasHistorico.delete(a.ticker);
    if (r.interrompidoPor) filaHistorico.pausar(PAUSA_LIMITE_MS);
    return r;
  });
}

/** Última busca do CDI por data inicial (evita repetir em cada abertura de tela). */
const buscasCdi = new Map<string, number>();

const br = (iso: string) => iso.split('-').reverse().join('/');

/** O CDI gravado cobre de `inicio` até o último dia já publicado (o do dia anterior ao último pregão)? */
function cdiCobre(obs: ObsCdi[], inicio: string, hoje: string): boolean {
  if (!obs.length) return false;
  const primeira = obs[0].data;
  const ultima = obs[obs.length - 1].data;
  const dias = diasUteis(inicio, diaUtilAnterior(diaUtilAnterior(hoje)));
  if (primeira > (dias[1] ?? inicio)) return false;
  if (ultima < (dias[dias.length - 1] ?? inicio)) return false;
  // Lacunas no meio: feriados explicam alguns dias a menos, não 10%.
  const dentro = obs.filter((o) => o.data >= inicio && o.data <= ultima).length;
  return dentro >= dias.filter((d) => d <= ultima).length * 0.9;
}

/**
 * Garante cotações (fechamentos oficiais) dos ativos e o CDI desde `inicio`, buscando o que faltar.
 * Devolve a base recarregada quando algo foi buscado e avisos sobre o que continua faltando.
 * `esperaMaxMs`: passado o prazo, segue com o que há no banco e a busca termina em segundo plano.
 */
async function garantirDados(tickers: string[], inicio: string, base: Base, desdeCotacoes = inicio, esperaMaxMs?: number): Promise<{ base: Base; avisos: string[] }> {
  // Ativo que ninguém tinha pedido: a base veio sem o histórico dele (que pode já estar no banco, pela série da B3)
  if (registrarTickers(tickers).length) base = await carregarBase();
  const hoje = base.hoje;
  const faltam = () => [...new Set(tickers.filter(Boolean))].filter((t) => {
    if (Date.now() - (falhasHistorico.get(t.toUpperCase()) ?? 0) < REPETIR_FALHA_MS) return false;
    const b = buscasHistorico.get(t);
    // Busca de novo quando fechou um pregão depois da última busca (a de antes pode ter gravado um preço do meio do dia)
    return !(b && b.dia === hoje && b.desde <= desdeCotacoes && b.ate >= ultimoPregaoFechado());
  });
  const cdiObs = base.cdiObs;
  const buscar = async () => {
    const avisos: string[] = [];
    let buscou = false;
    if (temFonte('historico') && faltam().length) {
      try {
        const r = await buscarHistorico(faltam, desdeCotacoes, hoje);
        if (!r) avisos.push(AVISO_PAUSA);
        else {
          avisos.push(...r.falhas.map((f) => `${f.ticker}: ${f.erro}`));
          if (r.interrompidoPor) avisos.push(`Busca de cotações interrompida: ${r.interrompidoPor}`);
        }
        buscou = true; // outra busca da fila pode ter trazido os dados enquanto esta esperava
      } catch (e) {
        avisos.push((e as Error).message);
      }
    }
    if (!cdiCobre(cdiObs, inicio, hoje) && Date.now() - (buscasCdi.get(inicio) ?? 0) > 30 * 60_000) {
      buscasCdi.set(inicio, Date.now());
      try {
        await atualizarCdi(inicio, hoje);
        buscou = true;
      } catch (e) {
        avisos.push(`CDI: não foi possível buscar no Banco Central nem na brapi (${(e as Error).message}).`);
      }
    }
    return { avisos, buscou };
  };

  const r = esperaMaxMs !== undefined ? await esperarNoMaximo(buscar(), esperaMaxMs) : await buscar();
  const avisos = r?.avisos ?? ['Cotações sendo atualizadas em segundo plano: os números podem mudar em instantes.'];
  const buscou = r?.buscou ?? false;

  if (buscou) base = await carregarBase();
  const p0 = base.cdiObs[0]?.data;
  if (!p0) avisos.push('Sem CDI no banco: a linha do CDI e o rendimento do caixa ficam zerados.');
  else if (p0 > (diasUteis(inicio, base.hoje)[1] ?? inicio)) {
    avisos.push(`CDI só desde ${br(p0)}: antes disso a linha do CDI fica parada e o caixa não rende.`);
  }
  return { base, avisos };
}

export interface PedidoComparacao {
  carteiras: IdComparacao[];
  ativos: string[];
  /** % do CDI da linha de referência (0 = sem CDI). */
  cdiPct: number;
  de: string | null;
  incluirRendaFixa: boolean;
}

/**
 * Compara carteira real, cenários, ativos e índices em base 100 a partir de uma mesma data.
 * Sem data ("Tudo"): desde a carteira mais antiga da comparação; o que começou depois entra na própria data, com aviso.
 * Só com ativos e índices, a partir do primeiro dia em que todos têm dados.
 */
export async function comparar(p: PedidoComparacao) {
  let base = await carregarBase();
  const todas = await listarCarteiras(true);
  const avisos: string[] = [];
  const brutas: { id: string; tipo: SerieComparada['tipo']; nome: string; cotas: PontoCota[] }[] = [];

  // Ativos/índices: código na brapi e nome de exibição
  const ativos = [...new Set(p.ativos.map((a) => a.trim().toUpperCase()).filter(Boolean))].slice(0, 12).map((a) => ({
    pedido: a, codigo: INDICES[a]?.codigo ?? a, nome: INDICES[a]?.nome ?? a, indice: !!INDICES[a],
  }));
  // Cotações dos ativos e CDI do período (o que faltar é buscado antes de montar as linhas)
  const umAno = new Date(Date.parse(base.hoje) - 365 * 86_400_000).toISOString().slice(0, 10);
  let de = p.de;
  if (!de) {
    const inicios = todas.filter((c) => p.carteiras.includes(c.id)).map((c) => c.dataInicio);
    if (p.carteiras.includes('real')) inicios.push((await cotasReal(base, p.incluirRendaFixa))[0]?.data ?? '');
    de = inicios.filter(Boolean).sort()[0] ?? null;
  }
  // Ativo recém-escolhido, sem nenhum preço no banco, não tem linha para mostrar: aí vale esperar um pouco mais
  const semPreco = ativos.some((a) => !base.precos.primeiraData(a.codigo));
  const g = await garantirDados(ativos.map((a) => a.codigo), de ?? umAno, base, undefined, semPreco ? ESPERA_ATIVO_NOVO_MS : ESPERA_TELA_MS);
  avisos.push(...g.avisos);
  base = g.base;

  for (const id of p.carteiras) {
    if (id === 'real') brutas.push({ id: 'real', tipo: 'carteira', nome: 'Carteira real', cotas: await cotasReal(base, p.incluirRendaFixa) });
    else {
      const cv = todas.find((c) => c.id === id);
      if (!cv) throw erro(404, `Cenário ${id} não encontrado.`);
      brutas.push({ id: String(id), tipo: 'cenario', nome: cv.nome, cotas: await cotasVirtual(cv, base) });
    }
  }
  for (const a of ativos) {
    const cotas = calcularCotas(seriePreco(base.precos, a.codigo, base.hoje));
    if (!cotas.length) avisos.push(`${a.nome}: sem histórico de cotações${temFonte('historico') ? ' (nenhuma fonte retornou dados)' : ' (configure uma fonte em Configurações → Fontes de cotações)'}.`);
    brutas.push({ id: a.pedido, tipo: a.indice ? 'indice' : 'ativo', nome: a.nome, cotas });
  }
  if (p.cdiPct > 0) {
    brutas.push({
      id: `CDI:${p.cdiPct}`, tipo: 'indice', nome: p.cdiPct === 100 ? 'CDI' : `${p.cdiPct}% do CDI`,
      cotas: calcularCotas(serieIndiceCdi(base.cdiObs, p.cdiPct, base.hoje)),
    });
  }

  const inicios = brutas.map((b) => b.cotas[0]?.data).filter((x): x is string => !!x).sort();
  const desde = de ?? (inicios.length ? inicios[inicios.length - 1] : null);
  for (const b of brutas) {
    if (desde && b.cotas[0] && b.cotas[0].data > desde) avisos.push(`${b.nome}: só há dados desde ${b.cotas[0].data.split('-').reverse().join('/')}; a linha começa ali.`);
  }
  const series: SerieComparada[] = brutas.map((b) => {
    const r = rebasear(b.cotas, desde);
    return {
      id: b.id, tipo: b.tipo, nome: b.nome, inicio: b.cotas[0]?.data ?? null,
      pontos: amostrar(r, 600, (x) => inicios.includes(x.data)).map((x) => ({ data: x.data, cota: x.cota, valor: round2(x.valor) })),
      metricas: calcularMetricas(r, base.cdi100),
    };
  });
  return { desde, series, avisos: [...new Set(avisos)], cdiDisponivelAte: base.cdi100.ultimaData };
}

/**
 * Rentabilidade por período (no mês, 3/6/12 meses, no ano, desde o início), mês a mês e por ativo, da carteira real
 * (`serie = 'real'`) ou de um cenário. Só preço: proventos não contam. Busca o histórico de cotações que faltar.
 */
export async function rentabilidade(serie: IdComparacao) {
  let base = await carregarBase();
  const umAno = new Date(Date.parse(base.hoje) - 366 * 86_400_000).toISOString().slice(0, 10);
  let nome: string;
  let tickers: string[];
  let cv: CarteiraVirtual | null = null;
  if (serie === 'real') {
    const ctx = await carregarContexto();
    nome = 'Carteira real';
    tickers = calcularCarteira(ctx.movimentacoes, ctx.ativos, ctx.cotacoes).posicoes
      .filter((p) => !['RENDA_FIXA', 'TESOURO'].includes(p.tipo)).map((p) => p.ticker);
  } else {
    cv = await buscarCarteira(serie);
    nome = cv.nome;
    const ops = await listarOps(cv.id);
    tickers = [...reproduzir(ops, criarIndiceCdi(base.cdiObs, cv.caixaPctCdi), base.hoje).livro.posicoes.keys()];
  }
  const r = await garantirDados(tickers, umAno, base, undefined, ESPERA_TELA_MS);
  base = r.base;

  const cotas = serie === 'real' ? await cotasReal(base, true) : await cotasVirtual(cv!, base);
  const datas = tickers.map((t) => base.precos.primeiraData(t)).filter((x): x is string => !!x).sort();
  const ativos = await repo.listarAtivos();
  return {
    serie, nome,
    inicio: cotas[0]?.data ?? null,
    /** Cotações históricas dos ativos atuais disponíveis desde (antes disso o valor usa o último preço negociado). */
    historicoDesde: datas.length ? datas[datas.length - 1] : null,
    semHistorico: tickers.filter((t) => !base.precos.primeiraData(t)),
    cdiDisponivelAte: base.cdi100.ultimaData,
    janelas: rentabilidadePorJanela(cotas, base.cdi100, base.hoje),
    mensal: rentabilidadeMensal(cotas, base.cdi100),
    ativos: tickers.sort().map((t) => ({ ticker: t, nome: ativos.get(t)?.nome ?? '', variacoes: variacaoAtivoPorJanela(base.precos, t, base.hoje) })),
    avisos: r.avisos,
  };
}

/* ---------- Backtest de simulação (não grava nada) ---------- */

export type PartidaBacktest = 'REAL' | 'CENARIO' | 'CAPITAL' | 'ALOCACAO';
export type PeriodoBacktest = '1m' | '3m' | '6m' | 'ano' | '1a' | '2a' | '3a' | '5a' | 'data';

/** Configuração de uma simulação (é o que fica salvo). O fim é sempre o último pregão. */
export interface ConfigBacktest {
  /** Janela até hoje (ex.: '6m'); 'data' usa `inicio`. Salvo como janela, a simulação "anda" junto com o tempo. */
  periodo?: PeriodoBacktest;
  inicio?: string;
  /** Estratégias (versões). Pode ser vazio: só mantém a carteira de partida. */
  versaoIds: number[];
  /** Ponto de partida: carteira real na data, posições atuais de um cenário, capital em caixa ou carteira montada (% por ativo). */
  partida: PartidaBacktest;
  cenarioId?: number;
  capital?: number;
  alocacao?: { ticker: string; percentual: number }[];
  caixaPctCdi?: number;
  custoOperacaoPct?: number;
  /** Carência do dinheiro das vendas (dias após D+2). Com partida em cenário, padrão = a do cenário. */
  carenciaVendaDias?: number;
  /** Valor mínimo (R$) de cada compra ou venda das estratégias. Com partida em cenário, padrão = o do cenário. */
  valorMinimoOperacao?: number;
  /** Parâmetros ajustados só nesta simulação, por id (versaoId) da estratégia; a estratégia salva não muda. */
  parametros?: Record<string, unknown>;
  /** Fatia do patrimônio de cada estratégia, por id (versaoId); sem entrada = divide a parte livre. */
  fatias?: Record<string, ConfigFatia | null>;
  /**
   * Ativos em que TODAS as estratégias com lista de ativos podem comprar (substitui a lista de cada uma só nesta
   * simulação). Vazio = cada estratégia usa a sua. Os outros ativos da carteira continuam entrando nas regras de venda.
   */
  ativos?: string[];
}

export type PedidoBacktest = ConfigBacktest & { inicio: string };

const MESES_PERIODO: Record<Exclude<PeriodoBacktest, 'data' | 'ano'>, number> = { '1m': 1, '3m': 3, '6m': 6, '1a': 12, '2a': 24, '3a': 36, '5a': 60 };

/** Data de início da simulação: a data escolhida ou hoje menos a janela. */
export function resolverInicio(c: ConfigBacktest, hoje = hojeISO()): string {
  if (!c.periodo || c.periodo === 'data') {
    if (!c.inicio) throw erro(400, 'Informe a data de início.');
    return c.inicio;
  }
  if (c.periodo === 'ano') return `${hoje.slice(0, 4)}-01-01`; // este ano, desde 1º de janeiro
  const d = new Date(`${hoje}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - MESES_PERIODO[c.periodo]);
  return d.toISOString().slice(0, 10);
}

interface Preparacao {
  versoes: RowDataPacket[];
  caixaPct: number;
  custoPct: number;
  carencia: number;
  valorMinimo: number;
  ops0: OperacaoVirtual[];
  base: Base;
  avisos: string[];
  todos: string[];
}

/** Fatias das estratégias de uma simulação (cada estratégia é o id i + 1, todas desde o início). */
const fatiasSimulacao = (versoes: RowDataPacket[], inicio: string): Fatia[] =>
  versoes.flatMap((v, i) => (v.fatia ? [{ id: i + 1, desde: inicio, tipo: v.fatia.tipo, valor: v.fatia.valor }] : []));

/** Monta o ponto de partida (operações do primeiro dia) e garante cotações e CDI do período. */
/** Quanto uma simulação pedida na tela espera pela brapi antes de seguir com o que há no banco. */
const ESPERA_BACKTEST_MS = 10_000;

async function prepararBacktest(p: PedidoBacktest, esperaMaxMs = ESPERA_BACKTEST_MS): Promise<Preparacao> {
  const hoje = hojeISO();
  const ate = diaUtilAnterior(hoje);
  if (p.inicio >= ate) throw erro(400, 'Escolha uma data de início anterior ao último pregão fechado.');
  const avisos: string[] = [];

  let versoes: RowDataPacket[] = [];
  if (p.versaoIds.length) {
    const ids = await versoesAtuais(p.versaoIds); // simulações salvas antigas podem citar versões anteriores
    [versoes] = await pool.query<RowDataPacket[]>(
      `SELECT v.id, v.versao, v.parametros, v.estrategia_id, e.nome, e.tipo FROM estrategia_versoes v JOIN estrategias e ON e.id = v.estrategia_id WHERE v.id IN (?)`,
      [ids],
    );
    const ordemPedida = (id: number) => ids.indexOf(id);
    versoes.sort((a, b) => ordemPedida(a.id) - ordemPedida(b.id));
    // Ajustes só desta simulação (o pedido pode citar o id antigo ou o atual da estratégia)
    const ajustes = new Map<number, unknown>();
    for (const [k, v] of Object.entries(p.parametros ?? {})) {
      const n = Number(k);
      if (!Number.isInteger(n) || v === undefined || v === null) continue;
      const [atual] = await versoesAtuais([n]).catch(() => [undefined]);
      if (atual) ajustes.set(atual, v);
    }
    for (const v of versoes) {
      if (!ajustes.has(v.id)) continue;
      const r = definicao(v.tipo).schema.safeParse(ajustes.get(v.id));
      if (!r.success) throw erro(400, `${v.nome}: ${r.error.issues.map((i) => `${i.path.join('.') || 'parâmetros'}: ${i.message}`).join('; ')}`);
      const salvo = JSON.stringify(definicao(v.tipo).schema.parse(json(v.parametros)));
      v.ajustada = JSON.stringify(r.data) !== salvo;
      v.parametros = r.data;
    }
    const ativosSimulacao = [...new Set((p.ativos ?? []).map((t) => t.trim().toUpperCase()).filter(Boolean))];
    if (ativosSimulacao.length) {
      for (const v of versoes) {
        const d = definicao(v.tipo);
        const atual = d.schema.parse(json(v.parametros)) as Record<string, unknown>;
        if (Array.isArray(atual.ativos)) v.parametros = d.schema.parse({ ...atual, ativos: ativosSimulacao });
      }
    }
    const fatias = await fatiasPorVersao(p.fatias);
    for (const v of versoes) v.fatia = fatias.get(v.id) ?? null;
    const ef = validarFatias(versoes.map((v) => v.fatia));
    if (ef) throw erro(400, ef);
  }

  // Configuração (do cenário, quando a partida é um cenário)
  let caixaPct = p.caixaPctCdi ?? 100;
  let custoPct = p.custoOperacaoPct ?? 0;
  let carencia = p.carenciaVendaDias ?? 0;
  let valorMinimo = p.valorMinimoOperacao ?? 0;
  let posicoesCenario: { ticker: string; quantidade: number }[] = [];
  let caixaCenario = 0;
  const partidaReal = p.partida === 'REAL';
  let base = await carregarBase();
  if (p.partida === 'CENARIO') {
    if (!p.cenarioId) throw erro(400, 'Informe o cenário de partida.');
    const cv = await buscarCarteira(p.cenarioId);
    caixaPct = p.caixaPctCdi ?? cv.caixaPctCdi;
    custoPct = p.custoOperacaoPct ?? cv.custoOperacaoPct;
    carencia = p.carenciaVendaDias ?? cv.carenciaVendaDias;
    valorMinimo = p.valorMinimoOperacao ?? cv.valorMinimoOperacao;
    const { livro } = reproduzir(await listarOps(cv.id), criarIndiceCdi(base.cdiObs, cv.caixaPctCdi), base.hoje);
    posicoesCenario = [...livro.posicoes.entries()].map(([ticker, x]) => ({ ticker, quantidade: x.quantidade }));
    caixaCenario = livro.caixa;
  }
  const alocacao = (p.alocacao ?? []).map((a) => ({ ticker: a.ticker.trim().toUpperCase(), percentual: a.percentual })).filter((a) => a.ticker && a.percentual > 0);
  if (p.partida === 'ALOCACAO') {
    if (!(p.capital && p.capital > 0)) throw erro(400, 'Informe o capital inicial.');
    if (!alocacao.length) throw erro(400, 'Inclua ao menos um ativo com percentual.');
    const soma = alocacao.reduce((s2, a) => s2 + a.percentual, 0);
    if (soma > 100.0001) throw erro(400, `Os percentuais somam ${soma.toFixed(2).replace('.', ',')}%: o máximo é 100%.`);
    if (new Set(alocacao.map((a) => a.ticker)).size !== alocacao.length) throw erro(400, 'Há ativo repetido na carteira montada.');
  }

  // Histórico de cotações e CDI desde o início (o que faltar é buscado)
  const ctx = await carregarContexto();
  // Carteira real: só os ativos que você ainda tem hoje (o que já foi vendido não entra no backtest)
  const naCarteiraHoje = new Set(
    calcularCarteira(ctx.movimentacoes, ctx.ativos, new Map()).posicoes
      .filter((x) => x.quantidade > 0 && !['RENDA_FIXA', 'TESOURO'].includes(x.tipo)).map((x) => x.ticker),
  );
  const tickersPartida = partidaReal
    ? calcularCarteira(ctx.movimentacoes.filter((m) => m.data <= p.inicio), ctx.ativos, new Map()).posicoes
      .filter((x) => !['RENDA_FIXA', 'TESOURO'].includes(x.tipo) && naCarteiraHoje.has(x.ticker)).map((x) => x.ticker)
    : p.partida === 'ALOCACAO' ? alocacao.map((a) => a.ticker) : posicoesCenario.map((x) => x.ticker);
  const tickersEstr = versoes.flatMap((v) => definicao(v.tipo).tickers(definicao(v.tipo).schema.parse(json(v.parametros))));
  const todos = [...new Set([...tickersPartida, ...tickersEstr])];
  const h = await garantirDados(todos, p.inicio, base, inicioCotacoes(p.inicio, versoes.map((v) => ({ tipo: v.tipo, parametros: json(v.parametros) }))), esperaMaxMs);
  avisos.push(...h.avisos);
  base = h.base;
  for (const t of todos) {
    const p0 = base.precos.primeiraData(t);
    if (!p0) avisos.push(`${t}: sem histórico de cotações no período — não pôde ser simulado.`);
    else if (p0 > p.inicio) avisos.push(`${t}: cotações só desde ${br(p0)} (limite do histórico); antes disso fica fora da simulação.`);
  }

  // Ponto de partida
  let ops0: OperacaoVirtual[];
  if (partidaReal) {
    // Carteira real na data (posições e renda fixa como caixa), só com os ativos que você ainda tem hoje
    const rf = await carregarRendaFixa();
    const [aporte, ...compras] = planoClone({
      movimentacoes: ctx.movimentacoes, ativos: ctx.ativos, precos: base.precos, cotacoesAtuais: ctx.cotacoes, cdi: base.cdiObs,
      rendaFixa: rf, data: p.inicio, hoje, caixaExtra: 0,
    }).operacoes;
    const fora = compras.filter((c) => !naCarteiraHoje.has(c.ticker!));
    if (fora.length) avisos.push(`Fora do backtest por não estarem mais na carteira: ${fora.map((c) => c.ticker).join(', ')}.`);
    const mantidas = compras.filter((c) => naCarteiraHoje.has(c.ticker!));
    const valor = round2(aporte.valor - fora.reduce((s2, c) => s2 + c.valor, 0));
    if (valor <= 0) throw erro(400, 'Nenhum ativo que você tem hoje estava na carteira nessa data.');
    ops0 = [{ ...aporte, valor }, ...mantidas];
  } else if (p.partida === 'CENARIO') {
    const compras: OperacaoVirtual[] = [];
    let caixaExtra = caixaCenario;
    for (const x of posicoesCenario) {
      const preco = base.precos.em(x.ticker, p.inicio);
      if (!preco) {
        avisos.push(`${x.ticker}: sem cotação em ${p.inicio.split('-').reverse().join('/')}; ficou fora da partida.`);
        continue;
      }
      compras.push({ data: p.inicio, tipo: 'COMPRA', ticker: x.ticker, quantidade: x.quantidade, preco, valor: round2(x.quantidade * preco), taxas: 0, origem: 'CLONE' });
    }
    caixaExtra = round2(caixaExtra);
    const total = round2(compras.reduce((s2, c) => s2 + c.valor, 0) + caixaExtra);
    if (total <= 0) throw erro(400, 'O cenário não tem posições nem caixa para simular.');
    ops0 = [{ data: p.inicio, tipo: 'APORTE', ticker: null, quantidade: 0, preco: null, valor: total, taxas: 0, origem: 'CLONE' }, ...compras];
  } else if (p.partida === 'ALOCACAO') {
    ops0 = [{ data: p.inicio, tipo: 'APORTE', ticker: null, quantidade: 0, preco: null, valor: p.capital!, taxas: 0, origem: 'MANUAL', motivo: 'Capital inicial' }];
    for (const a of alocacao) {
      const p0 = base.precos.primeiraData(a.ticker);
      if (!p0) continue;
      // Sem cotação no início (ativo novo ou histórico curto): compra no primeiro pregão com cotação.
      const dia = p0 > p.inicio ? p0 : p.inicio;
      const preco = base.precos.em(a.ticker, dia)!;
      const alvo = (p.capital! * a.percentual) / 100;
      const quantidade = Math.floor(alvo / (preco * (1 + custoPct / 100)));
      if (quantidade < 1) {
        avisos.push(`${a.ticker}: ${a.percentual}% do capital (${alvo.toFixed(2).replace('.', ',')}) não compra 1 cota a ${preco.toFixed(2).replace('.', ',')}; ficou em caixa.`);
        continue;
      }
      const valor = round2(quantidade * preco);
      ops0.push({ data: dia, tipo: 'COMPRA', ticker: a.ticker, quantidade, preco, valor, taxas: round2((valor * custoPct) / 100), origem: 'MANUAL', motivo: `Carteira montada: ${a.percentual}%` });
    }
  } else {
    if (!(p.capital && p.capital > 0)) throw erro(400, 'Informe o capital inicial.');
    ops0 = [{ data: p.inicio, tipo: 'APORTE', ticker: null, quantidade: 0, preco: null, valor: p.capital, taxas: 0, origem: 'MANUAL' }];
  }
  ops0 = ops0.map((o, i) => ({ ...o, id: i + 1 }));
  return { versoes, caixaPct, custoPct, carencia, valorMinimo, ops0, base, avisos, todos };
}

/**
 * Mostra como a carteira de partida e as estratégias teriam se comportado desde `inicio` até o último pregão,
 * comparando com "sem estratégia" (manter a partida) e com o CDI. Mesmo motor dos cenários (decide no fechamento,
 * executa no pregão seguinte), tudo em memória: nada é gravado.
 */
export async function backtest(p: PedidoBacktest) {
  const hoje = hojeISO();
  const ate = diaUtilAnterior(hoje);
  const { versoes, caixaPct, custoPct, carencia, valorMinimo, ops0, base, avisos, todos } = await prepararBacktest(p);

  const cdi = criarIndiceCdi(base.cdiObs, caixaPct);
  const r = executarEstrategias({
    estrategias: versoes.map((v, i) => ({ id: i + 1, definicao: definicao(v.tipo), parametros: json(v.parametros), memoria: null, desde: p.inicio })),
    operacoes: ops0, cdi, cdiReferencia: base.cdi100, precos: base.precos, inicio: p.inicio, processadoAte: null, ate, custoOperacaoPct: custoPct, carenciaVendaDias: carencia, valorMinimoOperacao: valorMinimo,
    fatias: fatiasSimulacao(versoes, p.inicio),
  });
  // as operações da carteira real entram como o motor as aplicou (acertadas ao que as estratégias já tinham feito)
  const opsCom = [...r.operacoes, ...r.novas.map((o, i) => ({ ...o, id: ops0.length + i + 1 }))];

  // Lucro de cada venda e resumo por estratégia
  const lucro = new Map<number, number>();
  const livro = new Livro(cdi);
  for (const o of ordenarOps(opsCom)) {
    const pm = o.tipo === 'VENDA' && o.ticker ? livro.precoMedio(o.ticker) : 0;
    if (!livro.aplicar(o) && o.tipo === 'VENDA') lucro.set(o.id!, round2(o.valor - o.taxas - pm * o.quantidade));
  }
  livro.avancar(hoje);
  const fatias = fatiasSimulacao(versoes, p.inicio);
  const fatiado = fatias.length ? reproduzirFatiado(opsCom, cdi, fatias, base.precos, hoje) : null;
  if (fatiado) avisos.push(...fatiado.avisos);
  const precoHoje = (t: string) => base.precos.em(t, hoje);
  const parte = (id: number) => {
    if (!fatiado) return null;
    const c = calcularCotas(serieVirtual(fatiado.ops.get(id) ?? [], cdi, base.precos, hoje));
    return { ...fatiado.resumo(id, precoHoje), pago: fatiado.pagas.get(id) ?? null, metricas: calcularMetricas(c, base.cdi100) };
  };
  const nomes = new Map(versoes.map((v, i) => [i + 1, v.estrategia_id ? `${codigoEstrategia(v.estrategia_id)} ${v.nome}` : (v.nome as string)]));
  const estrategias = versoes.map((v, i) => {
    const dela = opsCom.filter((o) => o.estrategiaId === i + 1);
    return {
      versaoId: v.id, codigo: v.estrategia_id ? codigoEstrategia(v.estrategia_id) : null, nome: v.nome, versao: v.versao, tipo: v.tipo, nomeTipo: definicao(v.tipo).nome,
      parametros: json(v.parametros), ajustada: !!v.ajustada,
      fatia: (v.fatia ?? null) as ConfigFatia | null, descricaoFatia: v.fatia ? descreverFatia(v.fatia) : null, parte: v.fatia ? parte(i + 1) : null,
      operacoes: dela.length, compras: dela.filter((o) => o.tipo === 'COMPRA').length, vendas: dela.filter((o) => o.tipo === 'VENDA').length,
      lucroRealizado: round2(dela.reduce((s2, o) => s2 + (lucro.get(o.id!) ?? 0), 0)),
      pendentes: r.memorias.get(i + 1)?.pendentes ?? [],
    };
  });

  const serie = (ops: OperacaoVirtual[]) => comPontoDePartida(calcularCotas(serieVirtual(ops, cdi, base.precos, hoje)));
  const com = serie(opsCom);
  const sem = serie(comEventosDaSerie({ operacoes: ops0, cdi, precos: base.precos, inicio: p.inicio, ate }));
  const preco = (t: string) => base.precos.em(t, hoje);
  const patrimonio = livro.patrimonio(preco);
  const pontos = (c: PontoCota[]) => amostrar(c).map((x) => ({ data: x.data, cota: x.cota, valor: round2(x.valor) }));
  return {
    inicio: p.inicio, fim: com[com.length - 1]?.data ?? null, partida: p.partida,
    capitalInicial: round2(ops0[0].valor),
    comEstrategias: { metricas: calcularMetricas(com, base.cdi100), pontos: pontos(com) },
    semEstrategias: { metricas: calcularMetricas(sem, base.cdi100), pontos: pontos(sem) },
    cdi: amostrar(serieCdi(base.cdi100, com.map((x) => x.data))),
    estrategias,
    parteLivre: parte(LIVRE),
    posicoesFinais: [...livro.posicoes.entries()].map(([ticker, x]) => {
      const cot = preco(ticker);
      const valor = x.quantidade * (cot ?? x.custo / x.quantidade);
      return { ticker, quantidade: x.quantidade, precoMedio: x.custo / x.quantidade, valor: round2(valor), peso: patrimonio > 0 ? valor / patrimonio : 0 };
    }).sort((a, b) => b.valor - a.valor),
    caixaFinal: round2(livro.caixa),
    patrimonioFinal: round2(patrimonio),
    auditoria: auditarSimulacao(opsCom, cdi, base.precos, hoje, { tickers: todos }),
    evolucaoAtivos: evolucaoAtivos(opsCom, cdi, base.precos, hoje),
    precisao: precisaoBacktest({ opsCom, ops0, novas: r.novas, lucro, cdi, base, hoje, inicio: p.inicio, todos, custoPct, finalSerie: com[com.length - 1]?.valor ?? null }),
    cdiDesde: base.cdiObs[0]?.data ?? null,
    operacoes: r.novas.map((o, i) => ({ ...o, id: ops0.length + i + 1, estrategia: nomes.get(o.estrategiaId!) ?? '', lucro: lucro.get(ops0.length + i + 1) ?? null })).reverse(),
    avisos: [...new Set(avisos)],
  };
}

/** Só as métricas do backtest (com e sem estratégias), sem auditoria, gráficos e operações: barato para muitos cenários. */
async function backtestResumido(p: PedidoBacktest) {
  const ate = diaUtilAnterior(hojeISO());
  const { versoes, caixaPct, custoPct, carencia, valorMinimo, ops0, base } = await prepararBacktest(p, ESPERA_TELA_MS); // cartões: nunca esperam a brapi
  await new Promise((ok) => setImmediate(ok));
  const cdi = criarIndiceCdi(base.cdiObs, caixaPct);
  const r = executarEstrategias({
    estrategias: versoes.map((v, i) => ({ id: i + 1, definicao: definicao(v.tipo), parametros: json(v.parametros), memoria: null, desde: p.inicio })),
    operacoes: ops0, cdi, cdiReferencia: base.cdi100, precos: base.precos, inicio: p.inicio, processadoAte: null, ate, custoOperacaoPct: custoPct, carenciaVendaDias: carencia, valorMinimoOperacao: valorMinimo,
    fatias: fatiasSimulacao(versoes, p.inicio),
  });
  const hoje = hojeISO();
  const serie = (ops: OperacaoVirtual[]) => comPontoDePartida(calcularCotas(serieVirtual(ops, cdi, base.precos, hoje)));
  const com = calcularMetricas(serie([...r.operacoes, ...r.novas.map((o, i) => ({ ...o, id: ops0.length + i + 1 }))]), base.cdi100);
  const sem = versoes.length ? calcularMetricas(serie(comEventosDaSerie({ operacoes: ops0, cdi, precos: base.precos, inicio: p.inicio, ate })), base.cdi100) : com;
  return { inicio: p.inicio, com, sem };
}

export interface BacktestAnual {
  id: number;
  inicio: string | null;
  fim: string | null;
  /** Período usado (o mesmo da tela de backtest do cenário; padrão 12 meses). */
  periodo: PeriodoBacktest;
  /** Com as estratégias ativas do cenário, partindo das posições e do caixa de hoje há 12 meses. */
  rentabilidade: number | null;
  /** As mesmas posições paradas (sem estratégia). */
  semEstrategias: number | null;
  cdi: number | null;
  percentualCdi: number | null;
  drawdownMaximo: number | null;
  erro?: string;
}

const cacheBacktestAnual = new Map<number, { chave: string; r: BacktestAnual }>();
let backtestAnualEmAndamento: Promise<BacktestAnual[]> | null = null;

/**
 * "Backtest 12 meses" de cada cenário, para comparar no cartão: a carteira de hoje do cenário (posições e caixa) com as
 * estratégias ativas dele, rodada nos últimos 12 meses (o mesmo que a tela de Backtest faz com "Partida: cenário").
 * Guardado em memória até mudar o pregão, as estratégias/parâmetros ou as operações do cenário.
 */
export function backtestAnual(): Promise<BacktestAnual[]> {
  backtestAnualEmAndamento ??= (async () => {
    const out: BacktestAnual[] = [];
    const pregao = ultimoPregaoFechado();
    for (const cv of await listarCarteiras()) {
      // Na chave: recalcula quando chegam cotações que faltavam (não guarda o dia todo um resultado com dados incompletos)
      const buscados = [...buscasHistorico.values()].filter((b) => b.ate >= pregao).length;
      const lista = ativas(cv);
      const ops = await listarOps(cv.id);
      const chave = JSON.stringify([pregao, buscados, cv.configBacktest, lista.map((e) => [e.versaoId, e.parametros, e.fatia]), ops.map((o) => [o.id, o.data, o.tipo, o.ticker, o.quantidade, o.preco, o.valor]), cv.caixaPctCdi, cv.custoOperacaoPct, cv.carenciaVendaDias, cv.valorMinimoOperacao]);
      const salvo = cacheBacktestAnual.get(cv.id);
      if (salvo?.chave === chave) {
        out.push(salvo.r);
        continue;
      }
      let r: BacktestAnual;
      let periodo: PeriodoBacktest = cv.configBacktest?.periodo ?? '1a';
      try {
        // A mesma configuração da tela de backtest do cenário; sem ela, 12 meses com as estratégias ativas
        const config: ConfigBacktest = cv.configBacktest
          ? { ...cv.configBacktest, cenarioId: cv.configBacktest.partida === 'CENARIO' ? cv.id : cv.configBacktest.cenarioId }
          : {
            periodo: '1a', partida: 'CENARIO', cenarioId: cv.id, versaoIds: lista.map((e) => e.versaoId),
            fatias: Object.fromEntries(lista.filter((e) => e.fatia).map((e) => [String(e.versaoId), e.fatia])),
          };
        periodo = config.periodo ?? 'data';
        // o valor mínimo por operação é sempre o do cenário (mesmo partindo da carteira real ou de capital)
        const b = await backtestResumido({ ...config, valorMinimoOperacao: cv.valorMinimoOperacao, inicio: resolverInicio(config) });
        const m = b.com;
        r = {
          id: cv.id, inicio: b.inicio, fim: m?.fim ?? null, periodo, rentabilidade: m?.rentabilidade ?? null, semEstrategias: b.sem?.rentabilidade ?? null,
          cdi: m?.cdiPeriodo ?? null, percentualCdi: m?.percentualCdi ?? null, drawdownMaximo: m?.drawdownMaximo ?? null,
        };
      } catch (e) {
        r = { id: cv.id, inicio: null, fim: null, periodo, rentabilidade: null, semEstrategias: null, cdi: null, percentualCdi: null, drawdownMaximo: null, erro: (e as Error).message };
      }
      cacheBacktestAnual.set(cv.id, { chave, r });
      out.push(r);
      await new Promise((ok) => setImmediate(ok)); // deixa a API atender outras telas entre um cenário e outro
    }
    return out;
  })().finally(() => {
    backtestAnualEmAndamento = null;
  });
  return backtestAnualEmAndamento;
}

/**
 * Métricas da carteira real e dos cenários no período, da maior para a menor rentabilidade. `janela`: mes, 3m, 6m, 12m,
 * ano ou total; com `desde`, a partir dessa data. Mesma regra da rentabilidade por período (parte do último fechamento
 * até a data-base), para o número ser o mesmo em todas as telas.
 */
export async function ranking(janela: string, desde?: string) {
  const base = await carregarBase();
  const janelaPedida = janelasRentabilidade(base.hoje).find((j) => j.id === (janela === 'total' ? 'inicio' : janela));
  if (!desde && !janelaPedida) throw erro(400, 'Janela inválida.');
  const de = desde ?? janelaPedida!.base;
  const linhas: { id: IdComparacao; nome: string; estrategia: string | null; metricas: Metricas | null; cobreJanela: boolean }[] = [];
  const add = (id: IdComparacao, nome: string, estrategia: string | null, cotas: PontoCota[]) => {
    const r = rebasear(cotas, de && (cotas.filter((p) => p.data <= de).at(-1)?.data ?? de));
    linhas.push({ id, nome, estrategia, metricas: calcularMetricas(r, base.cdi100), cobreJanela: !de || (cotas[0]?.data ?? '9999') <= de });
  };
  add('real', 'Carteira real', null, await cotasReal(base));
  for (const cv of await listarCarteiras()) add(cv.id, cv.nome, rotuloEstrategias(cv), await cotasVirtual(cv, base));
  linhas.sort((a, b) => (b.metricas?.rentabilidade ?? -Infinity) - (a.metricas?.rentabilidade ?? -Infinity));
  return { janela: desde ? 'data' : janela, de, linhas };
}

/**
 * Proposta para levar a carteira real à alocação do cenário: diferença em R$ (e em cotas) por ativo.
 * Renda fixa da carteira real e caixa do cenário formam o mesmo grupo ("Caixa / renda fixa").
 */
export async function proposta(id: number) {
  const det = await detalheCarteira(id);
  const ctx = await carregarContexto();
  const real = calcularCarteira(ctx.movimentacoes, ctx.ativos, ctx.cotacoes);
  const rf = await carregarRendaFixa();
  const base = await carregarBase();
  const rfManual = prepararRendaFixa(rf, base.cdiObs).valorEm(base.hoje);

  const CAIXA = 'Caixa / renda fixa';
  const valorReal = new Map<string, number>();
  for (const p of real.posicoes) {
    const k = ['RENDA_FIXA', 'TESOURO'].includes(p.tipo) ? CAIXA : p.ticker;
    valorReal.set(k, (valorReal.get(k) ?? 0) + p.valorMercado);
  }
  valorReal.set(CAIXA, (valorReal.get(CAIXA) ?? 0) + rfManual);
  const totalReal = [...valorReal.values()].reduce((s, v) => s + v, 0);

  const pesoCenario = new Map<string, number>(det.posicoes.map((p) => [p.ticker, p.peso]));
  pesoCenario.set(CAIXA, det.resumo.pesoCaixa);
  const chaves = [...new Set([...valorReal.keys(), ...pesoCenario.keys()])];
  const itens = chaves.map((k) => {
    const atual = valorReal.get(k) ?? 0;
    const alvo = (pesoCenario.get(k) ?? 0) * totalReal;
    const dif = alvo - atual;
    const cot = k === CAIXA ? null : base.precos.em(k, base.hoje) ?? ctx.cotacoes.get(k) ?? null;
    return {
      ativo: k, pesoReal: totalReal > 0 ? atual / totalReal : 0, pesoCenario: pesoCenario.get(k) ?? 0,
      valorAtual: round2(atual), valorAlvo: round2(alvo), diferenca: round2(dif),
      acao: Math.abs(dif) < Math.max(50, totalReal * 0.005) ? 'MANTER' : dif > 0 ? (k === CAIXA ? 'APLICAR' : 'COMPRAR') : k === CAIXA ? 'RESGATAR' : 'VENDER',
      cotacao: cot, quantidadeAproximada: cot ? Math.floor(Math.abs(dif) / cot) : null,
    };
  }).sort((a, b) => Math.abs(b.diferenca) - Math.abs(a.diferenca));
  return { cenario: det.carteira.nome, totalReal: round2(totalReal), itens };
}

/* ---------- Simulações de backtest salvas ---------- */

export interface BacktestSalvo {
  id: number;
  nome: string;
  descricao: string | null;
  config: ConfigBacktest;
  /** Data de início se rodasse agora (janelas como "6m" andam com o tempo). */
  inicio: string | null;
  ultimoResultado: ResumoBacktest | null;
  atualizadoEm: string;
}

export interface ResumoBacktest {
  rodadoEm: string;
  inicio: string;
  fim: string | null;
  capitalInicial: number;
  patrimonioFinal: number;
  com: number | null;
  sem: number | null;
  cdi: number | null;
  drawdown: number | null;
}

function linhaBacktest(r: RowDataPacket): BacktestSalvo {
  const config = json<ConfigBacktest>(r.config)!;
  let inicio: string | null = null;
  try {
    inicio = resolverInicio(config);
  } catch {
    inicio = null;
  }
  return { id: r.id, nome: r.nome, descricao: r.descricao, config, inicio, ultimoResultado: json<ResumoBacktest>(r.ultimo_resultado), atualizadoEm: String(r.atualizado_em) };
}

export async function listarBacktests(): Promise<BacktestSalvo[]> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM backtests ORDER BY nome');
  return rows.map(linhaBacktest);
}

async function buscarBacktest(id: number): Promise<BacktestSalvo> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM backtests WHERE id = ?', [id]);
  if (!rows[0]) throw erro(404, 'Simulação não encontrada.');
  return linhaBacktest(rows[0]);
}

export async function salvarBacktest(d: { nome: string; descricao?: string | null; config: ConfigBacktest }, id?: number) {
  resolverInicio(d.config); // valida a data
  const [dup] = await pool.query<RowDataPacket[]>('SELECT id FROM backtests WHERE nome = ? AND id <> ?', [d.nome, id ?? 0]);
  if (dup.length) throw erro(409, `Já existe uma simulação chamada "${d.nome}".`);
  if (id) {
    const [r] = await pool.query<ResultSetHeader>(
      'UPDATE backtests SET nome = ?, descricao = ?, config = ?, ultimo_resultado = NULL WHERE id = ?',
      [d.nome, d.descricao ?? null, JSON.stringify(d.config), id],
    );
    if (!r.affectedRows) throw erro(404, 'Simulação não encontrada.');
    return buscarBacktest(id);
  }
  const [r] = await pool.query<ResultSetHeader>('INSERT INTO backtests (nome, descricao, config) VALUES (?,?,?)', [d.nome, d.descricao ?? null, JSON.stringify(d.config)]);
  return buscarBacktest(r.insertId);
}

export async function excluirBacktest(id: number) {
  await pool.query('DELETE FROM backtests WHERE id = ?', [id]);
}

/** Roda uma simulação salva até o último pregão e guarda o resumo para a lista. */
export async function simularBacktestSalvo(id: number) {
  const b = await buscarBacktest(id);
  const r = await backtest({ ...b.config, inicio: resolverInicio(b.config) });
  const resumo: ResumoBacktest = {
    rodadoEm: new Date().toISOString(), inicio: r.inicio, fim: r.fim, capitalInicial: r.capitalInicial, patrimonioFinal: r.patrimonioFinal,
    com: r.comEstrategias.metricas?.rentabilidade ?? null, sem: r.semEstrategias.metricas?.rentabilidade ?? null,
    cdi: r.comEstrategias.metricas?.cdiPeriodo ?? null, drawdown: r.comEstrategias.metricas?.drawdownMaximo ?? null,
  };
  await pool.query('UPDATE backtests SET ultimo_resultado = ? WHERE id = ?', [JSON.stringify(resumo), id]);
  return { ...r, backtestId: id, nome: b.nome };
}

/**
 * Transforma a simulação num cenário: mesma partida na mesma data, mesmas estratégias desde o início.
 * O cenário refaz o período até hoje e daí em diante segue sendo acompanhado a cada pregão.
 */
export async function cenarioDeBacktest(d: { config: ConfigBacktest; nome: string; descricao?: string | null }) {
  const inicio = resolverInicio(d.config);
  if (Object.keys(d.config.parametros ?? {}).length) {
    const prepTeste = await prepararBacktest({ ...d.config, inicio }, ESPERA_ATIVO_NOVO_MS);
    if (prepTeste.versoes.some((v) => v.ajustada)) {
      throw erro(400, 'Há parâmetros ajustados só na simulação. Salve-os na estratégia ("Salvar na estratégia") antes de virar cenário.');
    }
  }
  const prep = await prepararBacktest({ ...d.config, inicio }, ESPERA_ATIVO_NOVO_MS);
  const ops = prep.ops0.map(({ id: _id, ...o }) => o);
  const id = await gravarNovaCarteira(
    {
      nome: d.nome, descricao: d.descricao ?? null, origem: ['REAL', 'CENARIO'].includes(d.config.partida) ? 'CLONE' : 'ZERADA',
      dataInicio: inicio, caixaPctCdi: prep.caixaPct, custoOperacaoPct: prep.custoPct, carenciaVendaDias: prep.carencia, valorMinimoOperacao: prep.valorMinimo,
    },
    ops, prep.versoes.map((v) => v.id as number),
    new Map(prep.versoes.filter((v) => v.fatia).map((v) => [v.id as number, v.fatia as ConfigFatia])),
  );
  const execucao = prep.versoes.length ? await executar(id, hojeISO()) : null;
  return { id, avisos: prep.avisos, execucao };
}

/**
 * Quanto confiar no backtest: de onde veio a diferença (ativo por ativo, com × sem estratégias), a prova dos números
 * (patrimônio final recalculado operação por operação × série diária) e o que fica de fora, com valores estimados.
 */
function precisaoBacktest(a: {
  opsCom: OperacaoVirtual[]; ops0: OperacaoVirtual[]; novas: OperacaoVirtual[]; lucro: Map<number, number>;
  cdi: ReturnType<typeof criarIndiceCdi>; base: Base; hoje: string; inicio: string; todos: string[]; custoPct: number; finalSerie: number | null;
}) {
  const com = decomporResultado(a.opsCom, a.cdi, a.base.precos, a.hoje);
  const sem = decomporResultado(a.ops0, a.cdi, a.base.precos, a.hoje);
  const tickers = [...new Set([...com.porAtivo, ...sem.porAtivo].map((x) => x.ticker))];
  const operacoesPor = new Map<string, number>();
  for (const o of a.novas) if (o.ticker) operacoesPor.set(o.ticker, (operacoesPor.get(o.ticker) ?? 0) + 1);
  const linhas = tickers.map((t) => {
    const c = com.porAtivo.find((x) => x.ticker === t);
    const s0 = sem.porAtivo.find((x) => x.ticker === t);
    const rc = c?.resultado ?? 0;
    const rs = s0?.resultado ?? 0;
    return {
      ticker: t, com: round2(rc), sem: round2(rs), diferenca: round2(rc - rs), operacoes: operacoesPor.get(t) ?? 0,
      quantidadeFinalCom: c?.quantidadeFinal ?? 0, quantidadeFinalSem: s0?.quantidadeFinal ?? 0,
      variacaoPreco: (() => {
        const p0 = a.base.precos.em(t, a.inicio) ?? (a.base.precos.primeiraData(t) ? a.base.precos.em(t, a.base.precos.primeiraData(t)!) : null);
        const p1 = a.base.precos.em(t, a.hoje);
        return p0 && p1 ? p1 / p0 - 1 : null;
      })(),
    };
  }).sort((x, y) => Math.abs(y.diferenca) - Math.abs(x.diferenca));

  // O que fica de fora
  const negocios = a.novas.filter((o) => o.tipo === 'COMPRA' || o.tipo === 'VENDA');
  const giro = negocios.reduce((s, o) => s + o.valor, 0);
  const aportes = a.novas.filter((o) => o.tipo === 'APORTE').reduce((s, o) => s + o.valor, 0);
  const lucros = a.novas.map((o, i) => a.lucro.get(a.ops0.length + i + 1) ?? 0);
  const lucroPositivo = lucros.filter((x) => x > 0).reduce((s, x) => s + x, 0);
  const lucroLiquido = lucros.reduce((s, x) => s + x, 0);
  const capital = com.capital || 1;
  const semCotacaoNoInicio = a.todos.filter((t) => {
    const p0 = a.base.precos.primeiraData(t);
    return !p0 || p0 > a.inicio;
  });
  return {
    porAtivo: linhas,
    caixa: { com: round2(com.rendimentoCaixa), sem: round2(sem.rendimentoCaixa), diferenca: round2(com.rendimentoCaixa - sem.rendimentoCaixa) },
    /** Diferença de resultado (sem contar o dinheiro novo dos aportes das estratégias). */
    diferencaTotal: round2(com.patrimonioRecalculado - com.capital - (sem.patrimonioRecalculado - sem.capital)),
    aportesEstrategias: round2(aportes),
    conferencia: {
      patrimonioSerie: a.finalSerie === null ? null : round2(a.finalSerie),
      patrimonioRecalculado: round2(com.patrimonioRecalculado),
      diferenca: a.finalSerie === null ? null : round2(com.patrimonioRecalculado - a.finalSerie),
    },
    foraDoCalculo: {
      operacoes: negocios.length,
      giro: round2(giro),
      custoConfigurado: a.custoPct,
      /** Quanto custaria se cada operação custasse 0,1% / 0,5% (corretagem, emolumentos, spread). */
      custo01: round2(giro * 0.001),
      custo05: round2(giro * 0.005),
      custo01pp: (giro * 0.001) / capital,
      custo05pp: (giro * 0.005) / capital,
      lucroRealizado: round2(lucroLiquido),
      /** IR de 15% (ações/ETF) a 20% (FII) sobre as vendas com lucro, sem compensar prejuízos nem isenção de R$ 20 mil. */
      irMin: round2(lucroPositivo * 0.15),
      irMax: round2(lucroPositivo * 0.2),
      irMaxPp: (lucroPositivo * 0.2) / capital,
      semCotacaoNoInicio,
      ativos: a.todos.length,
    },
  };
}

/* ---------- Otimizador: procurar a estratégia que mais rendeu ---------- */

/** Tipos que operam sozinhos sobre ativos que já estão na carteira (os que precisam de caixa ou alocação própria ficam de fora). */
export const TIPOS_OTIMIZAVEIS = [
  'SEGUIR_TENDENCIA', 'VENDA_ESCALONADA', 'REALIZAR_ACIMA_CDI', 'COMPRA_EM_QUEDAS', 'FORCA_MOVIMENTO', 'REBALANCEAMENTO',
  'MEDIA_MOVEL', 'MOMENTO_ABSOLUTO', 'ROTACAO_MOMENTO', 'VOLATILIDADE_ALVO', 'IFR_CURTO',
  'TENDENCIA_MESES', 'MOMENTO_DUPLO', 'VOL_ALVO_CARTEIRA',
];

export interface PedidoOtimizacao {
  config: ConfigBacktest;
  tipos: string[];
  /** Ativos que as estratégias operam (ex.: WRLD11). */
  ativos: string[];
  maximoPorTipo?: number;
}

/**
 * Roda o backtest para cada combinação de parâmetros de cada tipo e ordena pelo resultado. Para não premiar sorte:
 * mede cada combinação nas duas metades do período (tem de bater o "manter" nas duas) e a média dos vizinhos
 * (combinações com um parâmetro um passo acima ou abaixo). Nada é gravado.
 */
export async function otimizar(p: PedidoOtimizacao) {
  const hoje = hojeISO();
  const ate = diaUtilAnterior(hoje);
  const inicio = resolverInicio(p.config);
  const prep = await prepararBacktest({ ...p.config, inicio, versaoIds: [], parametros: {} }, ESPERA_ATIVO_NOVO_MS);
  const ativosAlvo = [...new Set(p.ativos.map((t) => t.trim().toUpperCase()).filter(Boolean))];
  if (!ativosAlvo.length) throw erro(400, 'Informe ao menos um ativo para as estratégias operarem.');
  const desde = inicioCotacoes(inicio, p.tipos.filter((t) => TIPOS_OTIMIZAVEIS.includes(t)).map((t) => ({ tipo: t, parametros: definicao(t).padrao })));
  const faltam = ativosAlvo.filter((t) => (prep.base.precos.primeiraData(t) ?? '9999') > desde);
  if (faltam.length) {
    const g = await garantirDados(faltam, inicio, prep.base, desde);
    prep.base = g.base;
    prep.avisos.push(...g.avisos);
  }
  const cdi = criarIndiceCdi(prep.base.cdiObs, prep.caixaPct);
  const serie = (ops: OperacaoVirtual[]) => comPontoDePartida(calcularCotas(serieVirtual(ops, cdi, prep.base.precos, hoje)));
  const sem = serie(comEventosDaSerie({ operacoes: prep.ops0, cdi, precos: prep.base.precos, inicio, ate: diaUtilAnterior(hoje) }));
  if (sem.length < 10) throw erro(400, 'Período curto demais ou sem cotações para otimizar.');
  const meio = sem[Math.floor(sem.length / 2)].data;
  const metade = (c: PontoCota[]) => {
    const iMeio = c.findIndex((x) => x.data >= meio);
    const a = c[0].cota, m = c[iMeio].cota, f = c[c.length - 1].cota;
    return { h1: m / a - 1, h2: f / m - 1 };
  };
  const mSem = calcularMetricas(sem, prep.base.cdi100)!;
  const hSem = metade(sem);

  const resultados: {
    tipo: string; nomeTipo: string; parametros: Record<string, unknown>; indices: Record<string, number>;
    rentabilidade: number; h1: number; h2: number; drawdown: number; operacoes: number; vizinhos: number | null; robusta: boolean;
  }[] = [];
  let simulacoes = 0;
  for (const tipo of p.tipos.filter((t) => TIPOS_OTIMIZAVEIS.includes(t))) {
    const d = definicao(tipo);
    const base: Record<string, unknown> = { ...(d.padrao as Record<string, unknown>) };
    if ('ativos' in base) base.ativos = ativosAlvo;
    if ('alocacao' in base) base.alocacao = ativosAlvo.map((t) => ({ ticker: t, percentual: Math.floor((100 / ativosAlvo.length) * 100) / 100 }));
    const doTipo: typeof resultados = [];
    for (const k of gerarCombinacoes(d, base, p.maximoPorTipo ?? 400)) {
      const r = executarEstrategias({
        estrategias: [{ id: 1, definicao: d, parametros: k.parametros, memoria: null, desde: inicio }],
        operacoes: prep.ops0, cdi, cdiReferencia: prep.base.cdi100, precos: prep.base.precos, inicio, processadoAte: null, ate, custoOperacaoPct: prep.custoPct, carenciaVendaDias: prep.carencia, valorMinimoOperacao: prep.valorMinimo,
      });
      simulacoes++;
      const com = serie([...r.operacoes, ...r.novas]);
      const m = calcularMetricas(com, prep.base.cdi100);
      if (!m) continue;
      const h = metade(com);
      doTipo.push({
        tipo, nomeTipo: d.nome, parametros: d.schema.parse(k.parametros) as Record<string, unknown>, indices: k.indices,
        rentabilidade: m.rentabilidade, h1: h.h1, h2: h.h2, drawdown: m.drawdownMaximo, operacoes: r.novas.length, vizinhos: null,
        robusta: h.h1 >= hSem.h1 - 1e-9 && h.h2 >= hSem.h2 - 1e-9 && r.novas.length > 0 && m.rentabilidade > mSem.rentabilidade,
      });
    }
    // Vizinhos: um parâmetro um passo para cima ou para baixo
    const chave = (ix: Record<string, number>) => JSON.stringify(Object.entries(ix).sort());
    const porIndice = new Map(doTipo.map((x) => [chave(x.indices), x]));
    for (const x of doTipo) {
      const viz: number[] = [];
      for (const [c, i] of Object.entries(x.indices)) {
        for (const dlt of [-1, 1]) {
          const v = porIndice.get(chave({ ...x.indices, [c]: i + dlt }));
          if (v) viz.push(v.rentabilidade);
        }
      }
      x.vizinhos = viz.length ? viz.reduce((a, b) => a + b, 0) / viz.length : null;
    }
    resultados.push(...doTipo);
  }
  resultados.sort((a, b) => b.rentabilidade - a.rentabilidade);
  // Recomendação: entre as robustas, a de melhor média com os vizinhos (menos chance de ser sorte)
  const robustas = resultados.filter((x) => x.robusta);
  const recomendada = [...robustas].sort((a, b) => (b.vizinhos ?? b.rentabilidade) - (a.vizinhos ?? a.rentabilidade))[0] ?? null;
  const limpar = (x: (typeof resultados)[number]) => ({ ...x, indices: undefined });
  return {
    inicio, fim: sem[sem.length - 1].data, meio, simulacoes, ativos: ativosAlvo,
    manter: { rentabilidade: mSem.rentabilidade, h1: hSem.h1, h2: hSem.h2, drawdown: mSem.drawdownMaximo },
    cdi: mSem.cdiPeriodo,
    melhores: resultados.slice(0, 25).map(limpar),
    quantasBatem: resultados.filter((x) => x.rentabilidade > mSem.rentabilidade).length,
    quantasRobustas: robustas.length,
    recomendada: recomendada ? limpar(recomendada) : null,
    avisos: prep.avisos,
  };
}


/* ---------- Combinador: todas as combinações das estratégias salvas (e dos parâmetros delas) ---------- */

/** Até quantas estratégias entram de uma vez (2^10 − 1 = 1.023 combinações). */
export const MAXIMO_COMBINAR = 10;
/** Variações de parâmetros testadas por estratégia na 1ª etapa da busca com parâmetros. */
const VARIACOES_POR_ESTRATEGIA = 60;
/** Melhores variações de cada estratégia que seguem para a 2ª etapa. */
const FINALISTAS_POR_ESTRATEGIA = 3;
/** A busca para e devolve o que achou depois disto (o resto fica avisado). */
const LIMITE_BUSCA_MS = 8 * 60_000;

export interface PedidoCombinacao {
  config: ConfigBacktest;
  /** Estratégias salvas (versões) que entram nas combinações. */
  versaoIds: number[];
  /** Troca os ativos de cada estratégia pelos ativos da carteira de partida (as que têm campo "Ativos"). */
  aplicarAosAtivos: boolean;
  /** Também testa variações dos parâmetros de cada estratégia. */
  ajustarParametros?: boolean;
  /** Também testa a configuração do cenário que é escolha (valor mínimo por operação e carência das vendas). */
  ajustarCenario?: boolean;
  /** Combinação que está no cenário hoje (para comparar). */
  atuais?: number[];
}

export interface ProgressoBusca { fase: string; feitas: number; total: number }

type Params = Record<string, unknown>;
/** Configuração do cenário que a busca pode variar: são escolhas, não fatos (o custo e o % do CDI ficam como estão). */
interface ConfigBusca { valorMinimo: number; carencia: number }
/** Valores testados com "ajustar o cenário" (R$ por operação e dias corridos de carência depois do D+2). */
export const VALORES_MINIMOS_BUSCA = [0, 100, 250, 500, 1000, 2000];
export const CARENCIAS_BUSCA = [0, 7, 15, 30];
/** Quantas das melhores combinações têm a configuração do cenário variada. */
const COMBINACOES_AJUSTE_CENARIO = 6;

interface CombinacaoAvaliada {
  /** Estratégias da combinação e, das que tiveram os parâmetros trocados na busca, os parâmetros usados. */
  versaoIds: number[];
  parametros: Record<number, Params>;
  /** Valor mínimo por operação e carência das vendas usados nesta simulação. */
  valorMinimo: number;
  carencia: number;
  rentabilidade: number;
  /** Rendimento no período de escolha (2/3 iniciais) e no de prova (1/3 final). */
  escolha: number;
  prova: number;
  drawdown: number;
  operacoes: number;
  /** Média do resultado com cada parâmetro trocado um passo acima ou abaixo (só na busca com parâmetros). */
  vizinhos: number | null;
  /** Bateu o "manter" na escolha e na prova. */
  robusta: boolean;
}

/**
 * Testa as combinações das estratégias escolhidas sobre o mesmo ponto de partida e período. Sem ajustar parâmetros,
 * roda todos os subconjuntos. Com ajuste, em duas etapas: (1) cada estratégia sozinha com dezenas de variações de
 * parâmetros, guardando as melhores no período de escolha (média com as vizinhas, para não premiar sorte); (2) todas
 * as combinações de "fora / como salva / uma das finalistas" (exaustivo quando cabe; senão, busca coordenada a partir
 * das melhores combinações). O período é dividido: escolhe-se nos 2/3 iniciais e prova-se no 1/3 final. Nada é gravado.
 */
export async function combinarEstrategias(p: PedidoCombinacao, progresso: (x: ProgressoBusca) => void = () => {}) {
  const t0 = Date.now();
  const hoje = hojeISO();
  const ate = diaUtilAnterior(hoje);
  const inicio = resolverInicio(p.config);
  const ids = [...new Set(p.versaoIds)];
  if (!ids.length) throw erro(400, 'Escolha ao menos uma estratégia.');
  if (ids.length > MAXIMO_COMBINAR) throw erro(400, `Escolha no máximo ${MAXIMO_COMBINAR} estratégias (são ${2 ** MAXIMO_COMBINAR - 1} combinações).`);
  progresso({ fase: 'Preparando cotações', feitas: 0, total: 0 });
  const prep = await prepararBacktest({ ...p.config, inicio, versaoIds: ids, parametros: {}, fatias: {} }, ESPERA_ATIVO_NOVO_MS);
  const ativosCarteira = [...new Set(prep.ops0.filter((o) => o.tipo === 'COMPRA' && o.ticker).map((o) => o.ticker!))];
  if (p.aplicarAosAtivos && !ativosCarteira.length) prep.avisos.push('A partida não tem ativos: as estratégias rodaram com os ativos salvos nelas.');

  const estrategias = prep.versoes.map((v) => {
    const d = definicao(v.tipo);
    const salvos = d.schema.parse(json(v.parametros)) as Params;
    let base = salvos;
    if (p.aplicarAosAtivos && ativosCarteira.length && Array.isArray(salvos.ativos)) base = d.schema.parse({ ...salvos, ativos: ativosCarteira }) as Params;
    const variacoes = p.ajustarParametros ? gerarCombinacoes(d, base, VARIACOES_POR_ESTRATEGIA).map((k) => ({ ...k, parametros: d.schema.parse(k.parametros) as Params })) : [];
    return {
      versaoId: Number(v.id), estrategiaId: Number(v.estrategia_id), codigo: codigoEstrategia(Number(v.estrategia_id)), nome: String(v.nome), tipo: String(v.tipo), nomeTipo: d.nome,
      salvos, base, ajustada: JSON.stringify(base) !== JSON.stringify(salvos), definicao: d, variacoes,
    };
  });
  // Variações com janelas maiores precisam de mais histórico antes do início
  const desde = inicioCotacoes(inicio, estrategias.flatMap((e) => [{ tipo: e.tipo, parametros: e.base }, ...e.variacoes.map((k) => ({ tipo: e.tipo, parametros: k.parametros }))]));
  const tickers = [...new Set([...ativosCarteira, ...estrategias.flatMap((e) => e.definicao.tickers(e.base))])];
  const curtos = tickers.filter((t) => (prep.base.precos.primeiraData(t) ?? '9999') > desde);
  if (curtos.length) {
    const g = await garantirDados(curtos, inicio, prep.base, desde, ESPERA_ATIVO_NOVO_MS);
    prep.base = g.base;
  }
  const semHistorico = curtos.filter((t) => (prep.base.precos.primeiraData(t) ?? '9999') > desde);
  if (semHistorico.length && estrategias.some((e) => e.definicao.aquecimento)) {
    prep.avisos.push(`${semHistorico.join(', ')}: o histórico não cobre o aquecimento das médias antes de ${br(inicio)}; as estratégias que olham para trás só começam a decidir depois.`);
  }

  const cdi = criarIndiceCdi(prep.base.cdiObs, prep.caixaPct);
  const serie = (ops: OperacaoVirtual[]) => comPontoDePartida(calcularCotas(serieVirtual(ops, cdi, prep.base.precos, hoje)));
  const sem = serie(comEventosDaSerie({ operacoes: prep.ops0, cdi, precos: prep.base.precos, inicio, ate: diaUtilAnterior(hoje) }));
  if (sem.length < 30) throw erro(400, 'Período curto demais ou sem cotações para comparar.');
  const corte = sem[Math.floor((sem.length * 2) / 3)].data;
  const partes = (c: PontoCota[]) => {
    const i = c.findIndex((x) => x.data >= corte);
    const a = c[0].cota, m = c[i].cota, f = c[c.length - 1].cota;
    return { escolha: m / a - 1, prova: f / m - 1 };
  };
  const mSem = calcularMetricas(sem, prep.base.cdi100)!;
  const pSem = partes(sem);

  // Uma simulação: as estratégias marcadas, cada uma com os parâmetros dados
  type Escolha = Map<number, Params>; // índice da estratégia → parâmetros
  const cache = new Map<string, CombinacaoAvaliada | null>();
  let simulacoes = 0;
  const cfgCenario: ConfigBusca = { valorMinimo: prep.valorMinimo, carencia: prep.carencia };
  const chaveDe = (x: Escolha, cfg: ConfigBusca = cfgCenario) => JSON.stringify([[...x.entries()].sort((a, b) => a[0] - b[0]), cfg.valorMinimo, cfg.carencia]);
  async function avaliar(x: Escolha, cfg: ConfigBusca = cfgCenario): Promise<CombinacaoAvaliada | null> {
    const k = chaveDe(x, cfg);
    if (cache.has(k)) return cache.get(k)!;
    const lista = [...x.entries()].sort((a, b) => a[0] - b[0]);
    const r = executarEstrategias({
      estrategias: lista.map(([i, par], j) => ({ id: j + 1, definicao: estrategias[i].definicao, parametros: par, memoria: null, desde: inicio })),
      operacoes: prep.ops0, cdi, cdiReferencia: prep.base.cdi100, precos: prep.base.precos, inicio, processadoAte: null, ate, custoOperacaoPct: prep.custoPct, carenciaVendaDias: cfg.carencia, valorMinimoOperacao: cfg.valorMinimo,
    });
    const com = serie([...r.operacoes, ...r.novas]);
    const m = calcularMetricas(com, prep.base.cdi100);
    let res: CombinacaoAvaliada | null = null;
    if (m) {
      const pt = partes(com);
      res = {
        versaoIds: lista.map(([i]) => estrategias[i].versaoId),
        parametros: Object.fromEntries(lista.filter(([i, par]) => JSON.stringify(par) !== JSON.stringify(estrategias[i].salvos)).map(([i, par]) => [estrategias[i].versaoId, par])),
        valorMinimo: cfg.valorMinimo, carencia: cfg.carencia,
        rentabilidade: m.rentabilidade, escolha: pt.escolha, prova: pt.prova, drawdown: m.drawdownMaximo, operacoes: r.novas.length, vizinhos: null,
        robusta: pt.escolha >= pSem.escolha - 1e-9 && pt.prova >= pSem.prova - 1e-9 && r.novas.length > 0 && m.rentabilidade > mSem.rentabilidade,
      };
    }
    cache.set(k, res);
    if (++simulacoes % 8 === 0) await new Promise((ok) => setImmediate(ok)); // não trava o servidor nas buscas grandes
    return res;
  }
  const tempoAcabou = () => Date.now() - t0 > LIMITE_BUSCA_MS;
  let interrompida = false;

  // Etapa: todos os subconjuntos com os parâmetros como estão
  const N = estrategias.length;
  const totalSub = 2 ** N - 1;
  const totalPrevisto = totalSub + (p.ajustarParametros ? estrategias.reduce((s, e) => s + e.variacoes.length, 0) : 0);
  for (let mascara = 1; mascara <= totalSub; mascara++) {
    if (tempoAcabou()) { interrompida = true; break; }
    await avaliar(new Map(estrategias.flatMap((e, i) => (mascara & (1 << i) ? [[i, e.base] as const] : []))));
    if (mascara % 8 === 0) progresso({ fase: 'Combinando as estratégias como estão', feitas: mascara, total: totalSub });
  }

  if (p.ajustarParametros && !interrompida) {
    // 1ª etapa: cada estratégia sozinha com as variações; finalistas pela média com as vizinhas no período de escolha
    const finalistas: Params[][] = [];
    let feitas = 0;
    for (const [i, e] of estrategias.entries()) {
      const notas: { k: (typeof e.variacoes)[number]; r: CombinacaoAvaliada }[] = [];
      for (const k of e.variacoes) {
        if (tempoAcabou()) { interrompida = true; break; }
        const r = await avaliar(new Map([[i, k.parametros]]));
        if (r) notas.push({ k, r });
        progresso({ fase: `Testando parâmetros de ${e.codigo} ${e.nome}`, feitas: ++feitas, total: totalPrevisto - totalSub });
      }
      const chave = (ix: Record<string, number>) => JSON.stringify(Object.entries(ix).sort());
      const porIndice = new Map(notas.map((x) => [chave(x.k.indices), x.r.escolha]));
      const suavizada = (x: (typeof notas)[number]) => {
        const v = [x.r.escolha];
        for (const [c, ix] of Object.entries(x.k.indices)) for (const dl of [-1, 1]) {
          const y = porIndice.get(chave({ ...x.k.indices, [c]: ix + dl }));
          if (y !== undefined) v.push(y);
        }
        return v.reduce((s, y) => s + y, 0) / v.length;
      };
      finalistas.push(notas.filter((x) => x.r.operacoes > 0).sort((a, b) => suavizada(b) - suavizada(a)).slice(0, FINALISTAS_POR_ESTRATEGIA).map((x) => x.k.parametros));
    }

    // 2ª etapa: cada estratégia fica fora, como está ou com uma das finalistas
    const opcoes = estrategias.map((e, i) => [null, e.base, ...finalistas[i] ?? []].filter((x, j, l) => !x || l.findIndex((y) => JSON.stringify(y) === JSON.stringify(x)) === j));
    const totalExaustivo = opcoes.reduce((s, o) => s * o.length, 1) - 1;
    const escolhaDe = (ix: number[]): Escolha => new Map(ix.flatMap((j, i) => (opcoes[i][j] ? [[i, opcoes[i][j]!] as const] : [])));
    if (totalExaustivo <= 4000) {
      for (let c = 1, feitas2 = 0; c <= totalExaustivo; c++) {
        if (tempoAcabou()) { interrompida = true; break; }
        let resto = c;
        const ix = opcoes.map((o) => { const j = resto % o.length; resto = Math.floor(resto / o.length); return j; });
        if (ix.every((j) => j === 0)) continue;
        await avaliar(escolhaDe(ix));
        if (++feitas2 % 8 === 0) progresso({ fase: 'Combinando estratégias e parâmetros', feitas: feitas2, total: totalExaustivo });
      }
    } else {
      // Busca coordenada: parte das melhores combinações e troca uma estratégia por vez enquanto melhorar
      const partidas = [...cache.values()].filter((x): x is CombinacaoAvaliada => !!x).sort((a, b) => b.escolha - a.escolha).slice(0, 5);
      for (const [n0, inicial] of partidas.entries()) {
        const ix = estrategias.map((e, i) => {
          const par = inicial.parametros[e.versaoId] ?? (inicial.versaoIds.includes(e.versaoId) ? e.base : null);
          return Math.max(0, opcoes[i].findIndex((o) => JSON.stringify(o) === JSON.stringify(par)));
        });
        let melhor = (await avaliar(escolhaDe(ix)))?.escolha ?? -Infinity;
        for (let volta = 0, mudou = true; mudou && volta < 4 && !interrompida; volta++) {
          mudou = false;
          for (let i = 0; i < N && !interrompida; i++) {
            for (let j = 0; j < opcoes[i].length; j++) {
              if (tempoAcabou()) { interrompida = true; break; }
              if (j === ix[i]) continue;
              const tent = [...ix];
              tent[i] = j;
              if (tent.every((x) => x === 0)) continue;
              const r = await avaliar(escolhaDe(tent));
              if (r && r.escolha > melhor + 1e-9) { melhor = r.escolha; ix[i] = j; mudou = true; }
            }
            progresso({ fase: `Ajustando a combinação ${n0 + 1} de ${partidas.length}`, feitas: i + 1, total: N });
          }
        }
      }
    }
  }

  // Configuração do cenário: as melhores combinações com cada valor mínimo por operação e carência das vendas.
  // A escolha é feita, como o resto, olhando só o período de escolha.
  const escolhaDaCombinacao = (c: CombinacaoAvaliada): Escolha =>
    new Map(c.versaoIds.map((v) => { const i = estrategias.findIndex((e) => e.versaoId === v); return [i, c.parametros[v] ?? estrategias[i].base] as const; }));
  if (p.ajustarCenario && !interrompida) {
    const porEscolha = (a: CombinacaoAvaliada, b: CombinacaoAvaliada) => b.escolha - a.escolha;
    const topo = [...cache.values()].filter((x): x is CombinacaoAvaliada => !!x && x.operacoes > 0).sort(porEscolha).slice(0, COMBINACOES_AJUSTE_CENARIO);
    const grade = VALORES_MINIMOS_BUSCA.flatMap((valorMinimo) => CARENCIAS_BUSCA.map((carencia) => ({ valorMinimo, carencia })));
    const total = topo.length * grade.length;
    let feitas = 0;
    for (const c of topo) {
      for (const cfg of grade) {
        if (tempoAcabou()) { interrompida = true; break; }
        await avaliar(escolhaDaCombinacao(c), cfg);
        if (++feitas % 4 === 0) progresso({ fase: 'Testando valor mínimo por operação e carência das vendas', feitas, total });
      }
      if (interrompida) break;
    }
  }

  const todas = [...cache.values()].filter((x): x is CombinacaoAvaliada => !!x);
  // Com parâmetros ajustados a ordem é pelo período de escolha (o de prova é a checagem honesta); sem ajuste, pelo total
  const ordem = p.ajustarParametros ? (a: CombinacaoAvaliada, b: CombinacaoAvaliada) => b.escolha - a.escolha : (a: CombinacaoAvaliada, b: CombinacaoAvaliada) => b.rentabilidade - a.rentabilidade;
  todas.sort((a, b) => ordem(a, b) || a.versaoIds.length - b.versaoIds.length);
  const melhores = todas.slice(0, 30);

  // Recomendação: a de melhor resultado entre as que bateram o manter na escolha e na prova
  const recomendada = todas.filter((x) => x.robusta).sort((a, b) => b.rentabilidade - a.rentabilidade)[0] ?? null;
  if (recomendada && !melhores.includes(recomendada)) melhores.push(recomendada);

  // Sensibilidade das melhores com parâmetros trocados: cada parâmetro numérico um passo acima e abaixo
  if (p.ajustarParametros) {
    const medir = [...new Set([...(recomendada ? [recomendada] : []), ...melhores.slice(0, 8)])];
    for (const [n0, c] of medir.entries()) {
      if (!Object.keys(c.parametros).length || tempoAcabou()) continue;
      progresso({ fase: 'Medindo a sensibilidade das melhores', feitas: n0, total: medir.length });
      const escolha = escolhaDaCombinacao(c);
      const cfg: ConfigBusca = { valorMinimo: c.valorMinimo, carencia: c.carencia };
      const vals: number[] = [];
      for (const [i, par] of escolha) {
        for (const campo of estrategias[i].definicao.campos.filter((f) => f.tipo === 'numero' && (f.sugestoes?.length ?? 0) > 1)) {
          const s = campo.sugestoes!;
          const atual = s.indexOf(par[campo.chave] as number);
          if (atual < 0) continue;
          for (const dl of [-1, 1]) {
            const v = s[atual + dl];
            if (v === undefined || !estrategias[i].definicao.schema.safeParse({ ...par, [campo.chave]: v }).success) continue;
            const r = await avaliar(new Map([...escolha, [i, estrategias[i].definicao.schema.parse({ ...par, [campo.chave]: v }) as Params]]), cfg);
            if (r) vals.push(r.rentabilidade);
          }
        }
      }
      c.vizinhos = vals.length ? vals.reduce((s, x) => s + x, 0) / vals.length : null;
    }
  }

  const atuais = estrategias.flatMap((e, i) => ((p.atuais ?? []).includes(e.versaoId) ? [[i, e.base] as const] : []));
  const atual = atuais.length ? (cache.get(chaveDe(new Map(atuais))) ?? null) : null;
  if (interrompida) prep.avisos.push(`A busca parou depois de ${Math.round(LIMITE_BUSCA_MS / 60000)} minutos; os resultados são das ${simulacoes} simulações feitas até ali. Escolha menos estratégias para testar tudo.`);
  return {
    inicio, fim: sem[sem.length - 1].data, corte, simulacoes, ajustouParametros: !!p.ajustarParametros, ajustouCenario: !!p.ajustarCenario,
    cenario: cfgCenario, ativos: ativosCarteira, aplicouAosAtivos: p.aplicarAosAtivos && ativosCarteira.length > 0,
    manter: { rentabilidade: mSem.rentabilidade, escolha: pSem.escolha, prova: pSem.prova, drawdown: mSem.drawdownMaximo },
    cdi: mSem.cdiPeriodo,
    estrategias: estrategias.map((e) => ({
      versaoId: e.versaoId, estrategiaId: e.estrategiaId, codigo: e.codigo, nome: e.nome, tipo: e.tipo, nomeTipo: e.nomeTipo, parametros: e.base, ajustada: e.ajustada,
    })),
    melhores,
    atual,
    quantasBatem: todas.filter((x) => x.rentabilidade > mSem.rentabilidade).length,
    quantasRobustas: todas.filter((x) => x.robusta).length,
    recomendada,
    segundos: Math.round((Date.now() - t0) / 1000),
    avisos: [...new Set(prep.avisos)],
  };
}

export type ResultadoCombinacao = Awaited<ReturnType<typeof combinarEstrategias>>;

/* A busca roda em segundo plano: a tela pede, recebe um número e acompanha o progresso. */
interface BuscaEmAndamento { progresso: ProgressoBusca; resultado?: ResultadoCombinacao; erro?: { status: number; mensagem: string }; criadaEm: number }
const buscas = new Map<string, BuscaEmAndamento>();

export function iniciarCombinacao(p: PedidoCombinacao): string {
  for (const [k, b] of buscas) if (Date.now() - b.criadaEm > 60 * 60_000) buscas.delete(k);
  const id = randomUUID();
  const b: BuscaEmAndamento = { progresso: { fase: 'Começando', feitas: 0, total: 0 }, criadaEm: Date.now() };
  buscas.set(id, b);
  combinarEstrategias(p, (x) => { b.progresso = x; })
    .then((r) => { b.resultado = r; })
    .catch((e: unknown) => {
      const x = e as { status?: number; message?: string };
      b.erro = { status: x.status ?? 500, mensagem: x.message ?? 'Falha na busca.' };
    });
  return id;
}

export function estadoCombinacao(id: string) {
  const b = buscas.get(id);
  if (!b) throw erro(404, 'Busca não encontrada (o servidor pode ter reiniciado). Rode de novo.');
  return { pronta: !!(b.resultado || b.erro), progresso: b.progresso, resultado: b.resultado ?? null, erro: b.erro?.mensagem ?? null };
}

/* ---------- Conferência dos cenários com os dados reais (só leitura) ---------- */

export interface ConferenciaCenario {
  id: number;
  nome: string;
  estrategiasAtivas: number;
  processadoAte: string | null;
  ultimoPregao: string;
  emDia: boolean;
  /** Operações gravadas que o livro recusa ao refazer o cenário (ficam fora dos números sem aviso). */
  recusadas: string[];
  /** Ativos com posição e cotação mais velha que o último pregão. */
  cotacoesAtrasadas: { ticker: string; ultima: string | null }[];
  /** Refazendo as estratégias do zero hoje: quantas operações sairiam × quantas estão gravadas. */
  refeitoDoZero: { gravadas: number; refeitas: number; iguais: boolean } | null;
  /** Cenário copiado da carteira real, sem estratégias × carteira real hoje. */
  conferenciaReal: Conferencia | null;
}

/**
 * Confere cada cenário com os dados do banco: operações recusadas, execução em dia, cotações atrasadas, se a história
 * gravada das estratégias é a que o motor faria hoje e, nos copiados da carteira real, se batem com ela. Não grava nada.
 */
export async function conferirCenarios(): Promise<{ ultimoPregao: string; cdiAte: string | null; cenarios: ConferenciaCenario[] }> {
  const hoje = hojeISO();
  const ultimoPregao = ultimoPregaoFechado();
  const base = await carregarBase();
  const ctx = await carregarContexto();
  const rf = await carregarRendaFixa();
  const out: ConferenciaCenario[] = [];
  for (const cv of await listarCarteiras()) {
    const ops = await listarOps(cv.id);
    const cdi = criarIndiceCdi(base.cdiObs, cv.caixaPctCdi);
    const livro = new Livro(cdi);
    const recusadas: string[] = [];
    for (const o of ordenarOps(ops)) {
      const e = livro.aplicar(o);
      if (e) recusadas.push(`${e} [${o.origem}${o.motivo ? `: ${o.motivo}` : ''}]`);
    }
    const cotacoesAtrasadas = [...livro.posicoes.keys()]
      .map((t) => ({ ticker: t, ultima: base.precos.dataEm(t, hoje) }))
      .filter((x) => !x.ultima || x.ultima < ultimoPregao);
    const lista = ativas(cv);
    let refeitoDoZero: ConferenciaCenario['refeitoDoZero'] = null;
    if (lista.length) {
      const fixas = ops.filter((o) => o.origem !== 'ESTRATEGIA');
      const r = executarEstrategias({
        estrategias: lista.map((e) => ({ id: e.id, definicao: definicao(e.tipo), parametros: e.parametros, memoria: null, desde: e.desde })),
        operacoes: fixas, cdi, cdiReferencia: base.cdi100, precos: base.precos, inicio: cv.dataInicio, processadoAte: null,
        ate: cv.processadoAte ?? ultimoPregao, custoOperacaoPct: cv.custoOperacaoPct, carenciaVendaDias: cv.carenciaVendaDias, valorMinimoOperacao: cv.valorMinimoOperacao, fatias: fatiasDo(cv),
      });
      const chave = (o: OperacaoVirtual) => [o.data, o.tipo, o.ticker ?? '', round2(o.quantidade * 1e6) / 1e6, round2(o.valor)].join('|');
      const gravadas = ops.filter((o) => o.origem === 'ESTRATEGIA').map(chave).sort();
      const refeitas = r.novas.map(chave).sort();
      refeitoDoZero = { gravadas: gravadas.length, refeitas: refeitas.length, iguais: gravadas.join('\n') === refeitas.join('\n') };
    }
    const conferenciaReal = cv.origem === 'CLONE' && ehCloneDaReal(cv, ops)
      ? conferirComReal(ops.filter((o) => o.origem !== 'ESTRATEGIA'), ctx, rf, base.precos, base.cdiObs, cv.caixaPctCdi, hoje)
      : null;
    out.push({
      id: cv.id, nome: cv.nome, estrategiasAtivas: lista.length, processadoAte: cv.processadoAte, ultimoPregao,
      emDia: !lista.length || (!!cv.processadoAte && cv.processadoAte >= diaUtilAnterior(ultimoPregao)),
      recusadas, cotacoesAtrasadas, refeitoDoZero, conferenciaReal,
    });
  }
  return { ultimoPregao, cdiAte: base.cdiObs.at(-1)?.data ?? null, cenarios: out };
}

/** Guarda a configuração da tela de backtest do cenário (o cartão passa a mostrar o mesmo backtest). */
export async function salvarConfigBacktest(carteiraId: number, c: ConfigBacktest) {
  await buscarCarteira(carteiraId);
  await pool.query('UPDATE carteiras_virtuais SET config_backtest = ? WHERE id = ?', [JSON.stringify(c), carteiraId]);
  cacheBacktestAnual.delete(carteiraId);
}

/* ---------- Conferência independente dos backtests dos cenários (só leitura) ---------- */

export interface ConferenciaBacktest {
  id: number;
  nome: string;
  inicio: string | null;
  fim: string | null;
  partida: string | null;
  erro?: string;
  /** O número do cartão (motor) e o refeito pela conta independente, que não usa o motor. */
  rentabilidade: { motor: number | null; independente: number | null; semEstrategias: number | null; cdi: number | null };
  patrimonioFinal: { motor: number | null; independente: number | null };
  /** Maior diferença de patrimônio num dia entre o motor e a conta independente (R$). */
  maiorDiferencaDia: number;
  problemas: string[];
  operacoes: { ticker: string; compras: number; vendas: number; qtdComprada: number; qtdVendida: number; precoMedioCompra: number | null; precoMedioVenda: number | null; resultado: number }[];
  /** Quanto cada ativo usado variou no período só pela cotação (para comparar com um gráfico externo). */
  ativos: { ticker: string; primeira: string | null; precoInicio: number | null; precoFim: number | null; variacao: number | null; pregoesSemCotacao: number }[];
  saltos: { ticker: string; data: string; de: number; para: number; variacao: number }[];
}

/**
 * Refaz o backtest do cartão de cada cenário (a mesma configuração da aba Backtest; sem ela, 12 meses) e confere cada
 * número com uma conta independente: preços = fechamento do dia, caixa nunca negativo, nunca vende sem ter, patrimônio
 * de cada dia e rentabilidade. Mostra também quanto cada ativo variou só pela cotação e os saltos nas cotações.
 */
export async function conferirBacktests(): Promise<ConferenciaBacktest[]> {
  const out: ConferenciaBacktest[] = [];
  const hoje = hojeISO();
  const ate = diaUtilAnterior(hoje);
  for (const cv of await listarCarteiras()) {
    const lista = ativas(cv);
    const config: ConfigBacktest = cv.configBacktest
      ? { ...cv.configBacktest, cenarioId: cv.configBacktest.partida === 'CENARIO' ? cv.id : cv.configBacktest.cenarioId }
      : { periodo: '1a', partida: 'CENARIO', cenarioId: cv.id, versaoIds: lista.map((e) => e.versaoId), fatias: Object.fromEntries(lista.filter((e) => e.fatia).map((e) => [String(e.versaoId), e.fatia])) };
    const linha: ConferenciaBacktest = {
      id: cv.id, nome: cv.nome, inicio: null, fim: null, partida: config.partida,
      rentabilidade: { motor: null, independente: null, semEstrategias: null, cdi: null }, patrimonioFinal: { motor: null, independente: null },
      maiorDiferencaDia: 0, problemas: [], operacoes: [], ativos: [], saltos: [],
    };
    try {
      const p = { ...config, valorMinimoOperacao: cv.valorMinimoOperacao, inicio: resolverInicio(config) };
      linha.inicio = p.inicio;
      const { versoes, caixaPct, custoPct, carencia, valorMinimo, ops0, base, todos } = await prepararBacktest(p, ESPERA_TELA_MS);
      const cdi = criarIndiceCdi(base.cdiObs, caixaPct);
      const r = executarEstrategias({
        estrategias: versoes.map((v, i) => ({ id: i + 1, definicao: definicao(v.tipo), parametros: json(v.parametros), memoria: null, desde: p.inicio })),
        operacoes: ops0, cdi, cdiReferencia: base.cdi100, precos: base.precos, inicio: p.inicio, processadoAte: null, ate, custoOperacaoPct: custoPct, carenciaVendaDias: carencia, valorMinimoOperacao: valorMinimo,
        fatias: fatiasSimulacao(versoes, p.inicio),
      });
      const opsCom = [...r.operacoes, ...r.novas.map((o, i) => ({ ...o, id: ops0.length + i + 1 }))];
      const serieMotor = serieVirtual(opsCom, cdi, base.precos, hoje);
      const com = calcularMetricas(comPontoDePartida(calcularCotas(serieMotor)), base.cdi100);
      const sem = calcularMetricas(comPontoDePartida(calcularCotas(serieVirtual(ops0, cdi, base.precos, hoje))), base.cdi100);
      const ind = conferirIndependente(opsCom, base.cdiObs, caixaPct, base.precos, hoje, custoPct);
      const erroLivro = reproduzir(opsCom, cdi).erro;
      linha.problemas = [...(erroLivro ? [`Livro recusou: ${erroLivro}`] : []), ...ind.problemas];
      serieMotor.forEach((x, k) => {
        const d = Math.abs(x.valor - (ind.serie[k]?.valor ?? 0));
        if (d > linha.maiorDiferencaDia) linha.maiorDiferencaDia = round2(d);
      });
      // rentabilidade independente com o mesmo ponto de partida (capital do 1º dia)
      const p0 = ind.serie[0];
      const fator = p0 && p0.fluxo > 1e-7 && p0.valor > 1e-7 ? p0.valor / p0.fluxo : 1;
      linha.rentabilidade = {
        motor: com?.rentabilidade ?? null,
        independente: ind.cotas.length ? (ind.cotas.at(-1)! / ind.cotas[0]) * fator - 1 : null,
        semEstrategias: sem?.rentabilidade ?? null, cdi: com?.cdiPeriodo ?? null,
      };
      linha.fim = com?.fim ?? null;
      linha.patrimonioFinal = { motor: round2(serieMotor.at(-1)?.valor ?? 0), independente: round2(ind.serie.at(-1)?.valor ?? 0) };
      const dec = decomporResultado(opsCom, cdi, base.precos, hoje);
      const porTicker = new Map<string, ConferenciaBacktest['operacoes'][number]>();
      for (const o of r.novas) {
        if (!o.ticker || (o.tipo !== 'COMPRA' && o.tipo !== 'VENDA')) continue;
        const x = porTicker.get(o.ticker) ?? { ticker: o.ticker, compras: 0, vendas: 0, qtdComprada: 0, qtdVendida: 0, precoMedioCompra: null, precoMedioVenda: null, resultado: 0 };
        if (o.tipo === 'COMPRA') {
          x.precoMedioCompra = ((x.precoMedioCompra ?? 0) * x.qtdComprada + o.valor) / (x.qtdComprada + o.quantidade);
          x.compras++;
          x.qtdComprada += o.quantidade;
        } else {
          x.precoMedioVenda = ((x.precoMedioVenda ?? 0) * x.qtdVendida + o.valor) / (x.qtdVendida + o.quantidade);
          x.vendas++;
          x.qtdVendida += o.quantidade;
        }
        porTicker.set(o.ticker, x);
      }
      for (const x of porTicker.values()) x.resultado = round2(dec.porAtivo.find((a) => a.ticker === x.ticker)?.resultado ?? 0);
      linha.operacoes = [...porTicker.values()].map((x) => ({ ...x, precoMedioCompra: x.precoMedioCompra && round2(x.precoMedioCompra), precoMedioVenda: x.precoMedioVenda && round2(x.precoMedioVenda) }));
      linha.ativos = todos.map((t) => {
        const ini = base.precos.em(t, p.inicio);
        const fim = base.precos.em(t, ate);
        const semCot = diasUteis(p.inicio, ate).filter((d) => base.precos.exato(t, d) === null).length;
        return { ticker: t, primeira: base.precos.primeiraData(t), precoInicio: ini, precoFim: fim, variacao: ini && fim ? fim / ini - 1 : null, pregoesSemCotacao: semCot };
      });
      linha.saltos = auditarSimulacao(opsCom, cdi, base.precos, hoje, { tickers: todos }).saltos.map((s) => ({ ticker: s.ticker, data: s.data, de: s.de, para: s.para, variacao: s.variacao }));
    } catch (e) {
      linha.erro = (e as Error).message;
    }
    out.push(linha);
  }
  return out;
}
