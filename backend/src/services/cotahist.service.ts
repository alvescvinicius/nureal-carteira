import JSZip from 'jszip';
import { pool } from '../db/pool';

/*
 * Série histórica oficial da B3 (COTAHIST): arquivo .ZIP (ou o .TXT de dentro) baixado à mão em
 * b3.com.br → Market data → Histórico → Cotações históricas. Um arquivo por ano, mês ou dia.
 * Layout: registro tipo 01, posições fixas (SeriesHistoricas_Layout.pdf da B3).
 * Só o mercado à vista (TPMERC 010): ações, units, FIIs, ETFs e BDRs. Preços sem ajuste por proventos e desdobramentos.
 */
export interface ResultadoCotahist {
  arquivo: string;
  dias: number;
  ativos: number;
  pontosNovos: number;
  jaExistiam: number;
  desde: string | null;
  ate: string | null;
}

interface Linha { ticker: string; data: string; preco: number }

/** Lê as linhas de fechamento do texto do COTAHIST. Exportada para os testes. */
export function lerCotahist(texto: string): Linha[] {
  const linhas: Linha[] = [];
  for (const l of texto.split(/\r?\n/)) {
    if (l.length < 217 || !l.startsWith('01')) continue;
    if (l.slice(24, 27) !== '010') continue; // mercado à vista (fracionário é 020)
    const ticker = l.slice(12, 24).trim().toUpperCase();
    const d = l.slice(2, 10);
    const ult = Number(l.slice(108, 121)) / 100;
    const fator = Number(l.slice(210, 217)) || 1;
    if (!ticker || !/^\d{8}$/.test(d) || !(ult > 0)) continue;
    linhas.push({ ticker, data: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`, preco: Math.round((ult / fator) * 10_000) / 10_000 });
  }
  return linhas;
}

async function textoDoArquivo(buf: Buffer, nome: string): Promise<string> {
  if (/\.zip$/i.test(nome) || (buf[0] === 0x50 && buf[1] === 0x4b)) {
    const zip = await JSZip.loadAsync(buf);
    const dentro = Object.values(zip.files).find((f) => !f.dir && /\.txt$/i.test(f.name)) ?? Object.values(zip.files).find((f) => !f.dir);
    if (!dentro) throw new Error('O .zip não tem o arquivo de cotações dentro.');
    return Buffer.from(await dentro.async('uint8array')).toString('latin1');
  }
  return buf.toString('latin1');
}

/**
 * Grava os fechamentos no histórico local. Um dia já gravado (de qualquer fonte) não é sobrescrito: a base só ganha
 * o que faltava.
 */
export async function importarCotahist(buf: Buffer, nome: string): Promise<ResultadoCotahist> {
  const linhas = lerCotahist(await textoDoArquivo(buf, nome));
  if (!linhas.length) {
    throw new Error('Não encontrei cotações nesse arquivo. Use o COTAHIST da B3 (Cotações históricas → arquivo anual, mensal ou diário).');
  }
  let pontosNovos = 0;
  const LOTE = 1000;
  for (let i = 0; i < linhas.length; i += LOTE) {
    const parte = linhas.slice(i, i + LOTE);
    const [r] = await pool.query(
      `INSERT IGNORE INTO cotacoes_historico (ticker, data, preco, fonte) VALUES ${parte.map(() => "(?,?,?,'b3')").join(',')}`,
      parte.flatMap((p) => [p.ticker, p.data, p.preco]),
    );
    pontosNovos += (r as { affectedRows?: number }).affectedRows ?? 0;
  }
  const datas = [...new Set(linhas.map((l) => l.data))].sort();
  return {
    arquivo: nome,
    dias: datas.length,
    ativos: new Set(linhas.map((l) => l.ticker)).size,
    pontosNovos,
    jaExistiam: linhas.length - pontosNovos,
    desde: datas[0] ?? null,
    ate: datas[datas.length - 1] ?? null,
  };
}
