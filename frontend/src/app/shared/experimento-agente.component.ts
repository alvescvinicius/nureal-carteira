import { Component, computed, input, output, signal } from '@angular/core';
import { DetalheExperimento, fmtNum, JANELAS, NOME_JANELA, NomeJanela, SITUACAO_EXPERIMENTO } from '../core/agente';
import { AGENTE } from '../core/agente.service';
import { recurso } from '../core/atualizacao';
import { FORMATOS, sinalClasse } from '../core/formatos';
import { GRAFICO, paleta } from '../core/tema';
import { EstadoComponent } from '../ui/estado.component';
import { FolhaComponent } from '../ui/folha.component';
import { SegmentosComponent } from '../ui/segmentos.component';
import { eixoPct, GraficoComponent } from './grafico.component';

/** Um experimento por dentro: regras, números de cada janela, curva, operações e testes de estabilidade. */
@Component({
  selector: 'app-experimento-agente',
  imports: [EstadoComponent, FolhaComponent, GraficoComponent, SegmentosComponent, ...FORMATOS],
  template: `
    <app-folha [titulo]="'Experimento ' + (e.value()?.numero ?? '')" (fechar)="fechar.emit()">
      <app-estado [carregando]="e.isLoading() && !e.value()" [erro]="e.error()" />
      @if (e.value(); as x) {
        <h3>{{ x.nome }}</h3>
        <p><span class="badge" [class]="situacao[x.situacao].selo">{{ situacao[x.situacao].rotulo }}</span></p>
        @if (x.motivos.length) { <ul class="motivos">@for (m of x.motivos; track $index) { <li>{{ m }}</li> }</ul> }
        <p class="suave">{{ x.hipotese }}</p>
        @if (janelas().length > 1) { <app-segmentos rotulo="Período" [opcoes]="janelas()" [valor]="aberta()" (valorChange)="escolhida.set($event)" /> }
        @if (atual(); as j) {
          @if (grafico(); as g) { <app-grafico [config]="g" [altura]="200" /> }
          <p class="pequeno suave">{{ j.inicio | dataBr }} a {{ j.fim | dataBr }}</p>
          @if (x.resultados.janelas[j.nome]; as r) {
            @let m = x.referencias?.manter?.[j.nome];
            <dl class="pares">
              <div><dt>Rentabilidade</dt><dd [class]="cls(r.rentabilidade)">{{ r.rentabilidade | pct: true }}</dd></div>
              @if (m) { <div><dt>Sem fazer nada</dt><dd [class]="cls(m.rentabilidade)">{{ m.rentabilidade | pct: true }}</dd></div> }
              <div><dt>CDI</dt><dd>{{ r.cdi | pct: true }}</dd></div>
              <div><dt>Maior queda</dt><dd>{{ r.drawdownMaximo | pct }}@if (m) { <small class="suave"> (sem fazer nada {{ m.drawdownMaximo | pct }})</small> }</dd></div>
              <div><dt>Compras e vendas</dt><dd>{{ r.compras }} e {{ r.vendas }}</dd></div>
              @if (r.giroAnual !== null) { <div><dt>Giro por ano</dt><dd>{{ r.giroAnual.toFixed(1).replace('.', ',') }}×</dd></div> }
              @if (r.pesoMaximo; as p) { <div><dt>Maior peso</dt><dd>{{ p.ticker }} {{ p.peso | pct }}</dd></div> }
              <div><dt>Custos das operações</dt><dd>{{ r.taxas | brl }}</dd></div>
              <div><dt>Imposto estimado, à parte</dt><dd>{{ r.impostoEstimado | brl }}</dd></div>
            </dl>
          }
        }
        <h3>Regras</h3>
        @for (r of x.regras; track $index) { <p class="regra"><b>{{ r.nome }}</b>@if (r.fatia; as f) { <span class="suave"> · {{ f.tipo === 'PCT' ? n(f.valor) + '% do patrimônio' : (f.valor | brl) }}</span> }</p><ul class="motivos">@for (t of r.regras; track $index) { <li>{{ t }}</li> }</ul> }

        @if (x.resultados.walkForward; as w) {
          <h3>Escolhendo os parâmetros só com o passado</h3>
          <div class="tres-colunas"><span class="cab">Período seguinte</span><span class="cab">Regra</span><span class="cab">Parado</span>
            @for (d of w; track $index) { <span>{{ d.teste.inicio | dataBr }} a {{ d.teste.fim | dataBr }}</span><span [class]="cls(d.reotimizado)">{{ d.reotimizado | pct: true }}</span><span [class]="cls(d.manter)">{{ d.manter | pct: true }}</span> }</div>
        }
        @if (x.resultados.sensibilidade; as s) {
          <h3>Mudando um pouco os parâmetros</h3>
          <p>@if (s.acimaDeManter !== null) { {{ s.acimaDeManter | pct }} das variações próximas ainda rendem mais que não fazer nada. } Com custo de {{ n(s.custoMaior.custoOperacaoPct) }}% por operação, rende {{ s.custoMaior.rentabilidade | pct: true }}.</p>
        }
        @if (problemas().length) { <div class="aviso aviso-alerta">{{ problemas().join(' ') }}</div> }
        @if (atual()?.operacoes?.length) {
          <details class="nota"><summary>Operações do período ({{ atual()!.operacoes.length }})</summary>
            <ul class="lista quebra">@for (o of atual()!.operacoes.slice(0, 200); track $index) {
              <li><div class="item"><span class="t">{{ o.tipo === 'COMPRA' ? 'Compra' : o.tipo === 'VENDA' ? 'Venda' : o.tipo }} {{ o.ticker }}</span><span class="v">{{ o.valor | brl }}</span><span class="s">{{ o.data | dataBr }}@if (o.regra) { · {{ o.regra }} }</span><span class="x">{{ o.quantidade | qtd }} × {{ o.preco | brl }}</span>@if (o.motivo) { <span class="linha-toda">{{ o.motivo }}</span> }</div></li>
            }</ul>
          </details>
        }
      }
    </app-folha>
  `,
  styles: `
    h3 { margin: 18px 0 6px; font-size: 14px; letter-spacing: 0; text-transform: none; color: var(--cor-texto); } app-estado + h3 { margin: 0 0 6px; font-size: 16px; } p { margin: 0 0 8px; }
    .motivos { margin: 0 0 10px; padding-left: 18px; font-size: 13px; color: var(--cor-texto-medio); } .motivos li { margin: 3px 0; } .regra { margin: 8px 0 2px; }
    app-segmentos { margin-top: 12px; }
  `,
})
export class ExperimentoAgenteComponent {
  readonly pesquisa = input.required<number>();
  readonly id = input.required<number>();
  readonly fechar = output<void>();
  protected readonly situacao = SITUACAO_EXPERIMENTO;
  protected readonly cls = sinalClasse;
  protected readonly n = fmtNum;
  protected readonly e = recurso<DetalheExperimento>(() => `${AGENTE}/pesquisas/${this.pesquisa()}/experimentos/${this.id()}`);
  protected readonly escolhida = signal<NomeJanela | null>(null);
  protected readonly janelas = computed(() => JANELAS.filter((n) => this.e.value()?.janelas.some((j) => j.nome === n)).map((id) => ({ id, rotulo: NOME_JANELA[id] })));
  /** Abre pela janela mais adiante: é a que menos sofreu ajuste. */
  protected readonly aberta = computed<NomeJanela>(() => this.escolhida() ?? this.janelas().at(-1)?.id ?? 'TREINO');
  protected readonly atual = computed(() => this.e.value()?.janelas.find((j) => j.nome === this.aberta()) ?? null);
  protected readonly problemas = computed(() => Object.values(this.e.value()?.resultados.auditoria ?? {}).flatMap((a) => a.problemas));
  protected readonly grafico = computed(() => {
    const s = this.atual()?.serie ?? [];
    if (s.length < 2) return null;
    const linha = (label: string, cor: string, dados: number[], fina = false) => ({ label, data: dados.map((v) => v * 100), borderColor: cor, backgroundColor: cor, borderWidth: fina ? 1.5 : 2.5, borderDash: fina ? [5, 3] : [], pointRadius: 0 });
    return {
      type: 'line' as const,
      data: { labels: s.map((p) => p.data.split('-').reverse().join('/')), datasets: [linha('Regra', paleta()[0], s.map((p) => p.candidato)), linha('Sem fazer nada', GRAFICO.referencia, s.map((p) => p.manter), true)] },
      options: {
        interaction: { mode: 'index' as const, intersect: false }, scales: { x: { ticks: { maxTicksLimit: 6 } }, y: { ticks: { callback: eixoPct } } },
        plugins: { tooltip: { callbacks: { label: (c: { dataset: { label?: string }; parsed: { y: number } }) => ` ${c.dataset.label}: ${(c.parsed.y >= 0 ? '+' : '') + c.parsed.y.toFixed(2).replace('.', ',')}%` } } },
      },
    };
  });
}
