import { Component, input, model } from '@angular/core';
import { Opcao } from '../core/periodo';

/** Controle segmentado (período, visão da lista…): todas as opções visíveis, sem rolar para o lado. */
@Component({
  selector: 'app-segmentos',
  template: `
    <div class="segmentos" role="group" [attr.aria-label]="rotulo()">
      @for (o of opcoes(); track o.id) {
        <button type="button" [class.ativo]="valor() === o.id" [attr.aria-pressed]="valor() === o.id" (click)="valor.set(o.id)">{{ o.rotulo }}</button>
      }
    </div>
  `,
})
export class SegmentosComponent<T extends string> {
  readonly opcoes = input.required<readonly Opcao<T>[]>();
  readonly valor = model.required<T>();
  readonly rotulo = input('Período');
}
