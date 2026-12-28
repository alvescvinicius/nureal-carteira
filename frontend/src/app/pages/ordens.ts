import { PainelRecolhivelComponent } from '../ui/painel-recolhivel.component';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { API } from '../core/api.service';
import { recurso } from '../core/atualizacao';
import { OrderItem, OrderSide, StrategyRule } from '../core/contratos';
import { filaDeOrdens, historicoDeOrdens } from '../core/contratos.adaptadores';
import { FORMATOS } from '../core/formatos';
import { OrdemExecutada } from '../core/models';
import { Opcao } from '../core/periodo';
import { SinaisService } from '../core/sinais';
import { TelaService } from '../core/tela.service';
import { FolhaComponent } from '../ui/folha.component';
import { SegmentosComponent } from '../ui/segmentos.component';
import { PaginacaoComponent } from '../ui/paginacao.component';

export type AbaOrdens = 'proximo' | 'executadas' | 'regras';
type FiltroLado = 'todas' | OrderSide;
type Janela = '7' | '30' | '90' | '365';

const ABAS: Opcao<AbaOrdens>[] = [{ id: 'proximo', rotulo: 'Próximo pregão' }, { id: 'executadas', rotulo: 'Executadas' }, { id: 'regras', rotulo: 'Regras ativas' }];
const NOME_STATUS: Record<StrategyRule['status'], string> = { active: 'Ativa', paused_by_strategy: 'Pausada', paused_by_user: 'Desligada' };
const LADOS: Opcao<FiltroLado>[] = [{ id: 'todas', rotulo: 'Todas' }, { id: 'buy', rotulo: 'Compras' }, { id: 'sell', rotulo: 'Vendas' }, { id: 'contribution', rotulo: 'Aportes' }];
const JANELAS: Opcao<Janela>[] = [{ id: '7', rotulo: '7 dias' }, { id: '30', rotulo: '30 dias' }, { id: '90', rotulo: '90 dias' }, { id: '365', rotulo: '1 ano' }];
const NOME_LADO: Record<OrderSide, string> = { buy: 'Compra', sell: 'Venda', contribution: 'Aporte' };
const LIMITE = 500;

const diasAtras = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/**
 * Ordens das estratégias (a ponte entre o Laboratório e a carteira real): a fila do próximo pregão,
 * com a prévia de hoje separada, e o histórico do que as estratégias já executaram nos cenários.
 */
@Component({
  selector: 'app-ordens',
  imports: [PainelRecolhivelComponent, RouterLink, SegmentosComponent, PaginacaoComponent, FolhaComponent, ...FORMATOS],
  template: `
    <header class="page-header so-desktop">
      <div><h1>Ordens</h1><p class="suave">O que as estratégias dos cenários decidiram. Você executa na corretora; o saldo real só muda com o extrato da B3.</p></div>
      <div class="acoes"><button class="btn" type="button" (click)="filtrosAbertos.set(true)">Filtrar</button></div>
    </header>

    <app-segmentos rotulo="Ordens" [opcoes]="abas" [valor]="aba()" (valorChange)="trocarAba($event)" />

    @if (aba() === 'regras') {
      <section class="card">
        <input type="search" aria-label="Buscar regra" placeholder="Buscar cenário ou estratégia…" [value]="buscaRegras()" (input)="buscarRegra($any($event.target).value)" />
        <app-paginacao [total]="regrasFiltradas().length" [pagina]="paginaRegras()" [tamanho]="4" rotulo="regras" (paginaChange)="paginaRegras.set($event)" />
        @if (regras.isLoading() && !regras.value()) { <p class="pequeno suave">Carregando…</p> }
        @else if (regras.error()) { <p class="pequeno suave">Não deu para carregar as regras agora.</p> }
        @else {
          <ul class="lista">
            @for (g of regrasFiltradas().slice(paginaRegras() * 4, paginaRegras() * 4 + 4); track g.id) {
              <li [class.inativa]="g.status !== 'active'"><a class="item" [routerLink]="['/laboratorio', g.scenarioId]">
                <span class="t">{{ g.name }}</span>
                <span class="v"><span class="badge" [class.badge-ok]="g.status === 'active'" [class.badge-aviso]="g.status !== 'active'">{{ nomeStatus[g.status] }}</span></span>
                <span class="s">{{ g.scenarioName }}@if (g.slice; as f) { · {{ f.type === 'pct' ? f.value + '% do patrimônio' : (f.value | brl) }} }</span>
                <span class="x">desde {{ g.since | dataBr }}</span>
              </a></li>
            } @empty {
              <li class="sem-nada">Nenhuma regra ativa.<br /><span class="pequeno suave">No Laboratório, abra um cenário e use "Promover para a carteira".</span><br /><a class="btn btn-primario" routerLink="/laboratorio">Ir ao Laboratório</a></li>
            }
          </ul>
        }
      </section>
    } @else {
    <div class="filtros-ordens">
      <div class="chips chips-compactos">
        @for (t of lados; track t.id) { <button class="chip" type="button" [class.ativo]="lado() === t.id" (click)="selecionarLado(t.id)">{{ t.rotulo }}</button> }
      </div>
      @if (aba() === 'executadas') {
        <div class="chips chips-compactos">
          @for (j of janelas; track j.id) { <button class="chip" type="button" [class.ativo]="janela() === j.id" (click)="janela.set(j.id)">{{ j.rotulo }}</button> }
        </div>
      }
    </div>
    @if (resumoFiltros(); as f) {
      <div class="titulo-lista"><span class="pequeno suave">{{ f }}</span><button class="btn-link pequeno" type="button" (click)="limpar()">Limpar</button></div>
    }

    <section class="card">
      @if (aba() === 'proximo') {
        @if (sinaisBloqueados() > 0) { <p class="pequeno suave">{{ sinaisBloqueados() }} sinal(is) bloqueado(s) por valor mínimo, cotação indisponível ou posição real insuficiente.</p> }
      }
      @if (aba() === 'executadas' && executadas.isLoading() && !executadas.value()) {
        <p class="pequeno suave">Carregando o histórico…</p>
      } @else if (aba() === 'executadas' && executadas.error()) {
        <p class="pequeno suave">Não deu para carregar o histórico agora.</p>
      } @else if (linhas().length) {
        <app-paginacao [total]="linhas().length" [pagina]="pagina()" [tamanho]="tamanhoPagina" rotulo="ordens" (paginaChange)="pagina.set($event)" />
        <ul class="lista ordens">
          @for (o of linhasPagina(); track o.id; let i = $index) {
            @if (aba() === 'proximo' && (i === 0 || linhasPagina()[i - 1].isPreview !== o.isPreview)) {
              <li class="grupo">{{ o.isPreview ? 'Prévia de hoje · só vira ordem no fechamento' : 'Para o próximo pregão' }}</li>
            }
            @if (aba() === 'executadas' && (i === 0 || linhasPagina()[i - 1].date !== o.date)) {
              <li class="grupo">{{ o.date | dataBr }}</li>
            }
            <li [class.cancelada]="o.status === 'cancelled'">
              <a class="item" [routerLink]="['/laboratorio', o.scenarioId]">
                <span class="t"><span class="badge" [class]="'t-' + o.side">{{ nomeLado[o.side] }}</span> {{ o.ticker ?? '' }}@if (o.status === 'cancelled') { <span class="badge">Cancelada</span> }</span>
                <span class="v">
                  @if (o.side === 'contribution') { {{ o.amount | brl }} }
                  @else { {{ o.quantity | qtd }} {{ o.quantity === 1 ? 'cota' : 'cotas' }}@if (aba() === 'executadas' && o.price !== null) { <small class="suave"> × {{ o.price | brl }}</small> } }
                </span>
                <span class="s">{{ o.scenarioName }} · {{ o.strategyLabel }}</span>
                <span class="x">@if (o.status === 'executed' && o.side !== 'contribution') { {{ o.amount | brl }} }</span>
                @if (aba() === 'proximo' && o.side !== 'contribution') {
                  <div class="linha-toda detalhe-financeiro">
                    <div class="dados-ordem">
                      <span>Valor bruto <strong>{{ o.amount | brl }}</strong></span>
                      <span>Preço de referência <strong>{{ o.price | brl }}</strong></span>
                      @if (o.saleEstimate; as v) {
                        <span>Preço médio <strong>{{ o.averagePrice | brl }}</strong></span>
                        <span>Custo da posição vendida <strong>{{ v.custo | brl }}</strong></span>
                        <span>P/L antes do IR <strong [class.pos]="v.lucro > 0" [class.neg]="v.lucro < 0">{{ v.lucro | brl:true }} · {{ v.rentabilidade | pct:true }}</strong></span>
                        <span>IR estimado ({{ v.aliquota | pct }}) <strong>{{ v.ir | brl }}</strong></span>
                        <span>Taxas estimadas <strong>{{ o.fees | brl }}</strong></span>
                        <span>Valor líquido estimado <strong>{{ v.liquido | brl }}</strong></span>
                        <span class="resultado-ordem">P/L líquido estimado <strong [class.pos]="v.lucroLiquido > 0" [class.neg]="v.lucroLiquido < 0">{{ v.lucroLiquido | brl:true }} · {{ v.rentabilidadeLiquida | pct:true }}</strong></span>
                      } @else if (o.side === 'sell') {
                        <span class="resultado-ordem">Sem custo médio ou alíquota suficiente para estimar P/L e IR.</span>
                      } @else {
                        <span>Taxas estimadas <strong>{{ o.fees | brl }}</strong></span>
                        <span>Total com taxas <strong>{{ o.amount === null ? null : o.amount + o.fees | brl }}</strong></span>
                      }
                      @if ((o.quantityHeld ?? 0) > 0) {
                        <span>Posição atual <strong>{{ o.quantityHeld | qtd }} cotas · {{ o.positionValue | brl }}</strong></span>
                        <span>Ordem / posição <strong>{{ o.positionPercent | pct }}</strong></span>
                      }
                      <span>Ordem / carteira investida <strong>{{ o.portfolioPercent | pct }}</strong></span>
                    </div>
                    @if (o.saleEstimate) { <small class="suave">IR indicativo, sem isenções, compensação de prejuízos ou apuração mensal.</small> }
                  </div>
                }
                @if (o.status === 'executed' && o.side !== 'contribution') {
                  <div class="linha-toda detalhe-financeiro"><div class="dados-ordem">
                    <span>Valor bruto <strong>{{ o.amount | brl }}</strong></span>
                    <span>Taxas da simulação <strong>{{ o.fees | brl }}</strong></span>
                    @if (o.side === 'sell') { <span>Valor após taxas (antes do IR) <strong>{{ o.amount === null ? null : o.amount - o.fees | brl }}</strong></span> }
                  </div></div>
                }
                @if (o.reason) { <span class="linha-toda motivo-ordem" [title]="o.reason">{{ o.reason }}</span> }
              </a>
            </li>
          }
        </ul>
        @if (aba() === 'executadas' && (executadas.value()?.length ?? 0) >= limite) {
          <p class="pequeno suave">Mostrando as {{ limite }} mais recentes. Diminua o período para ver todas.</p>
        }
      } @else {
        <div class="sem-nada">
          @if (filtrando()) { Nenhuma ordem com esses filtros.<br /><button class="btn" type="button" (click)="limpar()">Limpar filtros</button> }
          @else if (aba() === 'proximo' && semCenarios()) { Nenhuma estratégia está ligada à sua carteira.<br /><span class="pequeno suave">No Laboratório, abra um cenário e use "Promover para a carteira".</span><br /><a class="btn btn-primario" routerLink="/laboratorio">Ir ao Laboratório</a> }
          @else if (aba() === 'proximo') { Nada para o próximo pregão.@if (conferidoAs(); as h) { <br /><span class="pequeno suave">Conferido às {{ h }}.</span> } }
          @else {
            Nenhuma ordem executada nos últimos {{ janelaRotulo() }}.
            @if (janela() !== '365') { <br /><button class="btn" type="button" (click)="janela.set('365')">Ver o último ano</button> }
          }
        </div>
      }
    </section>
    @if (aba() === 'proximo') {
      <app-painel-recolhivel chave="ordens-informacoes" titulo="Como interpretar as ordens" padrao="recolhido"><ng-template>
        <p class="pequeno suave topo-lista">Decididas no último fechamento, valem para o próximo pregão. Valores financeiros e percentuais são estimativas pela última cotação disponível@if (previaHora(); as h) { (prévia consultada às {{ h }}) }; o preço real depende da execução na corretora.</p>
      </ng-template></app-painel-recolhivel>
    }

    }

    @if (filtrosAbertos()) {
      <app-folha titulo="Filtrar ordens" (fechar)="filtrosAbertos.set(false)">
        <div class="campo"><label for="fo-busca">Ativo</label><input id="fo-busca" type="search" placeholder="Código do ativo" autocomplete="off" #b [value]="busca()" (input)="buscarAtivo(b.value)" /></div>
        <div class="campo"><label for="fo-cenario">Cenário</label>
          <select id="fo-cenario" #sc (change)="cenario.set(+sc.value || null); pagina.set(0)">
            <option value="" [selected]="!cenario()">Todos os cenários</option>
            @for (c of cenarios(); track c.id) { <option [value]="c.id" [selected]="cenario() === c.id">{{ c.nome }}</option> }
          </select>
        </div>
        <div class="campo"><label for="fo-estrategia">Estratégia</label>
            <select id="fo-estrategia" #se (change)="estrategia.set(se.value || null); pagina.set(0)">
            <option value="" [selected]="!estrategia()">Todas as estratégias</option>
            @for (e of estrategias(); track e) { <option [value]="e" [selected]="estrategia() === e">{{ e }}</option> }
          </select>
        </div>
        <div rodape class="acoes">
          <button class="btn" type="button" (click)="limpar()">Limpar</button>
          <button class="btn btn-primario" type="button" (click)="filtrosAbertos.set(false)">Ver {{ contagem() }}</button>
        </div>
      </app-folha>
    }
  `,
  styles: `
    :host { display: block; }
    .filtros-ordens { display: flex; flex-wrap: wrap; gap: 8px 16px; margin: 12px 0; }
    .topo-lista { margin: 0 0 8px; }
    .ordens .item .t .badge { margin-right: 6px; vertical-align: 2px; }
    .ordens .item .t .badge + .badge { margin-left: 6px; }
    .ordens .linha-toda { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .ordens .detalhe-financeiro { white-space: normal; line-height: 1.5; }
    .dados-ordem { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 14px; padding: 10px 0; border-top: 1px solid var(--cor-borda); }
    .dados-ordem > span { display: flex; flex-direction: column; font-size: .83rem; gap: 2px; min-width: 0; }
    .dados-ordem strong { color: var(--cor-texto); font-size: .96rem; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
    .dados-ordem .resultado-ordem { grid-column: 1 / -1; padding: 8px 0; border-top: 1px solid var(--cor-borda); }
    .dados-ordem strong.pos { color: var(--cor-positivo); }
    .dados-ordem strong.neg { color: var(--cor-negativo); }
    .dados-ordem .resultado-ordem strong { font-size: 1.12rem; }
    .ordens .motivo-ordem { white-space: normal; overflow: visible; }
    .ordens li.cancelada .item { opacity: 0.6; }
    .t-buy { background: var(--cor-positivo-suave); color: var(--cor-positivo-texto); }
    .t-sell { background: var(--cor-negativo-suave); color: var(--cor-negativo-texto); }
  `,
})
export class OrdensPage {
  private readonly sinais = inject(SinaisService);
  protected readonly sinaisBloqueados = computed(() => this.sinais.dados()?.sinaisBloqueados ?? 0);
  private readonly router = inject(Router);
  private readonly rota = inject(ActivatedRoute);
  protected readonly abas = ABAS;
  protected readonly lados = LADOS;
  protected readonly janelas = JANELAS;
  protected readonly nomeLado = NOME_LADO;
  protected readonly limite = LIMITE;
  protected readonly nomeStatus = NOME_STATUS;
  protected readonly regras = recurso<StrategyRule[]>(() => (this.aba() === 'regras' ? `${API}/laboratorio/regras-ativas` : undefined));

  /** A aba fica na URL (/ordens?aba=executadas), para o voltar e os links do card da Carteira. */
  protected readonly aba = toSignal(this.rota.queryParamMap.pipe(map((q): AbaOrdens => { const a = q.get('aba'); return a === 'executadas' || a === 'regras' ? a : 'proximo'; })), { initialValue: 'proximo' as AbaOrdens });
  protected readonly lado = signal<FiltroLado>('todas');
  protected readonly janela = signal<Janela>('30');
  protected readonly busca = signal('');
  protected readonly pagina = signal(0);
  protected readonly tamanhoPagina = 4;
  protected readonly buscaRegras = signal('');
  protected readonly paginaRegras = signal(0);
  protected readonly regrasFiltradas = computed(() => {
    const termo = this.buscaRegras().trim().toLocaleLowerCase('pt-BR');
    return (this.regras.value() ?? []).filter((r) => !termo || `${r.name} ${r.scenarioName}`.toLocaleLowerCase('pt-BR').includes(termo));
  });
  protected buscarRegra(termo: string) { this.buscaRegras.set(termo); this.paginaRegras.set(0); }
  protected readonly cenario = signal<number | null>(null);
  protected readonly estrategia = signal<string | null>(null);
  protected readonly filtrosAbertos = signal(false);

  /** Só busca o histórico quando a aba é aberta. */
  protected readonly executadas = recurso<OrdemExecutada[]>(() =>
    this.aba() === 'executadas' ? `${API}/laboratorio/ordens-executadas?desde=${diasAtras(+this.janela())}&limite=${LIMITE}` : undefined,
  );

  protected readonly previaHora = computed(() => (this.sinais.dados()?.previa.length ? this.sinais.dados()?.cotacoesDe?.slice(11, 16) ?? null : null));
  protected readonly semCenarios = computed(() => this.sinais.dados()?.temCenarioPromovido === false);
  protected readonly conferidoAs = computed(() => {
    const t = this.sinais.conferidoEm();
    return t ? new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : null;
  });
  protected readonly janelaRotulo = computed(() => JANELAS.find((j) => j.id === this.janela())!.rotulo);

  private readonly base = computed<OrderItem[]>(() => {
    if (this.aba() === 'proximo') {
      const d = this.sinais.dados();
      return d ? filaDeOrdens(d) : [];
    }
    return historicoDeOrdens(this.executadas.value() ?? []);
  });

  protected readonly cenarios = computed(() => {
    const m = new Map<number, string>();
    for (const o of this.base()) m.set(o.scenarioId, o.scenarioName);
    return [...m].map(([id, nome]) => ({ id, nome })).sort((a, b) => a.nome.localeCompare(b.nome));
  });
  protected readonly estrategias = computed(() => [...new Set(this.base().map((o) => o.strategyLabel))].sort());

  protected readonly filtrando = computed(() => this.lado() !== 'todas' || !!this.busca().trim() || this.cenario() !== null || this.estrategia() !== null);
  /** Filtros da folha (cenário, estratégia, ativo) aparecem numa linha acima da lista. */
  protected readonly resumoFiltros = computed(() =>
    [
      this.busca().trim() && `"${this.busca().trim().toUpperCase()}"`,
      this.cenarios().find((c) => c.id === this.cenario())?.nome,
      this.estrategia(),
    ].filter(Boolean).join(' · '),
  );

  protected readonly linhas = computed(() => {
    const l = this.lado();
    const q = this.busca().trim().toUpperCase();
    const c = this.cenario();
    const e = this.estrategia();
    return this.base().filter(
      (o) => (l === 'todas' || o.side === l) && (!q || (o.ticker ?? '').toUpperCase().includes(q)) && (c === null || o.scenarioId === c) && (e === null || o.strategyLabel === e),
    );
  });
  protected readonly paginasOrdens = computed(() => Math.max(1, Math.ceil(this.linhas().length / this.tamanhoPagina)));
  protected readonly linhasPagina = computed(() => this.linhas().slice(this.pagina() * this.tamanhoPagina, (this.pagina() + 1) * this.tamanhoPagina));
  protected readonly inicioOrdem = computed(() => this.linhas().length ? this.pagina() * this.tamanhoPagina + 1 : 0);
  protected readonly fimOrdem = computed(() => Math.min((this.pagina() + 1) * this.tamanhoPagina, this.linhas().length));

  protected readonly contagem = computed(() => {
    const n = this.linhas().length;
    return n === 1 ? '1 ordem' : `${n} ordens`;
  });

  constructor() {
    inject(TelaService).usar({
      atalhos: () => (this.aba() === 'regras' ? [] : [{ rotulo: 'Filtrar', icone: 'filtro', fn: () => this.filtrosAbertos.set(true) }]),
      atualizar: () => this.sinais.conferir(),
    });
    // Abrir a fila conta como "ver": some o selo da barra e a faixa de aviso
    effect(() => {
      if (this.aba() === 'proximo' && this.sinais.dados()) untracked(() => this.sinais.ciente());
    });
  }

  protected trocarAba(a: AbaOrdens) {
    void this.router.navigate([], { queryParams: { aba: a === 'proximo' ? null : a }, replaceUrl: true });
    this.pagina.set(0);
    this.cenario.set(null);
    this.estrategia.set(null);
  }

  protected selecionarLado(lado: FiltroLado) { this.lado.set(lado); this.pagina.set(0); }

  protected limpar() {
    this.lado.set('todas');
    this.busca.set('');
    this.cenario.set(null);
    this.estrategia.set(null);
    this.pagina.set(0);
  }
  protected buscarAtivo(texto: string) { this.busca.set(texto); this.pagina.set(0); }
}
