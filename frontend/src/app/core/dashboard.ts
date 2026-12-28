export const WIDGETS = [
  { id: 'patrimonio', rotulo: 'Patrimônio consolidado' },
  { id: 'resultado', rotulo: 'Resultado mensal e anual' },
  { id: 'benchmark', rotulo: 'Rentabilidade e CDI' },
  { id: 'alocacao', rotulo: 'Alocação por classe' },
  { id: 'posicoes', rotulo: 'Posições atuais' },
  { id: 'evolucao', rotulo: 'Evolução patrimonial' },
  { id: 'risco', rotulo: 'Volatilidade e drawdown' },
  { id: 'historico', rotulo: 'Histórico de rentabilidade' },
  { id: 'realizado', rotulo: 'Histórico financeiro' },
  { id: 'meta', rotulo: 'Meta patrimonial' },
] as const;
export type WidgetId = typeof WIDGETS[number]['id'];
export interface Widget { id: WidgetId; visivel: boolean; }

export function normalizarWidgets(valor: unknown): Widget[] {
  const padrao = WIDGETS.map(({ id }) => ({ id, visivel: true }));
  if (!Array.isArray(valor)) return padrao;
  const resultado: Widget[] = [];
  for (const item of valor) {
    if (!item || !padrao.some((w) => w.id === item.id) || resultado.some((w) => w.id === item.id)) continue;
    resultado.push({ id: item.id, visivel: item.visivel !== false });
  }
  return [...resultado, ...padrao.filter((w) => !resultado.some((r) => r.id === w.id))];
}

export function moverWidget(widgets: Widget[], id: WidgetId, deslocamento: number): Widget[] {
  const i = widgets.findIndex((w) => w.id === id);
  const destino = i + deslocamento;
  if (i < 0 || destino < 0 || destino >= widgets.length) return widgets;
  const copia = [...widgets];
  const [item] = copia.splice(i, 1);
  copia.splice(destino, 0, item);
  return copia;
}

export function grupoPatrimonial(tipo: string): 'fixa' | 'variavel' | 'outros' {
  if (tipo === 'RENDA_FIXA' || tipo === 'TESOURO') return 'fixa';
  if (['ACAO', 'FII', 'ETF', 'BDR'].includes(tipo)) return 'variavel';
  return 'outros';
}
