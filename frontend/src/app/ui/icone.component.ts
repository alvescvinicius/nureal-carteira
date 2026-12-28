import { Component, input } from '@angular/core';

/** Todos os ícones do app. Traço de 24×24; espessura e tamanho vêm do CSS de quem usa. */
export type NomeIcone =
  | 'voltar' | 'avancar' | 'fechar' | 'mais' | 'atualizar' | 'recarregar' | 'buscar' | 'filtro' | 'ajustes' | 'editar'
  | 'opcoes' | 'menu' | 'carteira' | 'laboratorio' | 'comparar' | 'recibo' | 'ordens'
  | 'inicio' | 'movimentacoes' | 'importar' | 'configuracoes' | 'sair' | 'tendencia' | 'percentual' | 'moeda' | 'etiqueta'
  | 'patrimonio' | 'relogio' | 'ordenar' | 'acima' | 'abaixo' | 'olho' | 'olho-fechado' | 'sol' | 'lua';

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
      @case ('ordens') { <svg:path d="M9 6h11" /><svg:path d="M9 12h11" /><svg:path d="M9 18h11" /><svg:path d="m3 6 1.5 1.5L7 5" /><svg:path d="m3 12 1.5 1.5L7 11" /><svg:path d="M4 18h1" /> }
      @case ('comparar') { <svg:path d="M4 20V10" /><svg:path d="M10 20V4" /><svg:path d="M16 20v-7" /><svg:path d="M22 20H2" /> }
      @case ('inicio') { <svg:path d="M3 10.5 12 3l9 7.5" /><svg:path d="M5 9.5V20h5v-6h4v6h5V9.5" /> }
      @case ('movimentacoes') { <svg:path d="M7 4 3 8l4 4" /><svg:path d="M3 8h14" /><svg:path d="m17 12 4 4-4 4" /><svg:path d="M21 16H7" /> }
      @case ('importar') { <svg:path d="M12 15V3" /><svg:path d="m7 8 5-5 5 5" /><svg:path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" /> }
      @case ('configuracoes') { <svg:circle cx="12" cy="12" r="3" /><svg:path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /> }
      @case ('sair') { <svg:path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><svg:path d="m16 17 5-5-5-5" /><svg:path d="M21 12H9" /> }
      @case ('tendencia') { <svg:path d="m3 17 6-6 4 4 8-8" /><svg:path d="M14 7h7v7" /> }
      @case ('percentual') { <svg:path d="M19 5 5 19" /><svg:circle cx="6.5" cy="6.5" r="2.5" /><svg:circle cx="17.5" cy="17.5" r="2.5" /> }
      @case ('moeda') { <svg:circle cx="12" cy="12" r="9" /><svg:path d="M15 9.5c-.5-1-1.6-1.5-3-1.5-1.7 0-3 .9-3 2s1.3 1.7 3 2 3 .9 3 2-1.3 2-3 2c-1.4 0-2.5-.5-3-1.5" /><svg:path d="M12 6v2M12 16v2" /> }
      @case ('etiqueta') { <svg:path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z" /><svg:circle cx="7.5" cy="7.5" r="1.5" /> }
      @case ('patrimonio') { <svg:path d="M3 21h18" /><svg:path d="M5 21V10M9.5 21V10M14.5 21V10M19 21V10" /><svg:path d="M12 3 3 8h18z" /> }
      @case ('relogio') { <svg:circle cx="12" cy="12" r="9" /><svg:path d="M12 7v5l3 2" /> }
      @case ('ordenar') { <svg:path d="m8 9 4-4 4 4" /><svg:path d="m16 15-4 4-4-4" /> }
      @case ('acima') { <svg:path d="m7 14 5-5 5 5" /> }
      @case ('abaixo') { <svg:path d="m7 10 5 5 5-5" /> }
      @case ('olho') { <svg:path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><svg:circle cx="12" cy="12" r="3" /> }
      @case ('olho-fechado') { <svg:path d="M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-2.6 3.5M6.6 6.6C3.7 8.5 2 12 2 12s3.6 7 10 7a10 10 0 0 0 5.4-1.6" /><svg:path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /><svg:path d="m3 3 18 18" /> }
      @case ('sol') { <svg:circle cx="12" cy="12" r="4" /><svg:path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /> }
      @case ('lua') { <svg:path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7z" /> }
      @case ('recibo') { <svg:path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><svg:path d="M9 8h6" /><svg:path d="M9 12h6" /> }
    }
  `,
})
export class IconeComponent {
  readonly appIcone = input.required<NomeIcone>();
}
