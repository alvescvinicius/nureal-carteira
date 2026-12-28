import { NomeIcone } from '../ui/icone.component';

export interface ItemMenu {
  rota: string;
  rotulo: string;
  icone: NomeIcone;
  /** Já está na barra inferior do celular (no menu "Mais" só aparece o resto). */
  atalho: boolean;
  /** Área com abas próprias (Laboratório): esta tela é uma delas e não se repete no menu "Mais". */
  dentroDe?: string;
  /** Palavras extras para a busca (Ctrl+K). */
  busca?: string;
}
export interface GrupoMenu { rotulo: string; itens: ItemMenu[]; }

/**
 * Registro único da navegação: menu lateral, barra inferior do celular, trilha do topo e busca usam esta lista.
 * Tela nova: acrescente aqui e em app.routes.ts.
 */
export const GRUPOS_MENU: GrupoMenu[] = [
  {
    rotulo: 'Patrimônio',
    itens: [
      { rota: '/dashboard', rotulo: 'Início', icone: 'inicio', atalho: true, busca: 'dashboard resumo patrimônio rentabilidade metas indicadores' },
      { rota: '/carteira', rotulo: 'Carteira', icone: 'carteira', atalho: true, busca: 'posições ativos patrimônio preço médio lucro' },
      { rota: '/movimentacoes', rotulo: 'Extrato', icone: 'movimentacoes', atalho: true, busca: 'movimentações operações compras vendas proventos' },
    ],
  },
  {
    rotulo: 'Estratégias',
    itens: [
      { rota: '/laboratorio', rotulo: 'Laboratório', icone: 'laboratorio', atalho: true, busca: 'estratégias cenários backtest' },
      { rota: '/ordens', rotulo: 'Ordens do dia', icone: 'ordens', atalho: false, dentroDe: '/laboratorio', busca: 'sinais acatar oportunidades próximo pregão fila executadas estratégias' },
      { rota: '/comparador', rotulo: 'Comparar cenários', icone: 'comparar', atalho: false, dentroDe: '/laboratorio', busca: 'comparar estratégias comparador cenários' },
    ],
  },
  {
    rotulo: 'Impostos e dados',
    itens: [
      { rota: '/ir', rotulo: 'Imposto de renda', icone: 'recibo', atalho: false, busca: 'ir darf imposto' },
      { rota: '/importar', rotulo: 'Importar da B3', icone: 'importar', atalho: false, busca: 'planilha xlsx extrato' },
      { rota: '/conta', rotulo: 'Ajustes', icone: 'configuracoes', atalho: false, busca: 'configurações tema claro escuro aparência conta senha usuário fontes cotações brapi yahoo token' },
    ],
  },
];

export const ITENS_MENU: ItemMenu[] = GRUPOS_MENU.flatMap((g) => g.itens);

/** Atalho da barra inferior que representa a rota atual (Ordens e Comparar acendem o Laboratório). */
export function atalhoDaRota(url: string): string | null {
  const item = ondeEstou(url)?.item;
  return item ? (item.atalho ? item.rota : item.dentroDe ?? null) : null;
}

/** Grupo e item da rota atual (para a trilha do topo). */
export function ondeEstou(url: string): { grupo: GrupoMenu; item: ItemMenu } | null {
  const u = url.split('?')[0];
  for (const grupo of GRUPOS_MENU) {
    const item = grupo.itens.find((i) => u === i.rota || u.startsWith(i.rota + '/'));
    if (item) return { grupo, item };
  }
  return null;
}
