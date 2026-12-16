import { Component, input, output } from '@angular/core';
import { Opcao } from '../core/periodo';

/** Controle segmentado (período, visão da lista…): todas as opções visíveis, sem rolar para o lado. */
@Component({
  selector: 'app-segmentos',
  template: `
    <div class="segmentos" role="group" [attr.aria-label]="rotulo()">
      @for (o of opcoes(); track o.id) {
        <button type="button" [class.ativo]="valor() === o.id" [attr.aria-pressed]="valor() === o.id" (click)="valorChange.emit(o.id)">{{ o.rotulo }}</button>
      }
    </div>
  `,
})
export class SegmentosComponent<T extends string> {
  readonly opcoes = input.required<readonly Opcao<T>[]>();
  /** Quem usa é que decide o que fica marcado: sem cópia local, o botão aceso é sempre o valor de verdade. */
  readonly valor = input.required<T>();
  readonly valorChange = output<T>();
  readonly rotulo = input('Período');
}
