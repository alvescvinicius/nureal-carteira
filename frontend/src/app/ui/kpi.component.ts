import { Component, input } from '@angular/core';
import { Formato } from './formato';
import { ValorComponent } from './valor.component';

/**
 * Indicador: rótulo, número grande e uma linha de apoio.
 * Dentro de <section class="grid kpis">, o primeiro sai em destaque (preto Nureal); no celular a grade vira lista.
 * Uso: <ui-kpi rotulo="Proventos" [valor]="s.proventos" formato="brl" sub="à parte do resultado" />
 *      Linha de apoio com conteúdo próprio: <ui-kpi …><span sub>…</span></ui-kpi>
 */
@Component({
  selector: 'ui-kpi',
  imports: [ValorComponent],
  host: { class: 'card kpi' },
  template: `
    <div class="rotulo">{{ rotulo() }}</div>
    <div class="valor"><ui-valor [valor]="valor()" [formato]="formato()" /></div>
    <div class="sub">@if (sub()) {{{ sub() }}}<ng-content select="[sub]" /></div>
  `,
  styles: `:host { display: block; }`,
})
export class KpiComponent {
  readonly rotulo = input.required<string>();
  readonly valor = input<unknown>(null);
  readonly formato = input<Formato>('brl');
  readonly sub = input('');
}
