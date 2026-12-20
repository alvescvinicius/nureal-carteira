import { Component, DestroyRef, ElementRef, effect, inject, input, viewChild } from '@angular/core';
import { valoresOcultos } from '../core/privacidade';
import { Chart, ChartConfiguration, registerables } from 'chart.js';
import { GRAFICO, PALETA } from '../core/tema';

Chart.register(...registerables);
Chart.defaults.font.family = getComputedStyle(document.documentElement).getPropertyValue('--fonte').trim() || 'system-ui';
Chart.defaults.color = GRAFICO.texto;
Chart.defaults.borderColor = GRAFICO.grade;
Chart.defaults.plugins.legend.labels.boxWidth = 12;
// Curvas suaves que nunca passam dos valores reais (sem "mergulho" abaixo de zero entre dois meses)
Chart.defaults.elements.line.cubicInterpolationMode = 'monotone';

/** Paleta das séries (mesma ordem em todos os gráficos). */
export const CORES = PALETA;

/** Rótulo do eixo em %: com variações pequenas usa duas casas (com uma, "-0,1%" aparecia repetido no eixo). */
export function eixoPct(v: string | number, _i: number, ticks: { value: number }[]): string {
  const passo = ticks.length > 1 ? Math.abs(ticks[1].value - ticks[0].value) : 1;
  return `${Number(v).toFixed(passo >= 0.1 - 1e-9 ? 1 : 2).replace('.', ',')}%`;
}

@Component({
  selector: 'app-grafico',
  template: `<div class="grafico" [style.height.px]="altura()"><canvas #canvas></canvas></div>`,
  styles: `.grafico { position: relative; width: 100%; }`,
})
export class GraficoComponent {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly config = input.required<ChartConfiguration<any, any, any>>();
  readonly altura = input(280);
  private canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private chart?: Chart;

  constructor() {
    effect(() => {
      const cfg = this.config();
      valoresOcultos(); // redesenha ao tocar no olho (eixos e dicas em R$)
      const el = this.canvas().nativeElement;
      this.chart?.destroy();
      this.chart = new Chart(el, {
        ...cfg,
        options: this.paraTela({ responsive: true, maintainAspectRatio: false, ...cfg.options }),
      });
    });
    inject(DestroyRef).onDestroy(() => this.chart?.destroy());
  }

  /** Celular: legenda embaixo e compacta, menos datas, sem eixo da direita e sem textos inclinados. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private paraTela(o: any): any {
    if (!matchMedia('(max-width: 860px)').matches) return o;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const scales: any = Object.fromEntries(Object.entries(o.scales ?? {}).map(([id, e]: [string, any]) => {
      const deitado = o.indexAxis === 'y';
      const ticks = { ...e.ticks, maxRotation: 0, font: { size: 11 }, ...(id === 'x' ? { maxTicksLimit: deitado ? 4 : 3 } : deitado ? {} : { maxTicksLimit: 5 }) };
      return [id, { ...e, ticks, ...(e.position === 'right' ? { display: false } : {}) }];
    }));
    const legend = { position: 'bottom', ...o.plugins?.legend, labels: { usePointStyle: true, pointStyle: 'circle', boxWidth: 7, boxHeight: 7, padding: 12, font: { size: 12 }, ...o.plugins?.legend?.labels } };
    return { ...o, scales, plugins: { ...o.plugins, legend } };
  }
}
