import { ateComFechamento, ehPregao, pregaoAnterior, proximoPregao } from '../domain/pregao';
import { pedirHistoricoB3Desde } from './b3Automatico.service';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../db/pool';
import { calcularCarteira } from '../domain/carteira';
import { acompanharCenario } from '../domain/acompanhamentoCenario';
import type { Movimentacao } from '../domain/types';
import { ObsCdi } from '../domain/cdi';
import { ConfigFatia, Fatia, LIVRE, reproduzirFatiado, validarFatias } from '../domain/fatias';
import { definicao, ESTRATEGIAS, executarEstrategias, MemoriaExecucao, papelEstrategia, pregoesAntes } from '../domain/estrategias';
import {
  amostrar, caixaParaCompra, diasBase, evolucaoAtivos, calcularCotas, calcularMetricas, comPontoDePartida, criarIndiceCdi, diasUteis,
  diaUtilAnterior, Livro, Metricas, OperacaoVirtual, ordenarOps, PontoCota, INDICES, janelasRentabilidade, rebasear, rentabilidadeMensal,
  rentabilidadePorJanela, reproduzir, serieIndiceCdi, seriePreco, serieVirtual, juntarCotacaoAtual, TabelaPrecos, TipoOpVirtual,
  variacaoAtivoPorJanela, detalhesRentabilidadePorJanela, resultadoFinanceiroMensal,
} from '../domain/laboratorio';
import { RegistroRF, TituloRF } from '../domain/rendaFixa';
import { descontarAcatadas, OrdemAcatada } from '../domain/acatadas';
import { movimentosReaisDepois, planoClone, prepararRendaFixa, RendaFixaManual, serieReal } from '../domain/serieReal';
import { geraOrdens, ordensQueCaem, regrasAtivas, minimoOperacional, bloqueioDaOrdem, Bloqueio, estimarVenda } from '../domain/ordens';
import { hojeISO, round2 } from '../domain/util';
import type { ConfigBacktest } from '../domain/backtest';
import { canonico } from '../domain/agente/contratos';
import { carregarContexto } from './carteira.service';
import { atualizarCdi, atualizarHistorico } from './cotacoes.service';
import { temFonte } from './fontes.service';
import { esperarNoMaximo, FilaUnica, umaPorVez } from './fila';
import { listarCdi } from './rendaFixa.service';
import * as repo from './repositorio';

const erro = (status: number, msg: string) => Object.assign(new Error(msg), { status });
const json = <T>(v: unknown): T | null => (v === null || v === undefined ? null : typeof v === 'string' ? JSON.parse(v) : (v as T));
const dataStr = (v: unknown) => (v ? String(v).slice(0, 10) : null);
const ativosCompraDosParametros = (parametros: unknown): string[] | null => {
  const p = (parametros ?? {}) as Record<string, unknown>;
  if (Array.isArray(p.ativos)) return [...new Set((p.ativos as string[]).map((t) => t.toUpperCase()))];
  if (Array.isArray(p.alocacao)) return [...new Set((p.alocacao as { ticker: string }[]).map((a) => a.ticker.toUpperCase()))];
  return null;
};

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
  ativosCompra: string[] | null;
  desde: string;
  ativa: boolean;
  /** Desligada porque a estratégia foi desativada na tela de Estratégias (volta junto com ela). */
  pausadaPelaEstrategia: boolean;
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
  /** Cotas de cada ativo que as estratégias nunca vendem; 0 = sem cota residual. */
  cotaResidual: number;
  processadoAte: string | null;
  criadoEm: string;
  ultimaExecucaoEm: string | null;
  historicoRecalculadoEm: string | null;
  arquivada: boolean;
  /** Promovido: as estratégias ativas mandam ordens para a carteira real (tela Ordens). */
  promovido: boolean;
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
  valorMinimoOperacao: minimoOperacional(Number(r.valor_minimo_operacao ?? 0)),
  cotaResidual: Number(r.cota_residual ?? 0),
  processadoAte: dataStr(r.processado_ate),
  criadoEm: String(r.criado_em),
  ultimaExecucaoEm: r.ultima_execucao_em == null ? null : String(r.ultima_execucao_em),
  historicoRecalculadoEm: r.historico_recalculado_em == null ? null : String(r.historico_recalculado_em),
  arquivada: !!r.arquivada,
  promovido: !!r.promovido,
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
    `SELECT ce.*, v.versao, v.parametros AS parametros_versao, e.id AS estrategia_id, e.nome AS estrategia_nome, e.tipo AS estrategia_tipo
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
      versao: r.versao, parametros: json(r.parametros) ?? json(r.parametros_versao), ativosCompra: json<string[]>(r.ativos_compra) ?? ativosCompraDosParametros(json(r.parametros) ?? json(r.parametros_versao)), desde: dataStr(r.desde)!, ativa: !!r.ativa, pausadaPelaEstrategia: !!r.pausada_pela_estrategia, memoria: json<MemoriaExecucao>(r.memoria),
      fatia: r.fatia_tipo ? { tipo: r.fatia_tipo, valor: Number(r.fatia_valor) } : null,
    });
    mapa.set(r.carteira_id, l);
  }
  return mapa;
}

export async function buscarCarteira(id: number, conn: Conn = pool, travar = false): Promise<CarteiraVirtual> {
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

export const ativas = (cv: CarteiraVirtual) => cv.estrategias.filter((e) => e.ativa);

/**
 * Guarda como canceladas as ordens da fila (confirmadas para o próximo pregão) que deixam de valer porque
 * as estratégias `ids` (ou todas) param de decidir neste cenário. Aparecem em Ordens › Executadas.
 */
async function registrarCanceladas(c: Conn, cv: CarteiraVirtual, causa: string, ids?: number[]) {
  const caem = ordensQueCaem(cv, ultimoPregaoFechado(), ids);
  if (!caem.length) return 0;
  const hoje = hojeISO();
  await c.query(
    'INSERT INTO ordens_canceladas (carteira_id, cenario_estrategia_id, data, tipo, ticker, quantidade, valor, motivo, causa) VALUES ?',
    [caem.map(({ estrategiaId, ordem: o }) => [cv.id, estrategiaId, hoje, o.tipo, o.ticker || null, o.quantidade, o.valor ?? null, o.motivo?.slice(0, 255) ?? null, causa])],
  );
  return caem.length;
}
/** Fatias de todas as estratégias do cenário (as desativadas continuam donas do que compraram). */
const fatiasDo = (cv: CarteiraVirtual): Fatia[] =>
  cv.estrategias.flatMap((e) => (e.fatia ? [{ id: e.id, desde: e.desde, tipo: e.fatia.tipo, valor: e.fatia.valor }] : []));
export const descreverFatia = (f: ConfigFatia) =>
  f.tipo === 'PCT' ? `${String(f.valor).replace('.', ',')}% do patrimônio` : `R$ ${f.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Código curto e sequencial da estratégia (o id dela): E1, E2… Aparece junto do nome para identificar e reproduzir. */
export const codigoEstrategia = (id: number) => `E${id}`;
const rotulo = (e: { estrategiaId: number; nome: string }) => `${codigoEstrategia(e.estrategiaId)} ${e.nome}`;
const rotuloEstrategias = (cv: CarteiraVirtual) =>
  ativas(cv).length ? ativas(cv).map(rotulo).join(' + ') : 'Manual';

export async function listarOps(carteiraId: number, conn: Conn = pool) {
  const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM operacoes_virtuais WHERE carteira_id = ? ORDER BY data, id', [carteiraId]);
  return rows.map(mapOp);
}

export async function inserirOps(conn: Conn, carteiraId: number, ops: OperacaoVirtual[]) {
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

export async function emTransacao<T>(fn: (c: PoolConnection) => Promise<T>): Promise<T> {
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

export async function carregarRendaFixa(): Promise<RendaFixaManual> {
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
      `SELECT parametros AS j FROM estrategia_versoes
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
  return ESTRATEGIAS.map((e) => ({
    tipo: e.tipo, nome: e.nome, descricao: e.descricao, padrao: e.padrao, campos: e.campos, papel: papelEstrategia(e.tipo),
    evidencia: e.evidencia ?? null, otimizacao: e.otimizacao ?? null,
  }));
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
export async function versoesAtuais(ids: number[], c: Pick<PoolConnection, 'query'> = pool): Promise<number[]> {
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
 * Padrão: preserva o histórico. Só refaz cada cenário desde o início com `reprocessar: true`.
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
  if (d.reprocessar === true && r.mudou) {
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
        await registrarCanceladas(c, await buscarCarteira(Number(ce.carteira_id), c), 'estratégia desativada', [Number(ce.id)]);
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
  const [sims] = await pool.query<RowDataPacket[]>(
    `SELECT DISTINCT s.nome FROM simulacoes s JOIN estrategia_versoes v ON JSON_CONTAINS(s.config, CAST(v.id AS JSON), '$.versaoIds') WHERE v.estrategia_id = ?`, [id],
  );
  if (sims.length) throw erro(409, `A estratégia faz parte de simulações salvas: ${sims.map((s) => s.nome).join(', ')}. Exclua as simulações antes ou use Desativar.`);
  await pool.query('DELETE FROM estrategias WHERE id = ?', [id]);
}

/* ---------- Dados de mercado ---------- */

/** Desde quando buscar cotações: `inicio`, recuado do que as estratégias precisam olhar para trás já no primeiro dia. */
export function inicioCotacoes(inicio: string, estrategias: { tipo: string; parametros: unknown }[]): string {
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
  /** Parâmetros só deste cenário, pelo id da versão (sem entrada = os salvos na estratégia). */
  parametros?: Record<string, unknown>;
  cotaResidual?: number;
  incluirRendaFixa?: boolean;
  buscarCotacoes?: boolean;
  /**
   * Cópia da carteira: traz também tudo o que a carteira real fez depois da data de início (compras com dinheiro novo,
   * vendas, eventos da B3, renda fixa), para o cenário chegar ao valor de hoje da carteira real. Padrão: sim.
   */
  acompanharReal?: boolean;
}

/** Fatias pedidas por id de versão (o pedido pode citar uma versão antiga): devolve pela versão atual. */
export async function fatiasPorVersao(pedido: Record<string, ConfigFatia | null | undefined> | undefined): Promise<Map<number, ConfigFatia>> {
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
async function configDasVersoes(versaoIds: number[], locais = new Map<number, unknown>()): Promise<{ id: number; tipo: string; parametros: unknown }[]> {
  if (!versaoIds.length) return [];
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT v.id, v.parametros, e.tipo FROM estrategia_versoes v JOIN estrategias e ON e.id = v.estrategia_id WHERE v.id IN (?)', [versaoIds],
  );
  if (rows.length !== new Set(versaoIds).size) throw erro(400, 'Versão de estratégia não encontrada.');
  return rows.map((v) => ({ id: Number(v.id), tipo: v.tipo as string, parametros: definicao(v.tipo).schema.parse(locais.get(Number(v.id)) ?? json(v.parametros)) }));
}
const tickersDe = (l: { tipo: string; parametros: unknown }[]) => l.flatMap((e) => definicao(e.tipo).tickers(e.parametros));

export async function criarCarteira(d: NovaCarteira) {
  const hoje = hojeISO();
  const dataInicio = d.dataInicio ?? hoje;
  if (dataInicio > hoje) throw erro(400, 'A data de início não pode ser no futuro.');
  const avisos: string[] = [];

  const versoes = await versoesAtuais([...new Set([...(d.estrategiaVersaoIds ?? []), ...(d.estrategiaVersaoId ? [d.estrategiaVersaoId] : [])])]);
  await exigirAtivas(versoes);
  const locais = new Map<number, unknown>();
  for (const [k, v] of Object.entries(d.parametros ?? {})) for (const atual of await versoesAtuais([Number(k)])) if (versoes.includes(atual)) locais.set(atual, v);
  const configs = await configDasVersoes(versoes, locais);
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
  const validados = new Map(configs.filter((c) => locais.has(c.id)).map((c) => [c.id, c.parametros]));
  const id = await gravarNovaCarteira({ ...d, dataInicio }, ops, versoes, fatias, validados);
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
  // Ordem acatada que a pessoa executou: a operação do extrato e a simulada são a mesma, e conta só a simulada
  const acatadas = await ordensAcatadas(cv.dataInicio);
  const semRepetir = (ops: OperacaoVirtual[], c: CarteiraVirtual) =>
    descontarAcatadas(depois, [...ops.filter((o) => o.origem === 'ESTRATEGIA'), ...pendentesComoOperacoes(c)], acatadas);
  // Nada mudou na carteira real desde a última vez: não refaz as estratégias à toa
  const chave = (o: OperacaoVirtual) => [o.data, o.tipo, o.ticker ?? '', round2(o.quantidade * 1e6) / 1e6, round2(o.valor), round2(o.taxas)].join('|');
  const assinar = (l: OperacaoVirtual[]) => l.map(chave).sort().join('\n');
  const antes = assinar(opsAtuais.filter((o) => o.origem === 'CLONE' && o.data > cv.dataInicio));
  let entram = semRepetir(opsAtuais, cv);
  const base = [...opsAtuais.filter((o) => o.origem !== 'ESTRATEGIA' && !(o.origem === 'CLONE' && o.data > cv.dataInicio)), ...depois];
  const conferencia = conferirComReal(base, ctx, rf, precos, cdi, cv.caixaPctCdi, hoje);
  avisos.push(conferencia.aviso);
  const resumoConferencia = { cenario: conferencia.cenario, real: conferencia.real, diferenca: conferencia.diferenca };
  if (antes === assinar(entram)) return { operacoes: depois.length, refeito: false, avisos, execucao: null, conferencia: resumoConferencia, semMudancas: true };
  let execucao: Awaited<ReturnType<typeof executar>> | null = null;
  // Refazer as estratégias pode mudar o que elas simularam, e com isso o desconto: confere de novo até assentar
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    await emTransacao(async (c) => {
      await buscarCarteira(carteiraId, c, true);
      await c.query("DELETE FROM operacoes_virtuais WHERE carteira_id = ? AND origem = 'CLONE' AND data > ?", [carteiraId, cv.dataInicio]);
      await inserirOps(c, carteiraId, entram);
      if (comEstrategias) await apagarExecucao(c, carteiraId);
    });
    execucao = ativas(cv).length ? await executar(carteiraId, hoje) : null;
    if (!acatadas.length || !execucao) break;
    const novo = semRepetir(await listarOps(carteiraId), await buscarCarteira(carteiraId));
    if (assinar(novo) === assinar(entram)) break;
    entram = novo;
  }
  return { operacoes: depois.length, refeito: comEstrategias, avisos, execucao, conferencia: resumoConferencia, semMudancas: false };
}

/** Compras e vendas acatadas na tela Ordens desde `desde` (de qualquer cenário: a operação na corretora é uma só). */
async function ordensAcatadas(desde: string): Promise<OrdemAcatada[]> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT pregao, tipo, ticker, SUM(quantidade) quantidade FROM ordens_decisoes
     WHERE decisao = 'ACATADA' AND tipo IN ('COMPRA','VENDA') AND pregao > ? GROUP BY pregao, tipo, ticker ORDER BY pregao`, [desde]);
  return rows.map((r) => ({ pregao: dataStr(r.pregao)!, tipo: r.tipo as 'COMPRA' | 'VENDA', ticker: String(r.ticker), quantidade: Number(r.quantidade) }));
}

/** Ordens já decididas que o cenário ainda vai simular: o extrato pode chegar antes do fechamento em que elas entram. */
function pendentesComoOperacoes(cv: CarteiraVirtual): OperacaoVirtual[] {
  if (!cv.processadoAte) return [];
  const data = proximoPregao(cv.processadoAte);
  return ativas(cv).flatMap((e) => (e.memoria?.pendentes ?? []).filter((o) => o.tipo !== 'APORTE').map((o): OperacaoVirtual => ({
    data, tipo: o.tipo, ticker: o.ticker, quantidade: o.quantidade, preco: null, valor: 0, taxas: 0, origem: 'ESTRATEGIA', estrategiaId: e.id, motivo: o.motivo,
  })));
}

/** Depois de refazer as estratégias, o desconto das ordens acatadas pode ter mudado. Só mexe em quem já acompanha a real. */
async function reconciliarAcatadas(carteiraId: number) {
  const cv = await buscarCarteira(carteiraId);
  if (cv.origem !== 'CLONE' || !(await ordensAcatadas(cv.dataInicio)).length) return null;
  const ops = await listarOps(carteiraId);
  if (!ehCloneDaReal(cv, ops) || !ops.some((o) => o.origem === 'CLONE' && o.data > cv.dataInicio)) return null;
  return (await acompanharCarteiraReal(carteiraId)).execucao;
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
  d: { nome: string; descricao?: string | null; origem: 'ZERADA' | 'CLONE'; dataInicio: string; caixaPctCdi?: number; custoOperacaoPct?: number; carenciaVendaDias?: number; valorMinimoOperacao?: number; cotaResidual?: number },
  ops: OperacaoVirtual[], versoes: number[], fatias: Map<number, ConfigFatia> = new Map(), parametros: Map<number, unknown> = new Map(), ativosCompra: Map<number, string[] | null> = new Map(),
): Promise<number> {
  const e = validarFatias(versoes.map((v) => fatias.get(v)));
  if (e) throw erro(400, e);
  return emTransacao(async (c) => {
    const [dup] = await c.query<RowDataPacket[]>('SELECT id FROM carteiras_virtuais WHERE nome = ?', [d.nome]);
    if (dup.length) throw erro(409, `Já existe um cenário chamado "${d.nome}".`);
    const [r] = await c.query<ResultSetHeader>(
      `INSERT INTO carteiras_virtuais (nome, descricao, origem, data_inicio, caixa_pct_cdi, custo_operacao_pct, carencia_venda_dias, valor_minimo_operacao, cota_residual)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      [d.nome, d.descricao ?? null, d.origem, d.dataInicio, d.caixaPctCdi ?? 100, d.custoOperacaoPct ?? 0, d.carenciaVendaDias ?? 0, minimoOperacional(d.valorMinimoOperacao), d.cotaResidual ?? 0],
    );
    await inserirOps(c, r.insertId, ops);
    for (const [ordem, v] of versoes.entries()) {
      const f = fatias.get(v);
      await c.query('INSERT INTO cenario_estrategias (carteira_id, estrategia_versao_id, desde, ordem, fatia_tipo, fatia_valor, parametros, ativos_compra) VALUES (?,?,?,?,?,?,?,?)', [
        r.insertId, v, d.dataInicio, ordem, f?.tipo ?? null, f?.valor ?? null, parametros.has(v) ? JSON.stringify(parametros.get(v)) : null,
        ativosCompra.has(v) ? (ativosCompra.get(v) === null ? null : JSON.stringify(ativosCompra.get(v))) : null,
      ]);
    }
    return r.insertId;
  });
}

export interface CenarioExperimental {
  nome: string;
  /** Nome escolhido pela pessoa: se já existir, avisa em vez de numerar. */
  nomeFixo?: boolean;
  descricao: string;
  politicas: { caixaPctCdi: number; custoOperacaoPct: number; carenciaVendaDias: number; valorMinimoOperacao: number; cotaResidual: number };
  operacoes: OperacaoVirtual[];
  estrategias: { tipo: string; parametros: Record<string, unknown>; fatia: ConfigFatia | null }[];
  /** Vai no nome das estratégias novas. */
  sufixo: string;
}

/**
 * Cenário aprovado a partir de uma pesquisa: começa hoje e nunca nasce promovido. `preparar` roda na mesma transação,
 * confere a aprovação e diz o que criar, ou devolve o cenário que ela já criou. Os parâmetros ficam locais no cenário;
 * uma estratégia salva só é reaproveitada se for idêntica, e nenhuma existente é alterada.
 */
export async function criarCenarioExperimental(
  preparar: (c: PoolConnection) => Promise<{ pronto: number | null } | { cenario: CenarioExperimental; aoCriar(id: number): Promise<void> }>,
): Promise<{ id: number; novo: true } | { id: number | null; novo: false }> {
  return emTransacao(async (c) => {
    const r = await preparar(c);
    if ('pronto' in r) return { id: r.pronto, novo: false as const };
    const d = r.cenario;
    const ef = validarFatias(d.estrategias.map((e) => e.fatia));
    if (ef) throw erro(400, ef);
    const livre = async (tabela: 'estrategias' | 'carteiras_virtuais', nome: string) => {
      for (let n = 1; ; n++) {
        const x = n > 1 ? `${nome.slice(0, 114)} (${n})` : nome.slice(0, 120);
        const [dup] = await c.query<RowDataPacket[]>(`SELECT id FROM ${tabela} WHERE nome = ?`, [x]);
        if (!dup.length) return x;
        if (tabela === 'carteiras_virtuais' && d.nomeFixo) throw erro(409, `Já existe um cenário chamado "${nome}".`);
      }
    };
    const hoje = hojeISO();
    const [cen] = await c.query<ResultSetHeader>(
      `INSERT INTO carteiras_virtuais (nome, descricao, origem, data_inicio, caixa_pct_cdi, custo_operacao_pct, carencia_venda_dias, valor_minimo_operacao, cota_residual, promovido)
       VALUES (?,?,'ZERADA',?,?,?,?,?,?,0)`,
      [await livre('carteiras_virtuais', d.nome), d.descricao, hoje, d.politicas.caixaPctCdi, d.politicas.custoOperacaoPct, d.politicas.carenciaVendaDias, minimoOperacional(d.politicas.valorMinimoOperacao), d.politicas.cotaResidual],
    );
    await inserirOps(c, cen.insertId, d.operacoes);
    const [salvas] = await c.query<RowDataPacket[]>(
      `SELECT v.id, e.tipo, v.parametros FROM estrategias e JOIN estrategia_versoes v ON v.id = (SELECT MAX(u.id) FROM estrategia_versoes u WHERE u.estrategia_id = e.id) WHERE e.ativa = 1`,
    );
    const usadas = new Set<number>();
    for (const [ordem, e] of d.estrategias.entries()) {
      const def = definicao(e.tipo);
      const parametros = def.schema.parse(e.parametros) as Record<string, unknown>;
      let versaoId = salvas.find((s) => s.tipo === e.tipo && !usadas.has(s.id) && canonico(json(s.parametros)) === canonico(parametros))?.id as number | undefined;
      if (!versaoId) {
        const [est] = await c.query<ResultSetHeader>('INSERT INTO estrategias (nome, tipo, descricao) VALUES (?,?,?)', [await livre('estrategias', `${def.nome} (${d.sufixo})`), e.tipo, d.descricao]);
        const [v] = await c.query<ResultSetHeader>('INSERT INTO estrategia_versoes (estrategia_id, versao, parametros) VALUES (?,1,?)', [est.insertId, JSON.stringify(parametros)]);
        versaoId = v.insertId;
      }
      usadas.add(versaoId);
      await c.query('INSERT INTO cenario_estrategias (carteira_id, estrategia_versao_id, desde, ordem, fatia_tipo, fatia_valor, parametros, ativos_compra) VALUES (?,?,?,?,?,?,?,?)', [
        cen.insertId, versaoId, hoje, ordem, e.fatia?.tipo ?? null, e.fatia?.valor ?? null, JSON.stringify(parametros), JSON.stringify(def.tickers(parametros)),
      ]);
    }
    await r.aoCriar(cen.insertId);
    return { id: cen.insertId, novo: true as const };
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
      `INSERT INTO carteiras_virtuais (nome, descricao, origem, data_inicio, caixa_pct_cdi, custo_operacao_pct, carencia_venda_dias, valor_minimo_operacao, cota_residual, processado_ate)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [novoNome, cv.descricao, cv.origem, cv.dataInicio, cv.caixaPctCdi, cv.custoOperacaoPct, cv.carenciaVendaDias, cv.valorMinimoOperacao, cv.cotaResidual, cv.processadoAte],
    );
    const novoId = r.insertId;
    // As operações das estratégias apontam para a estratégia do cenário: mapeia os ids antigos para os novos
    const ids = new Map<number, number>();
    for (const e of cv.estrategias) {
      const [ins] = await c.query<ResultSetHeader>(
        'INSERT INTO cenario_estrategias (carteira_id, estrategia_versao_id, desde, ativa, memoria, ordem, fatia_tipo, fatia_valor, parametros, ativos_compra) VALUES (?,?,?,?,?,?,?,?,?,?)',
        [novoId, e.versaoId, e.desde, e.ativa ? 1 : 0, e.memoria ? JSON.stringify(e.memoria) : null, ids.size, e.fatia?.tipo ?? null, e.fatia?.valor ?? null, e.parametros ? JSON.stringify(e.parametros) : null, e.ativosCompra ? JSON.stringify(e.ativosCompra) : null],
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
  cotaResidual?: number;
  /** Refaz as operações das estratégias desde o início com as novas configurações. */
  reprocessar?: boolean;
}

/**
 * Edita o cenário. % do CDI do caixa vale para todo o histórico (o rendimento do caixa é recalculado sempre);
 * o custo por operação vale para as próximas operações — ou para todas, com `reprocessar`.
 * A data de início não muda: o histórico do cenário está ancorado nela (para outra data, use o backtest).
 */
export async function atualizarCarteira(id: number, d: EdicaoCarteira) {
  const atual = await buscarCarteira(id);
  if (d.arquivada && !atual.arquivada) await registrarCanceladas(pool, atual, 'cenário arquivado');
  if (d.nome) {
    const [dup] = await pool.query<RowDataPacket[]>('SELECT id FROM carteiras_virtuais WHERE nome = ? AND id <> ?', [d.nome, id]);
    if (dup.length) throw erro(409, `Já existe um cenário chamado "${d.nome}".`);
  }
  await pool.query(
    `UPDATE carteiras_virtuais SET nome = COALESCE(?, nome), descricao = IF(?, ?, descricao), arquivada = COALESCE(?, arquivada),
       caixa_pct_cdi = COALESCE(?, caixa_pct_cdi), custo_operacao_pct = COALESCE(?, custo_operacao_pct),
       carencia_venda_dias = COALESCE(?, carencia_venda_dias),
       valor_minimo_operacao = COALESCE(?, valor_minimo_operacao), cota_residual = COALESCE(?, cota_residual) WHERE id = ?`,
    [d.nome ?? null, d.descricao !== undefined, d.descricao ?? null, d.arquivada === undefined ? null : d.arquivada ? 1 : 0,
      d.caixaPctCdi ?? null, d.custoOperacaoPct ?? null, d.carenciaVendaDias ?? null, d.valorMinimoOperacao === undefined ? null : minimoOperacional(d.valorMinimoOperacao), d.cotaResidual ?? null, id],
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
  await c.query('UPDATE carteiras_virtuais SET processado_ate = NULL, historico_recalculado_em = CURRENT_TIMESTAMP, ultima_execucao_em = NULL WHERE id = ?', [carteiraId]);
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
 * Último pregão com fechamento definitivo: hoje a partir das 19h (horário local) se a B3 abriu; senão, o pregão anterior.
 * As estratégias decidem com o fechamento e executam no pregão seguinte, então só avançam até ele.
 */
export function ultimoPregaoFechado(agora = new Date()): string {
  const hoje = hojeISO();
  return ehPregao(hoje) && agora.getHours() >= 19 ? hoje : pregaoAnterior(hoje);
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
    if (temFonte('historico')) {
      const { livro } = reproduzir(ops, criarIndiceCdi([], 0));
      const usados = new Set([...lista.flatMap((e) => [...definicao(e.tipo).tickers(e.parametros), ...(e.ativosCompra ?? [])]), ...[...livro.posicoes].filter(([, p]) => p.quantidade > 0).map(([t]) => t)]);
      if (ate === hojeISO() && [...usados].some((t) => !fechamentoConfirmado(t, ate) || precos.exato(t, ate) === null)) ate = pregaoAnterior(ate);
      // Pregão anterior sem fechamento (fonte fora do ar): espera, em vez de passar por ele sem decidir nada
      ate = ateComFechamento(ate, usados, (t, d) => precos.exato(t, d) !== null);
    }
    if (cv.processadoAte && cv.processadoAte >= ate) return { novas: 0, processadoAte: cv.processadoAte, diasProcessados: 0 };
    const r = executarEstrategias({
      estrategias: lista.map((e) => ({ id: e.id, definicao: definicao(e.tipo), parametros: e.parametros, ativosCompra: e.ativosCompra, memoria: e.memoria, desde: e.desde })),
      operacoes: ops,
      cdi: criarIndiceCdi(cdiObs, cv.caixaPctCdi),
      cdiReferencia: criarIndiceCdi(cdiObs, 100),
      precos,
      inicio: cv.dataInicio,
      processadoAte: cv.processadoAte,
      ate,
      custoOperacaoPct: cv.custoOperacaoPct,
      carenciaVendaDias: cv.carenciaVendaDias, valorMinimoOperacao: cv.valorMinimoOperacao, cotaResidual: cv.cotaResidual,
      fatias: fatiasDo(cv),
    });
    await inserirOps(c, carteiraId, r.novas);
    for (const [id, mem] of r.memorias) await c.query('UPDATE cenario_estrategias SET memoria = ? WHERE id = ?', [JSON.stringify(mem), id]);
    if (r.diasProcessados > 0) await c.query('UPDATE carteiras_virtuais SET processado_ate = ?, ultima_execucao_em = CURRENT_TIMESTAMP WHERE id = ?', [r.processadoAte, carteiraId]);
    return { novas: r.novas.length, processadoAte: r.processadoAte, diasProcessados: r.diasProcessados };
  });
}

export interface SinalEstrategia {
  cenarioId: number;
  estrategiaId: number;
  cenario: string;
  estrategia: string;
  tipo: 'COMPRA' | 'VENDA' | 'APORTE';
  ticker: string | null;
  quantidade: number;
  valor: number | null;
  motivo: string;
  /** Cotação mais recente disponível; referência indicativa, não preço garantido de execução. */
  precoReferencia: number | null;
  valorEstimado: number | null;
  quantidadeAtual: number;
  precoMedioAtual: number | null;
  valorPosicaoAtual: number;
  percentualPosicao: number | null;
  percentualCarteira: number | null;
  taxasEstimadas?: number;
  estimativaVenda?: ReturnType<typeof estimarVenda>;
  /** O que a pessoa registrou sobre esta ordem no pregão em que ela vale. */
  decisao?: Decisao | null;
}
export type Decisao = 'ACATADA' | 'IGNORADA';
/** Ordem que a estratégia gerou mas não vai para a fila da carteira real, com o porquê. */
export interface SinalForaDaFila extends SinalEstrategia {
  previa: boolean;
  causa: Bloqueio | 'desempate';
  /** Desempate: a regra que ficou com a ordem do ativo. */
  preferida?: string;
}

/**
 * O que as estratégias mandam fazer, sem gravar nada:
 *  - `confirmados`: ordens já decididas com o último fechamento, para executar no próximo pregão;
 *  - `previa`: o que cada estratégia decidiria se o pregão fechasse agora, com as cotações do momento. Muda ao longo do
 *    dia e só vira ordem de verdade com o fechamento (às 19h).
 */
export async function previaSinais(agora = new Date()) {
  const hoje = hojeISO();
  const ultimoPregao = ultimoPregaoFechado(agora);
  const pregaoAberto = ehPregao(hoje) && ultimoPregao < hoje;
  /** Pregão em que as ordens confirmadas valem: o de hoje até o fechamento; depois, o próximo. */
  const pregao = pregaoAberto ? hoje : proximoPregao(hoje);
  const [precos, cdiObs, cotacoes] = await Promise.all([carregarPrecos(hoje, false), listarCdi(), repo.idadeCotacoes()]);
  const confirmados: SinalEstrategia[] = [];
  const previa: SinalEstrategia[] = [];
  const nomeDe = (cv: CarteiraVirtual, id: number) => {
    const e = cv.estrategias.find((x) => x.id === id);
    return e ? rotulo(e) : 'Estratégia';
  };
  const sinal = (cv: CarteiraVirtual, id: number, o: { tipo: SinalEstrategia['tipo']; ticker: string | null; quantidade: number; valor?: number | null; motivo: string }): SinalEstrategia => ({
    cenarioId: cv.id, estrategiaId: id, cenario: cv.nome, estrategia: nomeDe(cv, id), tipo: o.tipo, ticker: o.ticker || null, quantidade: o.quantidade, valor: o.valor ?? null, motivo: o.motivo,
    precoReferencia: null, valorEstimado: null, quantidadeAtual: 0, precoMedioAtual: null, valorPosicaoAtual: 0, percentualPosicao: null, percentualCarteira: null,
  });
  const usados = new Set<string>();
  // Só os cenários promovidos mandam ordens para a carteira real; os outros seguem rodando no Laboratório
  const todos = await listarCarteiras();
  const promovidos = todos.filter(geraOrdens);
  const emDia = (cv: CarteiraVirtual) => !!cv.processadoAte && cv.processadoAte >= ultimoPregao;
  // Situação de cada cenário automático: sem ela, "nenhuma ordem" não diz se a regra não bateu ou se nem rodou
  const cenarios = todos.filter((cv) => ativas(cv).length).map((cv) => ({
    id: cv.id, nome: cv.nome, enviaOrdens: geraOrdens(cv), estrategias: ativas(cv).length, processadoAte: cv.processadoAte, dataInicio: cv.dataInicio,
    // Começou depois do último pregão fechado: ainda não há fechamento para avaliar (não é atraso)
    situacao: emDia(cv) ? 'em_dia' as const : cv.dataInicio > ultimoPregao ? 'aguardando' as const : 'atrasado' as const,
    ordensGeradas: emDia(cv) ? ativas(cv).reduce((n, e) => n + (e.memoria?.pendentes?.length ?? 0), 0) : 0,
  }));
  for (const cv of promovidos) {
    const lista = ativas(cv);
    if (!lista.length) continue;
    // Decididas no último fechamento já processado: valem para o próximo pregão
    if (emDia(cv)) {
      for (const e of lista) {
        const permitidos = e.ativosCompra === null ? null : new Set(e.ativosCompra.map((t) => t.toUpperCase()));
        for (const o of e.memoria?.pendentes ?? []) {
          // A restrição pode ter sido alterada depois que a ordem foi decidida. Não mostre compras
          // antigas que já não são autorizadas; ordens de venda continuam válidas.
          if (o.tipo === 'COMPRA' && permitidos !== null && !permitidos.has(o.ticker.toUpperCase())) continue;
          confirmados.push(sinal(cv, e.id, o));
        }
      }
    }
    if (!pregaoAberto || (cv.processadoAte && cv.processadoAte >= hoje)) continue;
    for (const e of lista) [...definicao(e.tipo).tickers(e.parametros), ...(e.ativosCompra ?? [])].forEach((t) => usados.add(t));
    try {
      const r = executarEstrategias({
        estrategias: lista.map((e) => ({ id: e.id, definicao: definicao(e.tipo), parametros: e.parametros, ativosCompra: e.ativosCompra, memoria: e.memoria, desde: e.desde })),
        operacoes: await listarOps(cv.id),
        cdi: criarIndiceCdi(cdiObs, cv.caixaPctCdi),
        cdiReferencia: criarIndiceCdi(cdiObs, 100),
        precos,
        inicio: cv.dataInicio,
        processadoAte: cv.processadoAte,
        ate: hoje,
        custoOperacaoPct: cv.custoOperacaoPct,
        carenciaVendaDias: cv.carenciaVendaDias, valorMinimoOperacao: cv.valorMinimoOperacao, cotaResidual: cv.cotaResidual,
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
  // A carteira real só é carregada quando há uma ordem de ativo que precisa de preço médio e posição atual.
  const precisaPosicoes = [...confirmados, ...previa].some((s) => !!s.ticker && s.tipo !== 'APORTE');
  const ctx = precisaPosicoes ? await carregarContexto() : null;
  let pontuacao12m: Promise<Map<string, { escolha: number; prova: number; nEscolha: number; nProva: number }>> | null = null;
  // Desempata regras que disputam o mesmo ativo pelo histórico de 12 meses da própria regra.
  // Os primeiros 8 meses escolhem; os 4 finais precisam confirmar o resultado. Sem amostra
  // suficiente nos dois períodos, não se inventa uma vencedora e os sinais permanecem visíveis.
  const foraDaFila: SinalForaDaFila[] = [];
  const arbitrar = async (sinais: SinalEstrategia[], ehPrevia: boolean) => {
    if (!ctx) return sinais;
    const grupos = new Map<string, SinalEstrategia[]>();
    for (const s of sinais) if (s.ticker && s.tipo !== 'APORTE') grupos.set(s.ticker, [...(grupos.get(s.ticker) ?? []), s]);
    if (![...grupos.values()].some((grupo) => grupo.length > 1)) return sinais;
    const dataMesesAntes = (meses: number) => { const d = new Date(`${hoje}T12:00:00`); d.setMonth(d.getMonth() - meses); return d.toISOString().slice(0, 10); };
    const dataInicio = dataMesesAntes(12);
    const dataCorte = dataMesesAntes(4);
    if (!pontuacao12m) pontuacao12m = (async () => {
      const scores = new Map<string, { escolha: number; prova: number; nEscolha: number; nProva: number }>();
      // Atribuição de custo médio é isolada por estratégia, para uma regra não herdar o lucro da outra.
      for (const cv of promovidos) {
        const ops = await listarOps(cv.id);
        for (const e of ativas(cv)) {
          const id = e.id;
          const lista = ops.filter((o) => o.estrategiaId === id);
        const movs: Movimentacao[] = lista.filter((o) => (o.tipo === 'COMPRA' || o.tipo === 'VENDA') && o.ticker && o.preco !== null).map((o) => ({
          data: o.data, categoria: o.tipo as 'COMPRA' | 'VENDA', ticker: o.ticker!, quantidade: o.quantidade, preco: o.preco!,
          valor: o.valor, taxas: o.taxas, entradaSaida: o.tipo === 'COMPRA' ? 'DEBITO' : 'CREDITO', simulada: true,
        }));
        const vendas = calcularCarteira(movs, ctx.ativos, new Map()).vendas.filter((v) => v.data >= dataInicio);
        const grupo = (itens: typeof vendas) => ({ custo: itens.reduce((a, v) => a + v.custo, 0), lucro: itens.reduce((a, v) => a + v.lucro, 0), n: itens.length });
        const a = grupo(vendas.filter((v) => v.data < dataCorte)); const b = grupo(vendas.filter((v) => v.data >= dataCorte));
          if (a.n >= 2 && b.n >= 1 && a.custo > 0 && b.custo > 0) scores.set(`${cv.id}:${id}`, { escolha: a.lucro / a.custo, prova: b.lucro / b.custo, nEscolha: a.n, nProva: b.n });
        }
      }
      return scores;
    })();
    const scores = await pontuacao12m;
    const vencedores = new Map<string, SinalEstrategia>();
    for (const [ticker, grupo] of grupos) {
      if (grupo.length < 2) continue;
      const ranqueados = grupo.map((s) => ({ s, score: scores.get(`${s.cenarioId}:${s.estrategiaId}`) }))
        .filter((x): x is { s: SinalEstrategia; score: NonNullable<typeof x.score> } => !!x.score && x.score.escolha > 0 && x.score.prova > 0)
        .sort((a, b) => b.score.prova - a.score.prova || b.score.escolha - a.score.escolha);
      if (ranqueados.length) {
        const { s, score } = ranqueados[0];
        vencedores.set(ticker, { ...s, motivo: `${s.motivo} · Desempate 12 meses: ${score.escolha >= 0 ? '+' : ''}${(score.escolha * 100).toFixed(1)}% na seleção e ${score.prova >= 0 ? '+' : ''}${(score.prova * 100).toFixed(1)}% na prova.` });
      }
    }
    for (const s of sinais) {
      const v = s.tipo === 'APORTE' ? undefined : vencedores.get(s.ticker ?? '');
      if (v && (v.cenarioId !== s.cenarioId || v.estrategiaId !== s.estrategiaId)) foraDaFila.push({ ...s, previa: ehPrevia, causa: 'desempate', preferida: `${v.cenario} · ${v.estrategia}` });
    }
    return sinais.filter((s) => !s.ticker || s.tipo === 'APORTE' || !grupos.has(s.ticker) || (grupos.get(s.ticker)!.length < 2) || vencedores.get(s.ticker)?.cenarioId === s.cenarioId && vencedores.get(s.ticker)?.estrategiaId === s.estrategiaId)
      .map((s) => vencedores.get(s.ticker ?? '')?.cenarioId === s.cenarioId && vencedores.get(s.ticker ?? '')?.estrategiaId === s.estrategiaId ? vencedores.get(s.ticker!)! : s);
  };
  const carteiraReal = ctx ? calcularCarteira(ctx.movimentacoes, ctx.ativos, ctx.cotacoes) : null;
  const posicoesReais = new Map([...(carteiraReal?.posicoes ?? []), ...(carteiraReal?.encerradas ?? [])].map((p) => [p.ticker, p]));
  const valorCarteiraInvestida = carteiraReal?.totais.valorMercado ?? 0;
  const minimoPorCenario = new Map(promovidos.map((cv) => [cv.id, cv.valorMinimoOperacao]));
  const residualPorCenario = new Map(promovidos.map((cv) => [cv.id, cv.cotaResidual]));
  const custoPorCenario = new Map(promovidos.map((cv) => [cv.id, cv.custoOperacaoPct]));
  const enriquecer = (s: SinalEstrategia): SinalEstrategia => {
    if (!s.ticker || s.tipo === 'APORTE') return { ...s, precoReferencia: null, valorEstimado: null, quantidadeAtual: 0, precoMedioAtual: null, valorPosicaoAtual: 0, percentualPosicao: null, percentualCarteira: null };
    const p = posicoesReais.get(s.ticker);
    const precoReferencia = precos.em(s.ticker, hoje) ?? ctx?.cotacoes.get(s.ticker) ?? null;
    const valorEstimado = precoReferencia === null ? null : round2(s.quantidade * precoReferencia);
    const quantidadeAtual = p?.quantidade ?? 0;
    const valorPosicaoAtual = p?.valorMercado ?? 0;
    const taxasEstimadas = round2((valorEstimado ?? 0) * (custoPorCenario.get(s.cenarioId) ?? 0) / 100);
    const estimativaVenda = s.tipo === 'VENDA' && p && p.precoMedio > 0 && p.aliquotaIr > 0 && precoReferencia !== null && s.quantidade <= quantidadeAtual
      ? estimarVenda(s.quantidade, precoReferencia, p.precoMedio, taxasEstimadas, p.aliquotaIr) : undefined;
    return {
      ...s, precoReferencia, valorEstimado, quantidadeAtual, taxasEstimadas, estimativaVenda,
      precoMedioAtual: quantidadeAtual > 0 ? p!.precoMedio : null,
      valorPosicaoAtual,
      percentualPosicao: quantidadeAtual > 0 ? s.quantidade / quantidadeAtual : null,
      percentualCarteira: valorEstimado !== null && valorCarteiraInvestida > 0 ? valorEstimado / valorCarteiraInvestida : null,
    };
  };
  const validos = (sinais: SinalEstrategia[], ehPrevia: boolean) => sinais.map(enriquecer).filter((s) => {
    const causa = bloqueioDaOrdem(s.tipo, s.quantidade, s.precoReferencia, s.quantidadeAtual, minimoPorCenario.get(s.cenarioId) ?? minimoOperacional(), residualPorCenario.get(s.cenarioId) ?? 0);
    if (causa) foraDaFila.push({ ...s, previa: ehPrevia, causa });
    return !causa;
  });
  const confirmadosValidos = validos(confirmados, false), previaValida = validos(previa, true);
  const sinaisBloqueados = foraDaFila.length;
  const decisoes = await decisoesDesde(pregao);
  const comDecisao = (s: SinalEstrategia): SinalEstrategia => {
    const d = decisoes.get(chaveDecisao(s.cenarioId, s.estrategiaId, pregao, s.tipo, s.ticker));
    return { ...s, decisao: d && Math.abs(d.quantidade - s.quantidade) < 1e-6 ? d.decisao : null };
  };
  const fila = (await arbitrar(confirmadosValidos, false)).map(comDecisao);
  const filaPrevia = await arbitrar(previaValida, true);
  return { pregaoAberto, cotacoesDe: horas[0] ?? null, confirmados: fila, previa: filaPrevia, temCenarioPromovido: promovidos.length > 0, sinaisBloqueados, foraDaFila, cenarios, pregao, ultimoPregao };
}

/* ---------- Decisão da pessoa sobre cada ordem ---------- */

const chaveDecisao = (cenarioId: number, estrategiaId: number, pregao: string, tipo: string, ticker: string | null) => [cenarioId, estrategiaId, pregao, tipo, ticker ?? ''].join('|');

async function decisoesDesde(desde: string): Promise<Map<string, { decisao: Decisao; quantidade: number }>> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM ordens_decisoes WHERE pregao >= ?', [desde]);
  return new Map(rows.map((r) => [
    chaveDecisao(Number(r.carteira_id), Number(r.cenario_estrategia_id), dataStr(r.pregao)!, String(r.tipo), String(r.ticker)),
    { decisao: r.decisao as Decisao, quantidade: Number(r.quantidade) },
  ]));
}

/**
 * Registra se a pessoa vai acatar ou ignorar uma ordem da fila (null desfaz). Só um registro: nada é enviado à corretora
 * e nem a carteira real nem o cenário mudam. Quando a operação chega pelo extrato, a ordem acatada evita que ela conte
 * duas vezes nos cenários copiados da carteira (ver `descontarAcatadas`). Quantidade e preço vêm da fila atual, não de quem chama.
 */
export async function decidirOrdem(p: { cenarioId: number; estrategiaId: number; tipo: SinalEstrategia['tipo']; ticker: string | null; quantidade: number; decisao: Decisao | null }) {
  const { confirmados, pregao } = await previaSinais();
  const o = confirmados.find((s) => s.cenarioId === p.cenarioId && s.estrategiaId === p.estrategiaId && s.tipo === p.tipo && (s.ticker ?? '') === (p.ticker ?? '') && Math.abs(s.quantidade - p.quantidade) < 1e-6);
  if (!o) throw erro(409, 'Esta ordem mudou ou não está mais na fila. Atualize a tela.');
  const chave = [p.cenarioId, p.estrategiaId, pregao, p.tipo, p.ticker ?? ''];
  if (p.decisao === null) await pool.query('DELETE FROM ordens_decisoes WHERE carteira_id = ? AND cenario_estrategia_id = ? AND pregao = ? AND tipo = ? AND ticker = ?', chave);
  else {
    await pool.query(
      `INSERT INTO ordens_decisoes (carteira_id, cenario_estrategia_id, pregao, tipo, ticker, quantidade, valor, preco_referencia, decisao) VALUES (?,?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE quantidade = VALUES(quantidade), valor = VALUES(valor), preco_referencia = VALUES(preco_referencia), decisao = VALUES(decisao), decidido_em = NOW()`,
      [...chave, o.quantidade, o.tipo === 'APORTE' ? o.valor : o.valorEstimado, o.precoReferencia, p.decisao],
    );
  }
  return { pregao, decisao: p.decisao };
}

/** Regras (estratégias) que valem nos cenários promovidos: aba Regras ativas da tela Ordens. */
export async function listarRegrasAtivas() {
  return regrasAtivas(await listarCarteiras(), codigoEstrategia);
}

/** Promove o cenário (as estratégias dele passam a mandar ordens para a carteira real) ou desfaz. */
export async function promoverCarteira(carteiraId: number, promovido: boolean) {
  const cv = await buscarCarteira(carteiraId);
  if (promovido && cv.arquivada) throw erro(400, 'Desarquive o cenário antes de promover.');
  if (!promovido && cv.promovido) await registrarCanceladas(pool, cv, 'cenário parou de mandar ordens');
  await pool.query('UPDATE carteiras_virtuais SET promovido = ? WHERE id = ?', [promovido ? 1 : 0, carteiraId]);
  return { ...cv, promovido };
}

/** Histórico das ordens que as estratégias executaram nos cenários promovidos, da mais recente para a mais antiga. */
export async function ordensExecutadas(desde: string, limite = 500) {
  await pendentesSemTravar();
  const estrategiaDe = (r: RowDataPacket) => (r.estrategia_id ? rotulo({ estrategiaId: Number(r.estrategia_id), nome: String(r.estrategia_nome) }) : 'Estratégia');
  const [[rows], [canc]] = await Promise.all([
    pool.query<RowDataPacket[]>(
      `SELECT o.id, o.carteira_id, o.cenario_estrategia_id, o.data, o.tipo, o.ticker, o.quantidade, o.preco, o.valor, o.taxas, o.motivo,
              cv.nome AS cenario, e.id AS estrategia_id, e.nome AS estrategia_nome
       FROM operacoes_virtuais o
       JOIN carteiras_virtuais cv ON cv.id = o.carteira_id AND cv.arquivada = 0 AND cv.promovido = 1
       LEFT JOIN cenario_estrategias ce ON ce.id = o.cenario_estrategia_id
       LEFT JOIN estrategia_versoes v ON v.id = ce.estrategia_versao_id
       LEFT JOIN estrategias e ON e.id = v.estrategia_id
       WHERE o.origem = 'ESTRATEGIA' AND o.data >= ?
       ORDER BY o.data DESC, o.id DESC
       LIMIT ?`,
      [desde, limite],
    ),
    // Canceladas aparecem mesmo que o cenário tenha deixado de mandar ordens depois (foi justamente o motivo)
    pool.query<RowDataPacket[]>(
      `SELECT oc.id, oc.carteira_id, oc.data, oc.tipo, oc.ticker, oc.quantidade, oc.valor, oc.motivo, oc.causa,
              cv.nome AS cenario, e.id AS estrategia_id, e.nome AS estrategia_nome
       FROM ordens_canceladas oc
       JOIN carteiras_virtuais cv ON cv.id = oc.carteira_id
       LEFT JOIN cenario_estrategias ce ON ce.id = oc.cenario_estrategia_id
       LEFT JOIN estrategia_versoes v ON v.id = ce.estrategia_versao_id
       LEFT JOIN estrategias e ON e.id = v.estrategia_id
       WHERE oc.data >= ?
       ORDER BY oc.data DESC, oc.id DESC
       LIMIT ?`,
      [desde, limite],
    ),
  ]);
  type Tipo = 'APORTE' | 'RETIRADA' | 'COMPRA' | 'VENDA' | 'PROVENTO';
  const decisoes = await decisoesDesde(desde);
  const executadas = rows.map((r) => ({
    decisao: decisoes.get(chaveDecisao(Number(r.carteira_id), Number(r.cenario_estrategia_id), dataStr(r.data)!, String(r.tipo), r.ticker ? String(r.ticker) : null))?.decisao ?? null,
    id: Number(r.id),
    cenarioId: Number(r.carteira_id),
    cenario: String(r.cenario),
    estrategia: estrategiaDe(r),
    data: dataStr(r.data)!,
    tipo: r.tipo as Tipo,
    ticker: r.ticker ? String(r.ticker) : null,
    quantidade: Number(r.quantidade),
    preco: r.preco === null ? null : Number(r.preco),
    valor: Number(r.valor),
    taxas: Number(r.taxas),
    motivo: r.motivo ? String(r.motivo) : null,
    status: 'EXECUTADA' as const,
  }));
  const canceladas = canc.map((r) => ({
    decisao: null,
    id: -Number(r.id), // não colide com o id das operações
    cenarioId: Number(r.carteira_id),
    cenario: String(r.cenario),
    estrategia: estrategiaDe(r),
    data: dataStr(r.data)!,
    tipo: r.tipo as Tipo,
    ticker: r.ticker ? String(r.ticker) : null,
    quantidade: Number(r.quantidade),
    preco: null,
    valor: r.valor === null ? 0 : Number(r.valor),
    taxas: 0,
    motivo: [String(r.causa), r.motivo ? String(r.motivo) : ''].filter(Boolean).join(' · '),
    status: 'CANCELADA' as const,
  }));
  return [...executadas, ...canceladas].sort((a, b) => b.data.localeCompare(a.data) || b.id - a.id).slice(0, limite);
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
  const r = await executar(carteiraId);
  return (await reconciliarAcatadas(carteiraId)) ?? r;
}

/**
 * Associa mais uma estratégia ao cenário. `desde`: data a partir da qual ela decide (padrão: 'inicio' = desde o início
 * do cenário; 'hoje' = daqui para frente). Se essa data já foi processada, o cenário é refeito do início para incluí-la.
 */
export async function adicionarEstrategia(carteiraId: number, versaoPedida: number, desde: string | 'inicio' | 'hoje' | null, fatia: ConfigFatia | null = null, parametros?: unknown, ativosCompra?: string[] | null) {
  const hoje = hojeISO();
  const [versaoId] = await versoesAtuais([versaoPedida]);
  await exigirAtivas([versaoId]);
  const configs = await configDasVersoes([versaoId]);
  const parametrosLocal = parametros === undefined ? null : definicao(configs[0].tipo).schema.parse(parametros);
  const configsEficazes = parametrosLocal ? [{ ...configs[0], parametros: parametrosLocal }] : configs;
  const cv = await buscarCarteira(carteiraId);
  const data = !desde || desde === 'inicio' ? cv.dataInicio : desde === 'hoje' ? hoje : desde;
  if (data > hoje) throw erro(400, 'A data não pode ser no futuro.');
  if (data < cv.dataInicio) throw erro(400, `O cenário começa em ${cv.dataInicio}.`);
  if (ativas(cv).some((e) => e.versaoId === versaoId)) throw erro(409, 'Essa estratégia já está ativa neste cenário.');
  const ef = validarFatias([...ativas(cv).map((e) => e.fatia), fatia]);
  if (ef) throw erro(400, ef);
  // Estratégia que vale para "todos os ativos da carteira" e olha para trás também precisa do histórico deles
  const daCarteira = definicao(configsEficazes[0].tipo).aquecimento ? (await listarOps(carteiraId)).flatMap((o) => (o.ticker ? [o.ticker] : [])) : [];
  const avisos = (await atualizarDadosMercado([...tickersDe(configsEficazes), ...daCarteira, ...(ativosCompra ?? [])], data, hoje, inicioCotacoes(data, configsEficazes))).avisos.filter((a) => !a.startsWith('Sem BRAPI_TOKEN'));
  const ordem = cv.estrategias.length;
  const listaCompra = ativosCompra === undefined ? ativosCompraDosParametros(parametrosLocal ?? configs[0].parametros) : ativosCompra;
  await pool.query('INSERT INTO cenario_estrategias (carteira_id, estrategia_versao_id, desde, ordem, fatia_tipo, fatia_valor, parametros, ativos_compra) VALUES (?,?,?,?,?,?,?,?)', [
    carteiraId, versaoId, data, ordem, fatia?.tipo ?? null, fatia?.valor ?? null, parametrosLocal ? JSON.stringify(parametrosLocal) : null, listaCompra === null ? null : JSON.stringify(listaCompra),
  ]);
  const precisaReprocessar = !!cv.processadoAte && data <= cv.processadoAte;
  const execucao = precisaReprocessar ? await reprocessar(carteiraId) : await executar(carteiraId, hoje);
  return { reprocessado: precisaReprocessar, execucao, avisos };
}

/**
 * "Editar parâmetros" na tela do cenário: altera a própria estratégia (vale para todos os cenários que a usam).
 * Padrão (`desde = 'inicio'`): refaz desde o início todos os cenários que a usam; `'hoje'` = só daqui para frente.
 */
export async function trocarParametros(carteiraId: number, ceId: number, parametros: unknown, desde: 'inicio' | 'hoje' = 'inicio', ativosCompra?: string[] | null) {
  const cv = await buscarCarteira(carteiraId);
  const e = cv.estrategias.find((x) => x.id === ceId);
  if (!e) throw erro(404, 'Estratégia não encontrada neste cenário.');
  const validados = definicao(e.tipo).schema.parse(parametros);
  const listaCompra = ativosCompra === undefined ? ativosCompraDosParametros(validados) : ativosCompra;
  if (JSON.stringify(validados) === JSON.stringify(e.parametros) && JSON.stringify(listaCompra) === JSON.stringify(e.ativosCompra)) throw erro(400, 'Os parâmetros são iguais aos atuais.');
  await pool.query('UPDATE cenario_estrategias SET parametros = ?, ativos_compra = ? WHERE id = ? AND carteira_id = ?', [JSON.stringify(validados), listaCompra === null ? null : JSON.stringify(listaCompra), ceId, carteiraId]);
  const reprocessado = desde === 'inicio';
  if (reprocessado) await reprocessar(carteiraId);
  const execucao = await executar(carteiraId, hojeISO()); // com reprocessar, o cenário já foi refeito acima
  return { reprocessado, execucao, outrosCenarios: 0 };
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
  const r = await executar(carteiraId);
  return (await reconciliarAcatadas(carteiraId)) ?? r;
}

/** Desativa uma estratégia do cenário: ela para de decidir e as ordens pendentes dela são canceladas. As operações já feitas ficam. */
export async function desativarEstrategia(carteiraId: number, ceId: number) {
  return emTransacao(async (c) => {
    const cv = await buscarCarteira(carteiraId, c, true);
    const e = cv.estrategias.find((x) => x.id === ceId);
    if (!e) throw erro(404, 'Estratégia não encontrada neste cenário.');
    await registrarCanceladas(c, cv, 'estratégia desligada no cenário', [ceId]);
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
        for (const e of ativas(cv)) [...definicao(e.tipo).tickers(e.parametros), ...(e.ativosCompra ?? [])].forEach((t) => tickers.add(t));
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
    for (const e of ativas(cv)) [...definicao(e.tipo).tickers(e.parametros), ...(e.ativosCompra ?? [])].forEach((t) => tickers.add(t));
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
export const ESPERA_TELA_MS = 1_500;
export const ESPERA_ATIVO_NOVO_MS = 20_000;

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
    for (const e of ativas(cv)) [...definicao(e.tipo).tickers(e.parametros), ...(e.ativosCompra ?? [])].forEach((t) => tickers.add(t));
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

export interface Base {
  hoje: string;
  precos: TabelaPrecos;
  cdiObs: ObsCdi[];
  cdi100: ReturnType<typeof criarIndiceCdi>;
}

export async function carregarBase(): Promise<Base> {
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

function resumoAcompanhamento(cv: CarteiraVirtual, ops: OperacaoVirtual[], cotas: PontoCota[], base: Base, livro: Livro) {
  const ultimoPregao = ultimoPregaoFechado();
  const tickers = new Set([...livro.posicoes.keys(), ...ativas(cv).flatMap((e) => [...definicao(e.tipo).tickers(e.parametros), ...(e.ativosCompra ?? [])])]);
  const cotacoesAtrasadas = [...tickers].sort().map((ticker) => ({ ticker, ultima: base.precos.dataEm(ticker, base.hoje) }))
    .filter((x) => !x.ultima || x.ultima < ultimoPregao);
  const erro = ultimaExecucaoAutomatica?.ate === ultimoPregao ? ultimaExecucaoAutomatica.cenarios.find((x) => x.id === cv.id)?.erro : undefined;
  return acompanharCenario({ cenario: cv, operacoes: ops, cotas, cdi: base.cdi100, hoje: base.hoje, ultimoPregao, cotacoesAtrasadas, erro });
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
      monitoramento: resumoAcompanhamento(cv, ops, cotas, base, livro),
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
    monitoramento: resumoAcompanhamento(cv, ops, cotas, base, livro),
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
export const buscasHistorico = new Map<string, { dia: string; desde: string; ate: string }>();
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

export const br = (iso: string) => iso.split('-').reverse().join('/');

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
export async function garantirDados(tickers: string[], inicio: string, base: Base, desdeCotacoes = inicio, esperaMaxMs?: number): Promise<{ base: Base; avisos: string[] }> {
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
    detalhes: detalhesRentabilidadePorJanela(cotas, base.cdi100, base.hoje),
    financeiroMensal: resultadoFinanceiroMensal(cotas, base.cdi100),
    ativos: tickers.sort().map((t) => ({ ticker: t, nome: ativos.get(t)?.nome ?? '', variacoes: variacaoAtivoPorJanela(base.precos, t, base.hoje) })),
    avisos: r.avisos,
  };
}

/**
 * Rentabilidade da carteira real no mês atual, a mesma do quadro de Rentabilidade (por cotas), mas só com os ativos que
 * passaram pela carteira e sem buscar histórico: é o topo do Início e da Carteira, que precisa responder rápido.
 */
export async function rentabilidadeDoMes(tickers: string[]): Promise<number | null> {
  const hoje = hojeISO();
  const [hist, atuais, cdiObs] = await Promise.all([repo.listarHistoricoCotacoes(tickers), repo.listarCotacoesComData(), listarCdi()]);
  const precos = new TabelaPrecos(juntarCotacaoAtual(hist, atuais, hoje, false, temFonte('historico')));
  const cdi100 = criarIndiceCdi(cdiObs, 100);
  const cotas = await cotasReal({ hoje, precos, cdiObs, cdi100 });
  return rentabilidadePorJanela(cotas, cdi100, hoje).find((j) => j.id === 'mes')?.rentabilidade ?? null;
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
        estrategias: lista.map((e) => ({ id: e.id, definicao: definicao(e.tipo), parametros: e.parametros, ativosCompra: e.ativosCompra, memoria: null, desde: e.desde })),
        operacoes: fixas, cdi, cdiReferencia: base.cdi100, precos: base.precos, inicio: cv.dataInicio, processadoAte: null,
        ate: cv.processadoAte ?? ultimoPregao, custoOperacaoPct: cv.custoOperacaoPct, carenciaVendaDias: cv.carenciaVendaDias, valorMinimoOperacao: cv.valorMinimoOperacao, cotaResidual: cv.cotaResidual, fatias: fatiasDo(cv),
      });
      const chave = (o: OperacaoVirtual) => [o.data, o.tipo, o.ticker ?? '', round2(o.quantidade * 1e6) / 1e6, round2(o.valor)].join('|');
      const gravadas = ops.filter((o) => o.origem === 'ESTRATEGIA').map(chave).sort();
      const refeitas = r.novas.map(chave).sort();
      refeitoDoZero = { gravadas: gravadas.length, refeitas: refeitas.length, iguais: gravadas.join('\n') === refeitas.join('\n') };
    }
    const conferencia = cv.origem === 'CLONE' && ehCloneDaReal(cv, ops)
      ? conferirComReal(ops.filter((o) => o.origem !== 'ESTRATEGIA'), ctx, rf, base.precos, base.cdiObs, cv.caixaPctCdi, hoje)
      : null;
    const conferenciaReal = conferencia && Math.abs(conferencia.diferenca) >= 1 && (await ordensAcatadas(cv.dataInicio)).length
      ? { ...conferencia, aviso: `${conferencia.aviso} Ordens acatadas que você executou contam pela simulação e também entram nessa diferença.` } : conferencia;
    out.push({
      id: cv.id, nome: cv.nome, estrategiasAtivas: lista.length, processadoAte: cv.processadoAte, ultimoPregao,
      emDia: !lista.length || (!!cv.processadoAte && cv.processadoAte >= diaUtilAnterior(ultimoPregao)),
      recusadas, cotacoesAtrasadas, refeitoDoZero, conferenciaReal,
    });
  }
  return { ultimoPregao, cdiAte: base.cdiObs.at(-1)?.data ?? null, cenarios: out };
}
