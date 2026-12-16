import { Component, input } from '@angular/core';

/**
 * Cartão de conteúdo com título opcional e ações à direita do título.
 * Uso: <ui-cartao titulo="Por classe de ativo"><button acoes …>Exportar</button> …conteúdo… </ui-cartao>
 */
@Component({
  selector: 'ui-cartao',
  host: { class: 'card' },
  template: `
    @if (titulo()) {
      <div class="titulo-lista"><h2>{{ titulo() }}</h2><div class="acoes"><ng-content select="[acoes]" /></div></div>
    }
    <ng-content />
  `,
  styles: `:host { display: block; }`,
})
export class CartaoComponent {
  readonly titulo = input('');
}
