import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SinaisService } from '../../core/sinais';
import { IconeComponent } from '../../ui/icone.component';

type EstadoExecucao = 'oculto' | 'vazio' | 'previa' | 'pendente';

/**
 * Uma linha com a situação das ordens do próximo pregão e o atalho para a fila (/ordens).
 * Não aparece quando nenhum cenário manda ordens para a carteira real: a Carteira não empurra o Laboratório.
 */
@Component({
  selector: 'app-execucao-card',
  imports: [RouterLink, IconeComponent],
  template: `
    @if (estado() !== 'oculto') {
      <a class="execucao" [class.alerta]="estado() === 'pendente'" routerLink="/ordens" [queryParams]="estado() === 'vazio' ? { aba: 'executadas' } : {}">
        <span class="texto">
          <b>Próximo pregão: {{ titulo() }}</b>
          @if (detalhe(); as d) { <small>{{ d }}</small> }
        </span>
        <span class="cta">{{ cta() }}<svg appIcone="avancar"></svg></span>
      </a>
    }
  `,
  styles: `
    :host { display: block; }
    .execucao { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px;
      border: 1px solid var(--cor-borda); border-radius: var(--raio-m); background: var(--cor-superficie); color: var(--cor-texto); text-decoration: none; }
    .execucao:hover { text-decoration: none; border-color: var(--cor-borda-forte); }
    .execucao.alerta { border-left: 3px solid var(--cor-alerta); padding-left: 14px; }
    .texto { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    b { font-size: 14px; font-weight: 600; }
    .execucao:not(.alerta) b { font-weight: 500; color: var(--cor-texto-medio); }
    small { font-size: 12px; color: var(--cor-texto-suave); }
    .cta { display: inline-flex; align-items: center; gap: 2px; flex: none; font-size: 13px; font-weight: 600; color: var(--cor-acao-forte); }
    .cta svg { width: 16px; height: 16px; stroke: currentColor; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  `,
})
export class ExecucaoCardComponent {
  private readonly sinais = inject(SinaisService);

  protected readonly estado = computed<EstadoExecucao>(() => {
    const d = this.sinais.dados();
    if (!d || d.temCenarioPromovido === false) return 'oculto';
    if (d.confirmados.length) return 'pendente';
    return d.previa.length ? 'previa' : 'vazio';
  });

  protected readonly titulo = computed(() => {
    const n = this.sinais.dados()?.confirmados.length ?? 0;
    return n === 0 ? 'nenhuma ordem' : n === 1 ? '1 ordem' : `${n} ordens`;
  });

  protected readonly detalhe = computed(() => {
    const d = this.sinais.dados();
    if (!d) return null;
    if (this.estado() === 'previa') return d.previa.length === 1 ? '1 sinal na prévia de hoje' : `${d.previa.length} sinais na prévia de hoje`;
    if (this.estado() !== 'pendente') return null;
    const conta = (t: string) => d.confirmados.filter((s) => s.tipo === t).length;
    const partes: [number, string, string][] = [[conta('COMPRA'), 'compra', 'compras'], [conta('VENDA'), 'venda', 'vendas'], [conta('APORTE'), 'aporte', 'aportes']];
    return partes.filter(([n]) => n).map(([n, um, varios]) => `${n} ${n === 1 ? um : varios}`).join(', ');
  });

  protected readonly cta = computed(() => ({ oculto: '', vazio: 'Histórico', previa: 'Ver prévia', pendente: 'Ver fila' })[this.estado()]);
}
