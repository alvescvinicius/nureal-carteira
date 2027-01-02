import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SinaisService } from '../core/sinais';

export type AbaLab = 'ordens' | 'cenarios' | 'simulador' | 'estrategias' | 'comparar' | 'agente';

/** As áreas do Laboratório, iguais no topo de cada uma: o que decidir hoje, os cenários, onde testar, as regras, a comparação e as pesquisas do agente. */
@Component({
  selector: 'app-lab-abas',
  imports: [RouterLink],
  template: `
    <nav class="lab-abas" aria-label="Áreas do Laboratório">
      @for (a of abas; track a.id) {
        <a [routerLink]="a.rota" [queryParams]="a.q" [class.ativo]="atual() === a.id" [attr.aria-current]="atual() === a.id ? 'page' : null">{{ a.rotulo }}@if (a.id === 'ordens' && n()) { <b class="selo-contagem">{{ n() }}</b> }</a>
      }
    </nav>
  `,
  styles: `
    :host { display: block; margin-bottom: 12px; }
    .lab-abas { display: grid; grid-template-columns: repeat(6, auto); justify-content: space-between; border-bottom: 1px solid var(--cor-borda); }
    a { display: flex; align-items: center; justify-content: center; gap: 5px; min-height: 44px; margin-bottom: -1px; border-bottom: 2px solid transparent; color: var(--cor-texto-suave); font-size: 13px; font-weight: 600; text-decoration: none; white-space: nowrap; }
    a.ativo { color: var(--cor-texto); border-color: var(--cor-acao); }
    a:focus-visible { outline: 2px solid var(--cor-acao-forte); outline-offset: -2px; }
    @media (max-width: 600px) { a { font-size: 12px; letter-spacing: -0.01em; } } @media (max-width: 360px) { a { font-size: 11px; } }
    @media (min-width: 900px) { .lab-abas { display: flex; justify-content: flex-start; gap: 28px; } a { font-size: 14px; } }
  `,
})
export class LabAbasComponent {
  readonly atual = input.required<AbaLab>();
  private readonly sinais = inject(SinaisService);
  protected readonly n = computed(() => this.sinais.semDecisao());
  protected readonly abas: { id: AbaLab; rotulo: string; rota: string; q?: Record<string, string> }[] = [
    { id: 'ordens', rotulo: 'Ordens', rota: '/ordens' },
    { id: 'cenarios', rotulo: 'Cenários', rota: '/laboratorio' },
    { id: 'simulador', rotulo: 'Simulador', rota: '/laboratorio/simulador' },
    { id: 'estrategias', rotulo: 'Estratégias', rota: '/laboratorio', q: { ver: 'estrategias' } },
    { id: 'comparar', rotulo: 'Comparar', rota: '/comparador' },
    { id: 'agente', rotulo: 'Agente', rota: '/laboratorio/agente' },
  ];
}
