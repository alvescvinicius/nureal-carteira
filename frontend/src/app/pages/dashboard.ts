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
import { grupoPatrimonial, moverWidget, normalizarWidgets, Widget, WidgetId, WIDGETS } from '../core/dashboard';
import { FORMATOS, sinalClasse } from '../core/formatos';
import { LAB, Rentabilidade } from '../core/laboratorio';
import { CarteiraResp, NOME_TIPO, PeriodoId, PERIODOS, TipoAtivo } from '../core/models';
import { TelaService } from '../core/tela.service';
import { AlocacaoComponent } from '../features/carteira/alocacao.component';
import { EvolucaoPatrimonioComponent } from '../features/carteira/evolucao-patrimonio.component';
import { RentabilidadeComponent } from '../shared/rentabilidade.component';
import { EstadoComponent } from '../ui/estado.component';
import { FolhaComponent } from '../ui/folha.component';
import { IconeComponent } from '../ui/icone.component';
import { SegmentosComponent } from '../ui/segmentos.component';

interface Evolucao { mensal: { mes: string; lucroRealizado: number; proventos: number }[]; }

@Component({
  selector: 'app-dashboard',
  imports: [PainelRecolhivelComponent, RouterLink, EstadoComponent, FolhaComponent, IconeComponent, SegmentosComponent, AlocacaoComponent, EvolucaoPatrimonioComponent, RentabilidadeComponent, GraficoComponent, ...FORMATOS],
  template: `
    <header class="page-header">
      <div><h1>Dashboard</h1><p class="suave">Patrimônio real · renda fixa e variável</p></div>
      <div class="acoes">
        <button class="btn" type="button" (click)="personalizar.set(true)"><svg appIcone="ajustes" class="ico"></svg> Personalizar</button>
        <button class="btn" type="button" [disabled]="atualizando()" (click)="atualizar()"><svg appIcone="atualizar" class="ico"></svg> {{ atualizando() ? 'Atualizando…' : 'Cotações' }}</button>
      </div>
    </header>
    <app-segmentos rotulo="Período de análise" [opcoes]="periodos" [(valor)]="periodo" />
    <app-estado [carregando]="res.isLoading() && !res.value()" [erro]="res.error()" />
    @if (res.value(); as r) {
      <div class="widgets">
        @for (w of visiveis(); track w.id) {
          <app-painel-recolhivel [chave]="'dashboard-' + w.id" [titulo]="rotulo(w.id)" [ocultacaoExterna]="true" (ocultar)="alternar(w.id)">
          <ng-template>
          @switch (w.id) {
            @case ('patrimonio') {
              @if (foto(); as f) {
                <section class="widget patrimonio">
                  <span class="suave">Patrimônio hoje</span>
                  <h2 class="saldo">{{ f.marketValue | brl }}</h2>
                  <div class="resumo-grid">
                    @for (g of grupos(); track g.id) {
                      <div><span class="suave">{{ g.rotulo }}</span><strong>{{ g.valor | brl }}</strong><small>{{ (f.marketValue > 0 ? g.valor / f.marketValue : 0) | pct }}</small></div>
                    }
                  </div>
                  <p class="pequeno suave">Custo {{ f.costBasis | brl }} · não realizado <span [class]="cls(f.unrealizedPnl)">{{ f.unrealizedPnl | brl: true }}</span></p>
                  <p class="pequeno suave">Saldo conforme as posições registradas na carteira; aplicações externas sem lançamento não estão incluídas. Registre aplicações externas apenas uma vez, usando um identificador distinto por título e instituição.</p>
                </section>
              }
            }
            @case ('resultado') {
              <section class="widget">

                <div class="resumo-grid">
                  @for (m of resultados(); track m.rotulo) {
                    <div><span class="suave">{{ m.rotulo }}</span><strong [class]="cls(m.dados?.pnl)">{{ m.dados?.pnl | brl: true }}</strong><small>Vendas: {{ m.dados?.realizedPnl | brl: true }}</small><small>Proventos: {{ m.dados?.dividends | brl }}</small>@if (m.dados?.missingHistory?.length) { <small class="aprox">Histórico parcial</small> }</div>
                  }
                </div>
                <app-estado [carregando]="mesRes.isLoading() || anoRes.isLoading()" [erro]="mesRes.error() || anoRes.error()" />
                <p class="pequeno suave">Resultado bruto de preço e vendas; proventos separados. Não inclui aportes.</p>
              </section>
            }
            @case ('benchmark') {
              <section class="widget">

                <app-estado [carregando]="rent.isLoading() && !rent.value()" [erro]="rent.error()" />
                @if (janela(); as j) {
                  <div class="resumo-grid"><div><span class="suave">Carteira · {{ j.rotulo }}</span><strong [class]="cls(j.rentabilidade)">{{ j.rentabilidade | pct: true }}</strong></div><div><span class="suave">CDI</span><strong>{{ rent.value()?.cdiDisponivelAte ? (j.cdi | pct) : '—' }}</strong></div><div><span class="suave">Diferença (p.p.)</span><strong [class]="cls(diferenca())">{{ diferenca() | pct: true }}</strong></div></div>
                  @if (j.parcial) { <p class="pequeno aprox">Série parcial: períodos sem histórico completo.</p> }
                  @if (grafico(); as cfg) { <app-grafico [config]="cfg" [altura]="220" /> }
                  @if (rent.value()?.semHistorico?.length) { <p class="pequeno aprox">Sem histórico: {{ rent.value()!.semHistorico.join(', ') }}</p> }
                  @if (rent.value()?.cdiDisponivelAte; as data) { <p class="pequeno suave">CDI disponível até {{ data | dataBr }}</p> }
                  @else { <p class="pequeno aprox">Histórico de CDI indisponível.</p> }
                  <p class="pequeno suave">Rentabilidade por cotas, sem aportes, retiradas ou proventos; inclui posições manuais de renda fixa que existam no motor de séries. Diferença em pontos percentuais.</p>
                } @else { <p class="suave">Sem resultado comparável para o período.</p> }
              </section>
            }
            @case ('alocacao') {
              <section class="widget"><app-alocacao [classes]="classes()" [vertical]="true" (escolher)="abrirClasse($event)" /><a routerLink="/carteira" [queryParams]="{aba: 'classes'}">Ver classes</a></section>
            }
            @case ('posicoes') {
              <section class="widget">
                <header class="linha-dupla"><a routerLink="/carteira" [queryParams]="{aba: 'ativos', periodo: periodo()}">Ver todas</a></header>
                @for (g of grupos(); track g.id) {
                  <details class="grupo-posicoes" open>
                    <summary><span>{{ g.rotulo }} <small class="suave">{{ g.posicoes.length }} ativos</small></span><strong>{{ g.valor | brl }}</strong></summary>
                    @for (p of g.posicoes; track p.ticker) {
                      <a class="posicao" [routerLink]="['/carteira', p.ticker]"><span><b>{{ p.ticker }}</b><small class="suave">{{ nomes[p.tipo] }} · {{ p.participacao | pct }}</small></span><span><b>{{ p.valorMercado | brl }}</b><small [class]="cls(p.resultadoPeriodo)">{{ p.resultadoIndisponivel ? 'Sem histórico' : (p.resultadoPeriodo | brl: true) }}</small></span></a>
                    }
                  </details>
                } @empty { <p class="suave">Nenhuma posição registrada.</p> }
                <p class="pequeno suave">Valores e pesos atuais; variação de preço no período selecionado.</p>
              </section>
            }
            @case ('evolucao') {
              <section class="widget"><app-evolucao-patrimonio [inicio]="r.periodo.inicio" [fim]="r.periodo.fim" [rotulo]="r.periodo.rotulo" /></section>
            }
            @case ('risco') {
              <section class="widget">
                @if (detalhe()?.metricas; as m) {
                  <div class="resumo-grid"><div><span class="suave">Volatilidade anualizada</span><strong>{{ m.volatilidadeAnual | pct }}</strong></div><div><span class="suave">Maior queda</span><strong [class]="cls(m.drawdownMaximo)">{{ m.drawdownMaximo | pct }}</strong></div><div><span class="suave">Retorno / risco</span><strong>{{ m.retornoRisco === null ? '—' : m.retornoRisco.toFixed(2) }}</strong></div></div>
                  <p class="pequeno suave">{{ m.inicio | dataBr }} a {{ m.fim | dataBr }} · {{ m.diasUteis }} dias de observação.</p>
                } @else { <p class="suave">Histórico insuficiente para calcular o risco.</p> }
              </section>
            }
            @case ('historico') {
              <section class="widget">@if (rent.value(); as dados) { <app-rentabilidade serie="real" [dados]="dados" /> } @else { <app-estado [carregando]="rent.isLoading()" [erro]="rent.error()" /> }</section>
            }
            @case ('realizado') {
              <section class="widget">
                <header class="linha-dupla"><app-segmentos rotulo="Agrupar por" [opcoes]="agrupamentos" [(valor)]="agrupamento" /></header>
                <app-estado [carregando]="evolucao.isLoading() && !evolucao.value()" [erro]="evolucao.error()" />
                <div class="tabela-wrap"><table class="tabela-grade"><thead><tr><th>Período</th><th class="num">Resultado de preço</th><th class="num">Lucro realizado</th><th class="num">Proventos</th></tr></thead><tbody>
                  @for (m of historicoFinanceiro(); track m.mes) { <tr><td>{{ m.mes }}@if (m.parcial) { * }</td><td class="num" [class]="cls(m.resultado)">{{ m.resultado | brl: true }}</td><td class="num" [class]="cls(m.lucroRealizado)">{{ m.lucroRealizado | brl: true }}</td><td class="num">{{ m.proventos | brl }}</td></tr> }
                  @empty { <tr><td colspan="4" class="suave">Nenhum resultado disponível.</td></tr> }
                </tbody></table></div>
                <p class="pequeno suave">Resultado de preço = variação patrimonial descontados os fluxos; vendas e proventos são informados separadamente. * Série parcial. Não representa resultado líquido fiscal.</p>
              </section>
            }
            @case ('meta') {
              @if (foto(); as f) {
                <section class="widget">
                  <label class="campo"><span>Objetivo (R$)</span>@if (ocultos()) { <span>••••</span> } @else { <input type="number" min="0" step="1000" [value]="meta() ?? ''" #objetivo (change)="salvarMeta(objetivo.value)" placeholder="Definir valor" /> }</label>
                  @if (meta(); as m) {
                    <div class="linha-dupla"><strong>{{ (f.marketValue / m) | pct }}</strong><span>{{ m | brl }}</span></div>
                    <progress [value]="f.marketValue" [max]="m" aria-label="Progresso da meta"></progress>
                    <p class="pequeno suave">{{ f.marketValue >= m ? 'Meta atingida' : 'Faltam ' + ((m - f.marketValue) | brl) }}</p>
                  }
                </section>
              }
            }
          }
          </ng-template>
          </app-painel-recolhivel>
        } @empty { <section class="card"><p>Nenhum widget visível.</p><button class="btn" (click)="personalizar.set(true)">Personalizar Dashboard</button></section> }
      </div>
    }
    @if (personalizar()) {
      <app-folha titulo="Personalizar Dashboard" (fechar)="personalizar.set(false)">
        <p class="suave">Organize a ordem e a visibilidade dos widgets. As preferências ficam salvas neste navegador.</p>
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
    .widgets { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; margin-top: 14px; }
    .widgets > app-painel-recolhivel { margin:0; }
    .widget { min-width: 0; margin: 0; }
    .widget h2 { margin: 0 0 12px; }
    .widget .saldo { font-size: clamp(28px, 5vw, 44px); margin: 6px 0 16px; font-variant-numeric: tabular-nums; }
    .resumo-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(130px, 100%), 1fr)); gap: 14px; }
    .resumo-grid > div { display: flex; flex-direction: column; gap: 5px; }
    .resumo-grid strong { font-size: 1.17rem; font-variant-numeric: tabular-nums; }
    .resumo-grid small { color: var(--cor-texto-suave); }
    .grupo-posicoes { border-top: 1px solid var(--cor-borda); }
    .grupo-posicoes summary { cursor: pointer; display: flex; align-items: center; justify-content: space-between; padding: 12px 0; gap: 8px; }
    .grupo-posicoes summary::before { content: '▸'; color: var(--cor-texto-suave); }
    .grupo-posicoes[open] summary::before { transform: rotate(90deg); }
    .grupo-posicoes summary span { flex: 1; }
    .posicao { padding: 8px 0 8px 14px; border-top: 1px solid var(--cor-borda); display: flex; align-items: center; justify-content: space-between; gap: 8px; text-decoration: none; color: inherit; }
    .posicao span { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .posicao span:last-child { text-align: right; }
    .config-widget { display: flex; align-items: center; gap: 8px; padding: 9px 0; border-bottom: 1px solid var(--cor-borda); }
    .config-widget label { display: flex; gap: 8px; align-items: center; flex: 1; }
    progress { width: 100%; accent-color: var(--cor-acao); }
    @media (min-width: 1100px) { .widgets { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 600px) { .page-header { flex-wrap: wrap; } .resumo-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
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
  protected readonly periodos = PERIODOS.map(p => ({ ...p, rotulo: ({mes:'Mês', mes_anterior:'Anterior', '3m':'3M', '6m':'6M', '12m':'12M', ano:'Ano', total:'Tudo'})[p.id] }));
  protected readonly agrupamento = signal<'mes' | 'ano'>('mes');
  protected readonly agrupamentos = [{ id: 'mes' as const, rotulo: 'Mensal' }, { id: 'ano' as const, rotulo: 'Anual' }];
  protected readonly res = recurso<CarteiraResp>(() => `${API}/carteira?periodo=${this.periodo()}`);
  protected readonly mesRes = recurso<CarteiraResp>(() => this.periodo() === 'mes' ? undefined : `${API}/carteira?periodo=mes`);
  protected readonly anoRes = recurso<CarteiraResp>(() => this.periodo() === 'ano' ? undefined : `${API}/carteira?periodo=ano`);
  protected readonly rent = recurso<Rentabilidade>(() => `${LAB}/rentabilidade/real`);
  protected readonly evolucao = recurso<Evolucao>(() => `${API}/evolucao`);
  protected readonly cls = sinalClasse;
  protected readonly nomes = NOME_TIPO;
  protected readonly ocultos = valoresOcultos;
  protected readonly atualizando = signal(false);
  protected readonly foto = computed(() => { const r = this.res.value(); return r ? fotoDaCarteira(r) : null; });
  protected readonly classes = computed(() => (this.foto()?.allocation ?? []).map(a => ({ tipo: a.assetClass, valor: a.value, ativos: a.count })));
  protected readonly grupos = computed(() => {
    const r = this.res.value();
    const abertas = r ? [...r.posicoes, ...r.encerradas].filter(p => p.quantidade > 0) : [];
    return [{ id: 'fixa', rotulo: 'Renda fixa' }, { id: 'variavel', rotulo: 'Renda variável' }, { id: 'outros', rotulo: 'Outros' }].map(g => {
      const posicoes = abertas.filter(p => grupoPatrimonial(p.tipo) === g.id).sort((a,b) => b.valorMercado - a.valorMercado);
      return { ...g, posicoes, valor: posicoes.reduce((s,p) => s + p.valorMercado, 0) };
    }).filter(g => g.id !== 'outros' || g.posicoes.length);
  });
  protected readonly resultados = computed(() => {
    const itens = [{ rotulo: 'Mês atual', r: this.periodo() === 'mes' ? this.res.value() : this.mesRes.value() }, { rotulo: 'Ano atual', r: this.periodo() === 'ano' ? this.res.value() : this.anoRes.value() }];
    if (this.periodo() !== 'mes' && this.periodo() !== 'ano') itens.push({ rotulo: this.res.value()?.periodo.rotulo ?? 'Período', r: this.res.value() });
    return itens.map(i => ({ rotulo: i.rotulo, dados: i.r ? metricasDoPeriodo(i.r) : null }));
  });
  protected readonly janela = computed(() => this.rent.value()?.janelas.find(j => j.id === (this.periodo() === 'total' ? 'inicio' : this.periodo())));
  protected readonly diferenca = computed(() => { const j = this.janela(); return this.rent.value()?.cdiDisponivelAte && j?.rentabilidade != null && j.cdi != null ? j.rentabilidade - j.cdi : null; });
  protected readonly detalhe = computed(() => this.rent.value()?.detalhes?.find(j => j.id === this.janela()?.id));
  protected readonly grafico = computed<ChartConfiguration<'line', (number | null)[]> | null>(() => {
    const pontos = this.detalhe()?.pontos ?? [];
    if (pontos.length < 2) return null;
    return { type: 'line', data: { labels: pontos.map(p => p.data.slice(8, 10) + '/' + p.data.slice(5, 7)), datasets: [
      { label: 'Carteira', data: pontos.map(p => 100 * p.carteira), borderColor: GRAFICO.referencia, pointRadius: 0, borderWidth: 2 },
      { label: 'CDI', data: pontos.map(p => this.rent.value()?.cdiDisponivelAte && p.data <= this.rent.value()!.cdiDisponivelAte! ? 100 * p.cdi : null), borderColor: GRAFICO.cdi, borderDash: [5, 4], pointRadius: 0 },
    ] }, options: { interaction: { mode: 'index', intersect: false }, scales: { y: { ticks: { callback: eixoPct } } }, plugins: { tooltip: { callbacks: { label: c => c.dataset.label + ': ' + (c.parsed.y ?? 0).toFixed(2).replace('.', ',') + '%' } } } } };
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
    this.tela.usar({ titulo: () => 'Dashboard', atualizar: () => this.atualizar(), menu: () => [{ rotulo: 'Personalizar Dashboard', fn: () => this.personalizar.set(true) }] });
  }
  private ler(sufixo: string): unknown { try { return JSON.parse(localStorage.getItem(this.chave + ':' + sufixo) ?? 'null'); } catch { return null; } }
  private gravar(sufixo: string, valor: unknown) { try { localStorage.setItem(this.chave + ':' + sufixo, JSON.stringify(valor)); } catch { this.tela.avisar('Não foi possível salvar a preferência neste navegador.', 'aviso-erro'); } }
  private lerMeta() { const v = this.ler('meta'); return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null; }
  protected salvarMeta(valor: string) { const n = Number(valor); const m = Number.isFinite(n) && n > 0 ? n : null; this.meta.set(m); this.gravar('meta', m); }
  protected abrirClasse(tipo: TipoAtivo) { void this.router.navigate(['/carteira'], { queryParams: { aba: 'ativos', tipo, periodo: this.periodo() } }); }
  protected rotulo(id: WidgetId) { return WIDGETS.find(w => w.id === id)?.rotulo ?? id; }
  private salvar(w: Widget[]) { this.widgets.set(w); this.gravar('widgets', w); }
  protected restaurar() { this.salvar(normalizarWidgets(null)); for (const w of WIDGETS) this.preferencias.definir("dashboard-" + w.id, "aberto"); }
  protected alternar(id: WidgetId) { if (!this.widgets().find(w => w.id === id)?.visivel) this.preferencias.definir("dashboard-" + id, "aberto"); this.salvar(this.widgets().map(w => w.id === id ? { ...w, visivel: !w.visivel } : w)); }
  protected mover(id: WidgetId, d: number) { this.salvar(moverWidget(this.widgets(), id, d)); }
  protected async atualizar() {
    this.atualizando.set(true);
    try { const r = await this.api.atualizarCotacoes(); const aviso = resumoCotacoes(r); this.tela.avisar(aviso.texto, aviso.tipo); }
    catch (e) { this.tela.avisar(msgErro(e), 'aviso-erro'); }
    finally { this.atualizando.set(false); }
  }
}
