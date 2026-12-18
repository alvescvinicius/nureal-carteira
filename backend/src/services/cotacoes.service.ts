import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { env } from '../config/env';
import * as repo from './repositorio';
import { registrarSnapshotHoje } from './carteira.service';
import { salvarCdi } from './rendaFixa.service';
import { Fonte, fontesPara, temFonte, tokenDe } from './fontes.service';
import { cotacaoYahoo, ErroYahooGeral, historicoYahoo } from './yahoo';
import { cotacaoBolsai, ErroBolsaiGeral, historicoBolsai } from './bolsai';

/** Token da brapi da fonte em uso (cada fonte da tela pode ter o seu); sem fonte, o BRAPI_TOKEN do .env. */
const tokenCtx = new AsyncLocalStorage<string>();
const tokenBrapi = () => tokenCtx.getStore() ?? env.brapiToken;
const comToken = <T>(f: Fonte, fn: () => Promise<T>) => tokenCtx.run(tokenDe(f), fn);

const URL_BRAPI = 'https://brapi.dev/api/quote';
const TIMEOUT_MS = 15_000;
// A brapi permite 1 requisição simultânea e ~20 por minuto no plano gratuito.
const CONCORRENCIA = 1;
const MAX_ESPERA_S = 65;
const MAX_TENTATIVAS_429 = 2;

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface ResultadoCotacoes {
  atualizadas: { ticker: string; preco: number; fonte?: string }[];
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

/** Em produção o ritmo único já espera a janela da brapi após 429/limite; só os testes (fetch simulado) esperam aqui. */
const usaRitmo = (fetchFn: Fetch) => fetchFn === fetch;

async function buscarLote(tickers: string[], fetchFn: Fetch, esperar: Dormir): Promise<Map<string, number>> {
  let resp = await chamar(tickers, fetchFn);
  for (let i = 0; resp.status === 429 && i < MAX_TENTATIVAS_429; i++) {
    if (!usaRitmo(fetchFn)) await esperar(segundos(resp.headers.get('retry-after') ?? resp.headers.get('ratelimit-reset'), 61) * 1000);
    resp = await chamar(tickers, fetchFn);
  }
  return interpretar(resp);
}

function chamar(tickers: string[], fetchFn: Fetch): Promise<Response> {
  return chamarUrl(`${URL_BRAPI}/${tickers.map(encodeURIComponent).join(',')}`, fetchFn, 'alta');
}

/*
 * Ritmo único para TODAS as consultas à brapi (cotações, histórico e CDI, de qualquer tela ou rotina): uma por vez e
 * no máximo `env.brapiPorMinuto` por minuto. Quem chega além disso espera a vez em vez de levar "limite por minuto".
 * Recusa (429) numa cotação pausa tudo até a janela renovar. Recusa no histórico pausa SÓ o histórico, por 10 min:
 * a brapi tem recusado o histórico com folga no limite por minuto, e isso não pode atrasar os preços.
 * Cotações do dia têm prioridade: passam à frente das buscas de histórico dos backtests, que podem ser dezenas.
 */
const JANELA_MS = 60_000;
const PAUSA_HISTORICO_MS = 10 * 60_000;
const feitas: number[] = [];
type Prioridade = 'alta' | 'baixa';
/** alta = cotações, lista e CDI; baixa = histórico. */
const bloqueadaAte: Record<Prioridade, number> = { alta: 0, baixa: 0 };
/** Por que o histórico está em pausa (ex.: cota mensal esgotada), para mostrar na tela em vez de "tente em instantes". */
let motivoPausaHistorico: string | null = null;
/** Recusa longa (retry-after de horas ou dias): a cota do ciclo acabou e só volta na data indicada. */
const RECUSA_LONGA_S = 3600;
const MAX_PAUSA_MS = 35 * 86_400_000;

/** A pausa vale para o token que a recebeu: trocar o token (ex.: plano pago) libera o histórico na hora. */
const chavePausa = () => `historico:${createHash('sha256').update(tokenBrapi() ?? '').digest('hex').slice(0, 12)}`;

function pausarHistorico(ate: number, motivo: string | null, guardar: boolean) {
  bloqueadaAte.baixa = Math.max(bloqueadaAte.baixa, ate);
  motivoPausaHistorico = motivo;
  if (guardar && motivo) {
    Promise.resolve()
      .then(() => repo.salvarPausaBrapi(chavePausa(), new Date(ate), motivo))
      .catch((e) => console.error('Não consegui guardar a pausa da brapi:', (e as Error).message));
  }
}

/** Na subida da API: retoma a pausa do histórico guardada (a cota mensal não volta porque a API reiniciou), se o token for o mesmo. */
export async function carregarPausasBrapi() {
  try {
    for (const p of await repo.listarPausasBrapi()) {
      if (p.chave === chavePausa()) pausarHistorico(p.ate.getTime(), p.motivo, false);
    }
  } catch (e) {
    console.error('Não consegui carregar as pausas da brapi:', (e as Error).message);
  }
}

/** Mensagem para a tela quando o histórico está em pausa. */
function mensagemPausaHistorico(): string {
  return motivoPausaHistorico ?? mensagemHttp(429);
}
const filas: Record<Prioridade, (() => Promise<void>)[]> = { alta: [], baixa: [] };
let girando = false;

function esperaParaConsultar(prioridade: Prioridade = 'alta', agora = Date.now()): number {
  while (feitas.length && feitas[0] <= agora - JANELA_MS) feitas.shift();
  const pelaJanela = feitas.length >= env.brapiPorMinuto ? feitas[0] + JANELA_MS - agora : 0;
  return Math.max(0, bloqueadaAte[prioridade] - agora, pelaJanela);
}

/** Situação do ritmo (para a tela de status e para decidir se vale esperar). */
export function ritmoBrapi() {
  return {
    porMinuto: env.brapiPorMinuto,
    noUltimoMinuto: feitas.length,
    livreEmMs: esperaParaConsultar('alta'),
    historicoLivreEmMs: esperaParaConsultar('baixa'),
    historicoPausadoAte: bloqueadaAte.baixa > Date.now() + 15 * 60_000 ? new Date(bloqueadaAte.baixa).toISOString() : null,
    motivoPausaHistorico: bloqueadaAte.baixa > Date.now() ? motivoPausaHistorico : null,
    naFila: filas.alta.length + filas.baixa.length,
  };
}

/** Atende a fila uma consulta por vez; a cada vez escolhe de novo, para uma cotação que chegou passar à frente. */
async function girarFila() {
  if (girando) return;
  girando = true;
  try {
    while (filas.alta.length || filas.baixa.length) {
      const eAlta = filas.alta.length ? esperaParaConsultar('alta') : Infinity;
      const eBaixa = filas.baixa.length ? esperaParaConsultar('baixa') : Infinity;
      const e = Math.min(eAlta, eBaixa);
      if (e > 0) {
        await dormir(Math.min(e, 5_000) + 50); // acorda logo se chegar uma cotação enquanto o histórico está em pausa
        continue;
      }
      const proxima = (eAlta === 0 ? filas.alta : filas.baixa).shift()!;
      feitas.push(Date.now());
      await proxima();
    }
  } finally {
    girando = false;
  }
}

function naVez<T>(fn: () => Promise<T>, prioridade: Prioridade): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    filas[prioridade].push(() => fn().then(resolve, reject));
    void girarFila();
  });
}

async function chamarUrl(url: string, fetchFn: Fetch, prioridade: Prioridade = 'baixa'): Promise<Response> {
  const token = tokenBrapi();
  const pedir = () => fetchFn(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!usaRitmo(fetchFn)) return pedir(); // testes (fetch simulado) não passam pelo ritmo
  // Histórico em pausa: responde na hora em vez de segurar a tela por minutos na fila
  if (prioridade === 'baixa' && bloqueadaAte.baixa > Date.now()) {
    return new Response('{}', { status: 429, headers: { 'retry-after': String(Math.ceil((bloqueadaAte.baixa - Date.now()) / 1000)) } });
  }
  const inicio = Date.now();
  const resp = await naVez(pedir, prioridade);
  const ms = Date.now() - inicio;
  const rotulo = url.replace(/^https:\/\/brapi\.dev/, '').slice(0, 120);
  if (!resp.ok || ms > 5_000 || resp.headers.get('ratelimit-remaining') === '0') {
    const corpo = resp.ok ? '' : ` resposta: ${(await resp.clone().text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300)}`;
    console.log(`[brapi] ${resp.status} ${rotulo} em ${ms} ms (fila ${prioridade}; restantes no minuto: ${resp.headers.get('ratelimit-remaining') ?? '?'})${corpo}`);
  }
  const renova = Date.now() + segundos(resp.headers.get('retry-after') ?? resp.headers.get('ratelimit-reset'), 61) * 1000;
  if (resp.status === 429) {
    if (prioridade === 'baixa') {
      const retry = Number(resp.headers.get('retry-after'));
      const longa = Number.isFinite(retry) && retry > RECUSA_LONGA_S;
      let motivo: string | null = null;
      try {
        const j = (await resp.clone().json()) as { message?: string; error?: string; code?: string };
        motivo = j.message ?? j.error ?? null;
      } catch { /* corpo sem JSON */ }
      if (longa) {
        const ate = Date.now() + Math.min(retry * 1000, MAX_PAUSA_MS);
        const quando = new Date(ate).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
        pausarHistorico(ate, `Histórico de preços em pausa até ${quando}: ${motivo ?? 'a cota da brapi acabou.'} Os preços do dia seguem atualizando.`, true);
      } else {
        pausarHistorico(Date.now() + PAUSA_HISTORICO_MS, null, false);
      }
      console.log(`[brapi] histórico em pausa até ${new Date(bloqueadaAte.baixa).toISOString()}; cotações seguem normalmente`);
    } else {
      bloqueadaAte.alta = Math.max(bloqueadaAte.alta, renova);
      bloqueadaAte.baixa = Math.max(bloqueadaAte.baixa, renova);
    }
  } else if (resp.headers.get('ratelimit-remaining') === '0') {
    bloqueadaAte.alta = Math.max(bloqueadaAte.alta, renova);
    bloqueadaAte.baixa = Math.max(bloqueadaAte.baixa, renova);
  }
  return resp;
}

/*
 * Lista completa da B3 numa chamada só (`/api/quote/list`): traz o preço de todos os ativos de uma vez, então 30
 * ativos custam 1 consulta em vez de 30 (mais rápido e gasta bem menos da cota mensal, que no gratuito é pequena).
 * Ativo que não vier na lista é buscado um a um como antes. Se o plano não liberar a lista, volta ao modo antigo por 6 h.
 */
const URL_LISTA = 'https://brapi.dev/api/quote/list';
const LISTA_INDISPONIVEL_MS = 6 * 3600_000;
const MAX_PAGINAS_LISTA = 4;
let listaIndisponivelAte = 0;

interface ItemLista { stock?: string; close?: number | null }

/** Para de paginar assim que todos os `procurados` apareceram (a 1ª página já traz os ~2.000 mais negociados). */
async function buscarLista(fetchFn: Fetch, procurados: string[]): Promise<Map<string, number> | null> {
  if (!env.brapiLista || Date.now() < listaIndisponivelAte) return null;
  const mapa = new Map<string, number>();
  for (let pagina = 1; pagina <= MAX_PAGINAS_LISTA; pagina++) {
    const resp = await chamarUrl(`${URL_LISTA}?limit=2000&page=${pagina}`, fetchFn, 'alta');
    if (resp.status === 402 || resp.status === 401) throw new ErroGeral(mensagemHttp(resp.status));
    if (!resp.ok) {
      if (resp.status !== 429) listaIndisponivelAte = Date.now() + LISTA_INDISPONIVEL_MS;
      return mapa.size ? mapa : null;
    }
    const json = (await resp.json()) as { stocks?: ItemLista[]; hasNextPage?: boolean };
    for (const s of json.stocks ?? []) {
      if (s.stock && typeof s.close === 'number' && s.close > 0) mapa.set(s.stock.toUpperCase(), s.close);
    }
    if (!json.hasNextPage || procurados.every((t) => mapa.has(t))) break;
  }
  if (!mapa.size) listaIndisponivelAte = Date.now() + LISTA_INDISPONIVEL_MS;
  return mapa.size ? mapa : null;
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
  if (!tokenBrapi()) {
    throw Object.assign(
      new Error('Configure uma fonte de cotações (Configurações → Fontes de cotações) ou informe os preços manualmente.'),
      { status: 400 },
    );
  }
  let unicos = [...new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean))];
  const resultado: ResultadoCotacoes = { atualizadas: [], falhas: [] };

  // Vale a lista inteira quando há mais de um ativo (1 consulta cobre todos); com 1 ativo a busca direta é igual.
  if (unicos.length > 1) {
    try {
      const lista = await buscarLista(fetchFn, unicos);
      if (lista) {
        for (const t of unicos) {
          const preco = lista.get(t);
          if (preco === undefined) continue;
          await repo.salvarCotacao(t, preco, 'brapi', { definitivo: fechamentoPublicado() });
          resultado.atualizadas.push({ ticker: t, preco });
        }
        unicos = unicos.filter((t) => !lista.has(t));
      }
    } catch (e) {
      registrarErro((e as Error).message);
      resultado.interrompidoPor = (e as Error).message;
      for (const t of unicos) resultado.falhas.push({ ticker: t, erro: 'não consultado' });
      return resultado;
    }
  }

  const lotes: string[][] = [];
  for (let i = 0; i < unicos.length; i += env.brapiLote) lotes.push(unicos.slice(i, i + env.brapiLote));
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
        await repo.salvarCotacao(t, preco, 'brapi', { definitivo: fechamentoPublicado() });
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
  registrarErro(resultado.interrompidoPor ?? null);
  return resultado;
}

/** Último erro geral da brapi (token, cota mensal, limite): aparece no rodapé em vez de as cotações pararem em silêncio. */
let ultimoErro: { mensagem: string; em: string } | null = null;
function registrarErro(mensagem: string | null) {
  ultimoErro = mensagem ? { mensagem, em: new Date().toISOString() } : null;
}

export async function statusCotacoes() {
  const todas = (await repo.listarCotacoesDetalhe()) as { fonte: string; atualizado_em: string }[];
  const brapi = todas.filter((c) => c.fonte === 'brapi' || c.fonte === 'yahoo').map((c) => c.atualizado_em).sort();
  return {
    tokenConfigurado: temFonte('cotacao'),
    fontes: fontesPara('cotacao').map((f) => f.nome),
    tickersPorRequisicao: env.brapiLote,
    ultimaAtualizacaoBrapi: brapi.length ? brapi[brapi.length - 1] : null,
    ultimoErro,
    ritmo: ritmoBrapi(),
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
  // Em produção não insiste: um 429 do histórico já põe o histórico em pausa (10 min) e a busca é refeita depois
  for (let i = 0; resp.status === 429 && !usaRitmo(fetchFn) && i < MAX_TENTATIVAS_429; i++) {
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
  inicioPedido: string | null | ((ticker: string) => string | null),
  hoje: string,
  fetchFn: Fetch = fetch,
  esperar: Dormir = dormir,
): Promise<ResultadoHistorico> {
  if (!tokenBrapi()) {
    throw Object.assign(new Error('Configure uma fonte de histórico (Configurações → Fontes de cotações).'), { status: 400 });
  }
  const r: ResultadoHistorico = { atualizados: [], falhas: [], limitadoPeloPlano: false };
  for (const t of [...new Set(tickers.map((x) => x.toUpperCase()))]) {
    const inicio = typeof inicioPedido === 'function' ? inicioPedido(t) : inicioPedido;
    try {
      const h = await historicoBrapiTicker(t, inicio, hoje, fetchFn, esperar);
      if (h.limitado) r.limitadoPeloPlano = true;
      if (!h.pontos.length) {
        r.falhas.push({ ticker: t, erro: 'sem dados históricos na resposta' });
        continue;
      }
      await repo.salvarHistoricoCotacoes(t, h.pontos, 'brapi');
      r.atualizados.push({ ticker: t, pontos: h.pontos.length, desde: h.pontos.map((p) => p.data).sort()[0] });
    } catch (e) {
      if (e instanceof ErroGeral) {
        r.interrompidoPor = e.message;
        break;
      }
      r.falhas.push({ ticker: t, erro: msgErro(e) });
    }
  }
  return r;
}

const msgErro = (e: unknown) => (e instanceof Error ? (e.name === 'TimeoutError' ? 'tempo esgotado' : e.message) : String(e));

/** Fechamentos de um ativo na brapi. `limitado`: o plano cortou o começo (veio só o que ele permite). */
async function historicoBrapiTicker(t: string, inicio: string | null, hoje: string, fetchFn: Fetch = fetch, esperar: Dormir = dormir) {
  let limitado = false;
  let resp = await pedirHistorico(t, inicio, hoje, fetchFn, esperar);
  if ([400, 403, 422].includes(resp.status) && inicio) {
    resp = await pedirHistorico(t, null, hoje, fetchFn, esperar);
    if (resp.ok) limitado = true;
  }
  if (!resp.ok) {
    if (resp.status === 429) throw new ErroGeral(mensagemPausaHistorico());
    if ([401, 402].includes(resp.status)) throw new ErroGeral(mensagemHttp(resp.status));
    throw new Error(resp.status === 404 ? 'ticker não encontrado na brapi' : mensagemHttp(resp.status));
  }
  const json = (await resp.json()) as {
    results?: { data?: { historicalDataPrice?: { date?: number; close?: number | null }[] } }[];
  };
  const serie = json.results?.[0]?.data?.historicalDataPrice ?? [];
  const pontos = serie
    .filter((p) => typeof p.date === 'number' && typeof p.close === 'number' && p.close > 0)
    .map((p) => ({ data: dataSP(p.date!), preco: p.close! }));
  return { pontos, limitado };
}

/* ---------- Várias fontes, na ordem configurada, e base local primeiro ---------- */

/**
 * Preço do dia pelas fontes ativas, na ordem da tela: o que a primeira não trouxer (falha, limite, ativo
 * desconhecido) é pedido à próxima.
 */
export async function atualizarCotacoes(tickers: string[], fetchFn: Fetch = fetch): Promise<ResultadoCotacoes> {
  const fontes = fontesPara('cotacao');
  if (!fontes.length) {
    throw Object.assign(new Error('Nenhuma fonte de cotações ativa. Configure em Configurações → Fontes de cotações, ou informe os preços manualmente.'), { status: 400 });
  }
  let pendentes = [...new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean))];
  const res: ResultadoCotacoes = { atualizadas: [], falhas: [] };
  const erroPorAtivo = new Map<string, string>();
  const gerais: string[] = [];
  for (const f of fontes) {
    if (!pendentes.length) break;
    try {
      const r = f.tipo === 'brapi' ? await comToken(f, () => atualizarCotacoesBrapi(pendentes, fetchFn)) : await cotacoesUmaAUma(f, pendentes, fetchFn);
      res.atualizadas.push(...r.atualizadas.map((a) => ({ ...a, fonte: f.nome })));
      for (const x of r.falhas) if (x.erro !== 'não consultado') erroPorAtivo.set(x.ticker, `${f.nome}: ${x.erro}`);
      if (r.interrompidoPor) gerais.push(`${f.nome}: ${r.interrompidoPor}`);
      const feitos = new Set(r.atualizadas.map((a) => a.ticker));
      pendentes = pendentes.filter((t) => !feitos.has(t));
    } catch (e) {
      gerais.push(`${f.nome}: ${msgErro(e)}`);
    }
  }
  res.falhas = pendentes.map((t) => ({ ticker: t, erro: erroPorAtivo.get(t) ?? 'sem preço em nenhuma fonte' }));
  if (!res.atualizadas.length && gerais.length) res.interrompidoPor = gerais.join(' · ');
  if (res.atualizadas.length) await registrarSnapshotHoje();
  registrarErro(res.interrompidoPor ?? null);
  return res;
}

/** Fontes sem consulta em lote (Yahoo, bolsai): um ativo por vez. */
async function cotacoesUmaAUma(f: Fonte, tickers: string[], fetchFn: Fetch): Promise<ResultadoCotacoes> {
  const r: ResultadoCotacoes = { atualizadas: [], falhas: [] };
  for (const t of tickers) {
    try {
      const c = await cotacaoDe(f, t, fetchFn);
      if (c === null) {
        r.falhas.push({ ticker: t, erro: `sem preço em ${f.nome}` });
        continue;
      }
      await repo.salvarCotacao(t, c.preco, f.tipo, { data: c.data, definitivo: fechamentoPublicado() });
      r.atualizadas.push({ ticker: t, preco: c.preco });
    } catch (e) {
      if (erroGeral(e)) {
        r.interrompidoPor = (e as Error).message;
        break;
      }
      r.falhas.push({ ticker: t, erro: msgErro(e) });
    }
  }
  return r;
}

const erroGeral = (e: unknown) => e instanceof ErroGeral || e instanceof ErroYahooGeral || e instanceof ErroBolsaiGeral;

async function cotacaoDe(f: Fonte, t: string, fetchFn: Fetch): Promise<{ preco: number; data?: string } | null> {
  if (f.tipo === 'bolsai') return cotacaoBolsai(t, tokenDe(f), fetchFn);
  const preco = f.tipo === 'yahoo' ? await cotacaoYahoo(t, fetchFn) : await comToken(f, async () => (await buscarLote([t], fetchFn, dormir)).get(t) ?? null);
  return preco === null ? null : { preco };
}

/** Depois das 19h de um dia útil o preço buscado já é o fechamento do dia: entra no histórico como definitivo. */
function fechamentoPublicado(agora = new Date()): boolean {
  const { dow, minutos } = relogioSP(agora);
  return dow >= 1 && dow <= 5 && minutos >= FECHAMENTO_DISPONIVEL_MIN;
}

async function historicoDe(f: Fonte, t: string, de: string | null, ate: string, fetchFn: Fetch): Promise<{ pontos: { data: string; preco: number }[]; limitado: boolean }> {
  if (f.tipo === 'brapi') return comToken(f, () => historicoBrapiTicker(t, de, ate, fetchFn));
  if (f.tipo === 'bolsai') return { pontos: await historicoBolsai(t, de, ate, tokenDe(f), fetchFn), limitado: false };
  return { pontos: await historicoYahoo(t, de, ate, fetchFn), limitado: false };
}

const dia = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** Último pregão com fechamento já publicado (19h em São Paulo), sem contar feriados. */
function ultimoFechamento(hoje: string, agora = new Date()): string {
  const { dow, minutos } = relogioSP(agora);
  if (dow >= 1 && dow <= 5 && minutos >= FECHAMENTO_DISPONIVEL_MIN) return hoje;
  let d = dia(hoje, -1);
  while ([0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay())) d = dia(d, -1);
  return d;
}
/** Fim da série que não veio porque o dia ainda não tem fechamento (feriado etc.): não insiste a cada tela. */
const tentativaFim = new Map<string, number>();
const REPETIR_FIM_MS = 2 * 3600_000;
/** Dias corridos revistos no fim da série a cada busca de dias novos. */
const REVISAR_DIAS = 5;

/** Lacunas de um ativo entre `inicio` e o último fechamento: o que o banco não tem. Dias já gravados nunca são pedidos de novo. */
export async function lacunasHistorico(t: string, inicio: string | null, hoje: string, agora = new Date()): Promise<{ de: string | null; ate: string; comeco: boolean }[]> {
  const { primeira, ultima } = await repo.faixaHistorico(t);
  if (!primeira || !ultima) return [{ de: inicio, ate: hoje, comeco: true }];
  const lacunas: { de: string | null; ate: string; comeco: boolean }[] = [];
  // Começo: só se ninguém respondeu ainda desde `inicio` (ativo listado depois não é pedido de novo)
  if (inicio && inicio < primeira) {
    const cobertura = await repo.coberturaHistorico(t);
    if (!cobertura || cobertura > inicio) lacunas.push({ de: inicio, ate: dia(primeira, -1), comeco: true });
  }
  if (ultima < ultimoFechamento(hoje, agora) && Date.now() - (tentativaFim.get(t) ?? 0) > REPETIR_FIM_MS) {
    // Repete os últimos pregões gravados: um fechamento buscado antes do fim do pregão é trocado pelo oficial
    lacunas.push({ de: dia(ultima, -REVISAR_DIAS), ate: hoje, comeco: false });
  }
  return lacunas;
}

/**
 * Histórico com base local primeiro: para cada ativo, pede às fontes (na ordem configurada) só as lacunas que o banco
 * não tem. Uma fonte que falha ou corta o período (plano) passa a vez para a próxima. Ativo já completo não consulta nada.
 */
export async function atualizarHistorico(tickers: string[], inicio: string | null, hoje: string, fetchFn: Fetch = fetch): Promise<ResultadoHistorico> {
  const fontes = fontesPara('historico');
  if (!fontes.length) {
    throw Object.assign(new Error('Nenhuma fonte de histórico ativa. Configure em Configurações → Fontes de cotações.'), { status: 400 });
  }
  const r: ResultadoHistorico = { atualizados: [], falhas: [], limitadoPeloPlano: false };
  const foraDoAr = new Map<number, string>(); // fonte que recusou de vez nesta rodada: nem tenta nos próximos ativos
  for (const t of [...new Set(tickers.map((x) => x.toUpperCase()).filter(Boolean))]) {
    let pontosAtivo = 0;
    let desde: string | null = null;
    const erros: string[] = [];
    for (const lac of await lacunasHistorico(t, inicio, hoje)) {
      let ate = lac.ate;
      let completa = false;
      let cortada = false;
      for (const f of fontes) {
        if (foraDoAr.has(f.id)) continue;
        try {
          const h = await historicoDe(f, t, lac.de, ate, fetchFn);
          const pontos = h.pontos.filter((p) => (!lac.de || p.data >= lac.de) && p.data <= ate);
          if (pontos.length) {
            await repo.salvarHistoricoCotacoes(t, pontos, f.tipo);
            pontosAtivo += pontos.length;
            const primeiro = pontos.map((p) => p.data).sort()[0];
            if (!desde || primeiro < desde) desde = primeiro;
          }
          if (!h.limitado) {
            completa = true;
            break;
          }
          cortada = true;
          if (pontos.length) ate = dia(pontos.map((p) => p.data).sort()[0], -1); // a próxima fonte cobre só o que faltou
        } catch (e) {
          if (erroGeral(e)) foraDoAr.set(f.id, `${f.nome}: ${e.message}`);
          else erros.push(`${f.nome}: ${msgErro(e)}`);
        }
      }
      if (cortada && !completa) r.limitadoPeloPlano = true; // nenhuma fonte cobriu o começo pedido
      if (completa && lac.comeco && lac.de) await repo.salvarCoberturaHistorico(t, lac.de);
      if (!lac.comeco) tentativaFim.set(t, Date.now());
    }
    if (pontosAtivo || !erros.length) r.atualizados.push({ ticker: t, pontos: pontosAtivo, desde });
    else r.falhas.push({ ticker: t, erro: erros.join(' · ') });
  }
  if (foraDoAr.size && foraDoAr.size === fontes.length) r.interrompidoPor = [...foraDoAr.values()].join(' · ');
  return r;
}

/** Testa uma fonte com um ativo conhecido: preço do dia e 5 pregões de histórico. Não grava nada. */
export async function testarFonte(f: Fonte, ticker = 'PETR4', fetchFn: Fetch = fetch) {
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
  const inicio = Date.now();
  const resultado: { cotacao: { ok: boolean; preco?: number; erro?: string }; historico: { ok: boolean; pontos?: number; erro?: string }; ms: number } = {
    cotacao: { ok: false }, historico: { ok: false }, ms: 0,
  };
  try {
    const c = await cotacaoDe(f, ticker, fetchFn);
    resultado.cotacao = c ? { ok: true, preco: c.preco } : { ok: false, erro: 'sem preço na resposta' };
  } catch (e) {
    resultado.cotacao = { ok: false, erro: msgErro(e) };
  }
  try {
    const de = dia(hoje, -10);
    const { pontos } = await historicoDe(f, ticker, de, hoje, fetchFn);
    resultado.historico = pontos.length ? { ok: true, pontos: pontos.length } : { ok: false, erro: 'sem dados históricos' };
  } catch (e) {
    resultado.historico = { ok: false, erro: msgErro(e) };
  }
  resultado.ms = Date.now() - inicio;
  return resultado;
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
  if (!tokenBrapi()) {
    throw Object.assign(new Error('Defina BRAPI_TOKEN no .env para buscar o CDI automaticamente.'), { status: 400 });
  }
  const url = `${URL_MACRO}?symbols=cdi&startDate=${inicio}&endDate=${hoje}&sortOrder=asc&limit=10000`;
  // Fila do histórico (baixa): uma recusa da brapi aqui não segura a busca dos preços do dia
  let resp = await chamarUrl(url, fetchFn, 'baixa');
  for (let i = 0; resp.status === 429 && !usaRitmo(fetchFn) && i < MAX_TENTATIVAS_429; i++) {
    await esperar(segundos(resp.headers.get('retry-after') ?? resp.headers.get('ratelimit-reset'), 61) * 1000);
    resp = await chamarUrl(url, fetchFn, 'baixa');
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
    // 404 "Value(s) not found": ainda não há CDI publicado no trecho pedido (ex.: só o dia de hoje). Não é falha.
    if (resp.status === 404) {
      de = `${ateAno + 1}-01-01`;
      continue;
    }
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
  if (!obs.length) return { pontos: 0, desde: null, ate: null }; // nada novo publicado ainda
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
    const brapi = fontesPara('historico').find((f) => f.tipo === 'brapi') ?? fontesPara('cotacao').find((f) => f.tipo === 'brapi');
    if (!brapi && !env.brapiToken) throw e;
    const r = brapi ? await comToken(brapi, () => atualizarCdiBrapi(inicio, hoje, fetchFn)) : await atualizarCdiBrapi(inicio, hoje, fetchFn);
    return { ...r, fonte: 'brapi' };
  }
}

/* ---------- Atualização automática ---------- */

const PREGAO_INICIO_MIN = 10 * 60;
const PREGAO_FIM_MIN = 18 * 60 + 30;
/** Depois do fechamento a brapi leva até ~30 min para refletir o preço final. */
const FECHAMENTO_DISPONIVEL_MIN = 19 * 60;
/** No pregão, cotação com menos que isso não é buscada de novo (recarregar a página não dispara busca). */
const idadeMaxPregaoS = () => (env.cotacoesIntervaloMin ?? 30) * 60;
const INTERVALO_MIN_TENTATIVAS_MS = 5 * 60_000;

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
 * Pregão (seg–sex 10h–18h30 SP): `COTACOES_INTERVALO_MIN` (30 min por padrão). Fora dele: até o último fechamento disponível (19h do último dia útil).
 */
export function idadeMaximaCotacao(agora = new Date()): number {
  const { dow, minutos } = relogioSP(agora);
  const diaUtil = dow >= 1 && dow <= 5;
  if (diaUtil && minutos >= PREGAO_INICIO_MIN && minutos <= PREGAO_FIM_MIN) return idadeMaxPregaoS();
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
  return Math.max(idadeMaxPregaoS(), desde * 60);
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
 * Atualiza só as cotações velhas das posições abertas (chamada pelo servidor a cada poucos minutos e pelo app a cada hora).
 * Cotações informadas à mão nas últimas 24 h são respeitadas. Uma execução por vez; no mínimo 5 min entre tentativas.
 */
export async function atualizarCotacoesSeAntigas(tickers: string[], agora = new Date()): Promise<ResultadoAutomatico> {
  if (!temFonte('cotacao')) return { executou: false, motivo: 'nenhuma fonte de cotações ativa', atualizadas: 0, falhas: [] };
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
      const r = await atualizarCotacoes(velhas);
      return { executou: true, atualizadas: r.atualizadas.length, falhas: r.falhas, motivo: r.interrompidoPor };
    } catch (e) {
      return { executou: false, motivo: (e as Error).message, atualizadas: 0, falhas: [] };
    } finally {
      emAndamento = null;
    }
  })();
  return emAndamento;
}
