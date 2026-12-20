import { Readable } from 'node:stream';
import { createInflateRaw } from 'node:zlib';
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
  /** Dias que já estavam gravados (por outra fonte ou buscados antes do fechamento) e foram trocados pelo oficial. */
  corrigidos: number;
  jaExistiam: number;
  desde: string | null;
  ate: string | null;
}

interface Linha { ticker: string; data: string; preco: number }

/** Lê uma linha do COTAHIST; null se não for fechamento do mercado à vista. */
function lerLinha(l: string): Linha | null {
  if (l.length < 217 || !l.startsWith('01')) return null;
  if (l.slice(24, 27) !== '010') return null; // mercado à vista (fracionário é 020, opções 070/080...)
  const ticker = l.slice(12, 24).trim().toUpperCase();
  const d = l.slice(2, 10);
  const ult = Number(l.slice(108, 121)) / 100;
  const fator = Number(l.slice(210, 217)) || 1;
  if (!ticker || !/^\d{8}$/.test(d) || !(ult > 0)) return null;
  return { ticker, data: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`, preco: Math.round((ult / fator) * 10_000) / 10_000 };
}

/** Lê as linhas de fechamento do texto do COTAHIST. Exportada para os testes. */
export function lerCotahist(texto: string): Linha[] {
  const linhas: Linha[] = [];
  for (const l of texto.split(/\r?\n/)) {
    const x = lerLinha(l);
    if (x) linhas.push(x);
  }
  return linhas;
}

/**
 * Conteúdo do primeiro arquivo de dentro do .zip, descompactado aos pedaços. O arquivo anual tem ~90 MB compactado e
 * quase 1 GB de texto (todas as opções e mercados): não cabe numa string só, então é lido em fluxo, linha a linha.
 */
function fluxoDoZip(buf: Buffer): Readable {
  // Fim do diretório central (EOCD): assinatura 0x06054b50 nos últimos ~64 KB
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('O .zip está incompleto ou corrompido.');
  const total = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < total; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const metodo = buf.readUInt16LE(p + 10);
    const tamanho = buf.readUInt32LE(p + 20);
    const nomeLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const comentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const nome = buf.subarray(p + 46, p + 46 + nomeLen).toString('latin1');
    p += 46 + nomeLen + extraLen + comentLen;
    if (nome.endsWith('/')) continue;
    const ini = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const dados = buf.subarray(ini, ini + tamanho);
    if (metodo === 0) return Readable.from([dados]);
    if (metodo === 8) return Readable.from([dados]).pipe(createInflateRaw());
    throw new Error(`O .zip usa uma compactação que não conheço (método ${metodo}).`);
  }
  throw new Error('O .zip não tem o arquivo de cotações dentro.');
}

/** Linhas do arquivo (.zip ou .txt), uma a uma. */
async function* linhasDoArquivo(buf: Buffer, nome: string): AsyncGenerator<string> {
  const ehZip = /\.zip$/i.test(nome) || (buf[0] === 0x50 && buf[1] === 0x4b);
  const fonte: AsyncIterable<Buffer> | Iterable<Buffer> = ehZip ? fluxoDoZip(buf) : [buf];
  let resto = '';
  for await (const pedaco of fonte) {
    const partes = (resto + pedaco.toString('latin1')).split(/\r?\n/);
    resto = partes.pop() ?? '';
    yield* partes;
  }
  if (resto) yield resto;
}

/**
 * Grava os fechamentos no histórico local. O fechamento oficial da B3 substitui o que veio de outras fontes (inclusive
 * um preço buscado antes do fim do pregão); só um preço informado à mão é mantido.
 */
export async function importarCotahist(buf: Buffer, nome: string): Promise<ResultadoCotahist> {
  let pontosNovos = 0;
  let corrigidos = 0;
  let total = 0;
  const datas = new Set<string>();
  const ativos = new Set<string>();
  const LOTE = 1000;
  let parte: Linha[] = [];
  const gravar = async () => {
    if (!parte.length) return;
    const [r] = await pool.query(
      `INSERT INTO cotacoes_historico (ticker, data, preco, fonte) VALUES ${parte.map(() => "(?,?,?,'b3')").join(',')}
       ON DUPLICATE KEY UPDATE preco = IF(fonte = 'manual', preco, VALUES(preco)), fonte = IF(fonte = 'manual', fonte, 'b3')`,
      parte.flatMap((p) => [p.ticker, p.data, p.preco]),
    );
    // MySQL: affectedRows = inseridas + 2 × alteradas (linhas iguais contam 0)
    const { novas, alteradas } = contar(r as { affectedRows?: number; info?: string }, parte.length);
    pontosNovos += novas;
    corrigidos += alteradas;
    parte = [];
  };
  for await (const l of linhasDoArquivo(buf, nome)) {
    const x = lerLinha(l);
    if (!x) continue;
    total++;
    datas.add(x.data);
    ativos.add(x.ticker);
    parte.push(x);
    if (parte.length >= LOTE) await gravar();
  }
  await gravar();
  if (!total) {
    throw new Error('Não encontrei cotações nesse arquivo. Use o COTAHIST da B3 (Cotações históricas → arquivo anual, mensal ou diário).');
  }
  const ordem = [...datas].sort();
  return {
    arquivo: nome,
    dias: ordem.length,
    ativos: ativos.size,
    pontosNovos,
    corrigidos,
    jaExistiam: total - pontosNovos,
    desde: ordem[0] ?? null,
    ate: ordem[ordem.length - 1] ?? null,
  };
}

/** Separa inseridas de alteradas no resultado do INSERT ... ON DUPLICATE KEY UPDATE ("Records: N  Duplicates: D"). */
function contar(r: { affectedRows?: number; info?: string }, total: number) {
  const dup = Number(/Duplicates:\s*(\d+)/.exec(r.info ?? '')?.[1] ?? NaN);
  const novas = Number.isFinite(dup) ? total - dup : Math.min(total, r.affectedRows ?? 0);
  const alteradas = Math.max(0, Math.round(((r.affectedRows ?? 0) - novas) / 2));
  return { novas, alteradas };
}
