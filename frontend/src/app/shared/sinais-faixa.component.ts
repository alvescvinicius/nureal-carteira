import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { descreverSinal, SinaisService, SinalEstrategia } from '../core/sinais';

/** Faixa no topo das telas com as ordens das estratégias e a prévia do pregão, até a pessoa dar "Ciente". */
@Component({
  selector: 'app-sinais-faixa',
  imports: [RouterLink],
  template: `
    @if (sinais.mostrarFaixa() && sinais.dados(); as d) {
      <div class="sinais-faixa-container">
      <details class="aviso aviso-alerta sinais-faixa">
        <summary><span class="resumo"><strong>Estratégias:</strong> {{ resumo() }}</span></summary>
        @if (d.confirmados.length) {
          <p><strong>Para o próximo pregão</strong> (decididas no último fechamento)</p>
          <ul>@for (s of d.confirmados; track $index) { <li><a [routerLink]="['/laboratorio', s.cenarioId]">{{ s.cenario }}</a> · {{ s.estrategia }}: <b>{{ texto(s) }}</b> <small>{{ s.motivo }}</small></li> }</ul>
        }
        @if (d.previa.length) {
          <p><strong>Prévia de hoje</strong>@if (hora(); as h) { (cotações das {{ h }})}: o que as estratégias decidiriam se o pregão fechasse agora. Só vira ordem com o fechamento, às 19h.</p>
          <ul>@for (s of d.previa; track $index) { <li><a [routerLink]="['/laboratorio', s.cenarioId]">{{ s.cenario }}</a> · {{ s.estrategia }}: <b>{{ texto(s) }}</b> <small>{{ s.motivo }}</small></li> }</ul>
        }
        <div class="acoes"><a class="btn btn-mini" routerLink="/ordens" (click)="sinais.ciente()">Ver fila</a><button class="btn btn-mini" type="button" (click)="sinais.ciente()">Ciente</button></div>
      </details>
      <button class="fechar-faixa" type="button" aria-label="Fechar aviso de estratégias" title="Fechar aviso" (click)="sinais.fecharFaixa()">×</button>
      </div>
    }
  `,
  styles: `
    .sinais-faixa-container { position: relative; }
    .sinais-faixa { padding-right: 48px; }
    .fechar-faixa { position: absolute; top: 4px; right: 4px; width: 40px; height: 40px; border: 0; border-radius: 8px; background: transparent; color: var(--cor-texto-suave); font-size: 24px; cursor: pointer; }
    .fechar-faixa:focus-visible { outline: 2px solid currentColor; outline-offset: -3px; }
    .sinais-faixa ul { margin: 4px 0 8px; padding-left: 18px; }
    .sinais-faixa li { margin: 2px 0; }
    .sinais-faixa small { color: var(--cor-texto-suave); }
    .sinais-faixa p { margin: 6px 0 0; }
  `,
})
export class SinaisFaixaComponent {
  protected readonly sinais = inject(SinaisService);
  protected readonly texto = descreverSinal;
  protected readonly hora = computed(() => this.sinais.dados()?.cotacoesDe?.slice(11, 16) ?? null);
  protected readonly resumo = computed(() => {
    const d = this.sinais.dados();
    if (!d) return '';
    const n = (l: SinalEstrategia[], um: string, varios: string) => (l.length === 1 ? `1 ${um}` : `${l.length} ${varios}`);
    return [
      d.confirmados.length ? `${n(d.confirmados, 'ordem', 'ordens')} para o próximo pregão` : '',
      d.previa.length ? `${n(d.previa, 'sinal', 'sinais')} na prévia de hoje` : '',
    ].filter(Boolean).join(' · ');
  });
}
