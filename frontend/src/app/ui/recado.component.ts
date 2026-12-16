import { afterNextRender, Component, ElementRef, inject, input } from '@angular/core';

/** Recado rápido. Usa popover para aparecer também por cima de um painel aberto. */
@Component({
  selector: 'app-recado',
  host: { class: 'recado', popover: 'manual', '[class.aviso-ok]': "tipo() === 'aviso-ok'", '[class.aviso-alerta]': "tipo() === 'aviso-alerta'", '[class.aviso-erro]': "tipo() === 'aviso-erro'", '[attr.role]': "tipo() === 'aviso-erro' ? 'alert' : 'status'" },
  template: `{{ texto() }}`,
})
export class RecadoComponent {
  readonly tipo = input.required<string>();
  readonly texto = input.required<string>();
  constructor() {
    const el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    afterNextRender(() => el.showPopover?.());
  }
}
