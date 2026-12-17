import { Component, computed, input, signal } from '@angular/core';
import { OCULTO_QTD, valoresOcultos } from '../core/privacidade';
import { Opcao } from '../core/periodo';
import { fmtBRL, fmtCompacto, sinalClasse } from '../core/formatos';
import { SegmentosComponent } from '../ui/segmentos.component';
import { CORES, GraficoComponent } from './grafico.component';
import { GRAFICO } from '../core/tema';

export interface EvolucaoAtivos {
  datas: string[];
  ativos: { ticker: string; valor: number[]; resultado: number[]; preco?: (number | null)[] }[];
  caixa: number[];
  rendimentoCaixa: number[];
}

/** Índice do último dia até `base` (fechamento de onde parte o período); −1 = a série começou depois. */
export function indiceBase(d: EvolucaoAtivos, base: string): number {
  return base ? d.datas.filter((x) => x <= base).length - 1 : -1;
}

/** Só o período: começa no fechamento da data-base, com os resultados contados a partir dele. */
export function recortarPeriodo(d: EvolucaoAtivos, base: string): EvolucaoAtivos {
  const i = indiceBase(d, base);
  if (i < 0) return d;
  const aPartir = (v: number[]) => v.slice(i).map((x) => x - v[i]);
  return {
    datas: d.datas.slice(i),
    ativos: d.ativos
      .map((a) => ({ ...a, valor: a.valor.slice(i), resultado: aPartir(a.resultado), preco: a.preco?.slice(i) }))
      .filter((a) => a.valor.some((v) => v > 0) || a.resultado.some((v) => Math.abs(v) >= 0.01)),
    caixa: d.caixa.slice(i),
    rendimentoCaixa: aPartir(d.rendimentoCaixa),
  };
}

type Modo = 'resultado' | 'valor' | 'peso';

/** Cor estável por ativo (paleta fixa e, depois dela, tons espaçados). */
export function corAtivo(i: number): string {
  return i < CORES.length ? CORES[i] : `hsl(${(i * 47) % 360} 55% 45%)`;
}
const COR_CAIXA = GRAFICO.cdi;
const dataBr = (d: string) => d.split('-').reverse().join('/');

/** Evolução de cada ativo no período: resultado acumulado, valor na carteira (empilhado) ou peso. */
@Component({
  selector: 'app-evolucao-ativos',
  imports: [GraficoComponent, SegmentosComponent],
  template: `
    @if (dados(); as d) {
      @if (d.datas.length > 1 && d.ativos.length) {
        <app-segmentos rotulo="Mostrar" [opcoes]="modos" [(valor)]="modo" />
        @if (config(); as cfg) { <app-grafico [config]="cfg" [altura]="altura()" /> }
        <p class="pequeno suave" style="margin-top: 6px">
          @switch (modo()) {
            @case ('resultado') { Quanto cada ativo rendeu no período: valor no fim − valor no início + vendas − compras − custos. Toque na legenda para esconder ou mostrar um ativo. }
            @case ('valor') { Quanto havia em cada ativo e em caixa a cada dia (empilhado = patrimônio). }
            @case ('peso') { Participação de cada ativo e do caixa no patrimônio a cada dia. }
          }
        </p>
      } @else {
        <p class="vazio">Ainda não há dias suficientes para mostrar a evolução por ativo.</p>
      }
    }
  `,
})
export class EvolucaoAtivosComponent {
  readonly dados = input<EvolucaoAtivos | null | undefined>(null);
  readonly altura = input(300);
  protected readonly modo = signal<Modo>('resultado');
  protected readonly modos: Opcao<Modo>[] = [{ id: 'resultado', rotulo: 'Resultado' }, { id: 'valor', rotulo: 'Valor' }, { id: 'peso', rotulo: 'Peso' }];

  protected readonly config = computed(() => {
    const d = this.dados();
    if (!d) return null;
    const modo = this.modo();
    const labels = d.datas.map(dataBr);
    const totais = d.datas.map((_, k) => d.ativos.reduce((s, a) => s + a.valor[k], 0) + d.caixa[k]);
    const serie = (vals: number[]) => (modo === 'peso' ? vals.map((v, k) => (totais[k] > 0 ? (v / totais[k]) * 100 : 0)) : vals);
    const empilhado = modo !== 'resultado';
    const datasets = d.ativos.map((a, i) => ({
      label: a.ticker,
      data: serie(modo === 'resultado' ? a.resultado : a.valor),
      borderColor: corAtivo(i),
      backgroundColor: empilhado ? corAtivo(i) + '' : corAtivo(i),
      borderWidth: empilhado ? 1 : 2,
      pointRadius: 0,
      tension: 0.1,
      fill: empilhado ? (i === 0 ? 'origin' : '-1') : false,
    }));
    datasets.push({
      label: modo === 'resultado' ? 'Caixa (CDI)' : 'Caixa',
      data: serie(modo === 'resultado' ? d.rendimentoCaixa : d.caixa),
      borderColor: COR_CAIXA,
      backgroundColor: COR_CAIXA,
      borderWidth: empilhado ? 1 : 2,
      pointRadius: 0,
      tension: 0.1,
      fill: empilhado ? (d.ativos.length ? '-1' : 'origin') : false,
    });
    // transparência das áreas empilhadas
    if (empilhado) for (const ds of datasets) ds.backgroundColor = this.alfa(ds.borderColor, 0.55);
    const fmt = (v: number) => (modo === 'peso' ? `${v.toFixed(1).replace('.', ',')}%` : fmtBRL(v));
    return {
      type: 'line' as const,
      data: { labels, datasets },
      options: {
        interaction: { mode: 'index' as const, intersect: false },
        plugins: {
          tooltip: {
            itemSort: (a: { parsed: { y: number } }, b: { parsed: { y: number } }) => b.parsed.y - a.parsed.y,
            callbacks: { label: (c: { dataset: { label?: string }; parsed: { y: number } }) => ` ${c.dataset.label}: ${fmt(c.parsed.y)}` },
          },
        },
        scales: {
          x: { ticks: { maxTicksLimit: 8 } },
          y: {
            stacked: empilhado,
            max: modo === 'peso' ? 100 : undefined,
            ticks: { callback: (v: string | number) => (modo === 'peso' ? `${v}%` : fmtCompacto(Number(v))) },
          },
        },
      },
    };
  });

  private alfa(cor: string, a: number): string {
    if (cor.startsWith('#')) {
      const n = parseInt(cor.slice(1), 16);
      return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
    }
    return cor.replace(')', ` / ${a})`);
  }
}

/** Resultado final de cada ativo (barras) + caixa, com o total. */
@Component({
  selector: 'app-resultado-ativos',
  imports: [GraficoComponent],
  template: `
    @if (itens().length) {
      <app-grafico [config]="config()" [altura]="Math.max(140, itens().length * 30 + 50)" />
      <p class="pequeno" style="margin-top: 6px">Total: <strong [class]="cls(total())">{{ fmt(total()) }}</strong>
        <span class="suave"> = soma do resultado de cada ativo e do rendimento do caixa no período.</span></p>
    } @else {
      <p class="vazio">Sem resultado para mostrar ainda.</p>
    }
  `,
})
export class ResultadoAtivosComponent {
  readonly dados = input<EvolucaoAtivos | null | undefined>(null);
  protected readonly Math = Math;
  protected readonly cls = sinalClasse;
  protected readonly fmt = (v: number) => (v >= 0 ? '+' : '') + fmtBRL(v);

  protected readonly itens = computed(() => {
    const d = this.dados();
    if (!d || !d.datas.length) return [];
    const l = d.ativos.map((a, i) => ({ nome: a.ticker, valor: a.resultado.at(-1) ?? 0, cor: corAtivo(i) }));
    const caixa = d.rendimentoCaixa.at(-1) ?? 0;
    if (Math.abs(caixa) >= 0.01) l.push({ nome: 'Caixa (CDI)', valor: caixa, cor: COR_CAIXA });
    return l.sort((a, b) => b.valor - a.valor);
  });
  protected readonly total = computed(() => this.itens().reduce((s, x) => s + x.valor, 0));

  protected readonly config = computed(() => {
    const l = this.itens();
    return {
      type: 'bar' as const,
      data: {
        labels: l.map((x) => x.nome),
        datasets: [{ label: 'Resultado', data: l.map((x) => x.valor), backgroundColor: l.map((x) => (x.valor >= 0 ? GRAFICO.positivo : GRAFICO.negativo)), borderRadius: 4, maxBarThickness: 22 }],
      },
      options: {
        indexAxis: 'y' as const,
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: (c: { parsed: { x: number } }) => ` ${this.fmt(c.parsed.x)}` } },
        },
        scales: { x: { ticks: { callback: (v: string | number) => fmtCompacto(Number(v)) } } },
      },
    };
  });
}

export interface OperacaoNoGrafico {
  data: string;
  tipo: string;
  ticker: string | null;
  quantidade: number;
  preco: number | null;
  motivo?: string | null;
  estrategia?: string | null;
}

/** Preço de um ativo no período com as compras (▲) e vendas (▼) marcadas no dia em que aconteceram. */
@Component({
  selector: 'app-precos-operacoes',
  imports: [GraficoComponent],
  template: `
    @if (dados(); as d) {
      @if (tickers().length) {
        <div class="chips" style="margin-bottom: 8px">
          @for (t of tickers(); track t.ticker) {
            <button class="chip" type="button" [class.ativo]="escolhido() === t.ticker" (click)="ticker.set(t.ticker)">{{ t.ticker }}@if (t.ops) { <span class="suave"> · {{ t.ops }}</span> }</button>
          }
        </div>
        @if (config(); as cfg) { <app-grafico [config]="cfg" [altura]="altura()" /> }
        <p class="pequeno suave" style="margin-top: 6px">▲ compra · ▼ venda, no preço em que foi feita. Toque num marcador para ver o motivo.</p>
      }
    }
  `,
})
export class PrecosOperacoesComponent {
  readonly dados = input<EvolucaoAtivos | null | undefined>(null);
  readonly operacoes = input<OperacaoNoGrafico[]>([]);
  readonly altura = input(280);
  protected readonly ticker = signal<string | null>(null);

  protected readonly tickers = computed(() => {
    const d = this.dados();
    if (!d) return [];
    const ops = this.operacoes().filter((o) => o.ticker && (o.tipo === 'COMPRA' || o.tipo === 'VENDA'));
    return d.ativos
      .filter((a) => a.preco?.some((p) => p !== null))
      .map((a) => ({ ticker: a.ticker, ops: ops.filter((o) => o.ticker === a.ticker).length }))
      .sort((a, b) => b.ops - a.ops);
  });
  protected readonly escolhido = computed(() => (this.tickers().find((t) => t.ticker === this.ticker()) ?? this.tickers()[0])?.ticker ?? null);

  protected readonly config = computed(() => {
    const d = this.dados();
    const t = this.escolhido();
    const a = d?.ativos.find((x) => x.ticker === t);
    if (!d || !a?.preco) return null;
    const idx = (data: string) => {
      const i = d.datas.findIndex((x) => x >= data);
      return i < 0 ? d.datas.length - 1 : i;
    };
    const ops = this.operacoes().filter((o) => o.ticker === t && (o.tipo === 'COMPRA' || o.tipo === 'VENDA') && o.preco);
    const marcas = (tipo: string) => {
      const arr: (number | null)[] = d.datas.map(() => null);
      const info: string[][] = d.datas.map(() => []);
      for (const o of ops.filter((x) => x.tipo === tipo)) {
        const i = idx(o.data);
        arr[i] = o.preco;
        info[i].push(`${o.tipo === 'COMPRA' ? 'Compra' : 'Venda'} ${valoresOcultos() ? OCULTO_QTD : o.quantidade.toLocaleString('pt-BR', { maximumFractionDigits: 4 })} a ${fmtBRL(o.preco!)} em ${dataBr(o.data)}${o.estrategia ? ` (${o.estrategia})` : ''}${o.motivo ? ' — ' + o.motivo : ''}`);
      }
      return { arr, info };
    };
    const compras = marcas('COMPRA');
    const vendas = marcas('VENDA');
    return {
      type: 'line' as const,
      data: {
        labels: d.datas.map(dataBr),
        datasets: [
          { label: t ?? '', data: a.preco, borderColor: GRAFICO.preco, backgroundColor: GRAFICO.preco, borderWidth: 2, pointRadius: 0, tension: 0.1, spanGaps: true },
          { label: 'Compras', data: compras.arr, showLine: false, pointStyle: 'triangle', pointRadius: 8, pointHoverRadius: 10, backgroundColor: GRAFICO.positivo, borderColor: GRAFICO.compraBorda },
          { label: 'Vendas', data: vendas.arr, showLine: false, pointStyle: 'triangle', rotation: 180, pointRadius: 8, pointHoverRadius: 10, backgroundColor: GRAFICO.negativo, borderColor: GRAFICO.vendaBorda },
        ],
      },
      options: {
        interaction: { mode: 'nearest' as const, intersect: false },
        plugins: {
          tooltip: {
            filter: (c: { datasetIndex: number; raw: unknown }) => c.datasetIndex === 0 || c.raw !== null,
            callbacks: {
              label: (c: { datasetIndex: number; dataIndex: number; parsed: { y: number } }) =>
                c.datasetIndex === 1 ? compras.info[c.dataIndex] : c.datasetIndex === 2 ? vendas.info[c.dataIndex] : ` ${t}: ${fmtBRL(c.parsed.y)}`,
            },
          },
        },
        scales: { x: { ticks: { maxTicksLimit: 8 } }, y: { ticks: { callback: (v: string | number) => (valoresOcultos() ? '' : fmtBRL(Number(v))) } } },
      },
    };
  });
}

