import { createHash } from 'node:crypto';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../db/pool';
import { FormatoB3, LinhaImportada, parseArquivoB3 } from '../importer/b3-parser';
import { casarLiquidacoes, FONTE_NOVA, JANELA_LIQUIDACAO_DIAS, Lado, Liquidacao, Negocio } from '../importer/casamento';

/**
 * Importação idempotente dos extratos da B3.
 *
 * Camadas de proteção contra duplicidade:
 *  1. Arquivo: SHA-256 do conteúdo. Reenviar o mesmo arquivo não grava nada (status ARQUIVO_JA_IMPORTADO).
 *  2. Linha: hash canônico de cada operação (data, tipo, código, mercado, prazo, corretora, qtd, preço, valor
 *     + nº da ocorrência no dia). Arquivos com períodos sobrepostos, ou o mesmo período exportado em .xlsx e .csv,
 *     só gravam as operações que ainda não existem. Índice UNIQUE no banco garante isso mesmo sob concorrência.
 *  3. Entre extratos: a Movimentação traz as compras/vendas já agregadas por ativo e pregão (data de liquidação),
 *     a Negociação traz cada negócio. Quando a Negociação cobre uma liquidação, a linha da Movimentação fica
 *     INATIVA (guardada, mas ignorada nos cálculos). Vale em qualquer ordem de importação, e excluir a importação
 *     de Negociação reativa as linhas da Movimentação.
 * Tudo roda numa transação: ou o arquivo entra inteiro, ou nada entra.
 */

export type StatusImportacao = 'IMPORTADO' | 'PREVIA' | 'ARQUIVO_JA_IMPORTADO' | 'SEM_NOVIDADES';

export interface OpcoesImportacao {
  /** false = só analisa e devolve o relatório (prévia), sem gravar */
  gravar: boolean;
  /** true = desliga o casamento entre extratos (mantém tudo ativo; cuidado: pode contar operações em dobro) */
  incluirOutroFormato?: boolean;
}

export interface RelatorioImportacao {
  status: StatusImportacao;
  importacaoId: number | null;
  arquivo: string;
  formato: FormatoB3 | null;
  periodo: { inicio: string; fim: string } | null;
  totalLinhas: number;
  novas: number;
  jaExistentes: number;
  /**
   * Negociação: linhas da Movimentação que esta importação passou a cobrir (ficam inativas).
   * Movimentação: compras/vendas já cobertas pela Negociação (gravadas inativas).
   */
  coberturaOutroExtrato: number;
  ignoradas: { linha: number; motivo: string }[];
  avisos: { linha: number; aviso: string }[];
  detalhesCobertura: { data: string; ticker: string; categoria: string; quantidade: number; valor: number | null }[];
  porCategoria: Record<string, number>;
  porTicker: Record<string, number>;
}

const LOTE = 500;

const somarDias = (data: string, dias: number) => {
  const d = new Date(`${data}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
};

const ehNegocio = (l: { categoria: string }) => l.categoria === 'COMPRA' || l.categoria === 'VENDA';

async function hashesExistentes(conn: PoolConnection, hashes: string[]): Promise<Set<string>> {
  const existentes = new Set<string>();
  for (let i = 0; i < hashes.length; i += LOTE) {
    const parte = hashes.slice(i, i + LOTE);
    if (!parte.length) continue;
    const [rows] = await conn.query<RowDataPacket[]>('SELECT hash FROM movimentacoes WHERE hash IN (?)', [parte]);
    rows.forEach((r) => existentes.add(r.hash));
  }
  return existentes;
}

interface PlanoCobertura {
  /** Movimentação sendo importada: linha nova -> importação de Negociação que a cobre (nasce inativa) */
  novasInativas: Map<LinhaImportada, number>;
  /** Negociação sendo importada: id de linha já gravada da Movimentação -> fonte (FONTE_NOVA = esta importação) */
  desativar: Map<number, number>;
}

async function planejarCobertura(conn: PoolConnection, formato: FormatoB3, novas: LinhaImportada[]): Promise<PlanoCobertura> {
  const plano: PlanoCobertura = { novasInativas: new Map(), desativar: new Map() };
  const trades = novas.filter(ehNegocio);
  if (!trades.length) return plano;
  const datas = trades.map((l) => l.data).sort();
  const [ini, fim] = [datas[0], datas[datas.length - 1]];

  if (formato === 'movimentacao') {
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT ticker, categoria, data, quantidade, valor, importacao_id FROM movimentacoes
       WHERE origem = 'negociacao' AND ativa = 1 AND categoria IN ('COMPRA','VENDA') AND data BETWEEN ? AND ?`,
      [somarDias(ini, -JANELA_LIQUIDACAO_DIAS), fim],
    );
    const negocios: Negocio[] = rows.map((r) => ({
      ticker: r.ticker, lado: r.categoria as Lado, data: r.data, quantidade: Number(r.quantidade), valor: Number(r.valor), fonte: r.importacao_id,
    }));
    const liq: Liquidacao[] = trades.map((l, i) => ({
      id: i, ticker: l.ticker, lado: l.categoria as Lado, data: l.data, quantidade: l.quantidade, valor: l.valor ?? (l.preco ?? 0) * l.quantidade,
    }));
    for (const [id, fonte] of casarLiquidacoes(liq, negocios)) plano.novasInativas.set(trades[id], fonte);
    return plano;
  }

  // Negociação: procura liquidações da Movimentação já gravadas que esta importação passa a cobrir
  const [liqRows] = await conn.query<RowDataPacket[]>(
    `SELECT id, ticker, categoria, data, quantidade, valor, preco FROM movimentacoes
     WHERE origem = 'movimentacao' AND ativa = 1 AND categoria IN ('COMPRA','VENDA') AND data BETWEEN ? AND ?`,
    [ini, somarDias(fim, JANELA_LIQUIDACAO_DIAS)],
  );
  if (!liqRows.length) return plano;
  const [negRows] = await conn.query<RowDataPacket[]>(
    `SELECT ticker, categoria, data, quantidade, valor, importacao_id FROM movimentacoes
     WHERE origem = 'negociacao' AND ativa = 1 AND categoria IN ('COMPRA','VENDA') AND data BETWEEN ? AND ?`,
    [somarDias(ini, -JANELA_LIQUIDACAO_DIAS), somarDias(fim, JANELA_LIQUIDACAO_DIAS)],
  );
  const negocios: Negocio[] = [
    ...negRows.map((r) => ({
      ticker: r.ticker, lado: r.categoria as Lado, data: r.data, quantidade: Number(r.quantidade), valor: Number(r.valor), fonte: r.importacao_id as number,
    })),
    ...trades.map((l) => ({
      ticker: l.ticker, lado: l.categoria as Lado, data: l.data, quantidade: l.quantidade, valor: l.valor ?? (l.preco ?? 0) * l.quantidade, fonte: FONTE_NOVA,
    })),
  ];
  const liq: Liquidacao[] = liqRows.map((r) => ({
    id: r.id, ticker: r.ticker, lado: r.categoria as Lado, data: r.data, quantidade: Number(r.quantidade), valor: Number(r.valor ?? r.preco * r.quantidade),
  }));
  for (const [id, fonte] of casarLiquidacoes(liq, negocios)) plano.desativar.set(id, fonte);
  return plano;
}

async function gravar(
  conn: PoolConnection, arquivo: string, arquivoHash: string, formato: FormatoB3, rel: RelatorioImportacao,
  novas: LinhaImportada[], plano: PlanoCobertura,
) {
  const [imp] = await conn.query<ResultSetHeader>(
    `INSERT INTO importacoes (arquivo, arquivo_hash, formato, linhas_total, linhas_importadas, linhas_duplicadas,
       linhas_ignoradas, linhas_outro_formato, periodo_inicio, periodo_fim)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [arquivo.slice(0, 255), arquivoHash, formato, rel.totalLinhas, novas.length, rel.jaExistentes, rel.ignoradas.length,
      rel.coberturaOutroExtrato, rel.periodo?.inicio ?? null, rel.periodo?.fim ?? null],
  );
  const id = imp.insertId;

  // Ativos: cria os novos; o tipo/nome já existente é preservado (o usuário pode ter corrigido)
  const ativos = new Map<string, LinhaImportada>();
  for (const l of novas) if (!ativos.has(l.ticker) || (!ativos.get(l.ticker)!.nomeAtivo && l.nomeAtivo)) ativos.set(l.ticker, l);
  for (const l of ativos.values()) {
    await conn.query(
      `INSERT INTO ativos (ticker, nome, tipo) VALUES (?,?,?)
       ON DUPLICATE KEY UPDATE nome = IF(nome = '', VALUES(nome), nome)`,
      [l.ticker, l.nomeAtivo.slice(0, 255), l.tipoSugerido],
    );
  }

  for (let i = 0; i < novas.length; i += LOTE) {
    const parte = novas.slice(i, i + LOTE);
    // INSERT simples (sem IGNORE): qualquer violação aborta a transação em vez de ser engolida
    await conn.query(
      `INSERT INTO movimentacoes
        (importacao_id, hash, origem, data, categoria, descricao_original, entrada_saida, ticker, codigo_original,
         instituicao, mercado, prazo, quantidade, preco, valor, linha_arquivo, ativa, supersedida_por)
       VALUES ?`,
      [parte.map((l) => {
        const fonte = plano.novasInativas.get(l);
        return [id, l.hash, l.origem, l.data, l.categoria, l.descricaoOriginal, l.entradaSaida, l.ticker, l.codigoOriginal,
          l.instituicao, l.mercado, l.prazo, l.quantidade, l.preco, l.valor, l.linhaArquivo, fonte === undefined ? 1 : 0, fonte ?? null];
      })],
    );
  }

  // Liquidações da Movimentação que esta Negociação passou a cobrir
  const porFonte = new Map<number, number[]>();
  for (const [movId, fonte] of plano.desativar) {
    const f = fonte === FONTE_NOVA ? id : fonte;
    if (!porFonte.has(f)) porFonte.set(f, []);
    porFonte.get(f)!.push(movId);
  }
  for (const [fonte, ids] of porFonte) {
    for (let i = 0; i < ids.length; i += LOTE) {
      await conn.query('UPDATE movimentacoes SET ativa = 0, supersedida_por = ? WHERE id IN (?)', [fonte, ids.slice(i, i + LOTE)]);
    }
  }
  return id;
}

export async function importarArquivo(buffer: Buffer, arquivo: string, opcoes: OpcoesImportacao, tentativa = 1): Promise<RelatorioImportacao> {
  const arquivoHash = createHash('sha256').update(buffer).digest('hex');
  const parse = await parseArquivoB3(buffer, arquivo);

  const rel: RelatorioImportacao = {
    status: 'PREVIA', importacaoId: null, arquivo, formato: parse.formato, periodo: parse.periodo,
    totalLinhas: parse.totalLinhas, novas: 0, jaExistentes: 0, coberturaOutroExtrato: 0,
    ignoradas: parse.ignoradas, avisos: parse.avisos, detalhesCobertura: [], porCategoria: {}, porTicker: {},
  };

  const conn = await pool.getConnection();
  let liberada = false;
  const liberar = () => {
    if (!liberada) {
      liberada = true;
      conn.release();
    }
  };
  try {
    const [jaImportado] = await conn.query<RowDataPacket[]>('SELECT id FROM importacoes WHERE arquivo_hash = ?', [arquivoHash]);
    if (jaImportado.length) {
      return { ...rel, status: 'ARQUIVO_JA_IMPORTADO', importacaoId: jaImportado[0].id, jaExistentes: parse.linhas.length };
    }

    if (opcoes.gravar) await conn.beginTransaction();
    const existentes = await hashesExistentes(conn, parse.linhas.map((l) => l.hash));
    const novas = parse.linhas.filter((l) => !existentes.has(l.hash));
    const plano = opcoes.incluirOutroFormato
      ? ({ novasInativas: new Map(), desativar: new Map() } as PlanoCobertura)
      : await planejarCobertura(conn, parse.formato, novas);

    rel.jaExistentes = parse.linhas.length - novas.length;
    rel.coberturaOutroExtrato = plano.novasInativas.size + plano.desativar.size;
    rel.novas = novas.length;
    rel.detalhesCobertura = [...plano.novasInativas.keys()].slice(0, 100).map((l) => ({
      data: l.data, ticker: l.ticker, categoria: l.categoria, quantidade: l.quantidade, valor: l.valor,
    }));
    for (const l of novas) {
      rel.porCategoria[l.categoria] = (rel.porCategoria[l.categoria] ?? 0) + 1;
      rel.porTicker[l.ticker] = (rel.porTicker[l.ticker] ?? 0) + 1;
    }

    if (!opcoes.gravar) return rel;
    if (!novas.length && !plano.desativar.size) {
      await conn.rollback();
      return { ...rel, status: 'SEM_NOVIDADES' };
    }
    rel.importacaoId = await gravar(conn, arquivo, arquivoHash, parse.formato, rel, novas, plano);
    await conn.commit();
    rel.status = 'IMPORTADO';
    return rel;
  } catch (e) {
    if (opcoes.gravar) await conn.rollback().catch(() => undefined);
    // Outra importação gravou as mesmas linhas/arquivo entre a checagem e o INSERT: refaz a análise
    if ((e as { code?: string }).code === 'ER_DUP_ENTRY' && tentativa < 3) {
      liberar();
      return importarArquivo(buffer, arquivo, opcoes, tentativa + 1);
    }
    throw e;
  } finally {
    liberar();
  }
}
