import type { PosicaoPeriodo } from './models';

/** `aberto: false` = começa recolhido (consulta, não leitura do dia a dia). */
export const WIDGETS = [
  { id: 'patrimonio', rotulo: 'Patrimônio', aberto: true },
  { id: 'benchmark', rotulo: 'Rentabilidade', aberto: true },
  { id: 'destaques', rotulo: 'Destaques do dia', aberto: true },
  { id: 'alocacao', rotulo: 'Alocação', aberto: true },
  { id: 'posicoes', rotulo: 'Maiores posições', aberto: true },
  { id: 'historico', rotulo: 'Histórico por período', aberto: false },
  { id: 'realizado', rotulo: 'Resultado mês a mês', aberto: false },
  { id: 'risco', rotulo: 'Risco', aberto: false },
  { id: 'meta', rotulo: 'Meta de patrimônio', aberto: false },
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

/** Até três maiores altas e três maiores baixas do último pregão; null se nenhum ativo tem variação do dia. */
export function destaquesDoDia<T extends Pick<PosicaoPeriodo, 'ticker' | 'tipo' | 'variacaoDia'>>(posicoes: T[], n = 3): { rotulo: string; itens: T[] }[] | null {
  const l = posicoes.filter((p) => p.variacaoDia != null && grupoPatrimonial(p.tipo) !== 'fixa');
  if (!l.length) return null;
  const v = (p: T) => p.variacaoDia ?? 0;
  return [
    { rotulo: 'Maiores altas', itens: l.filter((p) => v(p) > 0).sort((a, b) => v(b) - v(a)).slice(0, n) },
    { rotulo: 'Maiores baixas', itens: l.filter((p) => v(p) < 0).sort((a, b) => v(a) - v(b)).slice(0, n) },
  ];
}
