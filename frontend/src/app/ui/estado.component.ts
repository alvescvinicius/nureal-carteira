import { Component, input } from '@angular/core';
import { msgErro } from '../core/api.service';

/** Mostra "carregando" e erro de uma chamada à API. */
@Component({
  selector: 'app-estado',
  template: `
    @if (erro()) {
      <div class="aviso aviso-erro">{{ mensagem() }}</div>
    } @else if (carregando()) {
      <p class="carregando">Carregando…</p>
    }
  `,
})
export class EstadoComponent {
  readonly carregando = input(false);
  readonly erro = input<unknown>(null);
  protected mensagem = () => msgErro(this.erro());
}
