/**
 * Contrato de dados das três camadas do app, sem Angular:
 *  - Carteira (realidade): PortfolioSnapshot = foto de hoje; PeriodMetrics = o que variou no período escolhido.
 *  - Ordens (ponte): StrategyRule = estratégia ligada a um cenário promovido; OrderItem = ordem da fila ou do histórico.
 *  - Laboratório (hipótese): ScenarioDraft = cenário antes de salvar.
 * Os adaptadores (contratos.adaptadores.ts) montam estes tipos a partir das respostas atuais da API.
 */

export type ISODate = string; // 'YYYY-MM-DD'
export type BRL = number;
export type Ratio = number; // 0.0512 = 5,12 %

export type AssetClass = 'ACAO' | 'FII' | 'ETF' | 'BDR' | 'TESOURO' | 'RENDA_FIXA' | 'OUTRO';
export type PeriodId = 'mes' | 'mes_anterior' | '3m' | '6m' | '12m' | 'ano' | 'total';

/** Foto de hoje: não depende do período escolhido. */
export interface PortfolioSnapshot {
  marketValue: BRL; // Patrimônio
  costBasis: BRL; // custo das posições abertas
  unrealizedPnl: BRL; // marketValue - costBasis
  unrealizedReturn: Ratio | null;
  positions: PositionSnapshot[];
  allocation: { assetClass: AssetClass; value: BRL; weight: Ratio; count: number }[];
}

export interface PositionSnapshot {
  ticker: string;
  name: string;
  assetClass: AssetClass;
  quantity: number;
  avgPrice: BRL;
  lastPrice: BRL | null;
  marketValue: BRL;
  weight: Ratio;
}

/** Fluxos do período: só o card Desempenho e a coluna Resultado usam. */
export interface PeriodMetrics {
  period: { id: PeriodId; label: string; start: ISODate | null; end: ISODate | null };
  pnl: BRL; // resultado do período (em "total": não realizado + realizado)
  return: Ratio | null;
  realizedPnl: BRL; // lucro em vendas
  dividends: BRL; // proventos recebidos
  byTicker: Record<string, { pnl: BRL; return: Ratio | null }>;
  missingHistory: string[];
}

export type RuleStatus = 'active' | 'paused_by_user' | 'paused_by_strategy';

/** Estratégia ligada a um cenário (cenario_estrategias). */
export interface StrategyRule {
  id: number;
  strategyId: number;
  name: string; // 'E3 Paridade de risco'
  kind: string;
  params: Record<string, unknown>;
  scenarioId: number;
  scenarioName: string;
  status: RuleStatus;
  since: ISODate;
  slice: { type: 'pct' | 'brl'; value: number } | null;
  promoted: boolean; // o cenário alimenta a fila de /ordens
}

export type OrderStatus = 'pending_next_session' | 'executed' | 'cancelled';
export type OrderSide = 'buy' | 'sell' | 'contribution';

export interface OrderItem {
  id: string;
  status: OrderStatus;
  side: OrderSide;
  isPreview: boolean; // prévia de hoje: só vira ordem no fechamento
  ticker: string | null;
  quantity: number | null;
  price: BRL | null;
  amount: BRL | null;
  fees: BRL;
  scenarioId: number;
  scenarioName: string;
  strategyLabel: string;
  reason: string | null;
  decision?: 'ACATADA' | 'IGNORADA' | null; // o que a pessoa decidiu
  date: ISODate | null; // executada/cancelada em; null enquanto pendente
  quantityHeld?: number;
  averagePrice?: BRL | null;
  positionValue?: BRL;
  positionPercent?: Ratio | null;
  portfolioPercent?: Ratio | null;
  saleEstimate?: { custo: BRL; lucro: BRL; ir: BRL; lucroLiquido: BRL; liquido: BRL; rentabilidade: Ratio | null; rentabilidadeLiquida: Ratio | null; aliquota: Ratio };
}

/** Cenário antes de salvar (vira uma linha de carteiras_virtuais). */
export interface ScenarioDraft {
  id: number | null;
  name: string;
  origin: 'blank' | 'clone_real';
  startDate: ISODate;
  initialCash: BRL | null;
  cashYieldPctCdi: number;
  costPerTradePct: number;
  rules: Pick<StrategyRule, 'strategyId' | 'params' | 'since' | 'slice'>[];
  promoted: boolean; // sempre false no rascunho
}
