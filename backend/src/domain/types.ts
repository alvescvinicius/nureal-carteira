export type TipoAtivo = 'ACAO' | 'FII' | 'ETF' | 'BDR' | 'TESOURO' | 'RENDA_FIXA' | 'OUTRO';

export const TIPOS_ATIVO: TipoAtivo[] = ['ACAO', 'FII', 'ETF', 'BDR', 'TESOURO', 'RENDA_FIXA', 'OUTRO'];

export type Categoria =
  | 'COMPRA'
  | 'VENDA'
  | 'DIVIDENDO'
  | 'JCP'
  | 'RENDIMENTO'
  | 'DESDOBRO'
  | 'GRUPAMENTO'
  | 'BONIFICACAO'
  | 'FRACAO'
  | 'LEILAO_FRACAO'
  | 'AMORTIZACAO'
  | 'RESGATE'
  | 'OUTRO';

export const CATEGORIAS: Categoria[] = [
  'COMPRA', 'VENDA', 'DIVIDENDO', 'JCP', 'RENDIMENTO', 'DESDOBRO', 'GRUPAMENTO',
  'BONIFICACAO', 'FRACAO', 'LEILAO_FRACAO', 'AMORTIZACAO', 'RESGATE', 'OUTRO',
];

export type EntradaSaida = 'CREDITO' | 'DEBITO' | null;

export interface Movimentacao {
  id?: number;
  data: string; // YYYY-MM-DD
  categoria: Categoria;
  ticker: string;
  quantidade: number;
  preco: number | null;
  valor: number | null;
  taxas: number;
  entradaSaida: EntradaSaida;
  descricaoOriginal?: string;
  instituicao?: string;
  manual?: boolean;
  /** Operação hipotética criada pelo simulador (nunca é gravada). */
  simulada?: boolean;
}

export interface Ativo {
  ticker: string;
  nome: string;
  tipo: TipoAtivo;
  setor?: string | null;
  tipoConfirmado?: boolean;
  /** Alíquota de IR informada pelo usuário (fração). Só vale para renda fixa, Tesouro e outros. */
  aliquotaIr?: number | null;
  /** Removido da carteira: movimentações ficam guardadas mas são ignoradas nos cálculos. */
  ignorado?: boolean;
}

export interface VendaRealizada {
  data: string;
  mes: string; // YYYY-MM
  ticker: string;
  tipo: TipoAtivo;
  quantidade: number;
  precoVenda: number;
  precoMedio: number;
  valorVenda: number;
  /** Valor da alienação sem descontar taxas: é ele que conta no limite de R$ 20 mil e na retenção. Ausente = valorVenda. */
  valorBruto?: number;
  custo: number;
  lucro: number;
  dayTrade: boolean;
  simulada: boolean;
  /** Parte da quantidade vendida que não estava na posição conhecida (entrada fora dos extratos). */
  semPosicao?: number;
  /** Alíquota informada para o ativo (renda fixa/Tesouro). */
  aliquotaIr?: number | null;
}

export interface Provento {
  data: string;
  mes: string;
  ticker: string;
  tipo: TipoAtivo;
  categoria: 'DIVIDENDO' | 'JCP' | 'RENDIMENTO' | 'AMORTIZACAO';
  valor: number;
  simulada: boolean;
}

export interface Posicao {
  ticker: string;
  nome: string;
  tipo: TipoAtivo;
  quantidade: number;
  custo: number;
  precoMedio: number;
  cotacao: number | null;
  valorMercado: number;
  lucroNaoRealizado: number;
  rentabilidadeNaoRealizada: number; // fração (0.12 = 12%)
  lucroRealizado: number;
  proventos: number;
  /** Resultado de preço = não realizado + realizado (proventos ficam à parte, em `proventos`) */
  resultadoTotal: number;
  participacao: number; // fração do patrimônio
  /** Alíquota de IR aplicável a esta posição (tipo ou informada pelo usuário). */
  aliquotaIr: number;
  /** IR estimado se vendesse tudo agora (sobre o lucro não realizado; sem considerar isenção nem prejuízos). */
  irEstimadoNaoRealizado: number;
  lucroLiquidoNaoRealizado: number;
}

export interface PontoHistoricoAtivo {
  data: string;
  categoria: Categoria;
  quantidade: number;
  precoMedio: number;
  custo: number;
}

export interface ResumoMensal {
  mes: string;
  aportes: number;
  vendas: number;
  lucroRealizado: number;
  proventos: number;
  custoFimMes: number;
}

export interface ResultadoCarteira {
  posicoes: Posicao[];
  encerradas: Posicao[];
  vendas: VendaRealizada[];
  proventos: Provento[];
  mensal: ResumoMensal[];
  historicoPorAtivo: Record<string, PontoHistoricoAtivo[]>;
  avisos: string[];
  totais: {
    custo: number;
    valorMercado: number;
    lucroNaoRealizado: number;
    lucroRealizado: number;
    proventos: number;
  };
}
