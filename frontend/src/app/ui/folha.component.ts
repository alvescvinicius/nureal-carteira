import { afterNextRender, Component, ElementRef, input, OnDestroy, output, viewChild } from '@angular/core';
import { IconeComponent } from './icone.component';

/**
 * Painel: no celular sobe de baixo (arraste para baixo, toque fora ou "voltar" fecham); no computador é uma janela no centro.
 * Uso: @if (aberta()) { <app-folha titulo="…" (fechar)="aberta.set(false)"> … <div rodape>botões</div> </app-folha> }
 */
@Component({
  selector: 'app-folha',
  imports: [IconeComponent],
  template: `
    <dialog #d class="folha" [class.folha-tela-cheia]="telaCheia()" [attr.aria-label]="titulo()" (cancel)="$event.preventDefault(); fechar.emit()" (close)="fechar.emit()" (click)="fora($event)">
      <div class="folha-caixa">
        <header class="folha-topo" (touchstart)="pegar($event)" (touchmove)="mover($event)" (touchend)="soltar()" (touchcancel)="soltar()">
          <span class="folha-alca"></span>
          <h2>{{ titulo() }}</h2>
          <button class="btn-icone" type="button" aria-label="Fechar" (click)="fechar.emit()"><svg appIcone="fechar"></svg></button>
        </header>
        <div class="folha-corpo"><ng-content /></div>
        <footer class="folha-rodape"><ng-content select="[rodape]" /></footer>
      </div>
    </dialog>
  `,
})
export class FolhaComponent implements OnDestroy {
  readonly titulo = input.required<string>();
  readonly telaCheia = input(false);
  readonly fechar = output<void>();
  private readonly d = viewChild.required<ElementRef<HTMLDialogElement>>('d');
  private inicio: number | null = null;
  private dy = 0;

  constructor() {
    afterNextRender(() => {
      const d = this.d().nativeElement;
      d.showModal();
      // sem isto o navegador foca o primeiro campo e o teclado do celular abre sozinho
      if (matchMedia('(pointer: coarse)').matches) (document.activeElement as HTMLElement | null)?.blur();
    });
  }
  ngOnDestroy() {
    const d = this.d().nativeElement;
    if (d.open) d.close();
  }
  protected fora(e: MouseEvent) {
    if (e.target === this.d().nativeElement) this.fechar.emit();
  }
  private get caixa() {
    return this.d().nativeElement;
  }
  protected pegar(e: TouchEvent) {
    this.inicio = e.touches[0].clientY;
    this.dy = 0;
  }
  protected mover(e: TouchEvent) {
    if (this.inicio === null) return;
    this.dy = Math.max(0, e.touches[0].clientY - this.inicio);
    e.preventDefault();
    this.caixa.style.transition = 'none';
    this.caixa.style.transform = `translateY(${this.dy}px)`;
  }
  protected soltar() {
    if (this.inicio === null) return;
    this.inicio = null;
    this.caixa.style.transition = '';
    this.caixa.style.transform = '';
    if (this.dy > 90) this.fechar.emit();
  }
}
