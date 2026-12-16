import { Component, input } from '@angular/core';
import { Formato } from './formato';
import { ValorComponent } from './valor.component';

export interface ItemFaixa { rotulo: string; valor: unknown; formato?: Formato; }

/**
 * O número principal da tela (fundo preto Nureal), com a variação e uma faixa de números de apoio.
 * Uso: <ui-destaque rotulo="Patrimônio" [valor]="s.mercado" [variacao]="s.resultado" [variacaoPct]="s.rent" legenda="neste mês" [faixa]="itens" />
 */
@Component({
  selector: 'ui-destaque',
  imports: [ValorComponent],
  host: { class: 'destaque' },
  template: `
    <div class="rotulo">{{ rotulo() }}</div>
    <div class="valor"><ui-valor [valor]="valor()" [formato]="formato()" /></div>
    @if (variacao() !== null) {
      <div class="variacao">
        <ui-valor [valor]="variacao()" formato="brl-sinal" />@if (variacaoPct() !== null) { · <ui-valor [valor]="variacaoPct()" formato="pct-sinal" /> }
        @if (legenda()) { <span class="suave">{{ legenda() }}</span> }
      </div>
    }
    <ng-content />
    @if (faixa().length) {
      <div class="faixa">
        @for (f of faixa(); track f.rotulo) {
          <div><span>{{ f.rotulo }}</span><b><ui-valor [valor]="f.valor" [formato]="f.formato ?? 'brl'" /></b></div>
        }
      </div>
    }
  `,
  styles: `:host { display: block; } .variacao .suave { margin-left: 4px; }`,
})
export class DestaqueComponent {
  readonly rotulo = input.required<string>();
  readonly valor = input<unknown>(null);
  readonly formato = input<Formato>('brl');
  readonly variacao = input<number | null>(null);
  readonly variacaoPct = input<number | null>(null);
  readonly legenda = input('');
  readonly faixa = input<ItemFaixa[]>([]);
}
