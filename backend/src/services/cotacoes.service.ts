import { env } from '../config/env';
import * as repo from './repositorio';
import { registrarSnapshotHoje } from './carteira.service';
import { salvarCdi } from './rendaFixa.service';

const URL_BRAPI = 'https://brapi.dev/api/quote';
const TIMEOUT_MS = 15_000;
// A brapi permite 1 requisição simultânea e ~20 por minuto no plano gratuito.
const CONCORRENCIA = 1;
const MAX_ESPERA_S = 65;
const MAX_TENTATIVAS_429 = 2;

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface ResultadoCotacoes {
  atualizadas: { ticker: string; preco: number }[];
  falhas: { ticker: string; erro: string }[];
  /** Preenchido quando a brapi recusou a chamada de forma geral (token, plano, limite) e o restante foi abortado. */
  interrompidoPor?: string;
}

/** Erro que vale para qualquer ticker: não adianta continuar. */
class ErroGeral extends Error {}

type Fetch = typeof fetch;
type Dormir = (ms: number) => Promise<unknown>;

interface ItemBrapi {
  symbol?: string;
  regularMarketPrice?: number | null;
}

function mensagemHttp(status: number): string {
  switch (status) {
    case 401: return 'Token da brapi ausente ou inválido (BRAPI_TOKEN).';
    case 402: return 'Limite mensal de requisições do plano da brapi excedido.';
    case 403: return 'O plano da brapi não inclui este recurso (tente BRAPI_LOTE=1 no plano gratuito).';
    case 429: return 'Muitas requisições à brapi (limite por minuto). Tente de novo em instantes.';
    default: return `brapi respondeu HTTP ${status}`;
  }
}

function segundos(h: string | null, padrao: number): number {
  const n = Number(h);
  return Math.min(MAX_ESPERA_S, Number.isFinite(n) && n > 0 ? n : padrao);
}

async function buscarLote(tickers: string[], fetchFn: Fetch, esperar: Dormir): Promise<Map<string, number>> {
  let resp = await chamar(tickers, fetchFn);
  for (let i = 0; resp.status === 429 && i < MAX_TENTATIVAS_429; i++) {
    await esperar(segundos(resp.headers.get('retry-after') ?? resp.headers.get('ratelimit-reset'), 61) * 1000);
    resp = await chamar(tickers, fetchFn);
  }
  // Perto do limite por minuto: espera a janela renovar antes da próxima chamada
  if (resp.ok && resp.headers.get('ratelimit-remaining') === '0') {
    await esperar(segundos(resp.headers.get('ratelimit-reset'), 61) * 1000);
  }
  return interpretar(resp);
}

function chamar(tickers: string[], fetchFn: Fetch): Promise<Response> {
  return chamarUrl(`${URL_BRAPI}/${tickers.map(encodeURIComponent).join(',')}`, fetchFn);
}

/*
 * Ritmo único para TODAS as consultas à brapi (cotações, histórico e CDI, de qualquer tela ou rotina): uma por vez e
 * no máximo `env.brapiPorMinuto` por minuto. Quem chega além disso espera a vez em vez de levar "limite por minuto".
 * Se mesmo assim a brapi recusar (429), ninguém consulta até a janela dela renovar.
 */
const JANELA_MS = 60_000;
const feitas: number[] = [];
let bloqueadaAte = 0;
let filaRitmo: Promise<unknown> = Promise.resolve();

function esperaParaConsultar(agora = Date.now()): number {
  while (feitas.length && feitas[0] <= agora - JANELA_MS) feitas.shift();
  const pelaJanela = feitas.length >= env.brapiPorMinuto ? feitas[0] + JANELA_MS - agora : 0;
  return Math.max(0, bloqueadaAte - agora, pelaJanela);
}

/** Situação do ritmo (para a tela de status e para decidir se vale esperar). */
export function ritmoBrapi() {
  const espera = esperaParaConsultar();
  return { porMinuto: env.brapiPorMinuto, noUltimoMinuto: feitas.length, livreEmMs: espera };
}

function naVez<T>(fn: () => Promise<T>): Promise<T> {
  const vez = filaRitmo.then(async () => {
    for (let e = esperaParaConsultar(); e > 0; e = esperaParaConsultar()) await dormir(e + 50);
    feitas.push(Date.now());
    return fn();
  });
  filaRitmo = vez.catch(() => undefined);
  return vez;
}

async function chamarUrl(url: string, fetchFn: Fetch): Promise<Response> {
  const pedir = () => fetchFn(url, {
    headers: { Authorization: `Bearer ${env.brapiToken}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (fetchFn !== fetch) return pedir(); // testes (fetch simulado) não passam pelo ritmo
  const resp = await naVez(pedir);
  if (resp.status === 429) bloqueadaAte = Date.now() + segundos(resp.headers.get('retry-after') ?? resp.headers.get('ratelimit-reset'), 61) * 1000;
  else if (resp.headers.get('ratelimit-remaining') === '0') bloqueadaAte = Date.now() + segundos(resp.headers.get('ratelimit-reset'), 61) * 1000;
  return resp;
}

async function interpretar(resp: Response): Promise<Map<string, number>> {
  if (!resp.ok) {
    if ([401, 402, 403, 429].includes(resp.status)) throw new ErroGeral(mensagemHttp(resp.status));
    // 404 etc.: se o lote tem 1 ticker a culpa é dele; senão o chamador reprocessa individualmente
    throw new Error(resp.status === 404 ? 'ticker não encontrado na brapi' : mensagemHttp(resp.status));
  }
  const json = (await resp.json()) as { results?: ItemBrapi[] };
  const mapa = new Map<string, number>();
  for (const r of json.results ?? []) {
    if (r.symbol && typeof r.regularMarketPrice === 'number' && r.regularMarketPrice > 0) {
      mapa.set(r.symbol.toUpperCase(), r.regularMarketPrice);
    }
  }
  return mapa;
}

/**
 * Atualiza cotações via brapi.dev. Uma requisição por ticker por padrão (compatível com o plano
 * gratuito); com BRAPI_LOTE > 1 agrupa tickers numa mesma chamada.
 * Falha de um ticker não derruba os outros; erro de token/plano/limite interrompe tudo.
 */
export async function atualizarCotacoesBrapi(tickers: string[], fetchFn: Fetch = fetch, esperar: Dormir = dormir): Promise<ResultadoCotacoes> {
  if (!env.brapiToken) {
    throw Object.assign(
      new Error('Defina BRAPI_TOKEN no .env (token gratuito em brapi.dev) para atualizar cotações automaticamente, ou informe os preços manualmente.'),
      { status: 400 },
    );
  }
  const unicos = [...new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean))];
  const lotes: string[][] = [];
  for (let i = 0; i < unicos.length; i += env.brapiLote) lotes.push(unicos.slice(i, i + env.brapiLote));

  const resultado: ResultadoCotacoes = { atualizadas: [], falhas: [] };
  let fila = [...lotes];

  async function processar(lote: string[]) {
    try {
      const precos = await buscarLote(lote, fetchFn, esperar);
      for (const t of lote) {
        const preco = precos.get(t);
        if (preco === undefined) {
          resultado.falhas.push({ ticker: t, erro: 'sem preço na resposta da brapi' });
          continue;
        }
        await repo.salvarCotacao(t, preco, 'brapi');
        resultado.atualizadas.push({ ticker: t, preco });
      }
    } catch (e) {
      if (e instanceof ErroGeral) throw e;
      const msg = e instanceof Error ? (e.name === 'TimeoutError' ? 'tempo esgotado' : e.message) : String(e);
      if (lote.length > 1) {
        for (const t of lote) await processar([t]); // isola o ticker problemático
      } else {
        resultado.falhas.push({ ticker: lote[0], erro: msg });
      }
    }
  }

  async function trabalhador() {
    while (fila.length && !resultado.interrompidoPor) {
      const lote = fila.shift()!;
      try {
        await processar(lote);
      } catch (e) {
        resultado.interrompidoPor = (e as Error).message;
        for (const t of [lote, ...fila].flat()) {
          if (!resultado.atualizadas.some((a) => a.ticker === t) && !resultado.falhas.some((f) => f.ticker === t)) {
            resultado.falhas.push({ ticker: t, erro: 'não consultado' });
          }
        }
        fila = [];
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCORRENCIA, lotes.length) }, trabalhador));
  if (resultado.atualizadas.length) await registrarSnapshotHoje();
  return resultado;
}

export async function statusCotacoes() {
  const todas = (await repo.listarCotacoesDetalhe()) as { fonte: string; atualizado_em: string }[];
  const brapi = todas.filter((c) => c.fonte === 'brapi').map((c) => c.atualizado_em).sort();
  return {
    tokenConfigurado: Boolean(env.brapiToken),
    tickersPorRequisicao: env.brapiLote,
    ultimaAtualizacaoBrapi: brapi.length ? brapi[brapi.length - 1] : null,
  };
}

/* ---------- Histórico de preços (evolução por período) ---------- */

const URL_HISTORICO = 'https://brapi.dev/api/v2/stocks/historical';

export interface ResultadoHistorico {
  atualizados: { ticker: string; pontos: number; desde: string | null }[];
  falhas: { ticker: string; erro: string }[];
  /** O plano da brapi não cobre a data de início pedida; foi buscado o máximo que ele permite (3 meses no gratuito). */
  limitadoPeloPlano: boolean;
  interrompidoPor?: string;
}

const dataSP = (unix: number) => new Date(unix * 1000).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

async function pedirHistorico(ticker: string, inicio: string | null, fim: string, fetchFn: Fetch, esperar: Dormir) {
  const q = inicio
    ? `startDate=${inicio}&endDate=${fim}`
    : 'range=3mo';
  const url = `${URL_HISTORICO}?symbols=${encodeURIComponent(ticker)}&interval=1d&sortOrder=asc&${q}`;
  let resp = await chamarUrl(url, fetchFn);
  for (let i = 0; resp.status === 429 && i < MAX_TENTATIVAS_429; i++) {
    await esperar(segundos(resp.headers.get('retry-after') ?? resp.headers.get('ratelimit-reset'), 61) * 1000);
    resp = await chamarUrl(url, fetchFn);
  }
  return resp;
}

/**
 * Busca fechamentos diários na brapi desde `inicio` e grava em cotacoes_historico.
 * No plano gratuito o histórico vai até 3 meses; se a data pedida for mais antiga e a brapi recusar,
 * repete com range=3mo e marca `limitadoPeloPlano`.
 */
export async function atualizarHistoricoBrapi(
  tickers: string[],
  inicio: string | null,
  hoje: string,
  fetchFn: Fetch = fetch,
  esperar: Dormir = dormir,
): Promise<ResultadoHistorico> {
  if (!env.brapiToken) {
    throw Object.assign(new Error('Defina BRAPI_TOKEN no .env para buscar o histórico de cotações.'), { status: 400 });
  }
  const r: ResultadoHistorico = { atualizados: [], falhas: [], limitadoPeloPlano: false };
  for (const t of [...new Set(tickers.map((x) => x.toUpperCase()))]) {
    try {
      let resp = await pedirHistorico(t, inicio, hoje, fetchFn, esperar);
      if ([400, 403, 422].includes(resp.status) && inicio) {
        resp = await pedirHistorico(t, null, hoje, fetchFn, esperar);
        if (resp.ok) r.limitadoPeloPlano = true;
      }
      if (!resp.ok) {
        if ([401, 402, 429].includes(resp.status)) throw new ErroGeral(mensagemHttp(resp.status));
        r.falhas.push({ ticker: t, erro: resp.status === 404 ? 'ticker não encontrado na brapi' : mensagemHttp(resp.status) });
        continue;
      }
      const json = (await resp.json()) as {
        results?: { data?: { historicalDataPrice?: { date?: number; close?: number | null }[] } }[];
      };
      const serie = json.results?.[0]?.data?.historicalDataPrice ?? [];
      const pontos = serie
        .filter((p) => typeof p.date === 'number' && typeof p.close === 'number' && p.close > 0)
        .map((p) => ({ data: dataSP(p.date!), preco: p.close! }));
      if (!pontos.length) {
        r.falhas.push({ ticker: t, erro: 'sem dados históricos na resposta' });
        continue;
      }
      await repo.salvarHistoricoCotacoes(t, pontos, 'brapi');
      r.atualizados.push({ ticker: t, pontos: pontos.length, desde: pontos.map((p) => p.data).sort()[0] });
    } catch (e) {
      if (e instanceof ErroGeral) {
        r.interrompidoPor = e.message;
        break;
      }
      r.falhas.push({ ticker: t, erro: e instanceof Error ? (e.name === 'TimeoutError' ? 'tempo esgotado' : e.message) : String(e) });
    }
  }
  return r;
}

/* ---------- CDI diário (renda fixa indexada) ---------- */

const URL_MACRO = 'https://brapi.dev/api/v2/macro';

/**
 * Baixa o CDI diário (série `cdi`, % ao dia útil) desde `inicio` e grava em cdi_diario.
 * O CDI do dia só é publicado depois; a última data devolvida é o limite do cálculo.
 */
export async function atualizarCdiBrapi(
  inicio: string,
  hoje: string,
  fetchFn: Fetch = fetch,
  esperar: Dormir = dormir,
): Promise<{ pontos: number; ate: string | null }> {
  if (!env.brapiToken) {
    throw Object.assign(new Error('Defina BRAPI_TOKEN no .env para buscar o CDI automaticamente.'), { status: 400 });
  }
  const url = `${URL_MACRO}?symbols=cdi&startDate=${inicio}&endDate=${hoje}&sortOrder=asc&limit=10000`;
  let resp = await chamarUrl(url, fetchFn);
  for (let i = 0; resp.status === 429 && i < MAX_TENTATIVAS_429; i++) {
    await esperar(segundos(resp.headers.get('retry-after') ?? resp.headers.get('ratelimit-reset'), 61) * 1000);
    resp = await chamarUrl(url, fetchFn);
  }
  if (!resp.ok) throw Object.assign(new Error(mensagemHttp(resp.status)), { status: resp.status >= 500 ? 502 : 400 });
  const json = (await resp.json()) as { results?: { observations?: { date?: string; value?: number | string | null }[] }[] };
  const obs = (json.results?.[0]?.observations ?? [])
    .map((o) => ({ data: String(o.date ?? '').slice(0, 10), valor: Number(o.value) }))
    .filter((o) => /^\d{4}-\d{2}-\d{2}$/.test(o.data) && Number.isFinite(o.valor) && o.valor > 0 && o.valor < 5); // % ao dia: sanidade
  if (!obs.length) throw Object.assign(new Error('A brapi não devolveu CDI para o período.'), { status: 502 });
  await salvarCdi(obs);
  return { pontos: obs.length, ate: obs.map((o) => o.data).sort().pop() ?? null };
}

const URL_BCB_CDI = 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados';
const brData = (iso: string) => iso.split('-').reverse().join('/');

/**
 * CDI diário direto do Banco Central (SGS série 12, % ao dia útil — mesma unidade da brapi). Gratuito, sem token e
 * sem limite de 3 meses; a API aceita até 10 anos por pedido, então períodos maiores são quebrados em partes.
 */
export async function atualizarCdiBcb(inicio: string, hoje: string, fetchFn: Fetch = fetch): Promise<{ pontos: number; ate: string | null; desde: string | null }> {
  const obs: { data: string; valor: number }[] = [];
  let de = inicio;
  while (de <= hoje) {
    const ateAno = Math.min(Number(de.slice(0, 4)) + 9, Number(hoje.slice(0, 4)));
    const ate = ateAno === Number(hoje.slice(0, 4)) ? hoje : `${ateAno}-12-31`;
    const url = `${URL_BCB_CDI}?formato=json&dataInicial=${brData(de)}&dataFinal=${brData(ate)}`;
    const resp = await fetchFn(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!resp.ok) throw Object.assign(new Error(`Banco Central respondeu HTTP ${resp.status}`), { status: 502 });
    const lista = (await resp.json()) as { data?: string; valor?: string | number }[];
    if (!Array.isArray(lista)) throw Object.assign(new Error('Resposta inesperada do Banco Central.'), { status: 502 });
    for (const o of lista) {
      const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(o.data ?? ''));
      const valor = Number(String(o.valor ?? '').replace(',', '.'));
      if (m && Number.isFinite(valor) && valor > 0 && valor < 5) obs.push({ data: `${m[3]}-${m[2]}-${m[1]}`, valor });
    }
    de = `${ateAno + 1}-01-01`;
  }
  if (!obs.length) throw Object.assign(new Error('O Banco Central não devolveu CDI para o período.'), { status: 502 });
  await salvarCdi(obs);
  const datas = obs.map((o) => o.data).sort();
  return { pontos: obs.length, desde: datas[0], ate: datas[datas.length - 1] };
}

/** CDI do Banco Central; se ele falhar, tenta a brapi (quando houver token). */
export async function atualizarCdi(inicio: string, hoje: string, fetchFn: Fetch = fetch): Promise<{ pontos: number; ate: string | null; fonte: string }> {
  try {
    const r = await atualizarCdiBcb(inicio, hoje, fetchFn);
    return { pontos: r.pontos, ate: r.ate, fonte: 'Banco Central' };
  } catch (e) {
    if (!env.brapiToken) throw e;
    const r = await atualizarCdiBrapi(inicio, hoje, fetchFn);
    return { ...r, fonte: 'brapi' };
  }
}

/* ---------- Atualização automática ---------- */

const PREGAO_INICIO_MIN = 10 * 60;
const PREGAO_FIM_MIN = 18 * 60 + 30;
/** Depois do fechamento a brapi leva até ~30 min para refletir o preço final. */
const FECHAMENTO_DISPONIVEL_MIN = 19 * 60;
const IDADE_MAX_PREGAO_S = 15 * 60;
const INTERVALO_MIN_TENTATIVAS_MS = 2 * 60_000;

/** Relógio de São Paulo (dia da semana e minutos desde a meia-noite). */
function relogioSP(agora: Date) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
      .formatToParts(agora).map((x) => [x.type, x.value]),
  );
  const dias = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return { dow: dias.indexOf(p.weekday), minutos: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}

/**
 * Idade máxima aceitável de uma cotação agora, em segundos.
 * Pregão (seg–sex 10h–18h30 SP): 15 min. Fora dele: até o último fechamento disponível (19h do último dia útil).
 */
export function idadeMaximaCotacao(agora = new Date()): number {
  const { dow, minutos } = relogioSP(agora);
  const diaUtil = dow >= 1 && dow <= 5;
  if (diaUtil && minutos >= PREGAO_INICIO_MIN && minutos <= PREGAO_FIM_MIN) return IDADE_MAX_PREGAO_S;
  // minutos desde o último "fechamento disponível"
  let desde = minutos - FECHAMENTO_DISPONIVEL_MIN;
  let d = dow;
  if (!diaUtil || desde < 0) {
    desde += 1440;
    d = (d + 6) % 7;
    while (d === 0 || d === 6) {
      desde += 1440;
      d = (d + 6) % 7;
    }
  }
  return Math.max(IDADE_MAX_PREGAO_S, desde * 60);
}

let emAndamento: Promise<ResultadoAutomatico> | null = null;
let ultimaTentativa = 0;

export interface ResultadoAutomatico {
  executou: boolean;
  motivo?: string;
  atualizadas: number;
  falhas: { ticker: string; erro: string }[];
}

/**
 * Atualiza só as cotações velhas das posições abertas (chamada pelo app ao abrir, a cada 15 min e ao voltar à aba).
 * Cotações informadas à mão nas últimas 24 h são respeitadas. Uma execução por vez; no mínimo 2 min entre tentativas.
 */
export async function atualizarCotacoesSeAntigas(tickers: string[], agora = new Date()): Promise<ResultadoAutomatico> {
  if (!env.brapiToken) return { executou: false, motivo: 'BRAPI_TOKEN não configurado', atualizadas: 0, falhas: [] };
  if (emAndamento) return emAndamento;
  if (Date.now() - ultimaTentativa < INTERVALO_MIN_TENTATIVAS_MS) return { executou: false, motivo: 'tentativa recente', atualizadas: 0, falhas: [] };
  emAndamento = (async () => {
    try {
      const idades = await repo.idadeCotacoes();
      const limite = idadeMaximaCotacao(agora);
      const velhas = [...new Set(tickers)].filter((t) => {
        const c = idades.get(t);
        if (!c) return true;
        if (c.fonte === 'manual' && c.idadeSegundos < 86_400) return false;
        return c.idadeSegundos > limite;
      });
      if (!velhas.length) return { executou: false, motivo: 'cotações em dia', atualizadas: 0, falhas: [] };
      ultimaTentativa = Date.now();
      const r = await atualizarCotacoesBrapi(velhas);
      return { executou: true, atualizadas: r.atualizadas.length, falhas: r.falhas, motivo: r.interrompidoPor };
    } catch (e) {
      return { executou: false, motivo: (e as Error).message, atualizadas: 0, falhas: [] };
    } finally {
      emAndamento = null;
    }
  })();
  return emAndamento;
}
