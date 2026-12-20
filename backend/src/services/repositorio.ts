import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { pool } from '../db/pool';
import { ConfigIR, CONFIG_IR_PADRAO } from '../domain/imposto';
import { Meta } from '../domain/metas';
import { Ativo, Categoria, Movimentacao, TipoAtivo } from '../domain/types';
import { hojeISO } from '../domain/util';

/* ---------- Movimentações ---------- */

const mapMov = (
  r: RowDataPacket,
): Movimentacao & { importacaoId: number | null; observacao: string | null; ativa: boolean; supersedidaPor: number | null; origem: string } => ({
  id: r.id,
  data: r.data,
  categoria: r.categoria,
  ticker: r.ticker,
  quantidade: Number(r.quantidade),
  preco: r.preco === null ? null : Number(r.preco),
  valor: r.valor === null ? null : Number(r.valor),
  taxas: Number(r.taxas),
  entradaSaida: r.entrada_saida,
  descricaoOriginal: r.descricao_original,
  instituicao: r.instituicao,
  manual: !!r.manual,
  importacaoId: r.importacao_id,
  observacao: r.observacao,
  ativa: !!r.ativa,
  supersedidaPor: r.supersedida_por as number | null,
  origem: r.origem as string,
});

export async function listarTodasMovimentacoes(): Promise<Movimentacao[]> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM movimentacoes WHERE ativa = 1 ORDER BY data, id');
  return rows.map(mapMov);
}

export interface FiltroMov {
  ticker?: string;
  categoria?: Categoria;
  ano?: number;
  mes?: string;
  limite: number;
  pagina: number;
}

export async function buscarMovimentacoes(f: FiltroMov) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (f.ticker) {
    where.push('ticker = ?');
    params.push(f.ticker);
  }
  if (f.categoria) {
    where.push('categoria = ?');
    params.push(f.categoria);
  }
  if (f.ano) {
    where.push('data BETWEEN ? AND ?');
    params.push(`${f.ano}-01-01`, `${f.ano}-12-31`);
  }
  if (f.mes) {
    where.push('data >= ? AND data < DATE_ADD(?, INTERVAL 1 MONTH)');
    params.push(`${f.mes}-01`, `${f.mes}-01`);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [[{ total }]] = await pool.query<RowDataPacket[]>(`SELECT COUNT(*) total FROM movimentacoes ${w}`, params);
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM movimentacoes ${w} ORDER BY data DESC, id DESC LIMIT ? OFFSET ?`,
    [...params, f.limite, (f.pagina - 1) * f.limite],
  );
  return { total: Number(total), itens: rows.map(mapMov) };
}

export async function inserirMovimentacaoManual(m: Movimentacao & { observacao?: string }): Promise<number> {
  const [r] = await pool.query<ResultSetHeader>(
    `INSERT INTO movimentacoes (origem, data, categoria, descricao_original, entrada_saida, ticker, instituicao,
       quantidade, preco, valor, taxas, manual, observacao)
     VALUES ('manual',?,?,?,?,?,?,?,?,?,?,1,?)`,
    [m.data, m.categoria, 'Lançamento manual', m.entradaSaida, m.ticker, m.instituicao ?? '', m.quantidade,
      m.preco, m.valor, m.taxas ?? 0, m.observacao ?? null],
  );
  return r.insertId;
}

export async function atualizarTaxas(id: number, taxas: number, observacao?: string | null) {
  await pool.query('UPDATE movimentacoes SET taxas = ?, observacao = COALESCE(?, observacao) WHERE id = ?', [taxas, observacao ?? null, id]);
}

export async function excluirMovimentacao(id: number) {
  await pool.query('DELETE FROM movimentacoes WHERE id = ?', [id]);
}

/* ---------- Importações ---------- */

export async function listarImportacoes() {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT i.*, (SELECT COUNT(*) FROM movimentacoes m WHERE m.importacao_id = i.id) AS movimentacoes_atuais
     FROM importacoes i ORDER BY i.id DESC`,
  );
  return rows;
}

export async function buscarImportacao(id: number) {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM importacoes WHERE id = ?', [id]);
  return rows[0] ?? null;
}

/** Remove a importação e (por cascata) todas as operações que ela trouxe. Permite reimportar o arquivo depois. */
export async function excluirImportacao(id: number): Promise<boolean> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    // linhas da Movimentação que esta Negociação cobria voltam a valer
    await conn.query('UPDATE movimentacoes SET ativa = 1, supersedida_por = NULL WHERE supersedida_por = ?', [id]);
    const [r] = await conn.query<ResultSetHeader>('DELETE FROM importacoes WHERE id = ?', [id]);
    await conn.commit();
    return r.affectedRows > 0;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

/* ---------- Ativos e cotações ---------- */

export async function listarAtivos(): Promise<Map<string, Ativo>> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM ativos');
  return new Map(
    rows.map((r) => [r.ticker, { ticker: r.ticker, nome: r.nome, tipo: r.tipo, setor: r.setor, tipoConfirmado: !!r.tipo_confirmado, aliquotaIr: r.aliquota_ir === null ? null : Number(r.aliquota_ir), ignorado: !!r.ignorado }]),
  );
}

export async function salvarAtivo(
  ticker: string,
  dados: { nome?: string; tipo?: TipoAtivo; setor?: string | null; aliquotaIr?: number | null; ignorado?: boolean },
) {
  await pool.query(
    `INSERT INTO ativos (ticker, nome, tipo, setor, tipo_confirmado, aliquota_ir) VALUES (?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE nome = COALESCE(?, nome), tipo = COALESCE(?, tipo),
       setor = COALESCE(?, setor), tipo_confirmado = IF(? IS NULL, tipo_confirmado, 1)`,
    [ticker, dados.nome ?? '', dados.tipo ?? 'OUTRO', dados.setor ?? null, dados.tipo ? 1 : 0, dados.aliquotaIr ?? null,
      dados.nome ?? null, dados.tipo ?? null, dados.setor ?? null, dados.tipo ?? null],
  );
  if (dados.ignorado !== undefined) {
    await pool.query('UPDATE ativos SET ignorado = ? WHERE ticker = ?', [dados.ignorado ? 1 : 0, ticker]);
  }
  // undefined = não mexe; null = limpar; número = definir
  if (dados.aliquotaIr !== undefined) {
    await pool.query('UPDATE ativos SET aliquota_ir = ? WHERE ticker = ?', [dados.aliquotaIr, ticker]);
  }
}

export async function listarCotacoes(): Promise<Map<string, number>> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT ticker, preco FROM cotacoes');
  return new Map(rows.map((r) => [r.ticker, Number(r.preco)]));
}

/** Preço atual e o dia (no relógio do banco) em que ele foi gravado. */
export async function listarCotacoesComData(): Promise<Map<string, { preco: number; data: string }>> {
  const [rows] = await pool.query<RowDataPacket[]>("SELECT ticker, preco, DATE_FORMAT(atualizado_em, '%Y-%m-%d') AS dia FROM cotacoes");
  return new Map(rows.map((r) => [r.ticker, { preco: Number(r.preco), data: String(r.dia) }]));
}

export async function listarCotacoesDetalhe() {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM cotacoes ORDER BY ticker');
  return rows;
}

/** Idade (em segundos, calculada no banco) e fonte de cada cotação. */
export async function idadeCotacoes(): Promise<Map<string, { fonte: string; idadeSegundos: number; atualizadoEm: string }>> {
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT ticker, fonte, atualizado_em, TIMESTAMPDIFF(SECOND, atualizado_em, NOW()) AS idade FROM cotacoes',
  );
  return new Map(rows.map((r) => [r.ticker, { fonte: r.fonte, idadeSegundos: Number(r.idade), atualizadoEm: String(r.atualizado_em) }]));
}

/**
 * Grava o preço atual e o põe também na série histórica. No histórico, preço de fonte automática fica marcado
 * 'cotacao' (pode ser do meio do pregão; não conta como fechamento) a menos que seja `definitivo` (buscado depois do
 * fechamento publicado) ou de um pregão anterior (`data`, ex.: a bolsai devolve o fechamento de ontem).
 */
export async function salvarCotacao(ticker: string, preco: number, fonte = 'manual', opcoes: { data?: string; definitivo?: boolean } = {}) {
  await pool.query(
    'INSERT INTO cotacoes (ticker, preco, fonte) VALUES (?,?,?) ON DUPLICATE KEY UPDATE preco = VALUES(preco), fonte = VALUES(fonte), atualizado_em = NOW()',
    [ticker, preco, fonte],
  );
  const hoje = hojeISO();
  const data = opcoes.data && opcoes.data <= hoje ? opcoes.data : hoje;
  const final = fonte === 'manual' || opcoes.definitivo || data < hoje;
  await salvarHistoricoCotacoes(ticker, [{ data, preco }], final ? fonte : 'cotacao');
}

/** O fechamento oficial da B3 e o preço informado à mão não são trocados por preço de outra fonte. */
export async function salvarHistoricoCotacoes(ticker: string, pontos: { data: string; preco: number }[], fonte = 'brapi') {
  const LOTE = 500;
  for (let i = 0; i < pontos.length; i += LOTE) {
    const parte = pontos.slice(i, i + LOTE);
    await pool.query(
      `INSERT INTO cotacoes_historico (ticker, data, preco, fonte) VALUES ${parte.map(() => '(?,?,?,?)').join(',')}
       ON DUPLICATE KEY UPDATE
         preco = IF(VALUES(fonte) <> 'manual' AND fonte IN ('b3', 'manual'), preco, VALUES(preco)),
         fonte = IF(VALUES(fonte) <> 'manual' AND fonte IN ('b3', 'manual'), fonte, VALUES(fonte))`,
      parte.flatMap((p) => [ticker, p.data, p.preco, fonte]),
    );
  }
}

/**
 * Histórico de fechamentos por ativo. Com `tickers`, só deles (usa a chave primária ticker+data): com a série da B3
 * inteira no banco (todos os ativos da bolsa, milhões de linhas), carregar tudo a cada tela levava segundos e centenas
 * de MB de memória. Sem `tickers`, tudo.
 */
export async function listarHistoricoCotacoes(tickers?: string[]): Promise<Map<string, { data: string; preco: number }[]>> {
  const mapa = new Map<string, { data: string; preco: number }[]>();
  const juntar = (rows: RowDataPacket[]) => {
    for (const r of rows) {
      const lista = mapa.get(r.ticker) ?? [];
      lista.push({ data: String(r.data).slice(0, 10), preco: Number(r.preco) });
      mapa.set(r.ticker, lista);
    }
  };
  if (!tickers) {
    const [rows] = await pool.query<RowDataPacket[]>('SELECT ticker, data, preco FROM cotacoes_historico ORDER BY ticker, data');
    juntar(rows);
    return mapa;
  }
  const lista = [...new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean))].sort();
  const LOTE = 200;
  for (let i = 0; i < lista.length; i += LOTE) {
    const [rows] = await pool.query<RowDataPacket[]>(
      'SELECT ticker, data, preco FROM cotacoes_historico WHERE ticker IN (?) ORDER BY ticker, data', [lista.slice(i, i + LOTE)],
    );
    juntar(rows);
  }
  return mapa;
}

/* ---------- Histórico de patrimônio ---------- */

export async function salvarSnapshotPatrimonio(data: string, valorMercado: number, custo: number) {
  await pool.query(
    'INSERT INTO patrimonio_historico (data, valor_mercado, custo) VALUES (?,?,?) ON DUPLICATE KEY UPDATE valor_mercado = VALUES(valor_mercado), custo = VALUES(custo)',
    [data, valorMercado, custo],
  );
}

export async function listarSnapshotsPatrimonio() {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT data, valor_mercado AS valorMercado, custo FROM patrimonio_historico ORDER BY data');
  return rows as { data: string; valorMercado: number; custo: number }[];
}

/* ---------- Metas ---------- */

const mapMeta = (r: RowDataPacket): Meta => ({
  ano: r.ano,
  valor: Number(r.valor),
  incluiProventos: !!r.inclui_proventos,
  incluiLucroRealizado: !!r.inclui_lucro_realizado,
  descontaIR: !!r.desconta_ir,
  descricao: r.descricao,
});

export async function buscarMeta(ano: number): Promise<Meta | null> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM metas WHERE ano = ?', [ano]);
  return rows[0] ? mapMeta(rows[0]) : null;
}

export async function listarMetas(): Promise<Meta[]> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM metas ORDER BY ano DESC');
  return rows.map(mapMeta);
}

export async function salvarMeta(m: Meta) {
  await pool.query(
    `INSERT INTO metas (ano, valor, inclui_proventos, inclui_lucro_realizado, desconta_ir, descricao) VALUES (?,?,?,?,?,?)
     ON DUPLICATE KEY UPDATE valor=VALUES(valor), inclui_proventos=VALUES(inclui_proventos),
       inclui_lucro_realizado=VALUES(inclui_lucro_realizado), desconta_ir=VALUES(desconta_ir), descricao=VALUES(descricao)`,
    [m.ano, m.valor, m.incluiProventos, m.incluiLucroRealizado, m.descontaIR, m.descricao ?? null],
  );
}

export async function excluirMeta(ano: number) {
  await pool.query('DELETE FROM metas WHERE ano = ?', [ano]);
}

/* ---------- Configurações de IR ---------- */

export async function buscarConfigIR(): Promise<ConfigIR> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT chave, valor FROM configuracoes');
  const cfg: ConfigIR = { ...CONFIG_IR_PADRAO };
  for (const r of rows) {
    if (r.chave in cfg) (cfg as unknown as Record<string, number>)[r.chave] = Number(r.valor);
  }
  return cfg;
}

export async function salvarConfigIR(cfg: Partial<ConfigIR>) {
  for (const [k, v] of Object.entries(cfg)) {
    if (!(k in CONFIG_IR_PADRAO) || v === undefined) continue;
    await pool.query('INSERT INTO configuracoes (chave, valor) VALUES (?,?) ON DUPLICATE KEY UPDATE valor = VALUES(valor)', [k, String(v)]);
  }
}

/* Pausas da brapi (ex.: cota mensal esgotada) */
export async function salvarPausaBrapi(chave: string, ate: Date, motivo: string) {
  await pool.query(
    `INSERT INTO brapi_pausas (chave, ate, motivo) VALUES (?,?,?) ON DUPLICATE KEY UPDATE ate = VALUES(ate), motivo = VALUES(motivo)`,
    [chave, ate, motivo.slice(0, 500)],
  );
}

export async function listarPausasBrapi(): Promise<{ chave: string; ate: Date; motivo: string }[]> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT chave, ate, motivo FROM brapi_pausas WHERE ate > NOW()');
  return rows.map((r) => ({ chave: String(r.chave), ate: new Date(r.ate), motivo: String(r.motivo) }));
}

/* Base local do histórico: o que já existe, para buscar fora só o que falta */
/** Primeira e última data com fechamento gravado (o preço do dia, 'cotacao', não conta: pode ser do meio do pregão). */
export async function faixaHistorico(ticker: string): Promise<{ primeira: string | null; ultima: string | null }> {
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT DATE_FORMAT(MIN(data), '%Y-%m-%d') AS primeira, DATE_FORMAT(MAX(data), '%Y-%m-%d') AS ultima FROM cotacoes_historico WHERE ticker = ? AND fonte <> 'cotacao'",
    [ticker],
  );
  return { primeira: rows[0]?.primeira ?? null, ultima: rows[0]?.ultima ?? null };
}

export async function coberturaHistorico(ticker: string): Promise<string | null> {
  const [rows] = await pool.query<RowDataPacket[]>("SELECT DATE_FORMAT(desde, '%Y-%m-%d') AS desde FROM historico_cobertura WHERE ticker = ?", [ticker]);
  return rows[0]?.desde ?? null;
}

export async function salvarCoberturaHistorico(ticker: string, desde: string) {
  await pool.query(
    'INSERT INTO historico_cobertura (ticker, desde) VALUES (?,?) ON DUPLICATE KEY UPDATE desde = LEAST(desde, VALUES(desde))',
    [ticker, desde],
  );
}
