export type TipoAtivo = 'ACAO' | 'FII' | 'ETF' | 'BDR' | 'TESOURO' | 'RENDA_FIXA' | 'OUTRO';
export const TIPOS_ATIVO: TipoAtivo[] = ['ACAO', 'FII', 'ETF', 'BDR', 'TESOURO', 'RENDA_FIXA', 'OUTRO'];
export const NOME_TIPO: Record<TipoAtivo, string> = {
  ACAO: 'Ações', FII: 'FIIs', ETF: 'ETFs', BDR: 'BDRs', TESOURO: 'Tesouro', RENDA_FIXA: 'Renda fixa', OUTRO: 'Outros',
};

export type Categoria =
  | 'COMPRA' | 'VENDA' | 'DIVIDENDO' | 'JCP' | 'RENDIMENTO' | 'DESDOBRO' | 'GRUPAMENTO'
  | 'BONIFICACAO' | 'FRACAO' | 'LEILAO_FRACAO' | 'AMORTIZACAO' | 'RESGATE' | 'OUTRO';
export const CATEGORIAS: Categoria[] = [
  'COMPRA', 'VENDA', 'DIVIDENDO', 'JCP', 'RENDIMENTO', 'DESDOBRO', 'GRUPAMENTO',
  'BONIFICACAO', 'FRACAO', 'LEILAO_FRACAO', 'AMORTIZACAO', 'RESGATE', 'OUTRO',
];

export interface Ativo { ticker: string; nome: string; tipo: TipoAtivo; setor: string | null; tipoConfirmado: boolean; aliquotaIr: number | null; ignorado: boolean; }

export interface Posicao {
  ticker: string; nome: string; tipo: TipoAtivo; quantidade: number; custo: number; precoMedio: number;
  cotacao: number | null; valorMercado: number; lucroNaoRealizado: number; rentabilidadeNaoRealizada: number;
  lucroRealizado: number; proventos: number; resultadoTotal: number; participacao: number;
  aliquotaIr: number; irEstimadoNaoRealizado: number; lucroLiquidoNaoRealizado: number;
}

export interface Totais { custo: number; valorMercado: number; lucroNaoRealizado: number; lucroRealizado: number; proventos: number; }

export interface Movimentacao {
  id: number; data: string; categoria: Categoria; ticker: string; quantidade: number; preco: number | null;
  valor: number | null; taxas: number; entradaSaida: 'CREDITO' | 'DEBITO' | null; descricaoOriginal: string;
  instituicao: string; manual: boolean; importacaoId: number | null; observacao: string | null;
  ativa: boolean; supersedidaPor: number | null; origem: 'movimentacao' | 'negociacao' | 'manual';
}

export interface VendaRealizada {
  data: string; mes: string; ticker: string; tipo: TipoAtivo; quantidade: number; precoVenda: number; precoMedio: number;
  valorVenda: number; custo: number; lucro: number; dayTrade: boolean; simulada: boolean;
}

export interface Provento { data: string; mes: string; ticker: string; tipo: TipoAtivo; categoria: string; valor: number; }

export interface Meta { ano: number; valor: number; incluiProventos: boolean; incluiLucroRealizado: boolean; descontaIR: boolean; descricao?: string | null; }

export interface ProgressoMeta {
  ano: number; meta: Meta | null; proventos: number; lucroRealizado: number; irEstimado: number; realizado: number;
  faltante: number; percentual: number; mesesRestantes: number; necessarioPorMes: number; projecaoAno: number; atingida: boolean;
  porMes: { mes: string; proventos: number; lucroRealizado: number; ir: number; acumulado: number }[];
}

export interface Dashboard {
  ano: number; totais: Totais; rentabilidadeNaoRealizada: number; meta: ProgressoMeta;
  ir: {
    devidoAno: number; darfsAno: { mes: string; valor: number; vencimento: string }[];
    vendasAcoesMesAtual: number; margemIsencaoMesAtual: number;
    prejuizoAcumulado: { comum: number; fii: number; dayTrade: number } | null;
  };
  alocacao: Partial<Record<TipoAtivo, number>>; topPosicoes: Posicao[]; semCotacao: string[]; avisos: string[]; totalAvisos: number;
  cotacoes: { maisAntigaEm: string | null; desatualizadas: string[]; semCotacao: string[] } | null;
  ignorados: { tickers: string[]; impacto: { valorMercado: number; lucroRealizado: number; proventos: number } } | null;
}

export interface Evolucao {
  mensal: { mes: string; aportes: number; vendas: number; lucroRealizado: number; proventos: number; custoFimMes: number; proventosAcumulados: number; lucroRealizadoAcumulado: number }[];
  patrimonio: { data: string; valorMercado: number; custo: number }[];
}

export type PeriodoId = 'mes' | 'mes_anterior' | '3m' | 'ano' | 'total';
export const PERIODOS: { id: PeriodoId; rotulo: string }[] = [
  { id: 'mes', rotulo: 'Mês atual' },
  { id: 'mes_anterior', rotulo: 'Mês anterior' },
  { id: '3m', rotulo: '3 meses' },
  { id: 'ano', rotulo: 'Este ano' },
  { id: 'total', rotulo: 'Total' },
];
export interface PosicaoPeriodo extends Posicao {
  realizadoPeriodo: number; proventosPeriodo: number;
  /** Valores no FIM do período e variação desde o início (em "total" são os valores atuais). */
  quantidadePeriodo: number; custoPeriodo: number; valorPeriodo: number;
  resultadoPeriodo: number; rentabilidadePeriodo: number; valorInicio: number;
  precoAproximado: boolean; resultadoIndisponivel: boolean; participacaoPeriodo?: number;
  /** Total: custo. Período: valor no início + compras no período. */
  basePeriodo: number;
}
export interface ResultadoHistorico {
  atualizados: { ticker: string; pontos: number; desde: string | null }[];
  falhas: { ticker: string; erro: string }[];
  limitadoPeloPlano: boolean; interrompidoPor?: string; aviso?: string;
}
export interface CarteiraResp {
  periodo: { id: PeriodoId; inicio: string | null; fim: string | null; rotulo: string };
  posicoes: PosicaoPeriodo[]; encerradas: PosicaoPeriodo[]; totais: Totais; avisos: string[]; semHistorico: string[];
}

export interface DetalheAtivo {
  ativo: Ativo | null; posicao: Posicao;
  historico: { data: string; categoria: Categoria; quantidade: number; precoMedio: number; custo: number }[];
  vendas: VendaRealizada[]; proventos: Provento[]; movimentacoes: Movimentacao[]; avisos: string[];
}

export interface ApuracaoMensal {
  mes: string; vendasAcoes: number; lucroAcoes: number; isentoAcoes: boolean; lucroIsento: number; margemIsencao: number;
  vendasEtfBdr: number; lucroEtfBdr: number; vendasFII: number; lucroFII: number; vendasDayTrade: number; lucroDayTrade: number;
  baseComum: number; baseFII: number; baseDayTrade: number; prejuizoCompensado: number;
  prejuizoAcumuladoComum: number; prejuizoAcumuladoFII: number; prejuizoAcumuladoDT: number;
  impostoComum: number; impostoFII: number; impostoDayTrade: number; irrf: number; irrfUtilizado: number;
  impostoDevido: number; lucroRendaFixa: number; irRendaFixa: number; impostoTotal: number;
  darf: number; saldoAcumuladoAbaixoMinimo: number; vencimentoDarf: string | null; temSimulacao: boolean;
}

export interface ConfigIR { prejuizoInicialComum: number; prejuizoInicialFII: number; prejuizoInicialDT: number; limiteIsencaoAcoes: number; }

export interface RelatorioIR {
  ano: number; config: ConfigIR; meses: ApuracaoMensal[];
  resumo: { vendasAcoes: number; lucroIsento: number; impostoDevido: number; irRendaFixa: number; impostoTotal: number; darfs: number; irrf: number };
  alertasDividendos: { mes: string; ticker: string; valor: number; retencaoEstimada: number }[];
}

export interface OperacaoSimulada { ticker: string; tipo: 'COMPRA' | 'VENDA'; quantidade: number; preco?: number; data?: string; taxas?: number; }

export interface Cenario {
  totais: Totais; irAno: number; apuracaoMeses: ApuracaoMensal[]; meta: ProgressoMeta;
  posicoes: { ticker: string; quantidade: number; precoMedio: number; custo: number; valorMercado: number; lucroNaoRealizado: number }[];
}

export interface VendaSimulada extends VendaRealizada {
  aliquota: number; irEstimado: number; liquido: number; lucroLiquido: number; observacaoIR: string;
}

export interface ResultadoSimulacao {
  antes: Cenario; depois: Cenario; vendasSimuladas: VendaSimulada[];
  diferenca: { lucroRealizado: number; irAno: number; realizadoMeta: number; patrimonio: number }; avisos: string[];
}

export interface SugestaoVenda {
  ticker: string; tipo: TipoAtivo; quantidadeEmCarteira: number; precoMedio: number; cotacao: number; lucroPorUnidade: number;
  ganhoPercentual: number; aliquota: number; quantidadeMaxIsenta: number | null; lucroMaxIsento: number | null; quantidadeParaMeta: number | null;
}

export interface PlanoMeta {
  progresso: ProgressoMeta; faltante: number; margemIsencaoMes: number; vendasAcoesMes: number; sugestoes: SugestaoVenda[];
  planoIsento: { ticker: string; quantidade: number; valorVenda: number; lucro: number }[]; lucroPlanoIsento: number; faltanteAposPlano: number;
}

export type StatusImportacao = 'IMPORTADO' | 'PREVIA' | 'ARQUIVO_JA_IMPORTADO' | 'SEM_NOVIDADES';

export interface ResultadoImportacao {
  status: StatusImportacao; importacaoId: number | null; arquivo: string; formato: 'movimentacao' | 'negociacao' | null;
  periodo: { inicio: string; fim: string } | null; totalLinhas: number; novas: number; jaExistentes: number;
  coberturaOutroExtrato: number; ignoradas: { linha: number; motivo: string }[]; avisos: { linha: number; aviso: string }[];
  detalhesCobertura: { data: string; ticker: string; categoria: string; quantidade: number; valor: number | null }[];
  porCategoria: Record<string, number>; porTicker: Record<string, number>;
}

export interface Importacao {
  id: number; arquivo: string; formato: 'movimentacao' | 'negociacao'; linhas_total: number; linhas_importadas: number;
  linhas_duplicadas: number; linhas_ignoradas: number; linhas_outro_formato: number; periodo_inicio: string | null;
  periodo_fim: string | null; criado_em: string; movimentacoes_atuais: number;
}

export interface PaginaMovimentacoes { total: number; itens: Movimentacao[]; }

export interface Cotacao { ticker: string; preco: number; fonte: string; atualizado_em: string; }

/* ---------- Renda fixa (lançada à mão) ---------- */

export interface RegistroRF {
  id: number; tituloId: number; data: string; saldo: number; rendimentoMensalPct: number; irPct: number; aporte: number; observacao: string | null;
}
export interface ResumoRF {
  saldoRegistrado: number; dataSaldo: string; saldoHoje: number; rendimentoMensalPct: number; irPct: number;
  rendimentoLiquidoMensalPct: number; rendimentoBrutoMes: number; irMes: number; rendimentoLiquidoMes: number;
  rendimentoLiquidoAcumulado: number; primeiraData: string;
  cdi?: { percentual: number; saldoBruto: number; irAcumulado: number; aplicado: number; cdiAte: string | null; semCdi: boolean };
}
export interface TituloRF {
  id: number; nome: string; instituicao: string | null; tipo: string;
  indexador: 'MANUAL' | 'CDI'; percentualCdi: number | null; isentoIr: boolean;
  registros: RegistroRF[]; resumo: ResumoRF | null; evolucao: { mes: string; saldo: number }[];
}
export interface VisaoRF {
  titulos: TituloRF[];
  totais: { saldoHoje: number; rendimentoBrutoMes: number; irMes: number; rendimentoLiquidoMes: number; rendimentoLiquidoAcumulado: number };
  evolucao: { mes: string; saldo: number }[];
  cdi: { ate: string | null; observacoes: number };
}
