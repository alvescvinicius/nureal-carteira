import { afterNextRender, Component, computed, ElementRef, inject, output, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { API } from '../core/api.service';
import { recurso } from '../core/atualizacao';
import { Ativo, NOME_TIPO } from '../core/models';
import { IconeComponent, NomeIcone } from '../ui/icone.component';
import { ITENS_MENU } from './navegacao';

interface Resultado { rota: string; titulo: string; detalhe: string; icone: NomeIcone | null; sigla?: string; tipo?: string; }

const sem = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Busca rápida (Ctrl+K): telas do app e ativos da carteira. Setas escolhem, Enter abre, Esc fecha. */
@Component({
  selector: 'app-paleta',
  imports: [IconeComponent],
  template: `
    <dialog #d class="paleta" aria-label="Buscar" (cancel)="$event.preventDefault(); fechar.emit()" (click)="fora($event)">
      <div class="paleta-busca">
        <svg appIcone="buscar"></svg>
        <input #campo type="search" placeholder="Buscar ativo, tela ou operação…" autocomplete="off" spellcheck="false"
          [value]="termo()" (input)="termo.set(campo.value); escolhido.set(0)" (keydown)="teclas($event)" />
        <kbd>Esc</kbd>
      </div>
      <ul class="paleta-lista" role="listbox">
        @for (r of resultados(); track r.rota; let i = $index) {
          @if (i === 0 || resultados()[i - 1].icone !== null !== (r.icone !== null)) {
            <li class="paleta-grupo">{{ r.icone ? 'Telas' : 'Ativos' }}</li>
          }
          <li role="option" [attr.aria-selected]="i === escolhido()" [class.escolhido]="i === escolhido()"
            (mouseenter)="escolhido.set(i)" (click)="abrir(r)">
            @if (r.icone) { <span class="paleta-icone"><svg [appIcone]="r.icone"></svg></span> }
            @else { <span class="sigla t-{{ r.tipo }}">{{ r.sigla }}</span> }
            <span class="paleta-texto"><b>{{ r.titulo }}</b><small>{{ r.detalhe }}</small></span>
            <svg appIcone="avancar" class="paleta-ir"></svg>
          </li>
        } @empty {
          <li class="paleta-vazio">Nada encontrado para "{{ termo() }}".</li>
        }
      </ul>
      <footer class="paleta-rodape"><span><kbd>↑</kbd><kbd>↓</kbd> navegar</span><span><kbd>Enter</kbd> abrir</span></footer>
    </dialog>
  `,
})
export class PaletaComponent {
  readonly fechar = output<void>();
  private readonly router = inject(Router);
  private readonly d = viewChild.required<ElementRef<HTMLDialogElement>>('d');
  private readonly campo = viewChild.required<ElementRef<HTMLInputElement>>('campo');
  protected readonly termo = signal('');
  protected readonly escolhido = signal(0);
  private readonly ativos = recurso<Ativo[]>(() => `${API}/ativos`);

  protected readonly resultados = computed<Resultado[]>(() => {
    const q = sem(this.termo().trim());
    const telas = ITENS_MENU.filter((i) => !q || sem(`${i.rotulo} ${i.busca ?? ''}`).includes(q)).map((i) => ({
      rota: i.rota, titulo: i.rotulo, detalhe: 'Ir para a tela', icone: i.icone,
    }));
    const ativos = (this.ativos.value() ?? [])
      .filter((a) => !a.ignorado && (!q || sem(`${a.ticker} ${a.nome}`).includes(q)))
      .sort((a, b) => (q && sem(a.ticker).startsWith(q) ? -1 : 0) - (q && sem(b.ticker).startsWith(q) ? -1 : 0) || a.ticker.localeCompare(b.ticker))
      .slice(0, q ? 8 : 5)
      .map((a) => ({ rota: `/carteira/${a.ticker}`, titulo: a.ticker, detalhe: [a.nome, NOME_TIPO[a.tipo]].filter(Boolean).join(' · '), icone: null, sigla: a.ticker.slice(0, 2), tipo: a.tipo }));
    // Quem digita um código quer o ativo primeiro
    return q && ativos.length && sem(ativos[0].titulo).startsWith(q) ? [...ativos, ...telas] : [...telas, ...ativos];
  });

  constructor() {
    afterNextRender(() => {
      this.d().nativeElement.showModal();
      this.campo().nativeElement.focus();
    });
  }

  protected teclas(e: KeyboardEvent) {
    const n = this.resultados().length;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.escolhido.update((i) => (i + 1) % Math.max(n, 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.escolhido.update((i) => (i - 1 + n) % Math.max(n, 1)); }
    else if (e.key === 'Enter') {
      const r = this.resultados()[this.escolhido()];
      if (r) this.abrir(r);
    }
    if (e.key.startsWith('Arrow')) queueMicrotask(() => this.d().nativeElement.querySelector('.escolhido')?.scrollIntoView({ block: 'nearest' }));
  }

  protected abrir(r: Resultado) {
    this.fechar.emit();
    void this.router.navigateByUrl(r.rota);
  }

  protected fora(e: MouseEvent) {
    if (e.target === this.d().nativeElement) this.fechar.emit();
  }
}
