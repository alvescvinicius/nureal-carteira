import { Component, computed, input } from '@angular/core';
import { OCULTO, valoresOcultos } from '../../core/privacidade';
import { Chart, ChartConfiguration, Plugin } from 'chart.js';
import { API } from '../../core/api.service';
import { recurso } from '../../core/atualizacao';
import { fmtBRL, fmtCompacto, fmtPct, FORMATOS, sinalClasse } from '../../core/formatos';
import { token } from '../../core/tema';
import { GraficoComponent } from '../../shared/grafico.component';

interface Ponto { data: string; valorMercado: number; custo: number; entradasAcum?: number; saidasAcum?: number; proventosAcum?: number; }
interface EvolucaoResp { patrimonio: Ponto[]; }

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const rotuloData = (d: string, longo: boolean) => (longo ? `${MESES[+d.slice(5, 7) - 1]}/${d.slice(2, 4)}` : `${d.slice(8, 10)}/${d.slice(5, 7)}`);

/** Etiqueta com o último valor, presa ao fim da linha (como nos terminais de mercado). */
const etiquetaFinal: Plugin<'line'> = {
  id: 'etiquetaFinal',
  afterDatasetsDraw(chart) {
    const meta = chart.getDatasetMeta(0);
    const p = meta.data[meta.data.length - 1];
    const v = chart.data.datasets[0].data[meta.data.length - 1] as number | undefined;
    if (!p || v === undefined) return;
    const { ctx, chartArea } = chart;
    const texto = valoresOcultos() ? OCULTO : `R$ ${fmtCompacto(v)}`;
    ctx.save();
    ctx.font = `600 11px ${Chart.defaults.font.family}`;
    const w = ctx.measureText(texto).width + 14;
    const x = Math.min(p.x + 8, chartArea.right - w);
    const y = Math.max(chartArea.top, Math.min(p.y - 11, chartArea.bottom - 22));
    ctx.fillStyle = token('--nureal-verde-escuro');
    ctx.beginPath();
    ctx.roundRect(x, y, w, 22, 6);
    ctx.fill();
    ctx.fillStyle = token('--cor-sobre-acao');
    ctx.textBaseline = 'middle';
    ctx.fillText(texto, x + 7, y + 11);
    ctx.beginPath();
    ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
    ctx.fillStyle = token('--cor-sobre-acao');
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = token('--nureal-verde');
    ctx.stroke();
    ctx.restore();
  },
};

/** Patrimônio dia a dia (valor de mercado e custo) no período escolhido na Carteira. */
@Component({
  selector: 'app-evolucao-patrimonio',
  styles: `
    .decomposicao { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin: 4px 0 12px; }
    .decomposicao div { display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; border: 1px solid var(--cor-borda); border-radius: var(--raio-controle); background: var(--cor-superficie-suave); min-width: 0; }
    .decomposicao span { font-size: 11px; color: var(--cor-texto-suave); text-transform: uppercase; letter-spacing: .04em; }
    .decomposicao b { font-size: 14px; white-space: nowrap; }
    .decomposicao small { font-size: 11px; color: var(--cor-texto-suave); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    @media (max-width: 860px) { .decomposicao { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  `,
  imports: [GraficoComponent, ...FORMATOS],
  template: `
    @if (!soGrafico()) {
    <header class="painel-topo">
      <div>
        <h2>Evolução do patrimônio</h2>
        @if (resumo(); as r) {
          <p class="pequeno suave">
            Patrimônio {{ r.inicio | brl }} → {{ r.fim | brl }} {{ rotulo() }} (<span [class]="cls(r.variacao)">{{ r.variacao | brl: true }}</span>)
          </p>
        }
      </div>
      <div class="legenda-mini"><span><i class="l-mercado"></i>Valor de mercado</span><span><i class="l-custo"></i>Custo</span></div>
    </header>
    @if (resumo(); as r) {
      <!-- De onde veio a variação: dinheiro que entrou e saiu não é ganho nem perda -->
      <div class="decomposicao" title="Variação do patrimônio = entrou − saiu + resultado. O % do resultado é sobre o capital médio aplicado no período; proventos ficam de fora.">
        <div><span>Entrou</span><b>{{ r.entradas | brl }}</b><small>compras e aplicações</small></div>
        <div><span>Saiu</span><b>{{ r.saidas | brl }}</b><small>vendas e resgates</small></div>
        <div><span>Resultado</span><b [class]="cls(r.resultado)">{{ r.resultado | brl: true }}</b><small>{{ r.pctResultado === null ? 'dos investimentos' : (r.pctResultado | pct: true) + ' no período' }}</small></div>
        <div><span>Proventos</span><b>{{ r.proventos | brl }}</b><small>em dinheiro</small></div>
      </div>
    }
    }
    @if (config(); as c) {
      <app-grafico [config]="c" [altura]="altura()" />
    } @else if (res.isLoading()) {
      <div class="grafico-vazio" [style.height.px]="altura()">Carregando…</div>
    } @else {
      <div class="grafico-vazio" [style.height.px]="altura()">Sem histórico de cotações neste período.</div>
    }
  `,
})
export class EvolucaoPatrimonioComponent {
  readonly inicio = input<string | null>(null);
  readonly fim = input<string | null>(null);
  readonly rotulo = input('no período');
  readonly altura = input(260);
  /** Só o gráfico, para quem já mostra os números ao lado. */
  readonly soGrafico = input(false);
  protected readonly cls = sinalClasse;
  protected readonly res = recurso<EvolucaoResp>(() => `${API}/evolucao`);

  private readonly pontos = computed(() => {
    const todos = this.res.value()?.patrimonio ?? [];
    const i = this.inicio();
    const f = this.fim();
    // o ponto do dia anterior ao início é a base: a variação mostrada bate com a do período
    const ini = i ? Math.max(0, todos.findIndex((p) => p.data >= i) - 1) : 0;
    const l = todos.slice(ini).filter((p) => !f || p.data <= f);
    return l.length >= 2 ? l : [];
  });

  protected readonly resumo = computed(() => {
    const l = this.pontos();
    if (!l.length) return null;
    const [p0, p1] = [l[0], l[l.length - 1]];
    const dif = (k: 'entradasAcum' | 'saidasAcum' | 'proventosAcum') => (p1[k] ?? 0) - (p0[k] ?? 0);
    const entradas = dif('entradasAcum');
    const saidas = dif('saidasAcum');
    const variacao = p1.valorMercado - p0.valorMercado;
    // o que os investimentos renderam: a variação sem o dinheiro que entrou e saiu
    const resultado = variacao - entradas + saidas;
    // capital médio aplicado (Dietz modificado): cada entrada/saída pesa pelo tempo que ficou no período
    const [t0, t1] = [Date.parse(p0.data), Date.parse(p1.data)];
    let aplicado = p0.valorMercado;
    for (let k = 1; k < l.length; k++) {
      const fluxo = ((l[k].entradasAcum ?? 0) - (l[k - 1].entradasAcum ?? 0)) - ((l[k].saidasAcum ?? 0) - (l[k - 1].saidasAcum ?? 0));
      if (fluxo) aplicado += fluxo * (t1 > t0 ? (t1 - Date.parse(l[k].data)) / (t1 - t0) : 1);
    }
    return {
      inicio: p0.valorMercado, fim: p1.valorMercado, variacao, entradas, saidas, resultado, proventos: dif('proventosAcum'),
      pctResultado: aplicado > 0 ? resultado / aplicado : null,
    };
  });

  protected readonly config = computed<ChartConfiguration<'line'> | null>(() => {
    const l = this.pontos();
    if (!l.length) return null;
    const verde = token('--nureal-verde');
    const longo = l[l.length - 1].data.slice(0, 7) !== l[0].data.slice(0, 7) && l.length > 70;
    return {
      type: 'line',
      data: {
        labels: l.map((p) => rotuloData(p.data, longo)),
        datasets: [
          {
            label: 'Valor de mercado', data: l.map((p) => p.valorMercado), borderColor: verde, borderWidth: 2.2, pointRadius: 0, pointHoverRadius: 4, tension: 0.25, fill: 'origin',
            backgroundColor: (ctx) => {
              const area = ctx.chart.chartArea;
              if (!area) return 'transparent';
              const g = ctx.chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
              g.addColorStop(0, token('--grafico-area-inicio'));
              g.addColorStop(1, token('--grafico-area-fim'));
              return g;
            },
          },
          { label: 'Custo', data: l.map((p) => p.custo), borderColor: token('--grafico-cdi'), borderWidth: 1.5, borderDash: [5, 4], pointRadius: 0, pointHoverRadius: 3, tension: 0, fill: false },
        ],
      },
      options: {
        interaction: { mode: 'index', intersect: false },
        layout: { padding: { right: 58, top: 8 } },
        scales: {
          x: { grid: { display: false }, border: { display: false }, ticks: { maxTicksLimit: 7, maxRotation: 0, autoSkipPadding: 18 } },
          y: { grid: { color: token('--grafico-grade') }, border: { display: false }, ticks: { maxTicksLimit: 5, callback: (v) => fmtCompacto(Number(v)) }, grace: '5%' },
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: token('--cinza-950'), padding: 10, cornerRadius: 8, boxPadding: 4, usePointStyle: true,
            callbacks: {
              title: (it) => { const p = l[it[0].dataIndex]; return p.data.split('-').reverse().join('/'); },
              label: (c) => ` ${c.dataset.label}: ${fmtBRL(c.parsed.y)}`,
              afterBody: (it) => { const p = l[it[0].dataIndex]; return p.custo > 0 ? `Resultado: ${fmtBRL(p.valorMercado - p.custo)} (${fmtPct((p.valorMercado - p.custo) / p.custo)})` : ''; },
            },
          },
        },
      },
      plugins: [etiquetaFinal],
    };
  });
}
