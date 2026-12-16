import { createHash } from 'node:crypto';
import ExcelJS from 'exceljs';
import { categoriaDaMovimentacao, classificarAtivo, normalizarTicker, separarProduto } from '../domain/classificacao';
import { Categoria, EntradaSaida, TipoAtivo } from '../domain/types';
import { normalizar } from '../domain/util';

/**
 * Leitor das planilhas exportadas pela Área do Investidor da B3.
 *
 * Formatos suportados (detectados pelo cabeçalho):
 *  - "movimentacao": Extratos > Movimentação  (Entrada/Saída | Data | Movimentação | Produto | Instituição |
 *                     Quantidade | Preço unitário | Valor da Operação)  — inclui compras, vendas, proventos e eventos.
 *  - "negociacao":   Extratos > Negociação    (Data do Negócio | Tipo de Movimentação | Mercado | Prazo/Vencimento |
 *                     Instituição | Código de Negociação | Quantidade | Preço | Valor)  — só compras e vendas.
 * Aceita .xlsx e .csv (separador ; ou ,).
 */

export type FormatoB3 = 'movimentacao' | 'negociacao';

export interface LinhaImportada {
  hash: string;
  origem: FormatoB3;
  linhaArquivo: number;
  codigoOriginal: string | null;
  mercado: string | null;
  prazo: string | null;
  data: string;
  categoria: Categoria;
  descricaoOriginal: string;
  entradaSaida: EntradaSaida;
  ticker: string;
  nomeAtivo: string;
  tipoSugerido: TipoAtivo;
  instituicao: string;
  quantidade: number;
  preco: number | null;
  valor: number | null;
}

export interface ResultadoParse {
  formato: FormatoB3;
  linhas: LinhaImportada[];
  ignoradas: { linha: number; motivo: string }[];
  avisos: { linha: number; aviso: string }[];
  totalLinhas: number;
  periodo: { inicio: string; fim: string } | null;
}

type Celula = string | number | Date | null;

export function parseNumero(v: Celula): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return null;
  let s = String(v).replace(/R\$|\s/g, '').trim();
  if (!s || s === '-' || s === '--') return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); // formato brasileiro 1.234,56
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function dataValida(y: number, m: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null; // ex.: 31/02
  return dt.toISOString().slice(0, 10);
}

export function parseData(v: Celula): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10); // exceljs entrega datas em UTC
  if (typeof v === 'number') {
    // número serial do Excel
    const d = new Date(Math.round((v - 25569) * 86400 * 1000));
    return d.toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  let m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s);
  if (m) return dataValida(+m[3], +m[2], +m[1]);
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return dataValida(+m[1], +m[2], +m[3]);
  return null;
}

function valorCelula(c: ExcelJS.CellValue): Celula {
  if (c === null || c === undefined) return null;
  if (typeof c === 'string' || typeof c === 'number' || c instanceof Date) return c;
  if (typeof c === 'boolean') return String(c);
  if (typeof c === 'object') {
    if ('result' in c) return valorCelula(c.result as ExcelJS.CellValue);
    if ('richText' in c) return c.richText.map((r) => r.text).join('');
    if ('text' in c) return String(c.text);
  }
  return String(c);
}

function splitCsvLinha(linha: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let aspas = false;
  for (let i = 0; i < linha.length; i++) {
    const ch = linha[i];
    if (ch === '"') {
      if (aspas && linha[i + 1] === '"') {
        cur += '"';
        i++;
      } else aspas = !aspas;
    } else if (ch === sep && !aspas) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

export async function lerTabela(buffer: Buffer, nomeArquivo: string): Promise<Celula[][]> {
  if (/\.csv$/i.test(nomeArquivo)) {
    const texto = buffer.toString('utf8').replace(/^﻿/, '');
    const linhas = texto.split(/\r?\n/).filter((l) => l.trim() !== '');
    const sep = (linhas[0]?.split(';').length ?? 0) > (linhas[0]?.split(',').length ?? 0) ? ';' : ',';
    return linhas.map((l) => splitCsvLinha(l, sep));
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error('Planilha vazia.');
  const rows: Celula[][] = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const vals: Celula[] = [];
    for (let c = 1; c <= row.cellCount; c++) vals.push(valorCelula(row.getCell(c).value));
    rows.push(vals);
  });
  return rows;
}

const COLUNAS = {
  movimentacao: {
    entradaSaida: ['entrada/saida'],
    data: ['data'],
    movimentacao: ['movimentacao'],
    produto: ['produto'],
    instituicao: ['instituicao'],
    quantidade: ['quantidade'],
    preco: ['preco unitario', 'preco'],
    valor: ['valor da operacao', 'valor'],
  },
  negociacao: {
    data: ['data do negocio', 'data'],
    tipo: ['tipo de movimentacao'],
    mercado: ['mercado'],
    prazo: ['prazo/vencimento', 'prazo'],
    instituicao: ['instituicao'],
    codigo: ['codigo de negociacao'],
    quantidade: ['quantidade'],
    preco: ['preco'],
    valor: ['valor'],
  },
} as const;

function mapearColunas<K extends string>(cab: string[], def: Record<K, readonly string[]>): Record<K, number> {
  const out = {} as Record<K, number>;
  for (const k of Object.keys(def) as K[]) {
    out[k] = -1;
    for (const nome of def[k]) {
      const idx = cab.indexOf(nome);
      if (idx >= 0) {
        out[k] = idx;
        break;
      }
    }
  }
  return out;
}

export function detectarFormato(rows: Celula[][]): { formato: FormatoB3; linhaCabecalho: number } {
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const cab = rows[i].map((c) => normalizar(String(c ?? '')));
    if (cab.includes('movimentacao') && cab.includes('produto')) return { formato: 'movimentacao', linhaCabecalho: i };
    if (cab.includes('codigo de negociacao')) return { formato: 'negociacao', linhaCabecalho: i };
  }
  throw new Error(
    'Formato não reconhecido. Exporte pela Área do Investidor da B3: Extratos > Movimentação (recomendado) ou Negociação.',
  );
}

/** Texto para a chave canônica: sem acento, minúsculo, espaços colapsados. */
const canon = (v: string | null | undefined) => normalizar(String(v ?? ''));
/** Números com casas fixas na chave, para que 60.5 (xlsx) e "60,50" (csv) gerem o mesmo hash. */
const fix = (v: number | null, casas: number) => (v === null ? '' : v.toFixed(casas));

const DATA_MINIMA = '1990-01-01';

export async function parseArquivoB3(buffer: Buffer, nomeArquivo: string, hoje = new Date().toISOString().slice(0, 10)): Promise<ResultadoParse> {
  const rows = await lerTabela(buffer, nomeArquivo);
  const { formato, linhaCabecalho } = detectarFormato(rows);
  const cab = rows[linhaCabecalho].map((c) => normalizar(String(c ?? '')));
  const linhas: LinhaImportada[] = [];
  const ignoradas: ResultadoParse['ignoradas'] = [];
  const avisos: ResultadoParse['avisos'] = [];
  const ocorrencias = new Map<string, number>();
  const ignorar = (linha: number, motivo: string) => ignoradas.push({ linha, motivo });

  const corpo = rows.slice(linhaCabecalho + 1);
  corpo.forEach((r, idx) => {
    const nLinha = linhaCabecalho + idx + 2; // número da linha como aparece no Excel
    if (r.every((c) => c === null || String(c).trim() === '')) return;
    let base: Omit<LinhaImportada, 'hash'>;
    let chave: string[];

    if (formato === 'movimentacao') {
      const col = mapearColunas(cab, COLUNAS.movimentacao);
      const data = parseData(r[col.data]);
      const produto = String(r[col.produto] ?? '').trim();
      const descricao = String(r[col.movimentacao] ?? '').trim();
      if (!data || !produto || !descricao) return ignorar(nLinha, 'linha sem data, produto ou movimentação');
      if (data < DATA_MINIMA || data > hoje) return ignorar(nLinha, `data fora do intervalo válido (${data})`);
      const es = normalizar(String(r[col.entradaSaida] ?? ''));
      const entradaSaida: EntradaSaida = es.startsWith('credito') ? 'CREDITO' : es.startsWith('debito') ? 'DEBITO' : null;
      const categoria = categoriaDaMovimentacao(descricao, entradaSaida);
      const { ticker, nome } = separarProduto(produto);
      const quantidade = Math.abs(parseNumero(r[col.quantidade]) ?? 0);
      const preco = parseNumero(r[col.preco]);
      const valor = parseNumero(r[col.valor]);
      if ((categoria === 'COMPRA' || categoria === 'VENDA') && (quantidade <= 0 || (preco === null && valor === null))) {
        return ignorar(nLinha, `${categoria} sem quantidade ou preço`);
      }
      base = {
        origem: formato, linhaArquivo: nLinha, codigoOriginal: null, mercado: null, prazo: null,
        data, categoria, descricaoOriginal: descricao.slice(0, 120), entradaSaida, ticker, nomeAtivo: nome,
        tipoSugerido: classificarAtivo(ticker, nome || produto, categoria),
        instituicao: String(r[col.instituicao] ?? '').trim().slice(0, 160),
        quantidade, preco, valor,
      };
      chave = [formato, data, canon(descricao), canon(produto), canon(base.instituicao), entradaSaida ?? '',
        fix(quantidade, 8), fix(preco, 6), fix(valor, 2)];
    } else {
      const col = mapearColunas(cab, COLUNAS.negociacao);
      const data = parseData(r[col.data]);
      const tipoTxt = String(r[col.tipo] ?? '').trim();
      const tipo = normalizar(tipoTxt);
      const codigoOriginal = String(r[col.codigo] ?? '').trim().toUpperCase();
      const ticker = normalizarTicker(codigoOriginal);
      const quantidade = parseNumero(r[col.quantidade]);
      const preco = parseNumero(r[col.preco]);
      let valor = parseNumero(r[col.valor]);
      const mercado = col.mercado >= 0 ? String(r[col.mercado] ?? '').trim() || null : null;
      const prazoBruto = col.prazo >= 0 ? String(r[col.prazo] ?? '').trim() : '';
      const prazo = prazoBruto && prazoBruto !== '-' ? (parseData(prazoBruto) ?? prazoBruto).slice(0, 30) : null;

      if (!data) return ignorar(nLinha, 'data do negócio ausente ou inválida');
      if (data < DATA_MINIMA || data > hoje) return ignorar(nLinha, `data fora do intervalo válido (${data})`);
      if (!(tipo.startsWith('compra') || tipo.startsWith('venda'))) return ignorar(nLinha, `tipo de movimentação desconhecido ("${tipoTxt}")`);
      if (!ticker || ticker.length > 30) return ignorar(nLinha, 'código de negociação ausente ou inválido');
      if (quantidade === null || quantidade <= 0) return ignorar(nLinha, 'quantidade ausente ou não positiva');
      if (preco === null || preco <= 0) return ignorar(nLinha, 'preço ausente ou não positivo');

      const calculado = quantidade * preco;
      if (valor === null) valor = Math.round(calculado * 100) / 100;
      else if (Math.abs(valor - calculado) > Math.max(0.05, calculado * 0.005)) {
        avisos.push({ linha: nLinha, aviso: `valor ${valor} difere de quantidade × preço (${calculado.toFixed(2)}); mantido o valor da planilha` });
      }
      const categoria: Categoria = tipo.startsWith('compra') ? 'COMPRA' : 'VENDA';
      base = {
        origem: formato, linhaArquivo: nLinha, codigoOriginal, mercado: mercado?.slice(0, 60) ?? null, prazo,
        data, categoria, descricaoOriginal: tipoTxt.slice(0, 120),
        entradaSaida: categoria === 'COMPRA' ? 'CREDITO' : 'DEBITO',
        ticker, nomeAtivo: '', tipoSugerido: classificarAtivo(ticker, '', categoria),
        instituicao: String(r[col.instituicao] ?? '').trim().slice(0, 160),
        quantidade, preco, valor,
      };
      chave = [formato, data, categoria, canon(codigoOriginal), canon(mercado), canon(prazo), canon(base.instituicao),
        fix(quantidade, 8), fix(preco, 6), fix(valor, 2)];
    }

    // Renda fixa e Tesouro custodiados na B3 (CDB, LCI, LCA, Tesouro…) entram como qualquer ativo:
    // APLICAÇÃO = compra, RESGATE/VENCIMENTO = resgate. O preço unitário (PU) de cada resgate atualiza o valor do título.

    // Linhas idênticas no mesmo arquivo (ex.: duas compras iguais no dia) são operações distintas:
    // recebem um contador de ocorrência. Reimportar o mesmo período gera exatamente os mesmos hashes.
    const k = chave.join('|');
    const n = (ocorrencias.get(k) ?? 0) + 1;
    ocorrencias.set(k, n);
    linhas.push({ ...base, hash: createHash('sha1').update(`${k}#${n}`).digest('hex') });
  });

  const datas = linhas.map((l) => l.data).sort();
  return {
    formato,
    linhas,
    ignoradas,
    avisos,
    totalLinhas: corpo.filter((r) => !r.every((c) => c === null || String(c).trim() === '')).length,
    periodo: datas.length ? { inicio: datas[0], fim: datas[datas.length - 1] } : null,
  };
}
