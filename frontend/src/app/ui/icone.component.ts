import { Component, input } from '@angular/core';

/** Todos os ícones do app. Traço de 24×24; espessura e tamanho vêm do CSS de quem usa. */
export type NomeIcone =
  | 'voltar' | 'avancar' | 'fechar' | 'mais' | 'atualizar' | 'recarregar' | 'buscar' | 'filtro' | 'ajustes' | 'editar'
  | 'opcoes' | 'menu' | 'carteira' | 'laboratorio' | 'comparar' | 'recibo';

/**
 * Ícone do app, num só lugar. Uso: <svg appIcone="voltar"></svg>
 * Fica no próprio <svg> (e não num elemento por fora) para não mudar o layout de quem já estilizava "… svg".
 * Ícone novo: acrescente o nome em NomeIcone e o desenho no @switch abaixo.
 */
@Component({
  selector: 'svg[appIcone]',
  host: { viewBox: '0 0 24 24' },
  template: `
    @switch (appIcone()) {
      @case ('voltar') { <svg:path d="m15 18-6-6 6-6" /> }
      @case ('avancar') { <svg:path d="m9 18 6-6-6-6" /> }
      @case ('fechar') { <svg:path d="m6 6 12 12M18 6 6 18" /> }
      @case ('mais') { <svg:path d="M12 5v14M5 12h14" /> }
      @case ('atualizar') { <svg:path d="M20 11a8 8 0 0 0-14.3-4L3 9.5M3 4v5.5h5.5M4 13a8 8 0 0 0 14.3 4L21 14.5M21 20v-5.5h-5.5" /> }
      @case ('recarregar') { <svg:path d="M20 12a8 8 0 1 1-2.5-5.8" /><svg:path d="M20 3v4.5h-4.5" /> }
      @case ('buscar') { <svg:circle cx="11" cy="11" r="7" /><svg:path d="m20 20-4-4" /> }
      @case ('filtro') { <svg:path d="M4 7h16M7 12h10M10 17h4" /> }
      @case ('ajustes') { <svg:path d="M4 8h9M17 8h3M4 16h3M11 16h9" /><svg:circle cx="15" cy="8" r="2" /><svg:circle cx="9" cy="16" r="2" /> }
      @case ('editar') { <svg:path d="M4 20h4L19 9l-4-4L4 16z" /> }
      @case ('opcoes') { <svg:circle cx="12" cy="5" r="1.6" /><svg:circle cx="12" cy="12" r="1.6" /><svg:circle cx="12" cy="19" r="1.6" /> }
      @case ('menu') { <svg:circle cx="5" cy="12" r="1.4" /><svg:circle cx="12" cy="12" r="1.4" /><svg:circle cx="19" cy="12" r="1.4" /> }
      @case ('carteira') { <svg:path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h13A2.5 2.5 0 0 1 21 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5z" /><svg:path d="M16 12h2" /><svg:path d="M3 9h18" /> }
      @case ('laboratorio') { <svg:path d="M9 3h6" /><svg:path d="M10 3v6L4.6 18.2A1.9 1.9 0 0 0 6.2 21h11.6a1.9 1.9 0 0 0 1.6-2.8L14 9V3" /><svg:path d="M7 15h10" /> }
      @case ('comparar') { <svg:path d="M4 20V10" /><svg:path d="M10 20V4" /><svg:path d="M16 20v-7" /><svg:path d="M22 20H2" /> }
      @case ('recibo') { <svg:path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><svg:path d="M9 8h6" /><svg:path d="M9 12h6" /> }
    }
  `,
})
export class IconeComponent {
  readonly appIcone = input.required<NomeIcone>();
}
