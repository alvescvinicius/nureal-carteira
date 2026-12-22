import { Component, computed, input, output } from '@angular/core';

/** Rodapé compacto de lista: quatro resultados por tela no celular, sem rolagem interna. */
@Component({
  selector: 'app-paginacao',
  template: `
    <nav class="controles-pagina" [attr.aria-label]="'Paginação de ' + rotulo()">
      <span>{{ inicio() }}–{{ fim() }} de {{ total() }} {{ rotulo() }}</span>
      <button class="btn btn-mini" type="button" aria-label="Página anterior" [disabled]="pagina() === 0" (click)="paginaChange.emit(pagina() - 1)">‹</button>
      <b>{{ pagina() + 1 }} / {{ paginas() }}</b>
      <button class="btn btn-mini" type="button" aria-label="Próxima página" [disabled]="pagina() + 1 >= paginas()" (click)="paginaChange.emit(pagina() + 1)">›</button>
    </nav>
  `,
})
export class PaginacaoComponent {
  readonly total = input.required<number>();
  readonly pagina = input.required<number>();
  readonly tamanho = input(4);
  readonly rotulo = input('itens');
  readonly paginaChange = output<number>();
  protected readonly paginas = computed(() => Math.max(1, Math.ceil(this.total() / this.tamanho())));
  protected readonly inicio = computed(() => this.total() ? this.pagina() * this.tamanho() + 1 : 0);
  protected readonly fim = computed(() => Math.min((this.pagina() + 1) * this.tamanho(), this.total()));
}
