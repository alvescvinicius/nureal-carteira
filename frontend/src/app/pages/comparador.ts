import { recurso } from '../core/atualizacao';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { CarteiraResp } from '../core/models';
import { API } from '../core/api.service';
import { CenarioResumo, Comparacao, LAB, Metricas, Ranking, SerieComparada } from '../core/laboratorio';
import { EstadoComponent } from '../shared/estado.component';
import { fmtBRL, FORMATOS, hojeISO, sinalClasse } from '../shared/formatos';
import { CORES, GraficoComponent } from '../shared/grafico.component';

/** Carteira real sempre escura e mais grossa; demais séries com cores que não se repetem tão cedo. */
const COR_REAL = '#111827';
const PALETA = [...CORES.slice(0, 6), '#65a30d', '#ea580c', '#4f46e5', '#be123c', '#0d9488', '#a16207'];
const SUGESTOES = ['IBOV', 'BOVA11', 'IVVB11', 'WRLD11', 'NASD11', 'SMAL11', 'DIVO11', 'XFIX11', 'GOLD11', 'HASH11'];
const NOME_TIPO: Record<SerieComparada['tipo'], string> = { carteira: 'Carteira', cenario: 'Cenário', ativo: 'Ativo', indice: 'Índice' };
const CHAVE = 'comparador:v1';

type Ordem = 'rentabilidade' | 'retornoRisco' | 'drawdownMaximo' | 'volatilidadeAnual';
type Periodo = '1m' | '3m' | '6m' | '12m' | 'ano' | 'tudo' | 'data';

interface Preferencias {
  carteiras: string[] | null;
  ativos: string[];
  cdiPct: number;
  periodo: Periodo;
  de: string;
  rendaFixa: boolean;
}

function lerPreferencias(): Partial<Preferencias> {
  try {
    return JSON.parse(localStorage.getItem(CHAVE) ?? '{}');
  } catch {
    return {};
  }
}

@Component({
  selector: 'app-comparador',
  imports: [RouterLink, EstadoComponent, GraficoComponent, ...FORMATOS],
  template: `
    <header class="page-header">
      <div>
        <h1>Comparador</h1>
        <p class="suave">Sua carteira contra cenários, ativos da B3 e índices, a partir de uma mesma data e em base 100. Rentabilidade só de preço: aportes, retiradas e proventos não contam.</p>
      </div>
      <a class="btn so-desktop" routerLink="/laboratorio">Laboratório</a>
    </header>

    <section class="card">
      <div class="campo" style="margin-bottom: 12px">
        <label>Carteiras</label>
        <div class="chips">
          <button class="chip" type="button" [class.ativo]="carteirasSel().has('real')" (click)="alternarCarteira('real')">Carteira real</button>
          @for (c of cenariosAtivos(); track c.id) {
            <button class="chip" type="button" [class.ativo]="carteirasSel().has('' + c.id)" (click)="alternarCarteira('' + c.id)">{{ c.nome }}</button>
          }
          @if (!cenariosAtivos().length) { <span class="pequeno suave">Nenhum cenário ainda — <a routerLink="/laboratorio">crie no Laboratório</a>.</span> }
        </div>
      </div>

      <div class="campo" style="margin-bottom: 12px">
        <label for="cmp-ativo">Ativos e índices</label>
        <div class="acoes">
          @for (a of ativos(); track a) {
            <span class="chip ativo" style="cursor: default">{{ a === 'IBOV' ? 'Ibovespa' : a }}
              <button type="button" class="btn-link" style="color: #fff; margin-left: 6px" [attr.aria-label]="'Remover ' + a" (click)="removerAtivo(a)">✕</button></span>
          }
          <input id="cmp-ativo" type="text" list="cmp-sugestoes" placeholder="ex.: BOVA11, IBOV, PETR4" style="width: 190px; text-transform: uppercase"
            #novo (keydown.enter)="adicionarAtivo(novo.value); novo.value = ''" />
          <datalist id="cmp-sugestoes">@for (s of sugestoes(); track s) { <option [value]="s"></option> }</datalist>
          <button class="btn btn-mini" type="button" (click)="adicionarAtivo(novo.value); novo.value = ''">Adicionar</button>
        </div>
        <span class="pequeno suave">Qualquer código da B3 (ação, FII, ETF, BDR) ou IBOV. O histórico que faltar é buscado na brapi.</span>
      </div>

      <div class="form-linha">
        <div class="campo">
          <label>Período</label>
          <div class="chips">
            @for (p of periodos; track p.id) { <button class="chip" type="button" [class.ativo]="periodo() === p.id" (click)="escolherPeriodo(p.id)">{{ p.rotulo }}</button> }
          </div>
        </div>
        <div class="campo"><label for="cmp-de">Desde</label><input id="cmp-de" type="date" [max]="hoje" [value]="de()" #d (change)="escolherData(d.value)" /></div>
        <div class="campo"><label for="cmp-cdi">CDI (% do CDI, 0 = sem)</label><input id="cmp-cdi" type="number" min="0" max="300" step="5" style="width: 110px" [value]="cdiPct()" #c (change)="mudarCdi(c.value)" /></div>
        <div class="campo"><label for="cmp-rf">&nbsp;</label><label class="check"><input id="cmp-rf" type="checkbox" [checked]="rendaFixa()" (change)="mudar({ rendaFixa: !rendaFixa() })" /> Renda fixa na carteira real</label></div>
      </div>
      <p class="pequeno suave" style="margin-top: 6px">"Tudo" começa no primeiro dia em que todas as séries escolhidas têm dados. A seleção fica salva neste navegador.</p>
    </section>

    <app-estado [carregando]="cmp.isLoading() && !cmp.value()" [erro]="cmp.error()" />
    @if (cmp.value(); as v) {
      @if (v.avisos.length) {
        <div class="aviso aviso-alerta">@for (a of v.avisos; track $index) { <div>{{ a }}</div> }</div>
      }
      @if (grafico(); as cfg) {
        <section class="card">
          <h2>Desempenho desde {{ v.desde | dataBr }} @if (cmp.isLoading()) { <span class="pequeno suave">atualizando…</span> }</h2>
          <app-grafico [config]="cfg" [altura]="360" />
          <p class="pequeno suave" style="margin-top: 6px">Linhas cheias: carteiras e cenários · tracejadas: ativos · pontilhadas: índices.
            @if (v.cdiDisponivelAte && v.cdiDisponivelAte < hoje) { CDI disponível até {{ v.cdiDisponivelAte | dataBr }}. }</p>
        </section>
      }
      <section class="card">
        <h2>Indicadores no período</h2>
        <div class="tabela-wrap"><table>
          <thead><tr>
            <th>Série</th><th class="num">Rentabilidade</th><th class="num">Ao ano</th><th class="num">% do CDI</th><th class="num">Resultado</th>
            <th class="num">Maior queda</th><th class="num">Volatilidade</th><th class="num" title="(retorno anual − CDI anual) ÷ volatilidade">Retorno/risco</th>
            <th class="num" title="Diferença de rentabilidade para a carteira real">vs. carteira real</th>
          </tr></thead>
          <tbody>
            @for (s of v.series; track s.id; let i = $index) {
              <tr>
                <td><span class="badge" [style.background]="cor(i)" style="color: #fff">&nbsp;</span> <strong>{{ s.nome }}</strong> <span class="badge">{{ nomeTipo[s.tipo] }}</span>
                  @if (s.inicio && v.desde && s.inicio > v.desde) { <div class="pequeno suave">dados desde {{ s.inicio | dataBr }}</div> }</td>
                @if (s.metricas; as m) {
                  <td class="num" [class]="cls(m.rentabilidade)"><strong>{{ m.rentabilidade | pct: true }}</strong></td>
                  <td class="num">{{ m.rentabilidadeAnualizada | pct }}</td>
                  <td class="num">{{ m.percentualCdi | pct }}</td>
                  <td class="num" [class]="cls(m.resultado)">{{ s.tipo === 'carteira' || s.tipo === 'cenario' ? (m.resultado | brl: true) : '—' }}</td>
                  <td class="num neg">{{ m.drawdownMaximo | pct }}</td>
                  <td class="num">{{ m.volatilidadeAnual | pct }}</td>
                  <td class="num">{{ m.retornoRisco === null ? '—' : m.retornoRisco.toFixed(2) }}</td>
                  <td class="num" [class]="cls(vsReal(m))">{{ s.id === 'real' || vsReal(m) === null ? '—' : ((vsReal(m)! * 100).toFixed(2).replace('.', ',') + ' p.p.') }}</td>
                } @else { <td colspan="8" class="suave">Sem dados no período</td> }
              </tr>
            }
          </tbody>
        </table></div>
        <p class="pequeno suave" style="margin-top: 8px">
          Rentabilidade por cotas, só de preço e bruta de IR, igual para todas: <strong>proventos não contam como ganho</strong> (ativos e índices também são comparados só pela cotação).
          Na carteira real, compras contam como dinheiro entrando e vendas como saindo;
          @if (rendaFixa()) { a renda fixa lançada à mão entra pelo valor bruto. } @else { a renda fixa lançada à mão está fora. }
          Maior queda = pior recuo a partir de um pico.
        </p>
      </section>
    }

    <section class="card">
      <div class="page-header" style="margin-bottom: 8px">
        <h2 style="margin: 0">Ranking de estratégias</h2>
        <div class="chips">
          @for (j of janelas; track j.id) { <button class="chip" type="button" [class.ativo]="janela() === j.id" (click)="janela.set(j.id)">{{ j.rotulo }}</button> }
        </div>
      </div>
      <app-estado [carregando]="rank.isLoading()" [erro]="rank.error()" />
      @if (rank.value(); as r) {
        <div class="tabela-wrap"><table>
          <thead><tr>
            <th>#</th><th>Carteira</th><th>Estratégia</th>
            <th class="num ordena" (click)="ordem.set('rentabilidade')">Rentabilidade {{ ordem() === 'rentabilidade' ? '▼' : '' }}</th>
            <th class="num ordena" (click)="ordem.set('retornoRisco')">Retorno/risco {{ ordem() === 'retornoRisco' ? '▼' : '' }}</th>
            <th class="num ordena" (click)="ordem.set('drawdownMaximo')">Maior queda {{ ordem() === 'drawdownMaximo' ? '▼' : '' }}</th>
            <th class="num ordena" (click)="ordem.set('volatilidadeAnual')">Volatilidade {{ ordem() === 'volatilidadeAnual' ? '▼' : '' }}</th>
            <th class="num">% do CDI</th>
          </tr></thead>
          <tbody>
            @for (l of linhasRanking(); track l.id; let i = $index) {
              <tr [class.suave]="!l.cobreJanela">
                <td>{{ i + 1 }}</td>
                <td>@if (l.id === 'real') { <strong>{{ l.nome }}</strong> } @else { <a [routerLink]="['/laboratorio', l.id]">{{ l.nome }}</a> }
                  @if (!l.cobreJanela) { <div class="pequeno">não cobre a janela inteira</div> }</td>
                <td class="pequeno">{{ l.estrategia ?? '—' }}</td>
                <td class="num" [class]="cls(l.metricas?.rentabilidade)">{{ l.metricas?.rentabilidade | pct: true }}</td>
                <td class="num">{{ l.metricas?.retornoRisco === null || l.metricas?.retornoRisco === undefined ? '—' : l.metricas!.retornoRisco!.toFixed(2) }}</td>
                <td class="num neg">{{ l.metricas?.drawdownMaximo | pct }}</td>
                <td class="num">{{ l.metricas?.volatilidadeAnual | pct }}</td>
                <td class="num">{{ l.metricas?.percentualCdi | pct }}</td>
              </tr>
            }
          </tbody>
        </table></div>
        <details class="nota pequeno suave" style="margin-top: 8px"><summary>Como ler</summary>
          Não escolha a vencedora só pelo resultado recente: troque a janela e veja se a estratégia se mantém em períodos de alta e de queda.
          Retorno/risco = quanto a carteira rendeu acima do CDI para cada unidade de oscilação.
        </details>
      }
    </section>
  `,
})
export class ComparadorPage {
  private readonly rota = inject(ActivatedRoute);
  protected readonly cls = sinalClasse;
  protected readonly hoje = hojeISO();
  protected readonly nomeTipo = NOME_TIPO;
  protected readonly cenarios = recurso<CenarioResumo[]>(() => `${LAB}/carteiras`);
  private readonly carteiraReal = recurso<CarteiraResp>(() => `${API}/carteira`);
  protected readonly cenariosAtivos = computed(() => (this.cenarios.value() ?? []).filter((c) => !c.arquivada));

  protected readonly periodos: { id: Periodo; rotulo: string }[] = [
    { id: '1m', rotulo: '1 mês' }, { id: '3m', rotulo: '3 meses' }, { id: '6m', rotulo: '6 meses' }, { id: '12m', rotulo: '12 meses' },
    { id: 'ano', rotulo: 'No ano' }, { id: 'tudo', rotulo: 'Tudo' },
  ];

  /* ---- preferências (salvas no navegador; ?ids= na URL tem prioridade) ---- */
  private readonly salvo = lerPreferencias();
  private readonly idsUrl = this.rota.snapshot.queryParamMap.get('ids');
  private readonly carteirasEscolhidas = signal<string[] | null>(this.idsUrl ? this.idsUrl.split(',') : (this.salvo.carteiras ?? null));
  protected readonly ativos = signal<string[]>(this.salvo.ativos ?? ['IBOV']);
  protected readonly cdiPct = signal<number>(this.salvo.cdiPct ?? 100);
  protected readonly periodo = signal<Periodo>(this.salvo.periodo ?? 'tudo');
  protected readonly de = signal<string>(this.salvo.periodo === 'data' ? (this.salvo.de ?? '') : '');
  protected readonly rendaFixa = signal<boolean>(this.salvo.rendaFixa ?? true);

  /** Padrão: carteira real + todos os cenários ativos. */
  protected readonly carteirasSel = computed(
    () => new Set(this.carteirasEscolhidas() ?? ['real', ...this.cenariosAtivos().map((c) => String(c.id))]),
  );

  protected readonly sugestoes = computed(() => {
    const daCarteira = (this.carteiraReal.value()?.posicoes ?? []).filter((p) => !['RENDA_FIXA', 'TESOURO'].includes(p.tipo)).map((p) => p.ticker);
    return [...new Set([...SUGESTOES, ...daCarteira])].filter((s) => !this.ativos().includes(s));
  });

  constructor() {
    if (this.periodo() !== 'data' && this.periodo() !== 'tudo') this.de.set(this.dataDoPeriodo(this.periodo()));
    effect(() => {
      const p: Preferencias = {
        carteiras: this.carteirasEscolhidas(), ativos: this.ativos(), cdiPct: this.cdiPct(),
        periodo: this.periodo(), de: this.de(), rendaFixa: this.rendaFixa(),
      };
      try {
        localStorage.setItem(CHAVE, JSON.stringify(p));
      } catch {
        /* navegador sem armazenamento: segue sem salvar */
      }
    });
  }

  protected mudar(p: Partial<{ rendaFixa: boolean }>) {
    if (p.rendaFixa !== undefined) this.rendaFixa.set(p.rendaFixa);
  }

  protected alternarCarteira(id: string) {
    const s = new Set(this.carteirasSel());
    if (s.has(id)) s.delete(id);
    else s.add(id);
    this.carteirasEscolhidas.set([...s]);
  }

  protected adicionarAtivo(texto: string) {
    const novos = texto.split(/[,;\s]+/).map((t) => t.trim().toUpperCase()).filter((t) => /^[A-Z0-9^]{2,12}$/.test(t));
    const t = novos.map((x) => (x === 'IBOVESPA' || x === '^BVSP' ? 'IBOV' : x));
    if (t.length) this.ativos.update((l) => [...new Set([...l, ...t])].slice(0, 12));
  }

  protected removerAtivo(a: string) {
    this.ativos.update((l) => l.filter((x) => x !== a));
  }

  protected mudarCdi(v: string) {
    const n = Math.max(0, Math.min(300, Number(v) || 0));
    this.cdiPct.set(n);
  }

  protected escolherPeriodo(p: Periodo) {
    this.periodo.set(p);
    this.de.set(p === 'tudo' ? '' : this.dataDoPeriodo(p));
  }

  protected escolherData(d: string) {
    this.periodo.set(d ? 'data' : 'tudo');
    this.de.set(d);
  }

  private dataDoPeriodo(p: Periodo): string {
    const h = new Date(`${this.hoje}T12:00:00`);
    if (p === 'ano') return `${this.hoje.slice(0, 4)}-01-01`;
    const meses = { '1m': 1, '3m': 3, '6m': 6, '12m': 12 }[p as '1m'] ?? 0;
    h.setMonth(h.getMonth() - meses);
    return h.toISOString().slice(0, 10);
  }

  protected readonly cmp = recurso<Comparacao>(() => {
    if (!this.cenarios.hasValue() && !this.carteirasEscolhidas()) return undefined;
    const ids = [...this.carteirasSel()].filter((id) => id === 'real' || this.cenariosAtivos().some((c) => String(c.id) === id) || !this.cenarios.hasValue());
    if (!ids.length && !this.ativos().length && !this.cdiPct()) return undefined;
    return {
      url: `${LAB}/comparar`,
      params: ApiService.params({
        ids: ids.join(','), ativos: this.ativos().join(','), cdi: this.cdiPct(), de: this.de(), rendaFixa: String(this.rendaFixa()),
      }),
    };
  });

  protected cor(i: number) {
    const s = this.cmp.value()?.series ?? [];
    if (s[i]?.id === 'real') return COR_REAL;
    const pos = s.slice(0, i).filter((x) => x.id !== 'real').length;
    return PALETA[pos % PALETA.length];
  }

  protected vsReal(m: Metricas): number | null {
    const real = this.cmp.value()?.series.find((s) => s.id === 'real')?.metricas;
    return real ? m.rentabilidade - real.rentabilidade : null;
  }

  protected readonly grafico = computed(() => {
    const v = this.cmp.value();
    if (!v || !v.series.some((s) => s.pontos.length > 1)) return null;
    const datas = [...new Set(v.series.flatMap((s) => s.pontos.map((p) => p.data)))].sort();
    const valores = new Map(v.series.map((s) => [s.nome, new Map(s.pontos.map((p) => [p.data, p]))]));
    return {
      type: 'line' as const,
      data: {
        labels: datas.map((d) => d.split('-').reverse().join('/')),
        datasets: v.series.map((s, i) => {
          const m = new Map(s.pontos.map((p) => [p.data, p.cota]));
          return {
            label: s.nome, data: datas.map((d) => m.get(d) ?? null), borderColor: this.cor(i), backgroundColor: this.cor(i),
            borderWidth: s.id === 'real' ? 3 : 2, pointRadius: 0, tension: 0.1, spanGaps: true,
            borderDash: s.tipo === 'ativo' ? [6, 3] : s.tipo === 'indice' ? [2, 3] : [],
          };
        }),
      },
      options: {
        interaction: { mode: 'index' as const, intersect: false },
        plugins: {
          tooltip: {
            callbacks: {
              label: (c: { dataset: { label?: string }; parsed: { y: number }; dataIndex: number }) => {
                const ponto = valores.get(c.dataset.label ?? '')?.get(datas[c.dataIndex]);
                const serie = v.series.find((s) => s.nome === c.dataset.label);
                const pct = c.parsed.y - 100;
                const extra = ponto && (serie?.tipo === 'carteira' || serie?.tipo === 'cenario') ? ' · ' + fmtBRL(ponto.valor) : '';
                return ` ${c.dataset.label}: ${(pct >= 0 ? '+' : '') + pct.toFixed(2).replace('.', ',')}%${extra}`;
              },
            },
          },
        },
        scales: { x: { ticks: { maxTicksLimit: 10 } } },
      },
    };
  });

  /* ---- ranking ---- */
  protected readonly janelas = [
    { id: '1m', rotulo: '1 mês' }, { id: '3m', rotulo: '3 meses' }, { id: '6m', rotulo: '6 meses' }, { id: '12m', rotulo: '12 meses' }, { id: 'total', rotulo: 'Tudo' },
  ];
  protected readonly janela = signal('total');
  protected readonly ordem = signal<Ordem>('rentabilidade');
  protected readonly rank = recurso<Ranking>(() => `${LAB}/ranking?janela=${this.janela()}`);
  protected readonly linhasRanking = computed(() => {
    const o = this.ordem();
    const val = (m: Metricas | null) => {
      if (!m) return -Infinity;
      if (o === 'volatilidadeAnual') return -m.volatilidadeAnual; // menor é melhor
      if (o === 'retornoRisco') return m.retornoRisco ?? -Infinity;
      return m[o]; // drawdown: mais perto de zero é melhor
    };
    return [...(this.rank.value()?.linhas ?? [])].sort((a, b) => val(b.metricas) - val(a.metricas));
  });
}
