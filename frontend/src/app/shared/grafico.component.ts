import { Component, DestroyRef, ElementRef, effect, inject, input, viewChild } from '@angular/core';
import { Chart, ChartConfiguration, registerables } from 'chart.js';

Chart.register(...registerables);
Chart.defaults.font.family = getComputedStyle(document.documentElement).getPropertyValue('--fonte').trim() || 'system-ui';
Chart.defaults.color = '#6b7069';
Chart.defaults.borderColor = '#eceee8';
Chart.defaults.plugins.legend.labels.boxWidth = 12;
// Curvas suaves que nunca passam dos valores reais (sem "mergulho" abaixo de zero entre dois meses)
Chart.defaults.elements.line.cubicInterpolationMode = 'monotone';

/** Paleta das séries (mesma ordem em todos os gráficos). */
export const CORES = ['#169b2b', '#e0a800', '#2f6fdf', '#8b5cf6', '#0891b2', '#db2777', '#8a8f87'];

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
      const el = this.canvas().nativeElement;
      this.chart?.destroy();
      this.chart = new Chart(el, {
        ...cfg,
        options: { responsive: true, maintainAspectRatio: false, ...cfg.options },
      });
    });
    inject(DestroyRef).onDestroy(() => this.chart?.destroy());
  }
}
