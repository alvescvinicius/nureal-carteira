import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { msgErro } from '../core/api.service';
import { Campo, ConfigBacktest, LaboratorioService } from '../core/laboratorio';
import { fmtPct, FORMATOS, sinalClasse } from '../core/formatos';
import { GraficoComponent } from './grafico.component';
import { GRAFICO } from '../core/tema';

interface Linha {
  valor: number;
  resultado: number;
  semEstrategias: number;
  queda: number;
  operacoes: number;
  final: number;
  cdi: number;
}

/**
 * Efeito de um parâmetro: roda o mesmo backtest para vários valores dele (o resto igual) e compara.
 * Nada é gravado; "Usar" só leva o valor para o ajuste da simulação.
 */
@Component({
  selector: 'app-variacoes',
  imports: [GraficoComponent, ...FORMATOS],
  template: `
    <div class="variacoes">
      <div class="form-linha" style="align-items: flex-end">
        <div class="campo" style="flex: 1; min-width: 220px">
          <label [for]="'var-' + campo().chave">Testar "{{ campo().rotulo }}" com os valores{{ campo().sufixo ? ' (' + campo().sufixo + ')' : '' }}</label>
          <input [id]="'var-' + campo().chave" type="text" [value]="texto()" #tv (change)="texto.set(tv.value)" placeholder="Ex.: 3, 5, 8, 10, 15" />
        </div>
        <button class="btn btn-primario" type="button" (click)="rodar()" [disabled]="rodando() || !valores().length || !config()">
          {{ rodando() ? 'Simulando ' + feitos() + '/' + valores().length + '…' : 'Rodar ' + valores().length + ' simulações' }}</button>
      </div>
      @if (campo().efeito) { <p class="pequeno suave" style="margin: 4px 0 0">↕ {{ campo().efeito }}</p> }
      @if (erro(); as e) { <div class="aviso aviso-erro" style="margin-top: 8px">{{ e }}</div> }

      @if (linhas().length) {
        <div class="grid duas" style="margin-top: 10px; margin-bottom: 0">
          <div>@if (grafico(); as cfg) { <app-grafico [config]="cfg" [altura]="220" /> }</div>
          <div class="tabela-wrap"><table>
            <thead><tr><th class="num">Valor</th><th class="num">Resultado</th><th class="num">vs. manter</th><th class="num">Maior queda</th><th class="num">Operações</th><th></th></tr></thead>
            <tbody>
              @for (l of linhas(); track l.valor) {
                <tr [class.atual]="l.valor === atual()" [class.melhor]="l.valor === melhor()?.valor">
                  <td class="num"><strong>{{ l.valor }}</strong>@if (l.valor === atual()) { <div class="pequeno suave">atual</div> }</td>
                  <td class="num" [class]="cls(l.resultado)">{{ l.resultado | pct: true }}</td>
                  <td class="num" [class]="cls(l.resultado - l.semEstrategias)">{{ pp(l.resultado - l.semEstrategias) }}</td>
                  <td class="num neg">{{ l.queda | pct }}</td>
                  <td class="num">{{ l.operacoes }}</td>
                  <td class="num">@if (l.valor !== atual()) { <button class="btn btn-mini" type="button" (click)="usar.emit(l.valor)">Usar</button> }</td>
                </tr>
              }
            </tbody>
          </table></div>
        </div>
        @if (melhor(); as m) {
          <p class="pequeno" style="margin: 6px 0 0">Melhor no período: <strong>{{ m.valor }}</strong> ({{ m.resultado | pct: true }}).
            <span class="suave">Cuidado: o melhor valor no passado tende a ser escolhido "sob medida" para ele. Prefira faixas em que vários valores vizinhos vão bem
              — e teste em outros períodos.</span></p>
        }
      }
    </div>
  `,
  styles: `
    .variacoes { border-top: 1px dashed var(--cor-borda); margin-top: 10px; padding-top: 10px; }
    tr.atual td { background: var(--cor-acao-suave); }
    tr.melhor td:first-child strong::after { content: ' ★'; color: var(--cor-acao); }
  `,
})
export class VariacoesComponent {
  private readonly lab = inject(LaboratorioService);
  readonly config = input<ConfigBacktest | null>(null);
  readonly versaoId = input.required<number>();
  readonly campo = input.required<Campo>();
  readonly parametros = input.required<Record<string, unknown>>();
  readonly usar = output<number>();

  protected readonly cls = sinalClasse;
  protected readonly rodando = signal(false);
  protected readonly feitos = signal(0);
  protected readonly erro = signal<string | null>(null);
  protected readonly linhas = signal<Linha[]>([]);
  protected readonly atual = computed(() => Number(this.parametros()[this.campo().chave]));

  /** Valores sugeridos + o atual, em ordem. */
  private readonly padrao = computed(() => {
    const atual = this.atual();
    const base = this.campo().sugestoes?.length
      ? this.campo().sugestoes!
      : [0.5, 0.75, 1, 1.5, 2].map((k) => Math.round(atual * k * 100) / 100);
    return [...new Set([...base, ...(Number.isFinite(atual) ? [atual] : [])])].sort((a, b) => a - b);
  });
  protected readonly texto = signal('');
  /** "3, 5, 8" ou "3 5 8"; com ";" a vírgula vira decimal ("0,5; 1; 1,5"). */
  protected readonly valores = computed(() => {
    const t = this.texto() || this.padrao().join(', ');
    const partes = t.includes(';') ? t.split(';').map((x) => x.replace(',', '.')) : t.split(/[,\s]+/);
    return [...new Set(partes.map((x) => Number(x.trim())).filter((x) => x !== 0 || partes.length > 0).filter((x) => Number.isFinite(x)))].slice(0, 12);
  });

  protected readonly melhor = computed(() => (this.linhas().length > 1 ? [...this.linhas()].sort((a, b) => b.resultado - a.resultado)[0] : null));

  protected pp(x: number) {
    return `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2).replace('.', ',')} p.p.`;
  }

  /** Tudo o que define as simulações, menos o valor do próprio parâmetro: se mudar, a tabela deixa de valer. */
  private readonly chave = computed(() => {
    const { [this.campo().chave]: _, ...outros } = this.parametros();
    const cfg = this.config();
    const { [String(this.versaoId())]: _p, ...demais } = cfg?.parametros ?? {};
    return JSON.stringify([cfg && { ...cfg, parametros: demais }, outros]);
  });
  private pedido = 0;
  constructor() {
    effect(() => {
      this.chave();
      untracked(() => {
        this.pedido++;
        this.linhas.set([]);
        this.rodando.set(false);
      });
    });
  }

  async rodar() {
    const cfg = this.config();
    if (!cfg) return;
    const n = ++this.pedido;
    if (!this.texto()) this.texto.set(this.padrao().join(', '));
    this.rodando.set(true);
    this.erro.set(null);
    this.feitos.set(0);
    const out: Linha[] = [];
    try {
      for (const v of this.valores()) {
        const params = { ...this.parametros(), [this.campo().chave]: v };
        const r = await this.lab.backtest({ ...cfg, parametros: { ...(cfg.parametros ?? {}), [String(this.versaoId())]: params } });
        if (n !== this.pedido) return;
        const m = r.comEstrategias.metricas;
        out.push({
          valor: v, resultado: m?.rentabilidade ?? 0, semEstrategias: r.semEstrategias.metricas?.rentabilidade ?? 0,
          queda: m?.drawdownMaximo ?? 0, operacoes: r.operacoes.length, final: r.patrimonioFinal, cdi: m?.cdiPeriodo ?? 0,
        });
        this.feitos.set(out.length);
        this.linhas.set([...out]);
      }
    } catch (e) {
      if (n === this.pedido) this.erro.set(msgErro(e));
    } finally {
      if (n === this.pedido) this.rodando.set(false);
    }
  }

  protected readonly grafico = computed(() => {
    const l = this.linhas();
    if (!l.length) return null;
    const atual = this.atual();
    return {
      type: 'bar' as const,
      data: {
        labels: l.map((x) => String(x.valor)),
        datasets: [
          {
            type: 'bar' as const, label: 'Resultado', data: l.map((x) => x.resultado * 100),
            backgroundColor: l.map((x) => (x.valor === atual ? GRAFICO.atual : x.resultado >= 0 ? GRAFICO.positivo : GRAFICO.negativo)), borderRadius: 4, maxBarThickness: 34,
          },
          { type: 'line' as const, label: 'Sem estratégias', data: l.map((x) => x.semEstrategias * 100), borderColor: GRAFICO.referencia, borderDash: [6, 3], borderWidth: 1.5, pointRadius: 0 },
          { type: 'line' as const, label: 'CDI', data: l.map((x) => x.cdi * 100), borderColor: GRAFICO.cdi, borderDash: [2, 3], borderWidth: 1.5, pointRadius: 0 },
        ],
      },
      options: {
        plugins: { tooltip: { callbacks: { label: (c: { dataset: { label?: string }; parsed: { y: number } }) => ` ${c.dataset.label}: ${fmtPct(c.parsed.y / 100)}` } } },
        scales: {
          x: { title: { display: true, text: `${this.campo().rotulo}${this.campo().sufixo ? ' (' + this.campo().sufixo + ')' : ''}` } },
          y: { ticks: { callback: (v: string | number) => `${v}%` } },
        },
      },
    };
  });
}
