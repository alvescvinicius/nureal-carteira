import {
  Ativo, Categoria, Movimentacao, Posicao, PontoHistoricoAtivo, Provento,
  ResultadoCarteira, ResumoMensal, TipoAtivo, VendaRealizada,
} from './types';
import { aliquotaDoAtivo } from './imposto';
import { mesDe, mesesEntre, normalizar, round2, roundQ } from './util';

/**
 * Motor de cálculo da carteira (puro, sem acesso a banco).
 *
 * Regras principais (padrão da Receita Federal para pessoa física):
 *  - Preço médio ponderado: compras somam custo (incluindo taxas); vendas baixam custo pelo preço médio.
 *  - Day trade: no mesmo dia, mesmo ativo e mesma corretora (IN RFB 1.585/2015, art. 65, § 1º), a quantidade
 *    comprada e vendida (o mínimo das duas) é apurada como day trade, pelos preços médios do dia; o restante segue
 *    como operação comum. A norma casa o 1º negócio de compra com o 1º de venda, mas os extratos não trazem o horário:
 *    a média só difere quando as quantidades são diferentes e houve mais de um preço no dia.
 *  - Desdobro/grupamento alteram a quantidade sem alterar o custo total.
 *  - Bonificação soma quantidade e soma ao custo o valor atribuído (quando informado).
 *  - Amortização/restituição de capital reduz o custo.
 */

const TIPOS_RENDA_VARIAVEL: TipoAtivo[] = ['ACAO', 'FII', 'ETF', 'BDR'];
const TIPOS_SEM_COTACAO: TipoAtivo[] = ['RENDA_FIXA', 'TESOURO'];
const EPS = 1e-7;

interface Estado {
  qtd: number;
  custo: number;
  lucroRealizado: number;
  proventos: number;
  custoFracaoPendente: number;
  teveMovimento: boolean;
  /** Último preço unitário negociado (renda fixa: PU da última aplicação/resgate). */
  ultimoPreco: number | null;
}

const ORDEM_NO_DIA: Record<Categoria, number> = {
  DESDOBRO: 0, GRUPAMENTO: 0, BONIFICACAO: 1, FRACAO: 2, LEILAO_FRACAO: 3, AMORTIZACAO: 4,
  COMPRA: 5, VENDA: 5, RESGATE: 5, DIVIDENDO: 6, JCP: 6, RENDIMENTO: 6, OUTRO: 9,
};

/** Linhas "OUTRO" do extrato de Movimentação que importam para conversões de ativo. */
function marcadorConversao(m: Movimentacao): 'ATUALIZACAO' | 'INCORPORACAO' | null {
  if (m.categoria !== 'OUTRO' || m.entradaSaida === 'DEBITO') return null;
  const d = normalizar(m.descricaoOriginal ?? '');
  if (d === 'atualizacao') return 'ATUALIZACAO';
  if (d === 'incorporacao') return 'INCORPORACAO';
  return null;
}

const sinal = (m: Movimentacao) => (m.entradaSaida === 'DEBITO' ? -1 : 1);

export function valorDe(m: Movimentacao): number | null {
  if (m.valor !== null && m.valor !== undefined && !Number.isNaN(m.valor)) return Math.abs(m.valor);
  if (m.preco !== null && m.preco !== undefined) return Math.abs(m.quantidade * m.preco);
  return null;
}

export function ordenarMovimentacoes(movs: Movimentacao[]): Movimentacao[] {
  return [...movs].sort(
    (a, b) =>
      a.data.localeCompare(b.data) ||
      ORDEM_NO_DIA[a.categoria] - ORDEM_NO_DIA[b.categoria] ||
      (a.id ?? Number.MAX_SAFE_INTEGER) - (b.id ?? Number.MAX_SAFE_INTEGER),
  );
}

export function calcularCarteira(
  movimentacoes: Movimentacao[],
  ativos: Map<string, Ativo>,
  cotacoes: Map<string, number>,
): ResultadoCarteira {
  const movs = ordenarMovimentacoes(
    movimentacoes.filter((m) => (m.categoria !== 'OUTRO' || marcadorConversao(m) !== null) && !ativos.get(m.ticker)?.ignorado),
  );
  /** Datas com "Incorporação" no extrato: só nelas uma "Atualização" maior que a posição é tratada como conversão. */
  const datasIncorporacao = new Set(movs.filter((m) => marcadorConversao(m) === 'INCORPORACAO').map((m) => m.data));
  const estados = new Map<string, Estado>();
  const vendas: VendaRealizada[] = [];
  const proventos: Provento[] = [];
  const historico: Record<string, PontoHistoricoAtivo[]> = {};
  const avisos: string[] = [];
  /** Saídas maiores que a posição conhecida, agrupadas por ativo (um aviso por ativo). */
  const faltas = new Map<string, { n: number; primeira: string; ultima: string; total: number; qtd: number; emCarteira: number }>();
  const mensalMap = new Map<string, ResumoMensal>();
  const custoFimMes = new Map<string, number>();

  const tipoDe = (t: string): TipoAtivo => ativos.get(t)?.tipo ?? 'OUTRO';
  const est = (t: string): Estado => {
    let e = estados.get(t);
    if (!e) {
      e = { qtd: 0, custo: 0, lucroRealizado: 0, proventos: 0, custoFracaoPendente: 0, teveMovimento: false, ultimoPreco: null };
      estados.set(t, e);
    }
    return e;
  };
  const resumo = (mes: string): ResumoMensal => {
    let r = mensalMap.get(mes);
    if (!r) {
      r = { mes, aportes: 0, vendas: 0, lucroRealizado: 0, proventos: 0, custoFimMes: 0 };
      mensalMap.set(mes, r);
    }
    return r;
  };
  const registrarPonto = (ticker: string, data: string, categoria: Categoria) => {
    const e = est(ticker);
    (historico[ticker] ??= []).push({
      data,
      categoria,
      quantidade: roundQ(e.qtd),
      precoMedio: e.qtd > EPS ? round2(e.custo / e.qtd) : 0,
      custo: round2(e.custo),
    });
  };
  const registrarVenda = (v: Omit<VendaRealizada, 'mes' | 'tipo'>) => {
    const venda: VendaRealizada = { ...v, mes: mesDe(v.data), tipo: tipoDe(v.ticker), aliquotaIr: ativos.get(v.ticker)?.aliquotaIr ?? null };
    vendas.push(venda);
    est(v.ticker).lucroRealizado += v.lucro;
    const r = resumo(venda.mes);
    r.vendas += v.valorVenda;
    r.lucroRealizado += v.lucro;
  };
  /**
   * Baixa `qtd` da posição pelo preço médio. A parte que excede a posição (compras fora do período importado,
   * conversões de ticker etc.) não tem custo conhecido: é avaliada ao preço de referência, ou seja, lucro zero,
   * para não gerar lucro/imposto fantasma. Um aviso orienta o usuário a completar o histórico.
   */
  const baixar = (ticker: string, qtd: number, data: string, precoRef = 0): { custo: number; pm: number } => {
    const e = est(ticker);
    const pm = e.qtd > EPS ? e.custo / e.qtd : 0;
    const faltante = Math.max(0, qtd - e.qtd);
    if (faltante > EPS) {
      const f = faltas.get(ticker) ?? { n: 0, primeira: data, ultima: data, total: 0, qtd, emCarteira: e.qtd };
      f.n++;
      f.ultima = data;
      f.total += faltante;
      faltas.set(ticker, f);
    }
    const coberta = Math.min(qtd, e.qtd);
    const custoCoberto = coberta >= e.qtd - EPS ? e.custo : pm * coberta;
    e.custo = Math.max(0, e.custo - custoCoberto);
    e.qtd = Math.max(0, roundQ(e.qtd - coberta));
    if (e.qtd <= EPS) {
      e.qtd = 0;
      e.custo = 0;
    }
    return { custo: custoCoberto + faltante * precoRef, pm };
  };

  // Agrupa por data para tratar day trade
  let i = 0;
  while (i < movs.length) {
    const data = movs[i].data;
    const doDia: Movimentacao[] = [];
    while (i < movs.length && movs[i].data === data) doDia.push(movs[i++]);

    // 1) eventos e proventos na ordem; negociações acumuladas por ticker
    const negocios = new Map<string, Movimentacao[]>();
    const atualizacoes: Movimentacao[] = [];
    for (const m of doDia) {
      if (m.categoria === 'OUTRO') {
        if (marcadorConversao(m) === 'ATUALIZACAO') atualizacoes.push(m);
        continue;
      }
      const e = est(m.ticker);
      e.teveMovimento = true;
      const q = Math.abs(m.quantidade);
      const v = valorDe(m);
      switch (m.categoria) {
        case 'COMPRA':
        case 'VENDA':
        case 'RESGATE': {
          if (v === null) {
            avisos.push(`${data} ${m.ticker}: ${m.categoria} sem preço/valor — ignorada.`);
            break;
          }
          if (!negocios.has(m.ticker)) negocios.set(m.ticker, []);
          negocios.get(m.ticker)!.push(m);
          if (m.preco && m.preco > 0) e.ultimoPreco = m.preco;
          break;
        }
        case 'DESDOBRO':
        case 'GRUPAMENTO':
          e.qtd = Math.max(0, roundQ(e.qtd + sinal(m) * q));
          registrarPonto(m.ticker, data, m.categoria);
          break;
        case 'BONIFICACAO':
          e.qtd = roundQ(e.qtd + sinal(m) * q);
          if (sinal(m) > 0) e.custo += v ?? 0;
          registrarPonto(m.ticker, data, m.categoria);
          break;
        case 'FRACAO':
        case 'LEILAO_FRACAO': {
          if (m.entradaSaida === 'DEBITO' && q > 0) {
            const { custo } = baixar(m.ticker, q, data);
            e.custoFracaoPendente += custo;
          } else if (m.categoria === 'FRACAO' && q > 0) {
            e.qtd = roundQ(e.qtd + q);
          }
          if (m.categoria === 'LEILAO_FRACAO' && v && v > 0) {
            const custo = e.custoFracaoPendente;
            e.custoFracaoPendente = 0;
            registrarVenda({
              data, ticker: m.ticker, quantidade: q, precoVenda: q ? v / q : 0, precoMedio: q ? custo / q : 0,
              valorVenda: v, custo, lucro: v - custo, dayTrade: false, simulada: !!m.simulada,
            });
          }
          registrarPonto(m.ticker, data, m.categoria);
          break;
        }
        case 'AMORTIZACAO':
          if (v) {
            e.custo = Math.max(0, e.custo - v);
            proventos.push({ data, mes: mesDe(data), ticker: m.ticker, tipo: tipoDe(m.ticker), categoria: 'AMORTIZACAO', valor: v, simulada: !!m.simulada });
            registrarPonto(m.ticker, data, m.categoria);
          }
          break;
        case 'DIVIDENDO':
        case 'JCP':
        case 'RENDIMENTO':
          if (v) {
            e.proventos += v;
            proventos.push({ data, mes: mesDe(data), ticker: m.ticker, tipo: tipoDe(m.ticker), categoria: m.categoria, valor: v, simulada: !!m.simulada });
            resumo(mesDe(data)).proventos += v;
          }
          break;
      }
    }

    // 2) negociações do dia por ticker
    for (const [ticker, lista] of negocios) {
      const e = est(ticker);
      const compras = lista.filter((m) => m.categoria === 'COMPRA');
      const vendasDia = lista.filter((m) => m.categoria !== 'COMPRA');
      const simulada = lista.some((m) => m.simulada);
      const qC = compras.reduce((s, m) => s + Math.abs(m.quantidade), 0);
      const vC = compras.reduce((s, m) => s + (valorDe(m) ?? 0) + (m.taxas || 0), 0);
      const qV = vendasDia.reduce((s, m) => s + Math.abs(m.quantidade), 0);
      const rv = TIPOS_RENDA_VARIAVEL.includes(tipoDe(ticker));
      // Comprar numa corretora e vender em outra no mesmo dia não é day trade. Sem a corretora em alguma linha
      // (lançamento manual, simulação), não dá para separar: o dia inteiro é tratado como uma só.
      const corretora = (m: Movimentacao) => normalizar(m.instituicao ?? '');
      const separa = lista.every((m) => corretora(m) !== '');
      const grupos = new Map<string, { qC: number; vC: number; qV: number; vV: number; bV: number }>();
      for (const m of lista) {
        const k = separa ? corretora(m) : '';
        const g = grupos.get(k) ?? { qC: 0, vC: 0, qV: 0, vV: 0, bV: 0 };
        const q = Math.abs(m.quantidade);
        const v = valorDe(m) ?? 0;
        if (m.categoria === 'COMPRA') {
          g.qC += q;
          g.vC += v + (m.taxas || 0);
        } else {
          g.qV += q;
          g.vV += v - (m.taxas || 0);
          g.bV += v;
        }
        grupos.set(k, g);
      }

      if (qC > 0) resumo(mesDe(data)).aportes += vC;

      let restC = 0, custoC = 0, restV = 0, valorV = 0, brutoV = 0;
      for (const g of grupos.values()) {
        const dt = rv ? Math.min(g.qC, g.qV) : 0;
        const pmC = g.qC > 0 ? g.vC / g.qC : 0;
        const pmVenda = g.qV > 0 ? g.vV / g.qV : 0;
        const pmBruto = g.qV > 0 ? g.bV / g.qV : 0;
        if (dt > EPS) {
          registrarVenda({
            data, ticker, quantidade: dt, precoVenda: pmVenda, precoMedio: pmC, valorVenda: pmVenda * dt, valorBruto: pmBruto * dt,
            custo: pmC * dt, lucro: (pmVenda - pmC) * dt, dayTrade: true, simulada,
          });
        }
        restC += g.qC - dt;
        custoC += pmC * (g.qC - dt);
        restV += g.qV - dt;
        valorV += pmVenda * (g.qV - dt);
        brutoV += pmBruto * (g.qV - dt);
      }
      if (restC > EPS) {
        e.qtd = roundQ(e.qtd + restC);
        e.custo += custoC;
      }
      if (restV > EPS) {
        const pmV = valorV / restV;
        const semPosicao = Math.max(0, restV - e.qtd);
        const { custo, pm } = baixar(ticker, restV, data, pmV);
        registrarVenda({
          data, ticker, quantidade: restV, precoVenda: pmV, precoMedio: pm, valorVenda: valorV, valorBruto: brutoV,
          custo, lucro: valorV - custo, dayTrade: false, simulada, semPosicao: semPosicao > EPS ? semPosicao : undefined,
        });
      }
      registrarPonto(ticker, data, qV > 0 && qC > 0 ? (restV > EPS ? 'VENDA' : 'COMPRA') : qV > 0 ? 'VENDA' : 'COMPRA');
    }

    // 3) conversões de ativo (ex.: 24 JBSS3 -> 12 JBSS32). A B3 registra só a "Incorporação" e uma "Atualização"
    //    do ativo novo, sem a saída do antigo. Uma "Atualização" é normalmente só a fotografia da posição (mesma
    //    quantidade que já existe) e é ignorada; quando ela traz MAIS do que a posição conhecida, num dia com
    //    Incorporação, e existe exatamente um ativo de mesma raiz em carteira, o custo dele passa para o novo ativo.
    if (datasIncorporacao.has(data)) {
      for (const m of atualizacoes) {
        const q = Math.abs(m.quantidade);
        const receptor = est(m.ticker);
        const falta = q - receptor.qtd;
        if (falta <= EPS) continue;
        const raiz = m.ticker.slice(0, 4);
        const doadores = [...estados.entries()].filter(([t, s]) => t !== m.ticker && t.slice(0, 4) === raiz && s.qtd > EPS);
        if (doadores.length !== 1) continue;
        const [tDoador, doador] = doadores[0];
        avisos.push(
          `${data}: conversão detectada — ${roundQ(doador.qtd)} ${tDoador} viraram ${roundQ(falta)} ${m.ticker} ` +
            `(custo de ${round2(doador.custo).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} transferido).`,
        );
        receptor.qtd = roundQ(receptor.qtd + falta);
        receptor.custo += doador.custo;
        receptor.teveMovimento = true;
        doador.qtd = 0;
        doador.custo = 0;
        registrarPonto(tDoador, data, 'OUTRO');
        registrarPonto(m.ticker, data, 'OUTRO');
      }
    }

    // custo total ao fim do dia => vale como fim de mês quando for o último dia do mês com movimento
    let custoTotal = 0;
    for (const e of estados.values()) custoTotal += e.custo;
    custoFimMes.set(mesDe(data), custoTotal);
  }

  // Série mensal contínua
  const meses = [...new Set([...mensalMap.keys(), ...custoFimMes.keys()])].sort();
  const mensal: ResumoMensal[] = [];
  if (meses.length) {
    let ultimoCusto = 0;
    for (const mes of mesesEntre(meses[0], meses[meses.length - 1])) {
      if (custoFimMes.has(mes)) ultimoCusto = custoFimMes.get(mes)!;
      const r = mensalMap.get(mes) ?? { mes, aportes: 0, vendas: 0, lucroRealizado: 0, proventos: 0, custoFimMes: 0 };
      mensal.push({
        mes,
        aportes: round2(r.aportes),
        vendas: round2(r.vendas),
        lucroRealizado: round2(r.lucroRealizado),
        proventos: round2(r.proventos),
        custoFimMes: round2(ultimoCusto),
      });
    }
  }

  // Posições
  const posicoes: Posicao[] = [];
  const encerradas: Posicao[] = [];
  for (const [ticker, e] of estados) {
    if (!e.teveMovimento) continue;
    const ativo = ativos.get(ticker);
    const tipo = ativo?.tipo ?? 'OUTRO';
    const cot = cotacoes.get(ticker) ?? null;
    const aberta = e.qtd > EPS;
    // Sem cotação: renda fixa/Tesouro valem pelo último PU conhecido (resgates trazem o PU atualizado);
    // os demais ficam pelo custo e aparecem em "sem cotação".
    const puRendaFixa = TIPOS_SEM_COTACAO.includes(tipo) && e.ultimoPreco ? e.ultimoPreco * e.qtd : null;
    const valorMercado = aberta ? (cot !== null ? cot * e.qtd : puRendaFixa ?? e.custo) : 0;
    const lucroNR = aberta ? valorMercado - e.custo : 0;
    const p: Posicao = {
      ticker,
      nome: ativo?.nome ?? '',
      tipo,
      quantidade: roundQ(e.qtd),
      custo: round2(e.custo),
      precoMedio: aberta ? e.custo / e.qtd : 0,
      cotacao: cot,
      valorMercado: round2(valorMercado),
      lucroNaoRealizado: round2(lucroNR),
      rentabilidadeNaoRealizada: aberta && e.custo > 0 ? lucroNR / e.custo : 0,
      lucroRealizado: round2(e.lucroRealizado),
      proventos: round2(e.proventos),
      resultadoTotal: round2(lucroNR + e.lucroRealizado), // só preço: proventos ficam à parte
      participacao: 0,
      aliquotaIr: aliquotaDoAtivo(tipo, ativo?.aliquotaIr),
      irEstimadoNaoRealizado: 0,
      lucroLiquidoNaoRealizado: 0,
    };
    p.irEstimadoNaoRealizado = round2(Math.max(0, lucroNR) * p.aliquotaIr);
    p.lucroLiquidoNaoRealizado = round2(lucroNR - p.irEstimadoNaoRealizado);
    (aberta ? posicoes : encerradas).push(p);
  }
  const totalMercado = posicoes.reduce((s, p) => s + p.valorMercado, 0);
  for (const p of posicoes) p.participacao = totalMercado > 0 ? p.valorMercado / totalMercado : 0;
  posicoes.sort((a, b) => b.valorMercado - a.valorMercado);
  encerradas.sort((a, b) => a.ticker.localeCompare(b.ticker));

  for (const [ticker, f] of faltas) {
    const sufixo =
      'A parte sem custo conhecido foi considerada sem lucro. Importe o extrato desde o início, ou lance uma compra/conversão manual com o preço médio.';
    avisos.push(
      f.n === 1
        ? `${f.primeira} ${ticker}: venda/baixa de ${roundQ(f.qtd)} com apenas ${roundQ(f.emCarteira)} em carteira (faltam ${roundQ(f.total)}). ${sufixo}`
        : `${ticker}: ${f.n} vendas/resgates entre ${f.primeira} e ${f.ultima} sem posição suficiente (faltam ${roundQ(f.total)} no total; ` +
            `a entrada não está nos extratos importados). ${sufixo}`,
    );
  }

  const todos = [...posicoes, ...encerradas];
  return {
    posicoes,
    encerradas,
    vendas,
    proventos,
    mensal,
    historicoPorAtivo: historico,
    avisos,
    totais: {
      custo: round2(posicoes.reduce((s, p) => s + p.custo, 0)),
      valorMercado: round2(totalMercado),
      lucroNaoRealizado: round2(posicoes.reduce((s, p) => s + p.lucroNaoRealizado, 0)),
      lucroRealizado: round2(todos.reduce((s, p) => s + p.lucroRealizado, 0)),
      proventos: round2(todos.reduce((s, p) => s + p.proventos, 0)),
    },
  };
}
