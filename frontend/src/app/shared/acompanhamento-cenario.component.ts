import { Component, computed, input } from '@angular/core';
import { FORMATOS, sinalClasse } from '../core/formatos';
import { MonitoramentoCenario } from '../core/laboratorio';
import { PeriodoTela } from '../core/periodo';

@Component({
  selector: 'app-acompanhamento-cenario',
  imports: [...FORMATOS],
  template: `
    @let m = monitoramento();
    <div class="status">
      <span class="situacao" [class.em-dia]="m.situacao === 'em_dia' && !m.cotacoesAtrasadas.length" [class.atencao]="m.situacao === 'atrasado' || m.situacao === 'aguardando' || (m.situacao === 'em_dia' && m.cotacoesAtrasadas.length)">
        <span class="ponto-status"></span>{{ rotulo() }}
      </span>
      @if (m.processadoAte) { <span class="suave">Processado até {{ m.processadoAte | dataBr }}</span> }
    </div>
    @if (m.situacao === 'atrasado' || m.situacao === 'aguardando') {
      <p class="suave alerta-texto">Dia útil de referência: {{ m.ultimoPregao | dataBr }}. Aguardando processamento.</p>
    }
    @if (m.cotacoesAtrasadas.length && m.situacao !== 'arquivado' && m.situacao !== 'sem_estrategia') {
      <p class="suave alerta-texto">Cotações pendentes: {{ tickersPendentes() }}. Os dados podem estar incompletos.</p>
    }
    @if (m.erro) { <p class="neg alerta-texto">Última tentativa: {{ m.erro }}</p> }
    @if (!compacto() && m.ultimaExecucaoEm) { <p class="suave alerta-texto">Último processamento: {{ m.ultimaExecucaoEm.slice(0, 10) | dataBr }} às {{ m.ultimaExecucaoEm.slice(11, 16) }}</p> }
    @if (atividade(); as a) {
      <div class="movimento">
        <div><span>Compras</span><b>{{ a.compras }}</b></div>
        <div><span>Vendas</span><b>{{ a.vendas }}</b></div>
        <div><span>Registros da estratégia</span><b>{{ a.total }}</b></div>
        <div><span>Ordens pendentes</span><b>{{ m.pendentes }}</b></div>
      </div>
    }
    <div class="acompanhamento">
      <div class="linha-dupla"><b>Acompanhamento após {{ m.acompanhamento.desde | dataBr }}</b><span class="suave">{{ m.acompanhamento.operacoes.total }} registros</span></div>
      @if (m.acompanhamento.metricas; as d) {
        <div class="resultado">
          <div><span>Rentabilidade</span><b [class]="cls(d.rentabilidade)">{{ d.rentabilidade | pct:true }}</b></div>
          <div><span>Resultado bruto</span><b [class]="cls(d.resultado)">{{ d.resultado | brl:true }}</b></div>
          <div><span>CDI</span><b>{{ d.cdiPeriodo | pct:true }}</b></div>
          <div><span>Maior queda</span><b>{{ d.drawdownMaximo | pct }}</b></div>
        </div>
        @if (!compacto()) { <small class="suave">{{ d.diasUteis }} dias da série · {{ d.inicio | dataBr }} a {{ d.fim | dataBr }}</small> }
      } @else { <p class="suave alerta-texto">Ainda sem período suficiente após a criação ou o recálculo.</p> }
      @if (m.historicoRecalculadoEm) { <small class="suave">Histórico recalculado em {{ m.historicoRecalculadoEm.slice(0, 10) | dataBr }}.</small> }
    </div>
    <div class="recentes">
      <b>{{ compacto() ? 'Última operação registrada' : 'Últimas operações registradas' }}</b>
      @for (o of recentes(); track $index) {
        <div class="operacao">
          <div class="linha-dupla"><strong>{{ nomes[o.tipo] }} {{ o.ticker ?? '' }}</strong><strong>{{ o.valor | brl }}</strong></div>
          <div class="linha-dupla suave"><span>{{ o.estrategia }}</span><span>{{ o.data | dataBr }}</span></div>
          @if (!compacto() && o.motivo) { <small class="suave">{{ o.motivo }}</small> }
          @if (o.data <= m.acompanhamento.desde) { <small class="suave">Histórico anterior ao acompanhamento</small> }
        </div>
      } @empty { <p class="suave alerta-texto">Nenhuma operação de estratégia registrada.</p> }
    </div>
  `,
  styles: `
    :host { display:block; font-size:12px; min-width:0; font-variant-numeric:tabular-nums; }
    .status { display:flex; align-items:center; flex-wrap:wrap; gap:6px 12px; margin:6px 0 10px; }
    .situacao { font-weight:600; display:inline-flex; align-items:center; gap:6px; color:var(--cor-texto-medio); }
    .situacao.em-dia { color:var(--cor-positivo-texto); }
    .situacao.atencao { color:var(--cor-alerta); }
    .ponto-status { background:currentColor; width:7px; height:7px; border-radius:50%; flex:none; }
    .movimento,.resultado { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px 12px; }
    .movimento { grid-template-columns:repeat(4,minmax(0,1fr)); padding:8px 0 12px; }
    .movimento > div,.resultado > div { display:flex; flex-direction:column; min-width:0; gap:3px; }
    .movimento span,.resultado span { color:var(--cor-texto-suave); font-size:11px; }
    .movimento b,.resultado b { font-size:14px; overflow-wrap:anywhere; }
    .acompanhamento { border-top:1px solid var(--cor-borda); padding:10px 0; }
    .acompanhamento > .linha-dupla { margin-bottom:8px; }
    .acompanhamento > small { display:block; margin-top:6px; }
    .alerta-texto { margin:4px 0 6px; overflow-wrap:anywhere; }
    .recentes { display:flex; flex-direction:column; gap:6px; padding-top:10px; border-top:1px solid var(--cor-borda); }
    .operacao { display:flex; flex-direction:column; gap:3px; padding:4px 0; }
    .operacao .linha-dupla { gap:6px; }
    .operacao .linha-dupla > :last-child { flex:none; }
    @media (max-width:360px) { .movimento { grid-template-columns:repeat(2,minmax(0,1fr)); } }
  `,
})
export class AcompanhamentoCenarioComponent {
  readonly monitoramento = input.required<MonitoramentoCenario>();
  readonly periodo = input<PeriodoTela>('mes');
  readonly compacto = input(true);
  protected readonly cls = sinalClasse;
  protected readonly nomes = { COMPRA: 'Compra', VENDA: 'Venda', APORTE: 'Aporte', RETIRADA: 'Retirada', PROVENTO: 'Provento' };
  protected readonly atividade = computed(() => this.monitoramento().periodos[this.periodo()]);
  protected readonly recentes = computed(() => this.monitoramento().recentes.slice(0, this.compacto() ? 1 : 3));
  protected readonly tickersPendentes = computed(() => this.monitoramento().cotacoesAtrasadas.map((c) => c.ticker).join(', '));
  protected readonly rotulo = computed(() => {
    const m = this.monitoramento();
    if (m.situacao === 'em_dia' && m.cotacoesAtrasadas.length) return 'Processado · dados pendentes';
    return { em_dia: 'Automático em dia', atrasado: 'Processamento atrasado', aguardando: 'Aguardando primeira execução', sem_estrategia: 'Sem estratégia ativa', arquivado: 'Arquivado' }[m.situacao];
  });
}
