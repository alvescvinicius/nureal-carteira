import { afterNextRender, Component, ElementRef, inject, input } from '@angular/core';

let proximo = 0;

/**
 * Campo de formulário: rótulo, controle (input, select ou textarea projetado) e, se houver, ajuda ou erro.
 * O rótulo é ligado ao controle sozinho (for/id), para leitores de tela e para o toque no rótulo focar o campo.
 * Uso: <ui-campo rotulo="Quantidade" ajuda="Em cotas"><input type="number" inputmode="decimal" /></ui-campo>
 */
@Component({
  selector: 'ui-campo',
  host: { class: 'campo' },
  template: `
    <label [attr.for]="id">{{ rotulo() }}</label>
    <ng-content />
    @if (erro()) {
      <small class="campo-erro" role="alert">{{ erro() }}</small>
    } @else if (ajuda()) {
      <small class="suave">{{ ajuda() }}</small>
    }
  `,
  styles: `.campo-erro { color: var(--cor-negativo); }`,
})
export class CampoComponent {
  readonly rotulo = input.required<string>();
  readonly ajuda = input('');
  readonly erro = input('');
  protected id = `campo-${++proximo}`;

  constructor() {
    const el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    afterNextRender(() => {
      const controle = el.querySelector<HTMLElement>('input, select, textarea');
      if (!controle) return;
      if (controle.id) this.id = controle.id;
      else controle.id = this.id;
      el.querySelector('label')?.setAttribute('for', this.id);
    });
  }
}
