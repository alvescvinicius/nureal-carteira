import { Component, computed, input } from '@angular/core';
import { classeSinal, Formato, formatar } from './formato';

/**
 * Um valor formatado: dinheiro, percentual, quantidade ou data.
 * Com formato "-sinal", positivos ganham + e verde, negativos vermelho; com [seta], também ▲ / ▼
 * (assim o sinal não depende só da cor).
 * Uso: <ui-valor [valor]="p.resultado" formato="brl-sinal" seta />
 */
@Component({
  selector: 'ui-valor',
  host: { '[class]': 'classe()' },
  template: `@if (seta() && classe()) {<span class="seta-valor" aria-hidden="true">{{ classe() === 'pos' ? '▲' : '▼' }} </span>}{{ texto() }}`,
  styles: `.seta-valor { font-size: 0.75em; }`,
})
export class ValorComponent {
  readonly valor = input<unknown>(null);
  readonly formato = input<Formato>('texto');
  readonly seta = input(false, { transform: (v: boolean | '') => v !== false });
  protected readonly texto = computed(() => formatar(this.valor(), this.formato()));
  protected readonly classe = computed(() => classeSinal(this.valor(), this.formato()));
}
