import { ApuracaoMensal } from './imposto';
import { pregaoAnterior } from './pregao';
import { Ativo, Movimentacao, VendaRealizada } from './types';
import { mesDe, normalizar, round2 } from './util';

/** Dados para preencher cada DARF no Sicalc e avisos do que pode deixar a apuração errada. */

export const CODIGO_DARF = '6015';

export interface Darf {
  mes: string;
  codigo: string;
  /** Último dia do mês apurado: é a data que o DARF pede como período de apuração. */
  periodoApuracao: string;
  vencimento: string;
  valor: number;
  impostoComum: number;
  impostoFII: number;
  impostoDayTrade: number;
  irrfUtilizado: number;
  /** Imposto de meses anteriores que ficou abaixo de R$ 10 e entrou neste DARF. */
  saldoAnterior: number;
  /** EM_APURACAO: o mês não terminou e o valor pode mudar. PRAZO_ENCERRADO: não diz se foi pago. */
  situacao: 'EM_APURACAO' | 'A_VENCER' | 'PRAZO_ENCERRADO';
}

export function montarDarfs(meses: ApuracaoMensal[], hoje: string): Darf[] {
  return meses.filter((m) => m.darf > 0 && m.vencimentoDarf).map((m) => {
    const [y, mm] = m.mes.split('-').map(Number);
    return {
      mes: m.mes,
      codigo: CODIGO_DARF,
      periodoApuracao: new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10),
      vencimento: m.vencimentoDarf!,
      valor: m.darf,
      impostoComum: m.impostoComum,
      impostoFII: m.impostoFII,
      impostoDayTrade: m.impostoDayTrade,
      irrfUtilizado: m.irrfUtilizado,
      saldoAnterior: round2(Math.max(0, m.darf - m.impostoDevido)),
      situacao: m.mes >= mesDe(hoje) ? 'EM_APURACAO' : m.vencimentoDarf! < hoje ? 'PRAZO_ENCERRADO' : 'A_VENCER',
    };
  });
}

export interface AvisoIR {
  mes: string;
  ticker: string;
  texto: string;
}

/** FI-Infra listados que a classificação automática confunde com FII ou ETF (o nome costuma indicar os demais). */
const FI_INFRA = new Set(['JURO11', 'KDIF11', 'CDII11', 'BDIF11', 'IFRA11', 'CPTI11', 'BODB11']);
const ETF_RENDA_FIXA = new Set(['IMAB11', 'IRFM11', 'FIXA11', 'B5P211', 'IB5M11', 'LFTS11']);

/** Situações em que o cálculo pode não refletir o imposto real, uma por ativo e mês. */
export function avisosIR(vendas: VendaRealizada[], movimentacoes: Movimentacao[], ativos: Map<string, Ativo>): AvisoIR[] {
  const avisos = new Map<string, AvisoIR>();
  const add = (mes: string, ticker: string, chave: string, texto: string) => {
    const k = `${mes}|${ticker}|${chave}`;
    if (!avisos.has(k)) avisos.set(k, { mes, ticker, texto });
  };
  for (const v of vendas) {
    const rv = ['ACAO', 'FII', 'ETF', 'BDR'].includes(v.tipo);
    const nome = normalizar(ativos.get(v.ticker)?.nome ?? '');
    if (rv && v.semPosicao)
      add(v.mes, v.ticker, 'custo', 'Venda sem o custo de compra nos extratos: a parte sem custo entrou com lucro zero e o imposto pode estar menor que o devido. Importe o histórico ou lance a compra.');
    if (v.tipo === 'FII' || v.tipo === 'ETF') {
      const infra = FI_INFRA.has(v.ticker) || (/\binfra/.test(nome) && !/\b(fii|imob|real estate)/.test(nome));
      if (infra)
        add(v.mes, v.ticker, 'infra', `Parece fundo de infraestrutura (FI-Infra ou FIP-IE), que costuma ter alíquota zero para pessoa física, mas está como ${v.tipo}. Confirme e, se for, mude o tipo para Outro com alíquota 0.`);
      else if (ETF_RENDA_FIXA.has(v.ticker) || /renda fixa|ima-?b|irf-?m/.test(nome))
        add(v.mes, v.ticker, 'rf', `Parece ETF de renda fixa, com imposto retido na fonte e sem DARF, mas está como ${v.tipo}. Confirme e, se for, mude o tipo para Outro com a alíquota do fundo.`);
    }
    if (rv && /^[A-Z0-9]{4}(1|2|12)$/.test(v.ticker))
      add(v.mes, v.ticker, 'direito', `Parece direito de subscrição, mas está como ${v.tipo}. A isenção de R$ 20 mil é só para ações: confira o imposto desta venda.`);
    if (v.tipo === 'OUTRO' && ativos.get(v.ticker)?.aliquotaIr == null)
      add(v.mes, v.ticker, 'outro', 'Está com o tipo Outro e por isso ficou fora do DARF. Se for opção, ação ou fundo de bolsa, a apuração precisa incluir esta venda.');
  }
  // Liquidação sem o extrato de Negociação: a data gravada é D+2, mas o imposto é do mês do pregão
  for (const m of movimentacoes) {
    if (m.categoria !== 'VENDA' || ativos.get(m.ticker)?.ignorado) continue;
    if (!normalizar(m.descricaoOriginal ?? '').startsWith('transferencia - liquidacao')) continue;
    const pregao = pregaoAnterior(pregaoAnterior(m.data));
    if (mesDe(pregao) !== mesDe(m.data))
      add(mesDe(m.data), m.ticker, 'data', `Venda liquidada em ${m.data.split('-').reverse().join('/')}, provavelmente negociada no mês anterior, que é o mês do imposto. Importe o extrato de Negociação para corrigir a data.`);
  }
  return [...avisos.values()].sort((a, b) => a.mes.localeCompare(b.mes) || a.ticker.localeCompare(b.ticker));
}
