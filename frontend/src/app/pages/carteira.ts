import { recurso } from '../core/atualizacao';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { API, ApiService, msgErro, resumoCotacoes, StatusCotacoes } from '../core/api.service';
import { Ativo, CarteiraResp, NOME_TIPO, PERIODOS, PeriodoId, PosicaoPeriodo, TipoAtivo, TIPOS_ATIVO } from '../core/models';
import { EstadoComponent } from '../shared/estado.component';
import { RentabilidadeComponent } from '../shared/rentabilidade.component';
import { FORMATOS, sinalClasse } from '../shared/formatos';

type Coluna = keyof PosicaoPeriodo;

@Component({
  selector: 'app-carteira',
  imports: [RouterLink, EstadoComponent, RentabilidadeComponent, ...FORMATOS],
  template: `
    <header class="page-header">
      <div>
        <h1>Carteira</h1>
        <p class="suave">Posições abertas com preço médio, cotação e resultado. Toque no ativo para ver o histórico.</p>
      </div>
      <div class="acoes">
        <button class="btn" (click)="atualizarCotacoes()" [disabled]="atualizando()">
          {{ atualizando() ? 'Atualizando…' : 'Atualizar cotações' }}
        </button>
      </div>
    </header>

    @if (status(); as st) {
      @if (!st.tokenConfigurado) {
        <details class="aviso aviso-info"><summary><span class="resumo"><strong>Cotações automáticas desligadas.</strong> Informe os preços na tabela.</span></summary>Para buscar cotações sozinho, crie um token gratuito em brapi.dev e coloque em <code>BRAPI_TOKEN</code> no <code>backend/.env</code> (reinicie a API).</details>
      } @else if (st.ultimaAtualizacaoBrapi) {
        <p class="pequeno suave">Última busca na brapi: {{ st.ultimaAtualizacaoBrapi }}</p>
      }
    }
    @if (mensagem(); as m) { <div class="aviso" [class]="m.tipo">{{ m.texto }}</div> }
    <app-estado [carregando]="res.isLoading()" [erro]="res.error()" />

    <div class="chips" style="margin-bottom: 12px" role="group" aria-label="Período de Realizado e Proventos">
      @for (p of periodos; track p.id) {
        <button class="chip" [class.ativo]="periodo() === p.id" (click)="periodo.set(p.id)">{{ p.rotulo }}</button>
      }
    </div>

    @if (res.value(); as r) {
      @if (resumo(); as s) {
        <section class="grid kpis">
          <div class="card kpi"><div class="rotulo">Patrimônio{{ rotuloClasse() }}</div><div class="valor">{{ s.mercado | brl }}</div><div class="sub">custo {{ s.custo | brl }}</div></div>
          <div class="card kpi"><div class="rotulo">{{ periodo() === 'total' ? 'Resultado não realizado' : 'Resultado no período' }}</div>
            <div class="valor" [class]="cls(s.resultado)">{{ s.resultado | brl: true }}</div>
            <div class="sub" [class]="cls(s.rent)">{{ s.rent === null ? '—' : (s.rent | pct: true) }} {{ periodo() === 'total' ? 'sobre o custo' : '(com realizado)' }}</div>
            @if (periodo() !== 'total' && r.semHistorico.length) { <div class="sub aprox">sem {{ r.semHistorico.length }} ativo(s) sem histórico de cotação</div> }</div>
          <div class="card kpi"><div class="rotulo">Realizado (vendas)</div><div class="valor" [class]="cls(s.realizado)">{{ s.realizado | brl: true }}</div><div class="sub">inclui posições encerradas</div></div>
          <div class="card kpi"><div class="rotulo">Resultado de preço</div><div class="valor" [class]="cls(s.resultado + s.realizado)">{{ s.resultado + s.realizado | brl: true }}</div><div class="sub">não realizado + realizado</div></div>
          <div class="card kpi"><div class="rotulo">Proventos</div><div class="valor">{{ s.proventos | brl }}</div><div class="sub">à parte: não entram no resultado</div></div>
        </section>
      }


      <section class="card">
        <div class="form-linha" style="margin-bottom: 12px">
          <div class="chips">
            <button class="chip" [class.ativo]="tipo() === 'TODOS'" (click)="tipo.set('TODOS')">Todos</button>
            @for (t of tiposPresentes(); track t) {
              <button class="chip" [class.ativo]="tipo() === t" (click)="tipo.set(t)">{{ nomeTipo[t] }}</button>
            }
          </div>
          <div class="campo" style="margin-left: auto">
            <input type="search" placeholder="Buscar ativo…" #busca [value]="filtro()" (input)="filtro.set(busca.value)" />
          </div>
          <div class="campo so-movel">
            <select aria-label="Ordenar por" #ord (change)="ordem.set({ col: $any(ord.value), dir: ord.value === 'ticker' ? 1 : -1 })">
              @for (c of ordensMovel; track c.k) { <option [value]="c.k" [selected]="ordem().col === c.k">Ordenar: {{ c.t }}</option> }
            </select>
          </div>
          <label class="check" style="margin: 0">
            <input type="checkbox" [checked]="encerradas()" #chk (change)="encerradas.set(chk.checked)" />
            Mostrar posições encerradas
          </label>
        </div>

        @if (linhas().length) {
          <ul class="lista-posicoes so-movel">
            @for (p of linhas(); track p.ticker) {
              <li class="posicao" [class.encerrada]="p.quantidadePeriodo <= 0">
                <a class="posicao-topo" [routerLink]="['/carteira', p.ticker]">
                  <span class="posicao-id"><strong>{{ p.ticker }}</strong> <span class="badge t-{{ p.tipo }}">{{ nomeTipo[p.tipo] }}</span>
                    @if (p.nome) { <span class="pequeno suave nome">{{ p.nome }}</span> }</span>
                  <span class="posicao-valor">
                    <strong>{{ p.valorPeriodo | brl }}@if (p.precoAproximado) { <span class="aprox">≈</span> }</strong>
                    <span class="pequeno" [class]="cls(p.resultadoPeriodo)">
                      @if (p.resultadoIndisponivel) { sem histórico } @else {
                        {{ p.resultadoPeriodo | brl: true }}@if ((p.quantidadePeriodo > 0 || p.valorInicio > 0) && !ehRendaFixa(p)) { · {{ p.rentabilidadePeriodo | pct: true }} }
                      }
                    </span>
                  </span>
                </a>
                <div class="posicao-meta pequeno suave">
                  @if (!ehRendaFixa(p) && p.quantidadePeriodo) { {{ p.quantidadePeriodo | qtd }} × PM {{ p.precoMedio | brl }} · }
                  @if (p.participacaoPeriodo !== undefined && p.quantidadePeriodo > 0) { {{ p.participacaoPeriodo | pct }} da carteira }
                </div>
                <details class="posicao-mais">
                  <summary>Detalhes</summary>
                  <dl>
                    @if (p.quantidade > 0 && !ehRendaFixa(p)) {
                      <div><dt>Cotação</dt><dd><input class="cot" type="number" inputmode="decimal" step="0.01" min="0" #cm [value]="p.cotacao ?? ''" placeholder="—" (change)="salvarCotacao(p.ticker, cm.value)" /></dd></div>
                    }
                    <div><dt>Custo</dt><dd>{{ p.custoPeriodo | brl }}</dd></div>
                    <div><dt>Realizado</dt><dd [class]="cls(p.realizadoPeriodo)">{{ p.realizadoPeriodo | brl: true }}</dd></div>
                    <div><dt>Proventos</dt><dd>{{ p.proventosPeriodo | brl }}</dd></div>
                  </dl>
                  <button class="btn btn-perigo btn-mini" type="button" (click)="remover(p.ticker)">Remover da carteira</button>
                </details>
              </li>
            }
            <li class="posicao total">
              <span>Total ({{ linhas().length }})</span>
              <span class="posicao-valor"><strong>{{ totais().mercado | brl }}</strong>
                <span class="pequeno" [class]="cls(totais().resultado)">{{ totais().resultado | brl: true }} · {{ totais().rent === null ? '—' : (totais().rent | pct: true) }}</span></span>
            </li>
          </ul>
          <div class="tabela-wrap so-desktop">
            <table>
              <thead>
                <tr>
                  @for (c of colunas; track c.k) {
                    <th class="ordena" [class.num]="c.num" (click)="ordenar(c.k)">
                      {{ c.t }}@if (ordem().col === c.k) { {{ ordem().dir === 1 ? '▲' : '▼' }} }
                    </th>
                  }
                  <th></th>
                </tr>
              </thead>
              <tbody>
                @for (p of linhas(); track p.ticker) {
                  <tr>
                    <td class="cel-ativo">
                      <a [routerLink]="['/carteira', p.ticker]"><strong>{{ p.ticker }}</strong></a>
                      <span class="badge t-{{ p.tipo }}" style="margin-left: 6px">{{ nomeTipo[p.tipo] }}</span>
                      @if (p.nome) { <div class="pequeno suave nome" [title]="p.nome">{{ p.nome }}</div> }
                    </td>
                    <td class="num">{{ ehRendaFixa(p) || !p.quantidadePeriodo ? '—' : (p.quantidadePeriodo | qtd) }}</td>
                    <td class="num">{{ ehRendaFixa(p) ? '—' : (p.precoMedio | brl) }}</td>
                    <td class="num">
                      @if (p.quantidade > 0 && !ehRendaFixa(p)) {
                        <input class="cot" type="number" step="0.01" min="0" #c [value]="p.cotacao ?? ''" placeholder="—"
                          (change)="salvarCotacao(p.ticker, c.value)" />
                      } @else { — }
                    </td>
                    <td class="num">{{ p.custoPeriodo | brl }}</td>
                    <td class="num">{{ p.valorPeriodo | brl }}@if (p.precoAproximado) { <span class="aprox" title="Sem histórico de cotação para este período: usado o último preço de negociação. Clique em Atualizar cotações.">≈</span> }</td>
                    <td class="num" [class]="cls(p.resultadoPeriodo)">@if (p.resultadoIndisponivel) { <span class="suave" title="Sem cotação do início do período. Clique em Atualizar cotações (brapi) para buscar o histórico.">sem histórico</span> } @else { {{ p.resultadoPeriodo | brl: true }} }</td>
                    <td class="num" [class]="cls(p.rentabilidadePeriodo)">{{ p.resultadoIndisponivel ? '—' : (p.quantidadePeriodo > 0 || p.valorInicio > 0) && !ehRendaFixa(p) ? (p.rentabilidadePeriodo | pct: true) : '—' }}</td>
                    <td class="num" [class]="cls(p.realizadoPeriodo)">{{ p.realizadoPeriodo | brl: true }}</td>
                    <td class="num">{{ p.proventosPeriodo | brl }}</td>
                    <td class="num">{{ p.participacaoPeriodo !== undefined && p.quantidadePeriodo > 0 ? (p.participacaoPeriodo | pct) : '—' }}</td>
                    <td class="num"><button class="btn btn-perigo pequeno" type="button" title="Remover da carteira" (click)="remover(p.ticker)">Remover</button></td>
                  </tr>
                }
              </tbody>
              <tfoot>
                <tr>
                  <td>Total ({{ linhas().length }})</td><td></td><td></td><td></td>
                  <td class="num">{{ totais().custo | brl }}</td>
                  <td class="num">{{ totais().mercado | brl }}</td>
                  <td class="num" [class]="cls(totais().resultado)">{{ totais().resultado | brl: true }}</td>
                  <td class="num" [class]="cls(totais().rent)">{{ totais().rent === null ? '—' : (totais().rent | pct: true) }}</td>
                  <td class="num" [class]="cls(totais().realizado)">{{ totais().realizado | brl: true }}</td>
                  <td class="num">{{ totais().proventos | brl }}</td>
                  <td class="num">{{ totais().peso | pct }}</td><td></td>
                </tr>
              </tfoot>
            </table>
          </div>
          <details class="nota pequeno suave">
            <summary>Como ler os números</summary>
            <strong>{{ r.periodo.rotulo }}</strong>@if (r.periodo.inicio) { ({{ r.periodo.inicio | dataBr }} a {{ r.periodo.fim ? (r.periodo.fim | dataBr) : 'hoje' }}) }:
            @if (r.periodo.id === 'total') { custo, valor e resultado são os de hoje. }
            @else {
              custo e valor de mercado são os do <em>fim</em> do período; Resultado é a variação do resultado não realizado desde o início;
              % é (Resultado + Realizado) ÷ (valor no início + compras no período). Resultado + Realizado + Proventos = ganho total no período.
              @if (r.semHistorico.length) { <span class="aprox">≈</span> {{ r.semHistorico.length }} ativo(s) sem histórico de cotação neste período — resultado do período não calculado (o total acima exclui esses ativos). O histórico é buscado automaticamente; se persistir, clique em "Atualizar cotações (brapi)". }
            }
            Edite a cotação direto na tabela (Enter ou sair do campo para salvar). Renda fixa da B3 (CDB, LCI…) vale pelo último preço unitário conhecido (aplicação ou resgate); a quantidade em unidades não tem significado de preço, por isso não aparece.
            O rodapé soma as linhas mostradas (filtro e busca); o resumo no topo inclui também posições encerradas no realizado e nos proventos.
          </details>
        } @else {
          <p class="vazio">Nenhum ativo para mostrar. <a routerLink="/importar">Importar planilhas</a></p>
        }
      </section>

      @if (porClasse().length > 1) {
        <section class="card">
          <h2>Por classe de ativo</h2>
          <ul class="lista-classes so-movel">
            @for (c of porClasse(); track c.tipo) {
              <li>
                <button class="btn-linha" type="button" (click)="tipo.set(c.tipo)">
                  <span class="badge t-{{ c.tipo }}">{{ nomeTipo[c.tipo] }}</span>
                  <span class="pequeno suave">{{ c.ativos }} ativo(s)</span>
                  <span class="num">{{ c.mercado | brl }}</span>
                </button>
                <div class="barra"><span [style.width.%]="(c.peso ?? 0) * 100"></span></div>
                <div class="pequeno linha-dupla"><span class="suave">{{ c.peso | pct }} da carteira</span>
                  <span [class]="cls(c.resultado)">{{ c.resultado | brl: true }} · {{ c.rent === null ? '—' : (c.rent | pct: true) }}</span></div>
              </li>
            }
          </ul>
          <div class="tabela-wrap so-desktop"><table>
            <thead><tr>
              <th>Classe</th><th class="num">Valor de mercado</th><th class="num">Custo</th><th class="num">Resultado</th><th class="num">%</th>
              <th class="num">Realizado</th><th class="num">Proventos</th><th class="num">% cart.</th>
            </tr></thead>
            <tbody>
              @for (c of porClasse(); track c.tipo) {
                <tr>
                  <td><button class="btn-link" type="button" (click)="tipo.set(c.tipo)"><span class="badge t-{{ c.tipo }}">{{ nomeTipo[c.tipo] }}</span></button> <span class="pequeno suave">{{ c.ativos }} ativo(s)</span></td>
                  <td class="num">{{ c.mercado | brl }}</td><td class="num">{{ c.custo | brl }}</td>
                  <td class="num" [class]="cls(c.resultado)">{{ c.resultado | brl: true }}</td>
                  <td class="num" [class]="cls(c.rent)">{{ c.rent === null ? '—' : (c.rent | pct: true) }}</td>
                  <td class="num" [class]="cls(c.realizado)">{{ c.realizado | brl: true }}</td>
                  <td class="num">{{ c.proventos | brl }}</td>
                  <td class="num">{{ c.peso | pct }}</td>
                </tr>
              }
            </tbody>
            @if (resumo(); as s) {
              <tfoot><tr>
                <td>Total</td><td class="num">{{ s.mercado | brl }}</td><td class="num">{{ s.custo | brl }}</td>
                <td class="num" [class]="cls(s.resultado)">{{ s.resultado | brl: true }}</td>
                <td class="num" [class]="cls(s.rent)">{{ s.rent === null ? '—' : (s.rent | pct: true) }}</td>
                <td class="num" [class]="cls(s.realizado)">{{ s.realizado | brl: true }}</td>
                <td class="num">{{ s.proventos | brl }}</td><td class="num">100%</td>
              </tr></tfoot>
            }
          </table></div>
        </section>
      }

      @if (periodo() === 'total' && tipo() === 'TODOS') { <app-rentabilidade serie="real" /> }

      @if (removidos().length) {
        <section class="card">
          <details>
            <summary>{{ removidos().length }} ativo(s) removido(s) da carteira</summary>
            <p class="pequeno suave">Fora das posições, do IR, das metas e das simulações. As movimentações continuam guardadas e reimportar planilhas não traz o ativo de volta.</p>
            <table>
              <tbody>
                @for (a of removidos(); track a.ticker) {
                  <tr>
                    <td><strong>{{ a.ticker }}</strong> <span class="pequeno suave">{{ a.nome }}</span></td>
                    <td class="num"><button class="btn pequeno" type="button" (click)="restaurar(a.ticker)">Restaurar</button></td>
                  </tr>
                }
              </tbody>
            </table>
          </details>
        </section>
      }

      @if (r.avisos.length) {
        <section class="card">
          <details>
            <summary>{{ r.avisos.length }} aviso(s) de histórico incompleto</summary>
            <ul class="lista-simples pequeno">
              @for (a of r.avisos; track $index) { <li>{{ a }}</li> }
            </ul>
          </details>
        </section>
      }
    }
  `,
})
export class CarteiraPage {
  private readonly api = inject(ApiService);
  protected readonly res = recurso<CarteiraResp>(() => `${API}/carteira?periodo=${this.periodo()}`);
  protected readonly nomeTipo = NOME_TIPO;
  protected readonly cls = sinalClasse;

  protected readonly tipo = signal<TipoAtivo | 'TODOS'>('TODOS');
  protected readonly periodo = signal<PeriodoId>('total');
  protected readonly periodos = PERIODOS;
  private readonly ativosRes = recurso<Ativo[]>(() => `${API}/ativos`);
  protected readonly removidos = computed(() => (this.ativosRes.value() ?? []).filter((a) => a.ignorado));
  protected readonly filtro = signal('');
  protected readonly encerradas = signal(false);
  protected readonly ordem = signal<{ col: Coluna; dir: 1 | -1 }>({ col: 'valorMercado', dir: -1 });
  protected readonly atualizando = signal(false);
  protected readonly status = signal<StatusCotacoes | null>(null);
  protected readonly mensagem = signal<{ tipo: string; texto: string } | null>(null);

  protected readonly ordensMovel: { k: Coluna; t: string }[] = [
    { k: 'valorPeriodo', t: 'valor' },
    { k: 'resultadoPeriodo', t: 'resultado' },
    { k: 'rentabilidadePeriodo', t: '%' },
    { k: 'proventosPeriodo', t: 'proventos' },
    { k: 'ticker', t: 'nome' },
  ];

  protected readonly colunas: { k: Coluna; t: string; num: boolean }[] = [
    { k: 'ticker', t: 'Ativo', num: false },
    { k: 'quantidadePeriodo', t: 'Qtd', num: true },
    { k: 'precoMedio', t: 'Preço médio', num: true },
    { k: 'cotacao', t: 'Cotação', num: true },
    { k: 'custoPeriodo', t: 'Custo', num: true },
    { k: 'valorPeriodo', t: 'Valor de mercado', num: true },
    { k: 'resultadoPeriodo', t: 'Resultado', num: true },
    { k: 'rentabilidadePeriodo', t: '%', num: true },
    { k: 'realizadoPeriodo', t: 'Realizado', num: true },
    { k: 'proventosPeriodo', t: 'Proventos', num: true },
    { k: 'participacaoPeriodo', t: '% cart.', num: true },
  ];

  protected ehRendaFixa(p: PosicaoPeriodo) {
    return p.tipo === 'RENDA_FIXA' || p.tipo === 'TESOURO';
  }

  private readonly todas = computed(() => {
    const r = this.res.value();
    if (!r) return [];
    return this.encerradas() ? [...r.posicoes, ...r.encerradas] : r.posicoes;
  });

  protected readonly tiposPresentes = computed(() => TIPOS_ATIVO.filter((t) => this.todas().some((p) => p.tipo === t)));

  protected readonly linhas = computed(() => {
    const t = this.tipo();
    const q = this.filtro().trim().toLowerCase();
    const { col, dir } = this.ordem();
    return this.todas()
      .filter((p) => this.noPeriodo(p))
      .filter((p) => (t === 'TODOS' || p.tipo === t) && (!q || p.ticker.toLowerCase().includes(q) || p.nome.toLowerCase().includes(q)))
      .sort((a, b) => {
        const x = a[col];
        const y = b[col];
        if (x === y) return 0;
        if (x === null || x === undefined) return 1; // sem valor (ex.: sem cotação) sempre no fim
        if (y === null || y === undefined) return -1;
        return (x > y ? 1 : -1) * dir;
      });
  });

  /**
   * Soma um conjunto de posições. Valor/custo só das abertas; resultado e base sem os ativos sem histórico no período;
   * % = Resultado ÷ custo (total) ou (Resultado + Realizado) ÷ (valor no início + compras) (período) — a mesma
   * regra da coluna "%", agregada.
   */
  private agregar(l: PosicaoPeriodo[]) {
    const soma = (lista: PosicaoPeriodo[], f: (p: PosicaoPeriodo) => number) => lista.reduce((s, p) => s + (f(p) || 0), 0);
    const abertas = l.filter((p) => p.quantidadePeriodo > 0);
    const comResultado = l.filter((p) => !p.resultadoIndisponivel);
    const resultado = soma(comResultado, (p) => p.resultadoPeriodo);
    const realizado = soma(l, (p) => p.realizadoPeriodo);
    const base = soma(comResultado, (p) => p.basePeriodo);
    const total = this.periodo() === 'total';
    return {
      custo: soma(abertas, (p) => p.custoPeriodo),
      mercado: soma(abertas, (p) => p.valorPeriodo),
      resultado,
      realizado,
      proventos: soma(l, (p) => p.proventosPeriodo),
      rent: base > 0 ? (resultado + (total ? 0 : soma(comResultado, (p) => p.realizadoPeriodo))) / base : null,
      peso: soma(abertas, (p) => p.participacaoPeriodo ?? 0),
    };
  }

  /** Rodapé: as linhas mostradas (respeita classe, busca e "encerradas"). */
  protected readonly totais = computed(() => this.agregar(this.linhas()));

  /** Base do resumo e dos totais por classe: abertas + encerradas do período, na classe escolhida (sem a busca). */
  private readonly baseResumo = computed(() => {
    const r = this.res.value();
    if (!r) return [];
    const t = this.tipo();
    return [...r.posicoes, ...r.encerradas].filter((p) => this.noPeriodo(p) && (t === 'TODOS' || p.tipo === t));
  });

  protected readonly rotuloClasse = computed(() => {
    const t = this.tipo();
    return t === 'TODOS' ? '' : ` · ${NOME_TIPO[t]}`;
  });

  protected readonly resumo = computed(() => (this.baseResumo().length ? this.agregar(this.baseResumo()) : null));

  protected readonly porClasse = computed(() => {
    if (this.tipo() !== 'TODOS') return [];
    const l = this.baseResumo();
    const totalMercado = l.filter((p) => p.quantidadePeriodo > 0).reduce((s, p) => s + p.valorPeriodo, 0);
    return TIPOS_ATIVO.map((tipo) => {
      const doTipo = l.filter((p) => p.tipo === tipo);
      if (!doTipo.length) return null;
      const a = this.agregar(doTipo);
      return { tipo, ativos: doTipo.filter((p) => p.quantidadePeriodo > 0).length, ...a, peso: totalMercado > 0 ? a.mercado / totalMercado : 0 };
    })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => b.mercado - a.mercado);
  });

  protected async remover(ticker: string) {
    if (!confirm(`Remover ${ticker} da carteira?\n\nAs posições, vendas e proventos dele deixam de entrar nos totais, no IR e nas metas. As movimentações não são apagadas e você pode restaurar depois.`)) return;
    await this.alterarIgnorado(ticker, true);
  }

  protected async restaurar(ticker: string) {
    await this.alterarIgnorado(ticker, false);
  }

  private async alterarIgnorado(ticker: string, ignorado: boolean) {
    try {
      await this.api.salvarAtivo(ticker, { ignorado });
      this.res.reload();
      this.ativosRes.reload();
      this.mensagem.set({ tipo: 'aviso-ok', texto: ignorado ? `${ticker} removido da carteira.` : `${ticker} restaurado na carteira.` });
    } catch (e) {
      this.mensagem.set({ tipo: 'aviso-erro', texto: msgErro(e) });
    }
  }

  /** Em períodos parciais esconde ativos que não estavam em carteira nem tiveram movimento no período. */
  private noPeriodo(p: PosicaoPeriodo) {
    if (this.periodo() === 'total') return true;
    return p.quantidadePeriodo > 0 || p.valorInicio > 0 || p.realizadoPeriodo !== 0 || p.proventosPeriodo !== 0;
  }

  protected ordenar(col: Coluna) {
    const o = this.ordem();
    this.ordem.set({ col, dir: o.col === col ? (o.dir === 1 ? -1 : 1) : col === 'ticker' ? 1 : -1 });
  }

  protected async salvarCotacao(ticker: string, valor: string) {
    const preco = Number(valor.replace(',', '.'));
    if (!(preco > 0)) return;
    try {
      await this.api.salvarCotacao(ticker, preco);
      this.res.reload();
    } catch (e) {
      this.mensagem.set({ tipo: 'aviso-erro', texto: msgErro(e) });
    }
  }

  protected async atualizarCotacoes() {
    this.atualizando.set(true);
    this.mensagem.set(null);
    try {
      const msg = resumoCotacoes(await this.api.atualizarCotacoes());
      this.mensagem.set(msg);
      if (this.periodo() !== 'total' && msg.tipo !== 'aviso-erro') {
        // Evolução do período precisa dos fechamentos diários; pode levar um pouco (limite da brapi: ~20 chamadas/min)
        const h = await this.api.buscarHistorico(this.periodo());
        const partes = [msg.texto];
        if (h.interrompidoPor) partes.push(`Histórico interrompido: ${h.interrompidoPor}`);
        else partes.push(`Histórico de preços atualizado para ${h.atualizados.length} ativo(s).`);
        if (h.limitadoPeloPlano) partes.push('Seu plano da brapi cobre só os últimos meses de histórico (3 no gratuito); antes disso o app usa o último preço de negociação (≈).');
        if (h.falhas.length) partes.push(`Sem histórico: ${h.falhas.map((f) => f.ticker).join(', ')}.`);
        this.mensagem.set({ tipo: h.interrompidoPor || h.falhas.length || h.limitadoPeloPlano ? 'aviso-alerta' : msg.tipo, texto: partes.join(' ') });
      }
      this.res.reload();
      this.carregarStatus();
    } catch (e) {
      this.mensagem.set({ tipo: 'aviso-erro', texto: msgErro(e) });
    } finally {
      this.atualizando.set(false);
    }
  }

  private readonly historicoTentado = new Set<string>();

  constructor() {
    this.carregarStatus();
    // Período sem cotações do início: busca o histórico na brapi sozinho (uma tentativa por período)
    effect(() => {
      const r = this.res.value();
      const id = this.periodo();
      if (!r || id === 'total' || r.periodo.id !== id || !r.semHistorico.length || this.historicoTentado.has(id)) return;
      this.historicoTentado.add(id);
      void this.buscarHistoricoAuto(id);
    });
  }

  private async buscarHistoricoAuto(id: PeriodoId) {
    this.atualizando.set(true);
    try {
      const h = await this.api.buscarHistorico(id);
      const partes = [h.interrompidoPor ? `Histórico interrompido: ${h.interrompidoPor}` : `Histórico de preços buscado para ${h.atualizados.length} ativo(s).`];
      if (h.limitadoPeloPlano) partes.push('Seu plano da brapi cobre só os últimos meses de histórico (3 no gratuito).');
      if (h.falhas.length) partes.push(`Sem histórico: ${h.falhas.map((f) => `${f.ticker} (${f.erro})`).join(', ')}.`);
      this.mensagem.set({ tipo: h.interrompidoPor || h.falhas.length ? 'aviso-alerta' : 'aviso-ok', texto: partes.join(' ') });
      this.res.reload();
    } catch (e) {
      this.mensagem.set({ tipo: 'aviso-erro', texto: `Não consegui buscar o histórico: ${msgErro(e)}` });
    } finally {
      this.atualizando.set(false);
    }
  }

  private carregarStatus() {
    this.api.statusCotacoes().then((s) => this.status.set(s)).catch(() => {});
  }
}
