import type { RowDataPacket } from 'mysql2';
import { env } from '../config/env';
import { pool } from '../db/pool';
import { importarCotahist } from './cotahist.service';

/*
 * Download automático da série histórica oficial da B3 (COTAHIST), sem ninguém baixar arquivo à mão.
 *
 * Endereços (não é uma API documentada: é onde a página "Séries históricas" da B3 aponta os links):
 *   {B3_URL}/COTAHIST_A2024.ZIP     ano inteiro
 *   {B3_URL}/COTAHIST_M112026.ZIP   mês (MMAAAA)
 *   {B3_URL}/COTAHIST_D18122026.ZIP dia (DDMMAAAA), publicado à noite ou na manhã seguinte
 *
 * Plano: os últimos ~35 dias vêm em arquivos diários; os meses anteriores do ano corrente, no mensal; os anos fechados,
 * no anual. Assim o mensal e o anual só são pedidos quando já foram publicados com certeza. Cada arquivo importado fica
 * registrado em b3_arquivos e não é baixado de novo. Desde quando: o que a carteira, os cenários e os backtests já
 * pediram (com um ano de folga para o aquecimento das estratégias), ou B3_HISTORICO_DESDE.
 */

export const B3_URL_PADRAO = 'https://bvmf.bmfbovespa.com.br/InstDados/SerHist';
/** Dias corridos (até o último fechamento, arredondado para o começo do mês) que vêm em arquivos diários. */
export const JANELA_DIARIA = 35;
const CHAVE_DESDE = 'b3_historico_desde';

const p2 = (n: number) => String(n).padStart(2, '0');
const somaDias = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const diaDaSemana = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay();
const ehDiaUtil = (iso: string) => ![0, 6].includes(diaDaSemana(iso));
const ultimoDiaDoMes = (ano: number, mes: number) => new Date(Date.UTC(ano, mes, 0)).toISOString().slice(0, 10);

export const chaveDia = (iso: string) => `D${iso.slice(8, 10)}${iso.slice(5, 7)}${iso.slice(0, 4)}`;
export const chaveMes = (ano: number, mes: number) => `M${p2(mes)}${ano}`;
export const chaveAno = (ano: number) => `A${ano}`;
export const urlArquivo = (chave: string, base = env.b3.url) => `${base.replace(/\/+$/, '')}/COTAHIST_${chave}.ZIP`;

/** Dia (YYYY-MM-DD) de um arquivo diário. */
export function diaDaChave(chave: string): string | null {
  const m = /^D(\d{2})(\d{2})(\d{4})$/.exec(chave);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

/** Data e minutos do relógio de São Paulo. */
export function relogioSP(agora = new Date()): { hoje: string; minutos: number } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
      .formatToParts(agora).map((x) => [x.type, x.value]),
  );
  return { hoje: `${p.year}-${p.month}-${p.day}`, minutos: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}

/** Último pregão cujo arquivo diário pode já existir: hoje a partir das 20h (SP) em dia útil; senão o dia útil anterior. */
export function ultimoDiaPublicavel(agora = new Date()): string {
  const { hoje, minutos } = relogioSP(agora);
  if (ehDiaUtil(hoje) && minutos >= 20 * 60) return hoje;
  let d = somaDias(hoje, -1);
  while (!ehDiaUtil(d)) d = somaDias(d, -1);
  return d;
}

/**
 * Arquivos que faltam, na ordem em que devem ser baixados: primeiro os dias recentes (o que as estratégias usam hoje),
 * depois os meses do ano corrente e por fim os anos, do mais novo para o mais antigo.
 */
export function planejarArquivos(desde: string, ultimoDia: string, feitos: Set<string>): string[] {
  if (desde > ultimoDia) return [];
  // Janela diária: do 1º dia do mês de (último dia − 35) em diante, para não sobrar mês sem arquivo mensal nem diário
  const inicioJanela = `${somaDias(ultimoDia, -JANELA_DIARIA).slice(0, 7)}-01`;
  const anoIni = Number(desde.slice(0, 4));
  const coberto = (iso: string) => {
    const a = Number(iso.slice(0, 4));
    const m = Number(iso.slice(5, 7));
    return feitos.has(chaveAno(a)) || feitos.has(chaveMes(a, m)) || feitos.has(chaveDia(iso));
  };
  const dias: string[] = [];
  for (let d = ultimoDia; d >= inicioJanela && d >= desde; d = somaDias(d, -1)) {
    if (ehDiaUtil(d) && !coberto(d)) dias.push(chaveDia(d));
  }
  const meses: string[] = [];
  const anos: string[] = [];
  for (let a = Number(ultimoDia.slice(0, 4)); a >= anoIni; a--) {
    if (`${a}-12-31` < inicioJanela) {
      if (!feitos.has(chaveAno(a))) anos.push(chaveAno(a));
      continue;
    }
    for (let m = 12; m >= 1; m--) {
      const fim = ultimoDiaDoMes(a, m);
      if (fim >= inicioJanela || fim < desde) continue;
      if (!feitos.has(chaveAno(a)) && !feitos.has(chaveMes(a, m))) meses.push(chaveMes(a, m));
    }
  }
  return [...dias, ...meses, ...anos];
}

/* ---------- Estado ---------- */

export interface StatusB3 {
  ativo: boolean;
  url: string;
  desde: string | null;
  /** Último pregão com fechamento oficial da B3 gravado. */
  ultimoDia: string | null;
  ultimaVerificacao: string | null;
  executando: boolean;
  /** Arquivo sendo baixado ou importado agora. */
  atual: { chave: string; etapa: 'baixando' | 'importando'; desde: string } | null;
  /** Arquivos que ainda faltam (anos, meses e dias). */
  pendentes: string[];
  arquivosImportados: number;
  /** Algo errado que a pessoa precisa saber (endereço mudou, site fora, arquivo inválido). */
  erro: { mensagem: string; em: string } | null;
}

let executando: Promise<unknown> | null = null;
let atual: StatusB3['atual'] = null;
let ultimaVerificacao: Date | null = null;
let erro: { mensagem: string; em: string } | null = null;
/** Próxima tentativa de cada arquivo que falhou (não insiste a cada volta). */
const proximaTentativa = new Map<string, number>();
const ESPERA_DIA_MS = 30 * 60_000;
const ESPERA_ARQUIVO_MS = 6 * 3600_000;
const ESPERA_REDE_MS = 60 * 60_000;
let redeParadaAte = 0;

async function arquivosFeitos(): Promise<{ feitos: Set<string>; ultimoComDados: string | null }> {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT chave, pontos, ate FROM b3_arquivos');
  let ultimoComDados: string | null = null;
  for (const r of rows) {
    const ate = r.ate ? (r.ate instanceof Date ? r.ate.toISOString().slice(0, 10) : String(r.ate).slice(0, 10)) : null;
    if (Number(r.pontos) > 0 && ate && (!ultimoComDados || ate > ultimoComDados)) ultimoComDados = ate;
  }
  return { feitos: new Set(rows.map((r) => String(r.chave))), ultimoComDados };
}

async function registrar(chave: string, pontos: number, ate: string | null) {
  await pool.query(
    'INSERT INTO b3_arquivos (chave, pontos, ate) VALUES (?,?,?) ON DUPLICATE KEY UPDATE pontos = VALUES(pontos), ate = VALUES(ate), importado_em = CURRENT_TIMESTAMP',
    [chave, pontos, ate],
  );
}

/** Desde quando o histórico precisa existir: B3_HISTORICO_DESDE, ou o que a carteira e os cenários já pediram, com 1 ano de folga. */
export async function desdeNecessario(): Promise<string> {
  if (env.b3.desde) return env.b3.desde;
  const [[r]] = await pool.query<RowDataPacket[]>(
    `SELECT LEAST(
       COALESCE((SELECT MIN(data) FROM movimentacoes), '9999-12-31'),
       COALESCE((SELECT MIN(data_inicio) FROM carteiras_virtuais), '9999-12-31'),
       COALESCE((SELECT STR_TO_DATE(valor, '%Y-%m-%d') FROM configuracoes WHERE chave = ?), '9999-12-31')
     ) AS desde`,
    [CHAVE_DESDE],
  );
  const v = r?.desde instanceof Date ? r.desde.toISOString().slice(0, 10) : String(r?.desde ?? '').slice(0, 10);
  const { hoje } = relogioSP();
  const base = /^\d{4}-\d{2}-\d{2}$/.test(v) && v < '9999' ? v : hoje;
  return `${Number(base.slice(0, 4)) - 1}-01-01`; // aquecimento das estratégias (médias de até 12 meses)
}

/**
 * Um backtest, cenário ou busca pediu cotações desde `inicio`: se for antes do que já está planejado, guarda e busca os
 * anos que faltam em segundo plano.
 */
export async function pedirHistoricoB3Desde(inicio: string) {
  if (!env.b3.automatico || !/^\d{4}-\d{2}-\d{2}$/.test(inicio)) return;
  const [rows] = await pool.query<RowDataPacket[]>('SELECT valor FROM configuracoes WHERE chave = ?', [CHAVE_DESDE]);
  const atual = rows[0]?.valor as string | undefined;
  if (atual && atual <= inicio) return;
  await pool.query('INSERT INTO configuracoes (chave, valor) VALUES (?,?) ON DUPLICATE KEY UPDATE valor = VALUES(valor)', [CHAVE_DESDE, inicio]);
  void sincronizarB3().catch((e) => console.error('Histórico da B3:', (e as Error).message));
}

type Baixar = (url: string) => Promise<{ status: number; corpo: Buffer | null }>;

const baixarHttp: Baixar = async (url) => {
  const r = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; carteira-b3/1.0)', Accept: 'application/zip,*/*' },
    signal: AbortSignal.timeout(15 * 60_000),
    redirect: 'follow',
  });
  if (!r.ok) return { status: r.status, corpo: null };
  return { status: r.status, corpo: Buffer.from(await r.arrayBuffer()) };
};

function causa(e: unknown): string {
  const c = (e as { cause?: { code?: string; message?: string } }).cause;
  return c?.code ? `${c.code}${c.message ? ` (${c.message})` : ''}` : (e as Error).message;
}

export interface ResultadoSincronizacao { baixados: string[]; semPregao: string[]; pendentes: string[]; erro: string | null }

/**
 * Baixa e importa os arquivos que faltam. Uma execução por vez: chamadas durante uma execução esperam a mesma.
 * `baixar` e `agora` existem para os testes.
 */
export function sincronizarB3(opts: { baixar?: Baixar; agora?: Date; forcar?: boolean } = {}): Promise<ResultadoSincronizacao> {
  if (executando) return executando as Promise<ResultadoSincronizacao>;
  const p = rodar(opts).finally(() => {
    executando = null;
    atual = null;
  });
  executando = p;
  return p;
}

async function rodar({ baixar = baixarHttp, agora = new Date(), forcar = false }: { baixar?: Baixar; agora?: Date; forcar?: boolean }): Promise<ResultadoSincronizacao> {
  const res: ResultadoSincronizacao = { baixados: [], semPregao: [], pendentes: [], erro: null };
  if (!env.b3.automatico) return res;
  if (forcar) {
    proximaTentativa.clear();
    redeParadaAte = 0;
  }
  if (Date.now() < redeParadaAte) return res;
  ultimaVerificacao = agora;
  const desde = await desdeNecessario();
  const ultimoDia = ultimoDiaPublicavel(agora);
  let { feitos, ultimoComDados } = await arquivosFeitos();
  const plano = planejarArquivos(desde, ultimoDia, feitos);
  let falhaDeArquivo: string | null = null;
  let diasSemArquivo = 0;

  for (const chave of plano) {
    if ((proximaTentativa.get(chave) ?? 0) > Date.now()) {
      res.pendentes.push(chave);
      continue;
    }
    const dia = diaDaChave(chave);
    let r: Awaited<ReturnType<Baixar>>;
    atual = { chave, etapa: 'baixando', desde: new Date().toISOString() };
    try {
      r = await baixar(urlArquivo(chave));
    } catch (e) {
      // Sem conexão com a B3 (rede, certificado, tempo esgotado): para tudo e tenta de novo daqui a 1 h
      redeParadaAte = Date.now() + ESPERA_REDE_MS;
      res.erro = `Não consegui falar com o site da B3 (${causa(e)}).`;
      res.pendentes.push(...plano.slice(plano.indexOf(chave)));
      break;
    }
    const semArquivo = r.status === 404 || !r.corpo || !(r.corpo[0] === 0x50 && r.corpo[1] === 0x4b);
    if (!semArquivo && r.corpo) {
      try {
        atual = { chave, etapa: 'importando', desde: new Date().toISOString() };
        const imp = await importarCotahist(r.corpo, `COTAHIST_${chave}.ZIP`);
        await registrar(chave, imp.pontosNovos + imp.corrigidos + imp.jaExistiam, imp.ate);
        feitos.add(chave);
        if (imp.ate && (!ultimoComDados || imp.ate > ultimoComDados)) ultimoComDados = imp.ate;
        res.baixados.push(chave);
        console.log(`Histórico da B3: ${chave} importado (${imp.pontosNovos} fechamento(s) novo(s), ${imp.corrigidos} corrigido(s)).`);
        continue;
      } catch (e) {
        if (!dia) {
          falhaDeArquivo = `O arquivo ${chave} da B3 veio num formato que não reconheço (${(e as Error).message}).`;
          proximaTentativa.set(chave, Date.now() + ESPERA_ARQUIVO_MS);
          res.pendentes.push(chave);
          continue;
        }
        // arquivo diário sem cotações: trata como dia sem pregão
      }
    }
    if (dia) {
      // Dia sem arquivo: ainda não publicado, ou feriado. Só é dado como feriado quando um pregão DEPOIS dele já tem
      // arquivo (se o endereço mudasse, todos os dias falhariam e nenhum seria marcado).
      if (ultimoComDados && ultimoComDados > dia) {
        await registrar(chave, 0, null);
        feitos.add(chave);
        res.semPregao.push(chave);
      } else {
        diasSemArquivo++;
        proximaTentativa.set(chave, Date.now() + ESPERA_DIA_MS);
        res.pendentes.push(chave);
      }
      continue;
    }
    // Mês ou ano fechado sem arquivo: o endereço pode ter mudado
    falhaDeArquivo = `A B3 não entregou o arquivo ${chave} (${r.status === 404 ? 'não encontrado' : r.status === 200 ? 'veio uma página no lugar do .zip' : `HTTP ${r.status}`}). O endereço das séries históricas pode ter mudado.`;
    proximaTentativa.set(chave, Date.now() + ESPERA_ARQUIVO_MS);
    res.pendentes.push(chave);
  }

  // Nenhum arquivo diário há mais de 4 dias úteis: provavelmente o endereço mudou ou o site está fora
  if (!res.erro && !falhaDeArquivo && ultimoComDados) {
    let atraso = 0;
    for (let d = ultimoDia; d > ultimoComDados && atraso < 10; d = somaDias(d, -1)) if (ehDiaUtil(d)) atraso++;
    if (atraso > 4) falhaDeArquivo = `A B3 não publica arquivo diário desde ${ultimoComDados.split('-').reverse().join('/')}. O endereço das séries históricas pode ter mudado.`;
  } else if (!res.erro && !falhaDeArquivo && !ultimoComDados && diasSemArquivo > 4) {
    falhaDeArquivo = 'Nenhum arquivo diário da B3 foi encontrado nos últimos pregões. O endereço das séries históricas pode ter mudado.';
  }
  res.erro = res.erro ?? falhaDeArquivo;
  erro = res.erro ? { mensagem: res.erro, em: agora.toISOString() } : null;
  if (res.erro) console.error(`Histórico da B3: ${res.erro}`);
  return res;
}

export async function statusB3(agora = new Date()): Promise<StatusB3> {
  const ativo = env.b3.automatico;
  const { feitos, ultimoComDados } = await arquivosFeitos();
  const desde = ativo ? await desdeNecessario() : null;
  return {
    ativo,
    url: env.b3.url,
    desde,
    ultimoDia: ultimoComDados,
    ultimaVerificacao: ultimaVerificacao?.toISOString() ?? null,
    executando: executando !== null,
    atual,
    pendentes: desde ? planejarArquivos(desde, ultimoDiaPublicavel(agora), feitos) : [],
    arquivosImportados: [...feitos].length,
    erro,
  };
}

/** Confere a cada 30 min (o arquivo do dia sai à noite ou na manhã seguinte; o que já foi importado não é baixado de novo). */
export function agendarHistoricoB3() {
  if (!env.b3.automatico) return;
  const volta = () => void sincronizarB3().catch((e) => console.error('Histórico da B3:', (e as Error).message));
  setTimeout(volta, 60_000);
  setInterval(volta, 30 * 60_000).unref();
}

/** Só para os testes. */
export function _reiniciarEstadoB3() {
  executando = null;
  atual = null;
  ultimaVerificacao = null;
  erro = null;
  proximaTentativa.clear();
  redeParadaAte = 0;
}
