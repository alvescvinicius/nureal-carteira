import { Component, computed, contentChild, inject, input, TemplateRef } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { PreferenciasPaineis } from '../core/preferencias-paineis';
import { IconeComponent } from './icone.component';
import { EstadoPainel } from '../core/estado-painel';

@Component({
  selector: 'app-painel-recolhivel',
  imports: [NgTemplateOutlet, IconeComponent],
  template: `
    @if (estado() === 'oculto') {
      <button class="restaurar" type="button" (click)="definir('aberto')">＋ Mostrar {{ titulo() }}</button>
    } @else {
      <section class="card painel" [class.recolhido]="estado() === 'recolhido'">
        <header class="cabecalho">
          <button class="alternar" type="button" [attr.aria-expanded]="estado() === 'aberto'" [attr.aria-controls]="chave() + '-conteudo'" (click)="definir(estado() === 'aberto' ? 'recolhido' : 'aberto')">
            <strong>{{ titulo() }}</strong>
            @if (resumo() && estado() !== 'aberto') { <small>{{ resumo() }}</small> }
            <svg [appIcone]="estado() === 'aberto' ? 'acima' : 'abaixo'" aria-hidden="true"></svg>
          </button>
        </header>
        <div [id]="chave() + '-conteudo'" [hidden]="estado() !== 'aberto'">
          @if (estado() === 'aberto') { <ng-container [ngTemplateOutlet]="conteudo() ?? null" /> }
        </div>
      </section>
    }
  `,
  styles: `
    :host { display:block; min-width:0; margin-bottom:12px; }
    .card.painel { margin:0; min-width:0; }
    .cabecalho { display:flex; align-items:center; gap:4px; margin:-4px -4px 8px; }
    .card.recolhido { padding:4px 10px; }
    .recolhido .cabecalho { margin:0; }
    button { background:none; border:0; color:var(--cor-texto); cursor:pointer; font:inherit; }
    .alternar { display:flex; flex:1; min-width:0; align-items:center; justify-content:space-between; gap:8px; text-align:left; min-height:40px; padding:4px; }
    .alternar strong { flex:1; font-size:15px; font-weight:650; letter-spacing:-.01em; }
    .alternar small { color:var(--cor-texto-suave); font-size:12px; }
    .alternar svg { flex:none; width:20px; height:20px; fill:none; stroke:var(--cor-texto-suave); stroke-width:2; stroke-linecap:round; stroke-linejoin:round; }
    .restaurar { color:var(--cor-acao-forte); min-height:36px; padding:4px 8px; font-size:12px; text-align:left; }
    button:focus-visible { outline:2px solid var(--cor-acao-forte); outline-offset:-2px; border-radius:6px; }
  `,
})
export class PainelRecolhivelComponent {
  readonly chave = input.required<string>();
  readonly titulo = input.required<string>();
  readonly padrao = input<EstadoPainel>('aberto');
  /** Texto curto à direita do título quando o painel está recolhido. */
  readonly resumo = input('');
  protected readonly conteudo = contentChild(TemplateRef);
  private readonly preferencias = inject(PreferenciasPaineis);
  protected readonly estado = computed(() => this.preferencias.estado(this.chave(), this.padrao()));
  protected definir(estado: EstadoPainel) { this.preferencias.definir(this.chave(), estado); }
}
