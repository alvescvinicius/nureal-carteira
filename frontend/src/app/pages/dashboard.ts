import { PreferenciasPaineis } from '../core/preferencias-paineis';
import { PainelRecolhivelComponent } from '../ui/painel-recolhivel.component';
import { Component, computed, inject, signal } from '@angular/core';
import { ChartConfiguration } from 'chart.js';
import { GRAFICO } from '../core/tema';
import { GraficoComponent, eixoPct } from '../shared/grafico.component';
import { valoresOcultos } from '../core/privacidade';
import { Router, RouterLink } from '@angular/router';
import { API, ApiService, msgErro, resumoCotacoes } from '../core/api.service';
import { AuthService } from '../core/auth';
import { recurso } from '../core/atualizacao';
import { fotoDaCarteira, metricasDoPeriodo } from '../core/contratos.adaptadores';
import { destaquesDoDia, moverWidget, normalizarWidgets, Widget, WidgetId, WIDGETS } from '../core/dashboard';
import { fmtPct, FORMATOS, sinalClasse } from '../core/formatos';
import { LAB, Rentabilidade } from '../core/laboratorio';
import { CarteiraResp, PeriodoId, PERIODOS, TipoAtivo } from '../core/models';
import { TelaService } from '../core/tela.service';
import { AlocacaoComponent } from '../features/carteira/alocacao.component';
import { LinhaPosicaoComponent } from '../features/carteira/linha-posicao.component';
import { ResumoPatrimonioComponent } from '../features/carteira/resumo-patrimonio.component';
import { EvolucaoPatrimonioComponent } from '../features/carteira/evolucao-patrimonio.component';
import { RentabilidadeComponent } from '../shared/rentabilidade.component';
import { EstadoComponent } from '../ui/estado.component';
import { FolhaComponent } from '../ui/folha.component';
import { IconeComponent } from '../ui/icone.component';
import { SegmentosComponent } from '../ui/segmentos.component';

interface Evolucao { mensal: { mes: string; lucroRealizado: number; proventos: number }[]; }

@Component({
  selector: 'app-dashboard',
  imports: [PainelRecolhivelComponent, RouterLink, EstadoComponent, FolhaComponent, IconeComponent, SegmentosComponent, AlocacaoComponent, EvolucaoPatrimonioComponent, LinhaPosicaoComponent, ResumoPatrimonioComponent, RentabilidadeComponent, GraficoComponent, ...FORMATOS],
  template: `
    <header class="page-header so-desktop">
      <div><h1>Início</h1></div>
      <div class="acoes">
        <button class="btn" type="button" (click)="personalizar.set(true)"><svg appIcone="ajustes" class="ico"></svg> Personalizar</button>
        <button class="btn" type="button" [disabled]="atualizando()" (click)="atualizar()"><svg appIcone="atualizar" class="ico" [class.girando]="atualizando()"></svg> {{ atualizando() ? 'Atualizando…' : 'Atualizar cotações' }}</button>
      </div>
    </header>
    <app-estado [carregando]="res.isLoading() && !res.value()" [erro]="res.error()" />
    @if (res.value(); as r) {
      <div class="widgets">
        @for (w of visiveis(); track w.id) {
          @if (w.id === 'patrimonio') { <app-resumo-patrimonio class="inteiro" [dados]="r" /> }
          @else {
          <app-painel-recolhivel [class.inteiro]="w.id === 'historico' || w.id === 'posicoes'" [class.alto]="w.id === 'benchmark'" [chave]="'inicio-' + w.id" [titulo]="rotulo(w.id)" [padrao]="padrao(w.id)" [resumo]="resumo(w.id)">
          <ng-template>
          @switch (w.id) {
            @case ('benchmark') {
              <app-segmentos rotulo="Período de análise" [opcoes]="periodos" [(valor)]="periodo" />
              <div class="numeros">
                <div><span>Carteira</span><b [class]="cls(janela()?.rentabilidade)">{{ janela()?.rentabilidade | pct: true }}</b></div>
                <div><span>CDI</span><b>{{ rent.value()?.cdiDisponivelAte ? (janela()?.cdi | pct) : '—' }}</b></div>
                <div><span>Resultado</span><b [class]="cls(metricas()?.pnl)">{{ metricas()?.pnl | brl: true }}</b></div>
                <div><span>Proventos</span><b>{{ metricas()?.dividends | brl }}</b></div>
              </div>
              <app-estado [carregando]="rent.isLoading() && !rent.value()" [erro]="rent.error()" />
              @if (visao() === 'pct') {
                @if (grafico(); as cfg) { <app-grafico [config]="cfg" [altura]="200" /> } @else if (rent.value()) { <p class="suave">Sem histórico suficiente neste período.</p> }
              } @else { <app-evolucao-patrimonio [soGrafico]="true" [altura]="200" [inicio]="r.periodo.inicio" [fim]="r.periodo.fim" /> }
              <div class="rodape-grafico">
                <button class="btn-link pequeno" type="button" (click)="visao.set(visao() === 'pct' ? 'valor' : 'pct')">{{ visao() === 'pct' ? 'Ver patrimônio em R$' : 'Ver rentabilidade x CDI' }}</button>
                <button class="btn-link pequeno" type="button" (click)="explicar.set(true)">Como ler</button>
              </div>
            }
            @case ('destaques') {
              @if (destaques(); as d) {
                <div class="destaques-dia">
                  @for (lado of d; track lado.rotulo) {
                    <div><h3>{{ lado.rotulo }}</h3>
                      @for (p of lado.itens; track p.ticker) {
                        <a [routerLink]="['/carteira', p.ticker]"><span><b>{{ p.ticker }}</b><small>{{ p.cotacao | brl }}</small></span><span class="variacao-pilula" [class]="cls(p.variacaoDia)">{{ p.variacaoDia | pct: true }}</span></a>
                      } @empty { <p class="pequeno suave">Nenhuma</p> }
                    </div>
                  }
                </div>
              } @else { <p class="suave">Ainda não há cotações de dois pregões para comparar.</p> }
            }
            @case ('alocacao') { <app-alocacao [classes]="classes()" [compacta]="true" (escolher)="abrirClasse($event)" /> }
            @case ('posicoes') {
              <ul class="lista-posicoes-linhas">
                @for (p of maiores(); track p.ticker) { <li><app-linha-posicao [posicao]="p" [desdeCompra]="true" /></li> }
                @empty { <li class="suave">Nenhuma posição registrada.</li> }
              </ul>
              <a class="ver-todas" routerLink="/carteira">Ver as {{ abertas().length }} posições</a>
            }
            @case ('risco') {
              @if (risco(); as d) {
                <div class="numeros">
                  <div><span>Volatilidade ao ano</span><b>{{ d.volatilidadeAnual | pct }}</b></div><div><span>Maior queda</span><b [class]="cls(d.drawdownMaximo)">{{ d.drawdownMaximo | pct }}</b></div><div><span>Retorno / risco</span><b>{{ d.retornoRisco === null ? '—' : d.retornoRisco.toFixed(2).replace('.', ',') }}</b></div>
                </div>
                <p class="pequeno suave">De {{ d.inicio | dataBr }} a {{ d.fim | dataBr }}, {{ d.diasUteis }} pregões.</p>
              } @else { <p class="suave">Histórico insuficiente para calcular o risco.</p> }
            }
            @case ('historico') { @if (rent.value(); as dados) { <app-rentabilidade serie="real" [dados]="dados" /> } @else { <app-estado [carregando]="rent.isLoading()" [erro]="rent.error()" /> } }
            @case ('realizado') {
              <app-segmentos rotulo="Agrupar por" [opcoes]="agrupamentos" [(valor)]="agrupamento" />
              <app-estado [carregando]="evolucao.isLoading() && !evolucao.value()" [erro]="evolucao.error()" />
              <ul class="lista">
                @for (m of todosOsMeses() ? historicoFinanceiro() : historicoFinanceiro().slice(0, 6); track m.mes) {
                  <li><div class="item"><span class="t">{{ m.mes.length === 7 ? (m.mes | dataBr) : m.mes }}@if (m.parcial) { <span class="aprox" title="Série parcial">≈</span> }</span><span class="v" [class]="cls(m.resultado)">{{ m.resultado | brl: true }}</span>
                    <span class="s">Vendas <span [class]="cls(m.lucroRealizado)">{{ m.lucroRealizado | brl: true }}</span></span><span class="x">Proventos {{ m.proventos | brl }}</span></div></li>
                } @empty { <li class="sem-nada">Nenhum resultado disponível.</li> }
              </ul>
              @if (!todosOsMeses() && historicoFinanceiro().length > 6) { <button class="btn btn-mini ver-mais" type="button" (click)="todosOsMeses.set(true)">Ver todos ({{ historicoFinanceiro().length }})</button> }
              <p class="pequeno suave nota-final">O valor à direita é a variação de preço, sem aportes. Vendas e proventos vêm separados e são brutos de imposto.</p>
            }
            @case ('meta') {
              @if (foto(); as f) {
                @if (meta(); as m) {
                  <div class="linha-dupla"><strong>{{ (f.marketValue / m) | pct }}</strong><span class="suave">{{ f.marketValue >= m ? 'Meta atingida' : 'Faltam ' + ((m - f.marketValue) | brl) }}</span></div>
                  <progress [value]="f.marketValue" [max]="m" aria-label="Progresso da meta"></progress>
                }
                <label class="campo"><span>Objetivo de patrimônio (R$)</span>@if (ocultos()) { <span>••••</span> } @else { <input type="number" inputmode="decimal" min="0" step="1000" [value]="meta() ?? ''" #objetivo (change)="salvarMeta(objetivo.value)" placeholder="Definir valor" /> }</label>
              }
            }
          }
          </ng-template>
          </app-painel-recolhivel>
          }
        } @empty { <section class="card"><p>Nenhum bloco visível.</p><button class="btn" type="button" (click)="personalizar.set(true)">Personalizar</button></section> }
      </div>
    }
    @if (explicar()) {
      <app-folha titulo="Como ler" (fechar)="explicar.set(false)">
        <p><strong>Carteira</strong> é a rentabilidade por cotas: aportes e retiradas não contam, e proventos ficam de fora.</p>
        <p><strong>Resultado</strong> soma a variação de preço e o lucro ou prejuízo das vendas do período, antes do imposto. Proventos vêm ao lado, separados.</p>
        @if (janela()?.parcial) { <p>Neste período a série começou depois do início, então a rentabilidade é parcial.</p> }
        @if (rent.value()?.semHistorico?.length) { <p>Sem histórico de cotação: {{ rent.value()!.semHistorico.join(', ') }}.</p> }
        @if (metricas()?.missingHistory?.length) { <p>Fora do resultado, por falta de cotação no início do período: {{ metricas()!.missingHistory.join(', ') }}.</p> }
        <p>@if (rent.value()?.cdiDisponivelAte; as data) { CDI disponível até {{ data | dataBr }}. } @else { O histórico de CDI está indisponível. }</p>
        <p>O patrimônio considera as posições registradas aqui. Aplicações em outras instituições só entram se você lançar.</p>
      </app-folha>
    }
    @if (personalizar()) {
      <app-folha titulo="Personalizar o Início" (fechar)="personalizar.set(false)">
        <p class="suave">Escolha o que aparece e em que ordem. Fica salvo neste navegador.</p>
        @for (w of widgets(); track w.id; let i = $index) {
          <div class="config-widget">
            <label><input type="checkbox" [checked]="w.visivel" (change)="alternar(w.id)" /> {{ rotulo(w.id) }}</label>
            <button class="btn btn-mini" type="button" [disabled]="i === 0" [attr.aria-label]="'Subir ' + rotulo(w.id)" (click)="mover(w.id, -1)">↑</button>
            <button class="btn btn-mini" type="button" [disabled]="i === widgets().length - 1" [attr.aria-label]="'Descer ' + rotulo(w.id)" (click)="mover(w.id, 1)">↓</button>
          </div>
        }
        <div rodape class="acoes"><button class="btn" type="button" (click)="restaurar()">Restaurar padrão</button><button class="btn btn-primario" type="button" (click)="personalizar.set(false)">Concluir</button></div>
      </app-folha>
    }
  `,
  styles: `
    .widgets { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; align-items: start; }
    .widgets > * { margin: 0; min-width: 0; }
    .numeros { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 14px; margin: 2px 0 12px; }
    .numeros span { display: block; color: var(--cor-texto-suave); font-size: 12px; }
    .numeros b { font-size: 17px; font-weight: 650; letter-spacing: -.02em; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .rodape-grafico { display: flex; justify-content: space-between; margin-top: 4px; }
    .rodape-grafico button { min-height: 36px; font-size: 12px; }
    .destaques-dia { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
    .destaques-dia h3 { margin: 0 0 2px; text-transform: none; letter-spacing: 0; }
    .destaques-dia a { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-height: 44px; color: inherit; text-decoration: none; font-variant-numeric: tabular-nums; }
    .destaques-dia a > span:first-child { min-width: 0; line-height: 1.25; }
    .destaques-dia small { display: block; color: var(--cor-texto-suave); font-size: 11px; font-weight: 400; }
    .destaques-dia .variacao-pilula { min-width: 0; padding: 2px 7px; }
    .ver-todas { display: grid; place-items: center; min-height: 44px; margin-bottom: -8px; border-top: 1px solid var(--cor-borda); font-size: 13px; }
    .ver-mais { width: 100%; margin-top: 8px; }
    .nota-final { margin: 10px 0 0; }
    .config-widget { display: flex; align-items: center; gap: 8px; padding: 6px 0; border-bottom: 1px solid var(--cor-borda); }
    .config-widget label { display: flex; gap: 10px; align-items: center; flex: 1; }
    progress { width: 100%; height: 10px; margin: 8px 0 12px; accent-color: var(--cor-acao); }
    @media (min-width: 1100px) { .widgets { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; } .inteiro { grid-column: 1 / -1; } .alto { grid-row: span 2; } .numeros { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
  `,
})
export class DashboardPage {
  private readonly auth = inject(AuthService);
  private readonly preferencias = inject(PreferenciasPaineis);
  private readonly router = inject(Router);
  private readonly api = inject(ApiService);
  private readonly tela = inject(TelaService);
  private readonly chave = 'nureal-dashboard-v1:' + (this.auth.estado()?.usuario ?? 'local');
  protected readonly widgets = signal<Widget[]>(normalizarWidgets(this.ler('widgets')));
  protected readonly personalizar = signal(false);
  protected readonly visiveis = computed(() => this.widgets().filter(w => w.visivel));
  protected readonly meta = signal<number | null>(this.lerMeta());
  protected readonly periodo = signal<PeriodoId>('mes');
  protected readonly periodos = PERIODOS.map(p => ({ ...p, rotulo: ({mes:'Mês', mes_anterior:'Ant.', '3m':'3M', '6m':'6M', '12m':'12M', ano:'Ano', total:'Tudo'})[p.id] }));
  protected readonly agrupamento = signal<'mes' | 'ano'>('mes');
  protected readonly agrupamentos = [{ id: 'mes' as const, rotulo: 'Mensal' }, { id: 'ano' as const, rotulo: 'Anual' }];
  protected readonly res = recurso<CarteiraResp>(() => `${API}/carteira?periodo=${this.periodo()}`);
  protected readonly rent = recurso<Rentabilidade>(() => `${LAB}/rentabilidade/real`);
  protected readonly evolucao = recurso<Evolucao>(() => `${API}/evolucao`);
  protected readonly cls = sinalClasse;
  protected readonly ocultos = valoresOcultos;
  protected readonly atualizando = signal(false);
  protected readonly foto = computed(() => { const r = this.res.value(); return r ? fotoDaCarteira(r) : null; });
  protected readonly classes = computed(() => (this.foto()?.allocation ?? []).map(a => ({ tipo: a.assetClass, valor: a.value, ativos: a.count })));
  protected readonly metricas = computed(() => { const r = this.res.value(); return r ? metricasDoPeriodo(r) : null; });
  protected readonly abertas = computed(() => {
    const r = this.res.value();
    return r ? [...r.posicoes, ...r.encerradas].filter((p) => p.quantidade > 0).sort((a, b) => b.valorMercado - a.valorMercado) : [];
  });
  protected readonly maiores = computed(() => this.abertas().slice(0, 5));
  protected readonly destaques = computed(() => destaquesDoDia(this.abertas()));
  protected readonly visao = signal<'pct' | 'valor'>('pct');
  protected readonly explicar = signal(false);
  protected readonly todosOsMeses = signal(false);
  /** O risco usa sempre a janela mais longa até 12 meses, sem depender do período do gráfico. */
  protected readonly risco = computed(() => {
    const d = this.rent.value()?.detalhes ?? [];
    return (d.find((j) => j.id === '12m') ?? d.find((j) => j.id === 'inicio'))?.metricas ?? null;
  });
  protected padrao(id: WidgetId): 'aberto' | 'recolhido' { return WIDGETS.find((w) => w.id === id)?.aberto === false ? 'recolhido' : 'aberto'; }
  /** O número que importa continua visível com o painel recolhido. */
  protected resumo(id: WidgetId): string {
    if (id === 'risco') { const r = this.risco(); return r ? `queda máx. ${fmtPct(r.drawdownMaximo)}` : ''; }
    if (id === 'historico') { const j = this.rent.value()?.janelas.find((x) => x.id === 'ano'); return j?.rentabilidade == null ? '' : `${j.rentabilidade > 0 ? '+' : ''}${fmtPct(j.rentabilidade)} no ano`; }
    if (id === 'meta') { const m = this.meta(); const f = this.foto(); return m && f ? fmtPct(f.marketValue / m) : 'definir'; }
    return '';
  }
  protected readonly janela = computed(() => this.rent.value()?.janelas.find(j => j.id === (this.periodo() === 'total' ? 'inicio' : this.periodo())));
  protected readonly detalhe = computed(() => this.rent.value()?.detalhes?.find(j => j.id === this.janela()?.id));
  protected readonly grafico = computed<ChartConfiguration<'line', (number | null)[]> | null>(() => {
    const pontos = this.detalhe()?.pontos ?? [];
    if (pontos.length < 2) return null;
    return { type: 'line', data: { labels: pontos.map(p => p.data.slice(8, 10) + '/' + p.data.slice(5, 7)), datasets: [
      { label: 'Carteira', data: pontos.map(p => 100 * p.carteira), borderColor: GRAFICO.positivo, pointRadius: 0, borderWidth: 2.4 },
      { label: 'CDI', data: pontos.map(p => this.rent.value()?.cdiDisponivelAte && p.data <= this.rent.value()!.cdiDisponivelAte! ? 100 * p.cdi : null), borderColor: GRAFICO.cdi, borderDash: [5, 4], pointRadius: 0 },
    ] }, options: { interaction: { mode: 'index', intersect: false }, scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 7, maxRotation: 0 } }, y: { ticks: { callback: eixoPct } } }, plugins: { tooltip: { callbacks: { label: c => c.dataset.label + ': ' + (c.parsed.y ?? 0).toFixed(2).replace('.', ',') + '%' } } } } };
  });
  protected readonly historicoFinanceiro = computed(() => {
    const realizado = new Map((this.evolucao.value()?.mensal ?? []).map(m => [m.mes, m]));
    const financeiro = new Map((this.rent.value()?.financeiroMensal ?? []).map(m => [m.mes, m]));
    const mensal = [...new Set([...realizado.keys(), ...financeiro.keys()])].map(mes => ({
      mes, lucroRealizado: realizado.get(mes)?.lucroRealizado ?? 0, proventos: realizado.get(mes)?.proventos ?? 0,
      resultado: financeiro.get(mes)?.resultado ?? null, parcial: financeiro.get(mes)?.parcial ?? false,
    }));
    if (this.agrupamento() === 'mes') return mensal.sort((a,b) => b.mes.localeCompare(a.mes));
    const anos = new Map<string, typeof mensal[number]>();
    for (const m of mensal) {
      const ano = m.mes.slice(0, 4); const anterior = anos.get(ano);
      anos.set(ano, anterior ? { mes: ano, lucroRealizado: anterior.lucroRealizado + m.lucroRealizado,
        proventos: anterior.proventos + m.proventos, resultado: anterior.resultado === null || m.resultado === null ? null : anterior.resultado + m.resultado,
        parcial: anterior.parcial || m.parcial } : { ...m, mes: ano });
    }
    return [...anos.values()].sort((a,b) => b.mes.localeCompare(a.mes));
  });
  constructor() {
    this.tela.usar({ titulo: () => 'Início', atualizar: () => this.atualizar(), atalhos: () => [{ rotulo: this.atualizando() ? 'Atualizando cotações…' : 'Atualizar cotações', desabilitada: this.atualizando(), fn: () => this.atualizar() }], menu: () => [{ rotulo: 'Personalizar o Início', fn: () => this.personalizar.set(true) }] });
  }
  private ler(sufixo: string): unknown { try { return JSON.parse(localStorage.getItem(this.chave + ':' + sufixo) ?? 'null'); } catch { return null; } }
  private gravar(sufixo: string, valor: unknown) { try { localStorage.setItem(this.chave + ':' + sufixo, JSON.stringify(valor)); } catch { this.tela.avisar('Não foi possível salvar a preferência neste navegador.', 'aviso-erro'); } }
  private lerMeta() { const v = this.ler('meta'); return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null; }
  protected salvarMeta(valor: string) { const n = Number(valor); const m = Number.isFinite(n) && n > 0 ? n : null; this.meta.set(m); this.gravar('meta', m); }
  protected abrirClasse(tipo: TipoAtivo) { void this.router.navigate(['/carteira'], { queryParams: { aba: 'ativos', tipo, periodo: this.periodo() } }); }
  protected rotulo(id: WidgetId) { return WIDGETS.find(w => w.id === id)?.rotulo ?? id; }
  private salvar(w: Widget[]) { this.widgets.set(w); this.gravar('widgets', w); }
  protected restaurar() { this.salvar(normalizarWidgets(null)); for (const w of WIDGETS) this.preferencias.definir("inicio-" + w.id, this.padrao(w.id)); }
  protected alternar(id: WidgetId) { if (!this.widgets().find(w => w.id === id)?.visivel) this.preferencias.definir("inicio-" + id, "aberto"); this.salvar(this.widgets().map(w => w.id === id ? { ...w, visivel: !w.visivel } : w)); }
  protected mover(id: WidgetId, d: number) { this.salvar(moverWidget(this.widgets(), id, d)); }
  protected async atualizar() {
    this.atualizando.set(true);
    try { const r = await this.api.atualizarCotacoes(); const aviso = resumoCotacoes(r); this.tela.avisar(aviso.texto, aviso.tipo); }
    catch (e) { this.tela.avisar(msgErro(e), 'aviso-erro'); }
    finally { this.atualizando.set(false); }
  }
}
