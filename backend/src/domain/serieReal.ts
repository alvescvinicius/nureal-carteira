/**
 * Série diária da carteira REAL (operações da B3 + renda fixa lançada à mão) e a "fotografia" usada para
 * clonar a carteira real num cenário.
 */
import { calcularCarteira, valorDe } from './carteira';
import { ObsCdi } from './cdi';
import { criarIndiceCdi, diasUteis, OperacaoVirtual, PontoSerie, TabelaPrecos } from './laboratorio';
import { RegistroRF, saldoEm, TituloRF } from './rendaFixa';
import { Ativo, Movimentacao, TipoAtivo } from './types';
import { round2 } from './util';

const SEM_COTACAO: TipoAtivo[] = ['RENDA_FIXA', 'TESOURO'];
const JANELA_COTACAO_DIAS = 10;

export interface RendaFixaManual {
  titulos: TituloRF[];
  registros: RegistroRF[];
}

/** Fluxo de caixa externo que cada movimentação representa (compra = dinheiro entrando na carteira). Proventos = 0. */
export function fluxoDe(m: Movimentacao): number {
  const v = valorDe(m) ?? 0;
  switch (m.categoria) {
    case 'COMPRA':
      return v + (m.taxas || 0);
    case 'VENDA':
    case 'RESGATE':
      return -(v - (m.taxas || 0));
    // Proventos (dividendos, JCP, rendimentos) NÃO contam como ganho: a rentabilidade é só de preço. Como o dinheiro
    // do provento não está no valor das posições, tratá-lo como fluxo zero faz a cota ignorá-lo.
    case 'DIVIDENDO':
    case 'JCP':
    case 'RENDIMENTO':
      return 0;
    // Amortização devolve capital (a cota do fundo cai junto): é saída de dinheiro, não perda.
    case 'AMORTIZACAO':
      return -v;
    case 'LEILAO_FRACAO':
      return -v;
    default:
      return 0;
  }
}

/** Valor da renda fixa manual numa data (CDI: valor bruto; MANUAL: saldo projetado) e os fluxos por dia. */
export function prepararRendaFixa(rf: RendaFixaManual, cdi: ObsCdi[]) {
  const fluxos = new Map<string, number>();
  const add = (d: string, v: number) => fluxos.set(d, (fluxos.get(d) ?? 0) + v);
  const calculadores: ((d: string) => number)[] = [];
  let inicio: string | null = null;

  for (const t of rf.titulos) {
    const regs = rf.registros.filter((r) => r.tituloId === t.id).sort((a, b) => a.data.localeCompare(b.data));
    if (!regs.length) continue;
    if (!inicio || regs[0].data < inicio) inicio = regs[0].data;
    if (t.indexador === 'CDI') {
      const idx = criarIndiceCdi(cdi, t.percentualCdi ?? 100);
      for (const r of regs) add(r.data, r.saldo); // cada registro é uma aplicação
      calculadores.push((d) => regs.reduce((s, r) => (r.data <= d ? s + r.saldo * idx.fator(r.data, d) : s), 0));
    } else {
      add(regs[0].data, regs[0].saldo);
      for (const r of regs.slice(1)) if (r.aporte) add(r.data, r.aporte);
      calculadores.push((d) => saldoEm(regs, d) ?? 0);
    }
  }
  return { inicio, fluxos, valorEm: (d: string) => calculadores.reduce((s, f) => s + f(d), 0) };
}

/** Datas dos fluxos que caem em fim de semana passam para o dia útil seguinte. */
function fluxoPorDiaUtil(fluxos: Map<string, number>, dias: string[]): Map<string, number> {
  const out = new Map<string, number>();
  const datas = [...fluxos.keys()].sort();
  let j = 0;
  for (const d of dias) {
    let v = 0;
    while (j < datas.length && datas[j] <= d) v += fluxos.get(datas[j++])!;
    if (v) out.set(d, v);
  }
  return out;
}

export function serieReal(a: {
  movimentacoes: Movimentacao[];
  ativos: Map<string, Ativo>;
  precos: TabelaPrecos;
  cdi: ObsCdi[];
  rendaFixa: RendaFixaManual | null;
  fim: string;
}): PontoSerie[] {
  const movs = a.movimentacoes.filter((m) => m.categoria !== 'OUTRO' && !a.ativos.get(m.ticker)?.ignorado);
  const rf = a.rendaFixa ? prepararRendaFixa(a.rendaFixa, a.cdi) : null;
  const inicios = [movs.length ? movs.reduce((min, m) => (m.data < min ? m.data : min), movs[0].data) : null, rf?.inicio ?? null]
    .filter((x): x is string => !!x)
    .sort();
  if (!inicios.length) return [];
  const dias = diasUteis(inicios[0], a.fim);

  // Com as linhas "OUTRO": são elas que marcam conversões (24 JBSS3 -> 12 JBSS32). Sem elas o papel antigo nunca sairia.
  const carteira = calcularCarteira(a.movimentacoes, a.ativos, new Map());
  // Entradas: compras (e amortizações saindo) pelas movimentações. Saídas de vendas/resgates pelas vendas apuradas,
  // só na parte que estava em carteira: um resgate cuja aplicação não está nos extratos não é "dinheiro saindo"
  // de um valor que nunca foi contado (senão a rentabilidade dá um salto falso).
  const fluxosMov = new Map<string, number>();
  const somar = (d: string, v: number) => v && fluxosMov.set(d, (fluxosMov.get(d) ?? 0) + v);
  for (const m of movs) if (m.categoria === 'COMPRA' || m.categoria === 'AMORTIZACAO') somar(m.data, fluxoDe(m));
  for (const v of carteira.vendas) {
    const coberto = v.quantidade > 0 ? Math.max(0, v.quantidade - (v.semPosicao ?? 0)) / v.quantidade : 1;
    somar(v.data, -v.valorVenda * coberto);
  }
  if (rf) for (const [d, v] of rf.fluxos) fluxosMov.set(d, (fluxosMov.get(d) ?? 0) + v);
  const fluxos = fluxoPorDiaUtil(fluxosMov, dias);

  // Último preço de negociação por ativo (quando falta cotação histórica)
  const negocios = new Map<string, { data: string; preco: number }[]>();
  for (const m of movs) {
    if ((m.categoria === 'COMPRA' || m.categoria === 'VENDA' || m.categoria === 'RESGATE') && m.preco && m.preco > 0) {
      const l = negocios.get(m.ticker) ?? [];
      l.push({ data: m.data, preco: m.preco });
      negocios.set(m.ticker, l);
    }
  }
  const ativosSerie = Object.entries(carteira.historicoPorAtivo).map(([ticker, hist]) => ({
    ticker,
    tipo: a.ativos.get(ticker)?.tipo ?? ('OUTRO' as TipoAtivo),
    hist: [...hist].sort((x, y) => x.data.localeCompare(y.data)),
    neg: (negocios.get(ticker) ?? []).sort((x, y) => x.data.localeCompare(y.data)),
    iHist: -1,
    iNeg: -1,
  }));

  const out: PontoSerie[] = [];
  for (const d of dias) {
    let valor = 0;
    let custo = 0;
    for (const s of ativosSerie) {
      while (s.iHist + 1 < s.hist.length && s.hist[s.iHist + 1].data <= d) s.iHist++;
      while (s.iNeg + 1 < s.neg.length && s.neg[s.iNeg + 1].data <= d) s.iNeg++;
      if (s.iHist < 0) continue;
      const e = s.hist[s.iHist];
      if (e.quantidade <= 0) continue;
      custo += e.custo;
      if (SEM_COTACAO.includes(s.tipo)) {
        // renda fixa: último PU conhecido (aplicação/resgate) × quantidade; sem PU, o custo
        valor += s.iNeg >= 0 ? e.quantidade * s.neg[s.iNeg].preco : e.custo;
        continue;
      }
      const dataPreco = a.precos.dataEm(s.ticker, d);
      const recente = dataPreco && (Date.parse(d) - Date.parse(dataPreco)) / 86_400_000 <= JANELA_COTACAO_DIAS;
      const preco = (recente ? a.precos.em(s.ticker, d) : null) ?? (s.iNeg >= 0 ? s.neg[s.iNeg].preco : null) ?? e.custo / e.quantidade;
      valor += e.quantidade * preco;
    }
    if (rf) valor += rf.valorEm(d);
    out.push({ data: d, valor, fluxo: fluxos.get(d) ?? 0, custo });
  }
  return out;
}

/**
 * Fotografia da carteira real numa data, pronta para virar um cenário: aporte do valor total e compra de cada
 * posição de renda variável pelo preço de mercado da data. Renda fixa (B3 e manual) entra como caixa do cenário,
 * que rende o % do CDI configurado.
 */
export function planoClone(a: {
  movimentacoes: Movimentacao[];
  ativos: Map<string, Ativo>;
  precos: TabelaPrecos;
  cotacoesAtuais: Map<string, number>;
  cdi: ObsCdi[];
  rendaFixa: RendaFixaManual | null;
  data: string;
  hoje: string;
  caixaExtra: number;
}): { operacoes: OperacaoVirtual[]; avisos: string[]; rendaFixaComoCaixa: number } {
  const movs = a.movimentacoes.filter((m) => m.data <= a.data);
  const carteira = calcularCarteira(movs, a.ativos, new Map());
  const avisos: string[] = [];
  const compras: OperacaoVirtual[] = [];
  let rfCaixa = 0;

  for (const p of carteira.posicoes) {
    if (SEM_COTACAO.includes(p.tipo)) {
      rfCaixa += p.valorMercado;
      continue;
    }
    const dataPreco = a.precos.dataEm(p.ticker, a.data);
    const recente = dataPreco && (Date.parse(a.data) - Date.parse(dataPreco)) / 86_400_000 <= JANELA_COTACAO_DIAS;
    let preco = recente ? a.precos.em(p.ticker, a.data) : null;
    if (preco === null && a.data === a.hoje) preco = a.cotacoesAtuais.get(p.ticker) ?? null;
    if (preco === null) {
      preco = p.precoMedio;
      avisos.push(`${p.ticker}: sem cotação em ${a.data}; clonado pelo preço médio (${round2(preco)}). Busque o histórico de cotações para mais precisão.`);
    }
    compras.push({
      data: a.data, tipo: 'COMPRA', ticker: p.ticker, quantidade: p.quantidade, preco,
      valor: round2(p.quantidade * preco), taxas: 0, origem: 'CLONE', motivo: 'Clonado da carteira real',
      custo: round2(p.custo), // preço médio real da carteira
    });
  }
  if (a.rendaFixa) rfCaixa += prepararRendaFixa(a.rendaFixa, a.cdi).valorEm(a.data);
  rfCaixa = round2(rfCaixa);
  const total = round2(compras.reduce((s, c) => s + c.valor, 0) + rfCaixa + a.caixaExtra);
  if (total <= 0) throw Object.assign(new Error(`A carteira real não tem posições em ${a.data} para clonar.`), { status: 400 });
  const aporte: OperacaoVirtual = {
    data: a.data, tipo: 'APORTE', ticker: null, quantidade: 0, preco: null, valor: total, taxas: 0, origem: 'CLONE',
    motivo: rfCaixa > 0 ? `Valor da carteira real (renda fixa de ${rfCaixa.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} vira caixa)` : 'Valor da carteira real',
  };
  return { operacoes: [aporte, ...compras], avisos, rendaFixaComoCaixa: rfCaixa };
}
