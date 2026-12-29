import { Component, computed, input } from '@angular/core';
import { blocosDeTexto } from '../core/agente';

/** Texto escrito pelo modelo: títulos, listas e negrito, sem nunca virar HTML. */
@Component({
  selector: 'app-texto-agente',
  template: `
    @for (b of blocos(); track $index) {
      @switch (b.tipo) {
        @case ('titulo') { <h3>@for (t of b.trechos; track $index) {<span>{{ t.texto }}</span>}</h3> }
        @case ('lista') { <ul>@for (i of b.itens; track $index) { <li>@for (t of i; track $index) {@if (t.forte) {<strong>{{ t.texto }}</strong>} @else {<span>{{ t.texto }}</span>}}</li> }</ul> }
        @default { <p>@for (t of b.trechos; track $index) {@if (t.forte) {<strong>{{ t.texto }}</strong>} @else {<span>{{ t.texto }}</span>}}</p> }
      }
    }
  `,
  styles: `
    :host { display: block; font-size: 14px; line-height: 1.55; overflow-wrap: anywhere; }
    span, strong { white-space: pre-wrap; }
    h3 { margin: 16px 0 4px; font-size: 15px; letter-spacing: 0; text-transform: none; color: var(--cor-texto); } h3:first-child { margin-top: 0; }
    p { margin: 0 0 8px; } ul { margin: 0 0 8px; padding-left: 18px; } li { margin: 3px 0; }
    :host > :last-child { margin-bottom: 0; }
  `,
})
export class TextoAgenteComponent {
  readonly texto = input.required<string>();
  protected readonly blocos = computed(() => blocosDeTexto(this.texto()));
}
