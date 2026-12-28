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

export type PeriodoId = 'mes' | 'mes_anterior' | '3m' | '6m' | '12m' | 'ano' | 'total';
export const PERIODOS: { id: PeriodoId; rotulo: string }[] = [
  { id: 'mes', rotulo: 'Mês atual' },
  { id: 'mes_anterior', rotulo: 'Mês anterior' },
  { id: '3m', rotulo: '3 meses' },
  { id: '6m', rotulo: '6 meses' },
  { id: '12m', rotulo: '12 meses' },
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
  /** Último pregão com cotação; null quando não há preço do dia ou fechamento anterior. */
  resultadoDia?: number | null; variacaoDia?: number | null;
}
export interface ResultadoHistorico {
  atualizados: { ticker: string; pontos: number; desde: string | null }[];
  falhas: { ticker: string; erro: string }[];
  limitadoPeloPlano: boolean; interrompidoPor?: string; aviso?: string;
}
export interface CarteiraResp {
  periodo: { id: PeriodoId; inicio: string | null; fim: string | null; rotulo: string };
  /** Resultado da carteira no último pregão. */
  dia?: { data: string; resultado: number; variacao: number; semCotacao: number } | null;
  /** Resultado da carteira no mês atual, qualquer que seja o período pedido. */
  mes?: { resultado: number; variacao: number; semCotacao: number } | null;
  posicoes: PosicaoPeriodo[]; encerradas: PosicaoPeriodo[]; totais: Totais; avisos: string[]; semHistorico: string[];
}

export interface DetalheAtivo {
  ativo: Ativo | null; posicao: Posicao;
  dia?: { data: string; resultado: number; variacao: number } | null;
  precos?: { data: string; preco: number }[];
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

export interface DarfIR {
  mes: string; codigo: string; periodoApuracao: string; vencimento: string; valor: number;
  impostoComum: number; impostoFII: number; impostoDayTrade: number; irrfUtilizado: number; saldoAnterior: number;
  situacao: 'EM_APURACAO' | 'A_VENCER' | 'PRAZO_ENCERRADO';
}

export interface VendaIR {
  data: string; mes: string; ticker: string; tipo: TipoAtivo; quantidade: number; dayTrade: boolean;
  valorBruto: number; valorVenda: number; custo: number; lucro: number;
}

export interface RelatorioIR {
  darfs: DarfIR[]; vendas: VendaIR[]; avisos: { mes: string; ticker: string; texto: string }[];
  ano: number; config: ConfigIR; meses: ApuracaoMensal[];
  resumo: { vendasAcoes: number; lucroIsento: number; impostoDevido: number; irRendaFixa: number; impostoTotal: number; darfs: number; irrf: number };
  alertasDividendos: { mes: string; ticker: string; valor: number; retencaoEstimada: number }[];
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

/** Ordem já executada por uma estratégia num cenário (GET /laboratorio/ordens-executadas). */
export interface OrdemExecutada {
  id: number;
  cenarioId: number;
  cenario: string;
  estrategia: string;
  data: string;
  tipo: 'APORTE' | 'RETIRADA' | 'COMPRA' | 'VENDA' | 'PROVENTO';
  ticker: string | null;
  quantidade: number;
  preco: number | null;
  valor: number;
  taxas: number;
  motivo: string | null;
  /** Ausente em respostas antigas = EXECUTADA. */
  status?: 'EXECUTADA' | 'CANCELADA';
  /** O que a pessoa registrou quando a ordem estava na fila. */
  decisao?: 'ACATADA' | 'IGNORADA' | null;
}
