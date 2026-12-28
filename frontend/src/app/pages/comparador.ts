import { LabAbasComponent } from '../shared/lab-abas.component';
import { recurso } from '../core/atualizacao';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { CarteiraResp } from '../core/models';
import { API } from '../core/api.service';
import { CenarioResumo, Comparacao, LAB, Metricas, Ranking, SerieComparada } from '../core/laboratorio';
import { baseDoPeriodo, diaUtil, NOME_PERIODO, Opcao, PERIODO_PADRAO, PERIODOS_TELA, PeriodoTela } from '../core/periodo';
import { TelaService } from '../core/tela.service';
import { EstadoComponent } from '../ui/estado.component';
import { FolhaComponent } from '../ui/folha.component';
import { SegmentosComponent } from '../ui/segmentos.component';
import { PaginacaoComponent } from '../ui/paginacao.component';
import { fmtBRL, FORMATOS, hojeISO, sinalClasse } from '../core/formatos';
import { eixoPct, GraficoComponent } from '../shared/grafico.component';
import { GRAFICO, paleta, paletaExtra } from '../core/tema';

/** Carteira real sempre escura e mais grossa; demais séries com cores que não se repetem tão cedo. */
const paletaSeries = () => [...paleta().slice(0, 6), ...paletaExtra()];
const SUGESTOES = ['IBOV', 'BOVA11', 'IVVB11', 'WRLD11', 'NASD11', 'SMAL11', 'DIVO11', 'XFIX11', 'GOLD11', 'HASH11'];
const CHAVE = 'comparador:v1';

type Ordem = 'rentabilidade' | 'retornoRisco' | 'drawdownMaximo' | 'volatilidadeAnual';
type Periodo = PeriodoTela | 'data';

interface Preferencias {
  carteiras: string[] | null;
  ativos: string[];
  cdiPct: number;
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
  imports: [LabAbasComponent, RouterLink, EstadoComponent, FolhaComponent, SegmentosComponent, PaginacaoComponent, GraficoComponent, ...FORMATOS],
  template: `
    <header class="page-header so-desktop">
      <div><h1>Comparador</h1><p class="suave">Sua carteira contra cenários, ativos da B3 e índices, a partir da mesma data.</p></div>
      <button class="btn btn-primario" type="button" (click)="folha.set('escolher')">Escolher o que comparar</button>
    </header>
    <app-lab-abas atual="comparar" />

    <app-segmentos [opcoes]="periodos" [valor]="$any(periodo())" (valorChange)="escolherPeriodo($event)" />
    <app-segmentos class="secao-rapida" rotulo="Comparador" [opcoes]="visoes" [valor]="visao()" (valorChange)="mudarVisao($event)" />
    <button class="escolhidos" type="button" (click)="folha.set('escolher')">
      <span>{{ resumoEscolha() }}@if (periodo() === 'data') { · desde {{ de() | dataBr }} }</span><strong>Mudar</strong>
    </button>

    <app-estado [carregando]="cmp.isLoading() && !cmp.value()" [erro]="cmp.error()" />
    @if (cmp.value(); as v) {
      @if (v.avisos.length) { <button class="sinal" type="button" (click)="folha.set('avisos')">{{ v.avisos.length | plural: 'aviso' : 'avisos' }} sobre os dados</button> }
      @if (visao() === 'grafico') { <section class="card">
        @if (grafico(); as cfg) { <app-grafico [config]="cfg" [altura]="260" /> } @else { <p class="vazio">Ainda sem dias suficientes neste período.</p> }
      </section> }
      @if (visao() === 'series') { <section class="card">
        <h2>Rentabilidade desde {{ v.desde | dataBr }}</h2>
        <app-paginacao [total]="ordenadas().length" [pagina]="paginaSeries()" [tamanho]="20" rotulo="séries" (paginaChange)="paginaSeries.set($event)" />
        <ul class="lista">
          @for (s of ordenadas().slice(paginaSeries() * 20, (paginaSeries() + 1) * 20); track s.serie.id) {
            <li><button class="item" type="button" (click)="idDetalhe.set(s.serie.id)">
              <span class="t"><i class="ponto" [style.background]="cor(s.i)"></i>{{ s.serie.nome }}</span><span class="v" [class]="cls(s.serie.metricas?.rentabilidade)">{{ s.serie.metricas?.rentabilidade | pct: true }}</span>
              @if (s.serie.metricas; as m) {
                <span class="s">@if (comecouDepois(s.serie)) { Desde {{ m.inicio | dataBr }} } @else { Maior queda {{ m.drawdownMaximo | pct }} }</span><span class="x">@if (s.serie.id !== 'real' && vsReal(m) !== null) { {{ pp(vsReal(m)!) }} contra a real }</span>
              } @else { <span class="s">Sem dados no período</span> }
            </button></li>
          }
        </ul>
      </section> }
    }

    @if (visao() === 'ranking') { <section class="card">
      <div class="titulo-lista"><h2>Ranking dos cenários</h2>
        <select aria-label="Ordenar por" style="width: auto; padding-top: 6px; padding-bottom: 6px" #od (change)="ordem.set($any(od.value))">
          @for (o of ordens; track o.id) { <option [value]="o.id" [selected]="ordem() === o.id">{{ o.rotulo }}</option> }
        </select></div>
      <app-estado [carregando]="rank.isLoading() && !rank.value()" [erro]="rank.error()" />
      <app-paginacao [total]="linhasRanking().length" [pagina]="paginaRanking()" [tamanho]="20" rotulo="cenários" (paginaChange)="paginaRanking.set($event)" />
      <ol class="lista">
        @for (l of linhasRanking().slice(paginaRanking() * 20, (paginaRanking() + 1) * 20); track l.id; let i = $index) {
          <li><a class="item" [routerLink]="l.id === 'real' ? ['/carteira'] : ['/laboratorio', l.id]">
            <span class="t">{{ paginaRanking() * 20 + i + 1 }}. {{ l.nome }}</span>
            <span class="v" [class]="ordem() === 'rentabilidade' ? cls(l.metricas?.rentabilidade) : ''">
              @switch (ordem()) {
                @case ('rentabilidade') { {{ l.metricas?.rentabilidade | pct: true }} } @case ('drawdownMaximo') { {{ l.metricas?.drawdownMaximo | pct }} }
                @case ('volatilidadeAnual') { {{ l.metricas?.volatilidadeAnual | pct }} } @default { {{ l.metricas?.retornoRisco == null ? '—' : l.metricas!.retornoRisco!.toFixed(2).replace('.', ',') }} }
              }
            </span>
            <span class="s" style="grid-column: 1 / -1">{{ l.cobreJanela ? nomeRanking() : 'Começou depois do início do período' }}</span>
          </a></li>
        }
      </ol>
    </section> }

    @if (folha() === 'escolher') {
      <app-folha titulo="O que comparar" (fechar)="folha.set(null)">
        <app-segmentos rotulo="Fonte" [opcoes]="fontesEscolha" [valor]="fonteEscolha()" (valorChange)="mudarFonte($event)" />
        @if (fonteEscolha() === 'carteiras') {
        <input type="search" aria-label="Buscar cenário" placeholder="Buscar cenário…" [value]="buscaCenarioEscolha()" (input)="buscarCenarioEscolha($any($event.target).value)" />
        <ul class="lista">
          <li><label class="item marcar"><span class="t">Minha carteira</span><input type="checkbox" [checked]="carteirasSel().has('real')" (change)="alternarCarteira('real')" /></label></li>
          @for (c of cenariosEscolhaPagina(); track c.id) {
            <li><label class="item marcar"><span class="t">{{ c.nome }}</span><input type="checkbox" [checked]="carteirasSel().has('' + c.id)" (change)="alternarCarteira('' + c.id)" /></label></li>
          }
        </ul>
        <app-paginacao [total]="cenariosEscolha().length" [pagina]="paginaEscolha()" [tamanho]="20" rotulo="cenários" (paginaChange)="paginaEscolha.set($event)" />
        } @else {
        <div class="campo" style="margin-top: 14px"><label for="cmp-ativo">Ativos e índices da B3</label>
          <div class="linha-campo"><input id="cmp-ativo" type="text" list="cmp-sugestoes" placeholder="ex.: BOVA11" autocapitalize="characters" autocomplete="off" style="text-transform: uppercase" #novo (keydown.enter)="adicionarAtivo(novo.value); novo.value = ''" />
            <button class="btn" type="button" (click)="adicionarAtivo(novo.value); novo.value = ''">Incluir</button></div>
          <datalist id="cmp-sugestoes">@for (s of sugestoes(); track s) { <option [value]="s"></option> }</datalist>
          <div class="chips">@for (a of ativos(); track a) { <button class="chip ativo" type="button" [attr.aria-label]="'Tirar ' + a" (click)="removerAtivo(a)">{{ a === 'IBOV' ? 'Ibovespa' : a }} ✕</button> }</div>
        </div>
        <div class="form-linha" style="margin-top: 14px">
          <div class="campo"><label for="cmp-cdi">% do CDI (0 = não mostrar)</label><input id="cmp-cdi" type="number" inputmode="numeric" min="0" max="300" step="5" [value]="cdiPct()" #c (change)="mudarCdi(c.value)" /></div>
          <div class="campo"><label for="cmp-de">Desde outra data</label><input id="cmp-de" type="date" [max]="hoje" [value]="periodo() === 'data' ? de() : ''" #d (change)="escolherData(d.value)" /></div>
        </div>
        <label class="check" style="margin-top: 14px"><input type="checkbox" [checked]="rendaFixa()" (change)="mudar({ rendaFixa: !rendaFixa() })" /> Contar a renda fixa na minha carteira</label>
        }
        <div rodape class="acoes"><button class="btn btn-primario" type="button" (click)="folha.set(null)">Comparar</button></div>
      </app-folha>
    }
    @if (folha() === 'avisos') {
      <app-folha titulo="Avisos sobre os dados" (fechar)="folha.set(null)"><ul class="lista">@for (a of cmp.value()?.avisos ?? []; track $index) { <li style="padding: 12px 0">{{ a }}</li> }</ul></app-folha>
    }
    @if (folha() === 'numeros') {
      <app-folha titulo="Como ler os números" (fechar)="folha.set(null)">
        <p>A rentabilidade considera só o preço e vem antes do imposto: aportes, retiradas e proventos não contam como ganho, em nenhuma das séries.</p>
        <p><strong>Maior queda</strong> é o pior recuo a partir de um pico. <strong>Retorno/risco</strong> é quanto rendeu acima do CDI para cada unidade de oscilação.</p>
        <p>Não escolha um cenário só pelo resultado recente: mude o período e veja se ele se mantém em altas e quedas.</p>
      </app-folha>
    }
    @if (detalhe(); as s) {
      <app-folha [titulo]="s.nome" (fechar)="idDetalhe.set(null)">
        @if (s.metricas; as m) {
          <dl class="pares">
            <div><dt>Rentabilidade</dt><dd [class]="cls(m.rentabilidade)">{{ m.rentabilidade | pct: true }}</dd></div>
            @if (m.rentabilidadeAnualizada !== null) { <div><dt>Ao ano</dt><dd>{{ m.rentabilidadeAnualizada | pct }}</dd></div> }
            @if (s.tipo === 'carteira' || s.tipo === 'cenario') { <div><dt>Resultado</dt><dd [class]="cls(m.resultado)">{{ m.resultado | brl: true }}</dd></div> }
            <div><dt>% do CDI</dt><dd>{{ m.percentualCdi | pct }}</dd></div>
            <div><dt>Maior queda</dt><dd class="neg">{{ m.drawdownMaximo | pct }}</dd></div>
            <div><dt>Oscilação ao ano</dt><dd>{{ m.volatilidadeAnual | pct }}</dd></div>
            @if (m.retornoRisco !== null) { <div><dt>Retorno/risco</dt><dd>{{ m.retornoRisco.toFixed(2).replace('.', ',') }}</dd></div> }
          </dl>
        } @else { <p>Sem dados no período.</p> }
        @if (s.inicio) { <p class="pequeno suave" style="margin-top: 10px">Dados desde {{ s.inicio | dataBr }}.</p> }
      </app-folha>
    }
  `,
  styles: `
    .escolhidos { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; min-height: 44px; margin-bottom: 10px; padding: 0 4px; border: none; background: none; font: inherit; font-size: 13px; color: var(--cor-texto-suave); text-align: left; cursor: pointer; }
    .escolhidos span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .escolhidos strong { color: var(--cor-acao-forte); }
    .marcar { min-height: 48px; cursor: pointer; }
    .linha-campo { display: flex; gap: 8px; }
    .linha-campo input { flex: 1; }
  `,
})
export class ComparadorPage {
  protected readonly fontesEscolha: Opcao<'carteiras' | 'ativos'>[] = [{ id: 'carteiras', rotulo: 'Carteiras' }, { id: 'ativos', rotulo: 'Ativos' }];
  protected readonly fonteEscolha = signal<'carteiras' | 'ativos'>('carteiras');
  protected readonly buscaCenarioEscolha = signal('');
  protected readonly paginaEscolha = signal(0);
  protected readonly cenariosEscolha = computed(() => {
    const termo = this.buscaCenarioEscolha().trim().toLocaleLowerCase('pt-BR');
    return this.cenariosAtivos().filter((c) => !termo || c.nome.toLocaleLowerCase('pt-BR').includes(termo));
  });
  protected readonly cenariosEscolhaPagina = computed(() => this.cenariosEscolha().slice(this.paginaEscolha() * 20, this.paginaEscolha() * 20 + 20));
  protected mudarFonte(fonte: 'carteiras' | 'ativos') { this.fonteEscolha.set(fonte); this.paginaEscolha.set(0); }
  protected buscarCenarioEscolha(termo: string) { this.buscaCenarioEscolha.set(termo); this.paginaEscolha.set(0); }
  protected readonly visoes: Opcao<'grafico' | 'series' | 'ranking'>[] = [
    { id: 'grafico', rotulo: 'Gráfico' }, { id: 'series', rotulo: 'Séries' }, { id: 'ranking', rotulo: 'Ranking' },
  ];
  protected readonly visao = signal<'grafico' | 'series' | 'ranking'>('grafico');
  protected readonly paginaSeries = signal(0);
  protected readonly paginaRanking = signal(0);
  protected mudarVisao(visao: 'grafico' | 'series' | 'ranking') { this.visao.set(visao); this.paginaSeries.set(0); this.paginaRanking.set(0); }
  private readonly rota = inject(ActivatedRoute);
  protected readonly cls = sinalClasse;
  protected readonly hoje = hojeISO();
  protected readonly cenarios = recurso<CenarioResumo[]>(() => `${LAB}/carteiras`);
  private readonly carteiraReal = recurso<CarteiraResp>(() => `${API}/carteira`);
  protected readonly cenariosAtivos = computed(() => (this.cenarios.value() ?? []).filter((c) => !c.arquivada));

  protected readonly periodos = PERIODOS_TELA;
  private readonly tela = inject(TelaService);
  protected readonly folha = signal<'escolher' | 'avisos' | 'numeros' | null>(null);
  protected readonly idDetalhe = signal<string | null>(null);
  protected readonly detalhe = computed(() => this.cmp.value()?.series.find((s) => s.id === this.idDetalhe()) ?? null);
  protected readonly resumoEscolha = computed(() => {
    const sel = this.carteirasSel();
    const nomes = [...(sel.has('real') ? ['Minha carteira'] : []), ...this.cenariosAtivos().filter((c) => sel.has(String(c.id))).map((c) => c.nome), ...this.ativos().map((a) => (a === 'IBOV' ? 'Ibovespa' : a)), ...(this.cdiPct() ? ['CDI'] : [])];
    return nomes.join(', ') || 'Nada escolhido';
  });
  /** Da maior para a menor rentabilidade; `i` é a posição original (cor da linha no gráfico). */
  protected readonly ordenadas = computed(() =>
    (this.cmp.value()?.series ?? []).map((serie, i) => ({ serie, i })).sort((a, b) => (b.serie.metricas?.rentabilidade ?? -Infinity) - (a.serie.metricas?.rentabilidade ?? -Infinity)),
  );
  protected readonly pp = (v: number) => `${v > 0 ? '+' : ''}${(v * 100).toFixed(2).replace('.', ',')} p.p.`;

  /* ---- preferências (salvas no navegador; ?ids= na URL tem prioridade) ---- */
  private readonly salvo = lerPreferencias();
  private readonly idsUrl = this.rota.snapshot.queryParamMap.get('ids');
  private readonly carteirasEscolhidas = signal<string[] | null>(this.idsUrl ? this.idsUrl.split(',') : (this.salvo.carteiras ?? null));
  protected readonly ativos = signal<string[]>(this.salvo.ativos ?? ['IBOV']);
  protected readonly cdiPct = signal<number>(this.salvo.cdiPct ?? 100);
  protected readonly periodo = signal<Periodo>(PERIODO_PADRAO); // sempre abre no mês atual
  protected readonly de = signal<string>(diaUtil(baseDoPeriodo(PERIODO_PADRAO)));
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
    this.tela.usar({
      titulo: () => 'Laboratório',
      atalhos: () => [{ rotulo: 'Escolher o que comparar', icone: 'ajustes', fn: () => this.folha.set('escolher') }],
      menu: () => [{ rotulo: 'Como ler os números', fn: () => this.folha.set('numeros') }],
    });
    effect(() => {
      const p: Preferencias = {
        carteiras: this.carteirasEscolhidas(), ativos: this.ativos(), cdiPct: this.cdiPct(), rendaFixa: this.rendaFixa(),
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

  protected escolherPeriodo(p: PeriodoTela) {
    this.periodo.set(p);
    this.de.set(diaUtil(baseDoPeriodo(p)));
  }

  protected escolherData(d: string) {
    if (!d) return this.escolherPeriodo(PERIODO_PADRAO);
    this.periodo.set('data');
    this.de.set(d);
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
    if (s[i]?.id === 'real') return GRAFICO.referencia;
    const pos = s.slice(0, i).filter((x) => x.id !== 'real').length;
    const cores = paletaSeries();
    return cores[pos % cores.length];
  }

  protected comecouDepois(s: SerieComparada): boolean {
    return !!s.inicio && s.inicio > diaUtil(this.cmp.value()?.desde ?? '9999-12-31', 1);
  }
  /** Diferença para a carteira real no mesmo intervalo: uma série que começou depois é comparada a partir da data dela. */
  protected vsReal(m: Metricas): number | null {
    const real = this.cmp.value()?.series.find((s) => s.id === 'real');
    const fim = real?.pontos.at(-1);
    if (!real?.metricas || !fim || real.metricas.inicio > m.inicio) return null;
    const ini = real.pontos.filter((p) => p.data <= m.inicio).at(-1) ?? real.pontos[0];
    return m.rentabilidade - (fim.cota / ini.cota - 1);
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
            label: s.nome, data: datas.map((d) => { const c = m.get(d); return c === undefined ? null : c - 100; }), borderColor: this.cor(i), backgroundColor: this.cor(i),
            borderWidth: s.id === 'real' ? 3 : 2, pointRadius: 0, tension: 0.1, spanGaps: true,
            borderDash: s.tipo === 'ativo' ? [6, 3] : s.tipo === 'indice' ? [2, 3] : [],
          };
        }),
      },
      options: {
        interaction: { mode: 'index' as const, intersect: false },
        plugins: {
          tooltip: this.dica(v, datas, valores),
        },
        scales: { x: { ticks: { maxTicksLimit: 10 } }, y: { ticks: { callback: eixoPct } } },
        ...(matchMedia('(max-width: 860px)').matches ? { plugins: { legend: { display: false }, tooltip: this.dica(v, datas, valores) } } : {}),
      },
    };
  });

  private dica(v: Comparacao, datas: string[], valores: Map<string, Map<string, { valor: number }>>) {
    return {
      callbacks: {
        label: (c: { dataset: { label?: string }; parsed: { y: number }; dataIndex: number }) => {
          const ponto = valores.get(c.dataset.label ?? '')?.get(datas[c.dataIndex]);
          const serie = v.series.find((s) => s.nome === c.dataset.label);
          const extra = ponto && (serie?.tipo === 'carteira' || serie?.tipo === 'cenario') ? ' · ' + fmtBRL(ponto.valor) : '';
          return ` ${c.dataset.label}: ${(c.parsed.y >= 0 ? '+' : '') + c.parsed.y.toFixed(2).replace('.', ',')}%${extra}`;
        },
      },
    };
  }

  /* ---- ranking ---- */
  protected readonly ordens: Opcao<Ordem>[] = [
    { id: 'rentabilidade', rotulo: 'Rentabilidade' }, { id: 'retornoRisco', rotulo: 'Retorno/risco' }, { id: 'drawdownMaximo', rotulo: 'Menor queda' }, { id: 'volatilidadeAnual', rotulo: 'Menor oscilação' },
  ];
  /** Segue o período da tela, inclusive a data livre. */
  protected readonly nomeRanking = computed(() => {
    const p = this.periodo();
    return p === 'data' ? `Desde ${this.de().split('-').reverse().join('/')}` : NOME_PERIODO[p].replace(/^./, (c) => c.toUpperCase());
  });
  protected readonly ordem = signal<Ordem>('rentabilidade');
  protected readonly rank = recurso<Ranking>(() => {
    const p = this.periodo();
    return `${LAB}/ranking?${p === 'data' ? `de=${this.de()}` : `janela=${p === 'tudo' ? 'total' : p}`}`;
  });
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
