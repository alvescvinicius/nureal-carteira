import { describe, expect, it } from 'vitest';
import {
  calcularCotas, calcularMetricas, criarIndiceCdi, decomporResultado, diasUteis, OperacaoVirtual, ordenarOps, reproduzir, serieVirtual, TabelaPrecos,
} from '../src/domain/laboratorio';
import { definicao, ESTRATEGIAS, executarEstrategias } from '../src/domain/estrategias';
import { ObsCdi } from '../src/domain/cdi';
import { Fatia, reproduzirFatiado } from '../src/domain/fatias';

/**
 * Conferência independente do motor: mercado sintético (preços aleatórios com semente), todas as estratégias e
 * combinações, com e sem custos, carência e fatias. Cada resultado é refeito por uma conta própria (sem usar o Livro):
 * caixa nunca negativo, nunca vende o que não tem, preço da operação = fechamento do dia, taxa = custo configurado,
 * patrimônio diário igual ao da série, cota (TWR) igual à calculada, e o livro reproduz sem nenhuma operação recusada.
 */

function rng(semente: number) {
  let s = semente >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const INICIO_PRECOS = '2024-01-02';
const INICIO = '2025-03-03';
const FIM = '2026-06-30';
const TICKERS = ['BOVA11', 'WRLD11', 'PETR4', 'VALE3', 'LFTS11', 'FIXA11', 'IMAB11'];

function mercado(semente: number) {
  const r = rng(semente);
  const hist = new Map<string, { data: string; preco: number }[]>();
  const dias = diasUteis(INICIO_PRECOS, FIM);
  for (const t of TICKERS) {
    const vol = t === 'LFTS11' ? 0.0005 : t.endsWith('11') && t !== 'BOVA11' && t !== 'WRLD11' ? 0.004 : 0.022;
    const deriva = t === 'LFTS11' ? 0.00045 : (r() - 0.45) * 0.002;
    let p = 10 + r() * 90;
    const l: { data: string; preco: number }[] = [];
    for (const d of dias) {
      if (r() < 0.02) continue; // dia sem cotação (feriado, falta de dado)
      const choque = (r() + r() + r() - 1.5) * 2 * vol;
      p = Math.max(0.5, p * (1 + deriva + choque));
      l.push({ data: d, preco: Math.round(p * 100) / 100 });
    }
    hist.set(t, l);
  }
  const cdi: ObsCdi[] = dias.map((data) => ({ data, valor: 0.04 + r() * 0.01 }));
  return { precos: new TabelaPrecos(hist), cdi };
}

const ORDEM: Record<string, number> = { APORTE: 0, PROVENTO: 0, COMPRA: 1, VENDA: 1, RETIRADA: 2 };

/** Conta própria, sem o Livro: devolve o patrimônio de cada dia útil e os problemas encontrados. */
function conferir(ops: OperacaoVirtual[], cdi: ObsCdi[], pctCdi: number, precos: TabelaPrecos, fim: string, custoPct: number) {
  const problemas: string[] = [];
  const ord = [...ops].sort((a, b) => a.data.localeCompare(b.data) || ORDEM[a.tipo] - ORDEM[b.tipo] || (a.id ?? 1e15) - (b.id ?? 1e15));
  const pos = new Map<string, number>();
  let caixa = 0;
  let ultimo = '';
  const obs = [...cdi].sort((a, b) => a.data.localeCompare(b.data));
  let k = 0;
  const render = (ate: string) => {
    if (!ultimo) {
      ultimo = ate;
      while (k < obs.length && obs[k].data <= ate) k++;
      return;
    }
    while (k < obs.length && obs[k].data <= ate) {
      if (obs[k].data > ultimo && caixa > 0) caixa *= 1 + (obs[k].valor / 100) * (pctCdi / 100);
      k++;
    }
    if (ate > ultimo) ultimo = ate;
  };
  const serie: { data: string; valor: number; fluxo: number }[] = [];
  let i = 0;
  for (const d of diasUteis(ord[0].data, fim)) {
    let fluxo = 0;
    while (i < ord.length && ord[i].data <= d) {
      const o = ord[i++];
      render(o.data);
      const t = o.ticker ?? '';
      if (o.tipo === 'APORTE' || o.tipo === 'PROVENTO') {
        caixa += o.valor;
        fluxo += o.valor;
      } else if (o.tipo === 'RETIRADA') {
        if (o.valor > caixa + 0.01) problemas.push(`${o.data} retirada ${o.valor} > caixa ${caixa.toFixed(2)}`);
        caixa -= o.valor;
        fluxo -= o.valor;
      } else {
        if (o.origem === 'ESTRATEGIA') {
          const fech = precos.exato(t, o.data);
          if (fech === null || Math.abs(fech - (o.preco ?? -1)) > 1e-9) problemas.push(`${o.data} ${o.tipo} ${t}: preço ${o.preco} ≠ fechamento ${fech}`);
          if (Math.abs(o.valor - Math.round(o.quantidade * (o.preco ?? 0) * 100) / 100) > 0.011) problemas.push(`${o.data} ${t}: valor ${o.valor} ≠ qtd × preço`);
          if (Math.abs(o.taxas - Math.round(o.valor * custoPct) / 100) > 0.011) problemas.push(`${o.data} ${t}: taxa ${o.taxas} ≠ ${custoPct}% de ${o.valor}`);
          if (o.tipo === 'COMPRA' && Math.abs(o.quantidade - Math.round(o.quantidade)) > 1e-9) problemas.push(`${o.data} ${t}: compra fracionada ${o.quantidade}`);
        }
        if (!(o.quantidade > 0)) problemas.push(`${o.data} ${t}: quantidade ${o.quantidade}`);
        if (o.tipo === 'COMPRA') {
          caixa -= o.valor + o.taxas;
          if (caixa < -0.011) problemas.push(`${o.data} compra ${t} deixou o caixa em ${caixa.toFixed(2)}`);
          pos.set(t, (pos.get(t) ?? 0) + o.quantidade);
        } else {
          const tem = pos.get(t) ?? 0;
          if (o.quantidade > tem + 1e-6) problemas.push(`${o.data} venda de ${o.quantidade} ${t} com ${tem} em carteira`);
          pos.set(t, tem - o.quantidade);
          caixa += o.valor - o.taxas;
        }
      }
    }
    render(d);
    let valor = caixa;
    for (const [t, q] of pos) if (q > 1e-9) valor += q * (precos.em(t, d) ?? 0);
    serie.push({ data: d, valor, fluxo });
  }
  // cota (TWR) pela definição
  let cota = 100;
  let ant: number | null = null;
  const cotas: number[] = [];
  for (const p of serie) {
    if (ant !== null && ant > 1e-7) cota *= (p.valor - p.fluxo) / ant;
    ant = p.valor;
    cotas.push(cota);
  }
  return { problemas, serie, cotas, caixa, pos };
}

type Cfg = { tipo: string; parametros: Record<string, unknown> };
const sub = (l: string[]) => l;
const CONFIGS: Cfg[] = ESTRATEGIAS.map((e) => {
  const p = structuredClone(e.padrao) as Record<string, unknown>;
  if (Array.isArray(p.ativos)) p.ativos = sub(['BOVA11', 'PETR4', 'VALE3']);
  if (Array.isArray(p.alocacao)) p.alocacao = [{ ticker: 'BOVA11', percentual: 40 }, { ticker: 'WRLD11', percentual: 30 }];
  if (e.tipo === 'ESTACIONAR_CAIXA') Object.assign(p, { ativo: ['LFTS11'], aposta: ['FIXA11'] });
  if (e.tipo === 'MEDIA_MOVEL') p.janela = 50;
  if (e.tipo === 'MOMENTO_ABSOLUTO') p.janela = 63;
  if (e.tipo === 'ROTACAO_MOMENTO') p.janela = 63;
  if (e.tipo === 'COMPRA_EM_QUEDAS') p.aportePorCompra = 500;
  if (e.tipo === 'VENDA_ESCALONADA') Object.assign(p, { recompraQueda: 5, montarPosicao: 10 });
  if (e.tipo === 'IFR_CURTO') p.filtroMedia = 50;
  return { tipo: e.tipo, parametros: p };
});

function rodar(cfgs: Cfg[], semente: number, opcoes: { custo?: number; carencia?: number; fatias?: boolean; pctCdi?: number; vazios?: boolean } = {}) {
  const { precos, cdi: cdiObs } = mercado(semente);
  const pct = opcoes.pctCdi ?? 100;
  const cdi = criarIndiceCdi(cdiObs, pct);
  const custo = opcoes.custo ?? 0;
  const ops0: OperacaoVirtual[] = [
    { id: 1, data: INICIO, tipo: 'APORTE', ticker: null, quantidade: 0, preco: null, valor: 100000, taxas: 0, origem: 'MANUAL' },
    ...['BOVA11', 'PETR4', 'WRLD11'].map((t, k) => {
      const preco = precos.em(t, INICIO)!;
      const q = Math.floor(20000 / preco);
      const valor = Math.round(q * preco * 100) / 100;
      return { id: 2 + k, data: INICIO, tipo: 'COMPRA' as const, ticker: t, quantidade: q, preco, valor, taxas: Math.round(valor * custo) / 100, origem: 'MANUAL' as const };
    }),
    { id: 10, data: '2025-09-15', tipo: 'APORTE', ticker: null, quantidade: 0, preco: null, valor: 15000, taxas: 0, origem: 'MANUAL' },
    { id: 11, data: '2025-12-15', tipo: 'RETIRADA', ticker: null, quantidade: 0, preco: null, valor: 5000, taxas: 0, origem: 'MANUAL' },
  ];
  const fatias: Fatia[] = opcoes.fatias ? cfgs.slice(0, 2).map((_, k) => ({ id: k + 1, tipo: k ? 'VALOR' : 'PCT', valor: k ? 10000 : 25, desde: INICIO }) as Fatia) : [];
  const r = executarEstrategias({
    estrategias: cfgs.map((c, k) => ({ id: k + 1, definicao: definicao(c.tipo), parametros: c.parametros, memoria: null, desde: INICIO })),
    operacoes: ops0, cdi, cdiReferencia: criarIndiceCdi(cdiObs, 100), precos, inicio: INICIO, processadoAte: null, ate: FIM,
    custoOperacaoPct: custo, carenciaVendaDias: opcoes.carencia ?? 0, fatias,
  });
  const opsCom = [...r.operacoes, ...r.novas.map((o, k) => ({ ...o, id: 100 + k }))];
  return { r, opsCom, precos, cdiObs, cdi, pct, custo, fatias };
}

function verificar(x: ReturnType<typeof rodar>, nome: string) {
  const { opsCom, precos, cdiObs, cdi, pct, custo } = x;
  const erroLivro = reproduzir(opsCom, cdi).erro;
  expect(erroLivro, `${nome}: o livro recusou uma operação`).toBeNull();
  const c = conferir(opsCom, cdiObs, pct, precos, FIM, custo);
  expect(c.problemas, nome).toEqual([]);
  const sv = serieVirtual(opsCom, cdi, precos, FIM);
  expect(sv.length).toBe(c.serie.length);
  sv.forEach((p, k) => {
    expect(Math.abs(p.valor - c.serie[k].valor), `${nome} ${p.data}: patrimônio ${p.valor} ≠ ${c.serie[k].valor}`).toBeLessThan(0.02);
    expect(Math.abs(p.fluxo - c.serie[k].fluxo), `${nome} ${p.data}: fluxo`).toBeLessThan(0.005);
  });
  const cotas = calcularCotas(sv);
  const fim = cotas.at(-1)!.cota;
  expect(Math.abs(fim / c.cotas.at(-1)! - 1), `${nome}: cota final ${fim} ≠ ${c.cotas.at(-1)}`).toBeLessThan(1e-6);
  const m = calcularMetricas(cotas, criarIndiceCdi(cdiObs, 100))!;
  expect(m.rentabilidade).toBeCloseTo(fim / cotas[0].cota - 1, 10);
  expect(m.resultado).toBeCloseTo(m.patrimonioFinal - m.patrimonioInicial - m.fluxoLiquido, 1);
  // decomposição: capital + resultados dos ativos + rendimento do caixa = patrimônio final
  const dec = decomporResultado(opsCom, cdi, precos, FIM);
  expect(Math.abs(dec.patrimonioRecalculado - sv.at(-1)!.valor), `${nome}: decomposição`).toBeLessThan(0.05);
  // fatias: a soma das partes é o cenário inteiro
  if (x.fatias.length) {
    const f = reproduzirFatiado(opsCom, cdi, x.fatias, precos, FIM);
    const somaCaixa = [...f.partes.values()].reduce((s, l) => s + l.caixa, 0);
    expect(Math.abs(somaCaixa - f.global.caixa), `${nome}: caixa das partes`).toBeLessThan(0.05);
    for (const [t, p] of f.global.posicoes) {
      const soma = [...f.partes.values()].reduce((s, l) => s + l.quantidade(t), 0);
      expect(Math.abs(soma - p.quantidade), `${nome}: ${t} nas partes`).toBeLessThan(1e-6);
    }
  }
  return { operacoes: x.r.novas.length };
}

describe('conferência independente do motor', () => {
  for (const c of CONFIGS) {
    it(`${c.tipo}: sozinha, com custo e sem`, () => {
      let total = 0;
      for (const [semente, custo] of [[1, 0], [2, 0.05], [3, 0.3]] as const) total += verificar(rodar([c], semente, { custo }), `${c.tipo}/${semente}`).operacoes;
      expect(total, `${c.tipo} não operou nada`).toBeGreaterThan(0);
    });
  }

  it('todas as combinações de duas estratégias, com custo, carência e caixa a 90% do CDI', () => {
    let n = 0;
    for (let a = 0; a < CONFIGS.length; a++) {
      for (let b = a + 1; b < CONFIGS.length; b++) {
        verificar(rodar([CONFIGS[a], CONFIGS[b]], 10 + n, { custo: 0.05, carencia: n % 2 ? 30 : 0, pctCdi: 90 }), `${CONFIGS[a].tipo}+${CONFIGS[b].tipo}`);
        n++;
      }
    }
  });

  it('combinações com fatias do patrimônio', () => {
    for (let a = 0; a < CONFIGS.length; a++) {
      const b = (a + 5) % CONFIGS.length;
      verificar(rodar([CONFIGS[a], CONFIGS[b], CONFIGS[(a + 9) % CONFIGS.length]], 100 + a, { fatias: true, custo: 0.03 }), `fatias ${CONFIGS[a].tipo}+${CONFIGS[b].tipo}`);
    }
  });

  it('todas juntas', () => {
    for (const s of [7, 8, 9]) verificar(rodar(CONFIGS, s, { custo: 0.05, carencia: 30 }), `todas/${s}`);
  });

  it('rodar de uma vez ou em partes (acompanhamento diário) dá o mesmo resultado', () => {
    for (const cfgs of [[CONFIGS[5], CONFIGS[6]], [CONFIGS[12], CONFIGS[13]], CONFIGS]) {
      const x = rodar(cfgs, 42, { custo: 0.05 });
      const { precos, cdi: cdiObs } = mercado(42);
      const cdi = criarIndiceCdi(cdiObs, 100);
      const ops = ordenarOps(x.opsCom.filter((o) => o.origem !== 'ESTRATEGIA'));
      let memorias = new Map<number, unknown>();
      let processadoAte: string | null = null;
      const cortes = ['2025-06-30', '2025-11-14', '2026-02-27', FIM];
      let novas: OperacaoVirtual[] = [];
      for (const ate of cortes) {
        const r = executarEstrategias({
          estrategias: cfgs.map((c, k) => ({ id: k + 1, definicao: definicao(c.tipo), parametros: c.parametros, memoria: (memorias.get(k + 1) as never) ?? null, desde: INICIO })),
          operacoes: [...ops, ...novas.map((o, k) => ({ ...o, id: 1000 + k }))], cdi, cdiReferencia: cdi, precos, inicio: INICIO, processadoAte, ate, custoOperacaoPct: 0.05,
        });
        novas = [...novas, ...r.novas];
        memorias = r.memorias as Map<number, unknown>;
        processadoAte = r.processadoAte;
      }
      const chave = (o: OperacaoVirtual) => `${o.data} ${o.tipo} ${o.ticker} ${o.quantidade} ${o.valor}`;
      expect(novas.map(chave)).toEqual(x.r.novas.map(chave));
    }
  });
});
