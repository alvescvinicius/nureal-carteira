import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ConfigAgente, DetalhePesquisa, emAndamento, ESTADO_PESQUISA, EstadoPesquisa, fmtUSD, lerAtivos, PaginaPesquisas, PartidaPesquisa, resumir } from '../core/agente';
import { AGENTE, AgenteService, acompanhar } from '../core/agente.service';
import { ApiService, msgErro } from '../core/api.service';
import { recurso } from '../core/atualizacao';
import { FORMATOS, hojeISO } from '../core/formatos';
import { CenarioResumo, LAB, TipoEstrategia } from '../core/laboratorio';
import { Opcao } from '../core/periodo';
import { TelaService } from '../core/tela.service';
import { ConversaAgenteComponent } from '../shared/conversa-agente.component';
import { LabAbasComponent } from '../shared/lab-abas.component';
import { EstadoComponent } from '../ui/estado.component';
import { FolhaComponent } from '../ui/folha.component';
import { PaginacaoComponent } from '../ui/paginacao.component';
import { SegmentosComponent } from '../ui/segmentos.component';

type Visao = 'pesquisas' | 'conversa';
type TipoPartida = PartidaPesquisa['tipo'];

const haAnos = (n: number) => `${Number(hojeISO().slice(0, 4)) - n}${hojeISO().slice(4)}`.replace('-02-29', '-02-28');
const formularioVazio = () => ({
  origemId: null as number | null, nome: '', objetivo: '', ativos: '', partida: 'CAPITAL' as TipoPartida, capital: '100000', cenarioId: '', alocacao: {} as Record<string, string>,
  inicio: haAnos(5), tipos: [] as string[],
  minimo: '100', residual: '0', carencia: '0', custo: '0.1', caixa: '100',
  queda: '20', manter: true, cdi: true, operacoes: '6', giro: '', peso: '',
  gasto: '', experimentos: '',
});
type Formulario = ReturnType<typeof formularioVazio>;

@Component({
  selector: 'app-agente',
  imports: [ConversaAgenteComponent, EstadoComponent, FolhaComponent, LabAbasComponent, PaginacaoComponent, RouterLink, SegmentosComponent, ...FORMATOS],
  template: `
    <header class="page-header so-desktop">
      <div><h1>Agente de pesquisa</h1><p class="suave">Testa estratégias com dados reais e mostra o que funcionou e o que não funcionou. Não envia ordens.</p></div>
      @if (config.value()) { <button class="btn btn-primario" type="button" (click)="abrirNova()">Nova pesquisa</button> }
    </header>
    <app-lab-abas atual="agente" />

    @if (semLogin()) {
      <section class="card sem-nada">O agente guarda chaves e gastos por pessoa e só funciona com login.<br /><a class="btn btn-primario" routerLink="/login" [queryParams]="{ voltar: '/laboratorio/agente' }">Entrar</a></section>
    } @else {
      <app-estado [carregando]="config.isLoading() && !config.value()" [erro]="config.value() ? null : config.error()" />
    }
    @if (config.value(); as c) {
      @if (!c.ativo) {
        <section class="card desligado">
          <h2>O agente está desligado</h2>
          <p class="suave">Ele pesquisa estratégias com IA e propõe cenários para você aprovar. Para usar, escolha Gemini, OpenAI ou Claude e informe a sua chave de API.</p>
          <a class="btn btn-primario" routerLink="/conta" fragment="agente">Configurar em Ajustes</a>
        </section>
      }
      <app-segmentos rotulo="Ver" [opcoes]="visoes" [valor]="visao()" (valorChange)="mudarVisao($event)" />
      @if (visao() === 'conversa') {
        <app-conversa-agente [ativo]="c.ativo" [pesquisa]="pesquisaDaConversa()" />
      } @else {
        <app-estado [carregando]="lista.isLoading() && !lista.value()" [erro]="lista.error()" />
        @if (lista.value(); as l) {
          @if (l.total || busca() || estado()) {
            <div class="filtros">
              <input type="search" aria-label="Buscar pesquisa" placeholder="Buscar pesquisa" [value]="busca()" #b (input)="buscar(b.value)" />
              <select aria-label="Situação" #es (change)="estado.set($any(es.value)); pagina.set(0)"><option value="">Todas</option>@for (e of estados; track e.id) { <option [value]="e.id" [selected]="estado() === e.id">{{ e.rotulo }}</option> }</select>
            </div>
            <section class="card">
              <app-paginacao [total]="l.total" [pagina]="pagina()" [tamanho]="20" rotulo="pesquisas" (paginaChange)="pagina.set($event)" />
              <ul class="lista quebra">
                @for (p of l.pesquisas; track p.id) {
                  <li><a class="item" [routerLink]="['/laboratorio/agente', p.id]">
                    <span class="t">{{ p.nome }}</span><span class="badge" [class]="rotulos[p.estado].selo">{{ p.cancelando ? 'Cancelando' : rotulos[p.estado].rotulo }}</span>
                    <span class="s">@if (andando(p.estado) && p.etapa) { {{ p.etapa }} } @else { {{ p.universo.join(', ') }} }</span><span class="x">{{ p.criadoEm | dataBr }}</span>
                    @if (p.experimentos || p.propostasPendentes) { <span class="linha-toda">{{ p.experimentos | plural: 'experimento' : 'experimentos' }} · {{ p.validadas }} no teste final · {{ usd(p.custoUsd) }}@if (p.propostasPendentes) { <span class="badge badge-aviso">Esperando sua decisão</span> }</span> }
                  </a></li>
                } @empty { <li class="sem-nada">Nenhuma pesquisa com esse filtro.</li> }
              </ul>
            </section>
          } @else {
            <section class="card sem-nada">Conte o que você quer descobrir e o agente monta os testes. Você confere o plano e o gasto máximo antes de começar.<br /><button class="btn btn-primario" type="button" (click)="abrirNova()">Nova pesquisa</button></section>
          }
        }
      }
    }

    @if (folha()) {
      @let f = form();
      <app-folha titulo="Nova pesquisa" (fechar)="folha.set(false)">
        <div class="campos">
          <div class="campo"><label for="ap-obj">O que você quer descobrir</label><textarea id="ap-obj" rows="3" maxlength="4000" placeholder="ex.: Uma regra de venda parcial que reduza a queda do WRLD11 sem perder para o CDI" #o [value]="f.objetivo" (input)="set({ objetivo: o.value })"></textarea></div>
          <div class="campo"><label for="ap-nome">Nome (opcional)</label><input id="ap-nome" maxlength="120" placeholder="ex.: Queda menor no WRLD11" [value]="f.nome" #n (input)="set({ nome: n.value })" /></div>
          <div class="campo"><label for="ap-at">Ativos (até 12)</label><input id="ap-at" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="ex.: WRLD11, BOVA11" [value]="f.ativos" #a (input)="set({ ativos: a.value })" /></div>
          <div class="campo"><label for="ap-ini">Cotações desde</label><input id="ap-ini" type="date" min="2000-01-01" [max]="hoje" [value]="f.inicio" #i (input)="set({ inicio: i.value })" />
            <small class="suave">O período é dividido em treino, validação e um teste final que o agente só vê no fim.</small></div>
          <div class="campo"><span class="rotulo">Começar com</span><app-segmentos rotulo="Começar com" [opcoes]="partidas" [valor]="f.partida" (valorChange)="set({ partida: $event })" /></div>
          @if (f.partida === 'CAPITAL' || f.partida === 'ALOCACAO') { <div class="campo"><label for="ap-cap">Capital (R$)</label><input id="ap-cap" type="number" inputmode="decimal" min="1000" step="1000" [value]="f.capital" #c (input)="set({ capital: c.value })" /></div> }
          @if (f.partida === 'ALOCACAO') {
            <div class="form-linha partes">@for (t of ativos(); track t) { <div class="campo"><label [for]="'al-' + t">{{ t }} (%)</label><input [id]="'al-' + t" type="number" inputmode="decimal" min="0" max="100" [value]="f.alocacao[t] ?? ''" #p (input)="definirParte(t, p.value)" /></div> } @empty { <small class="suave">Informe os ativos acima.</small> }</div>
            <small class="suave">O que faltar para 100% fica em caixa.</small>
          }
          @if (f.partida === 'CENARIO') { <div class="campo"><label for="ap-cen">Cenário</label><select id="ap-cen" #ce (change)="set({ cenarioId: ce.value })"><option value="">Escolher</option>@for (x of cenarios.value() ?? []; track x.id) { <option [value]="x.id" [selected]="f.cenarioId === '' + x.id">{{ x.nome }}</option> }</select></div> }
          @if (f.partida === 'REAL') { <small class="suave">Usa as posições e o caixa de hoje como ponto de partida. A carteira real não muda.</small> }

          <details class="nota"><summary>O que conta como sucesso</summary>
            <div class="form-linha">
              <div class="campo"><label for="ap-q">Queda máxima aceita (%)</label><input id="ap-q" type="number" inputmode="decimal" min="1" max="100" [value]="f.queda" #q (input)="set({ queda: q.value })" /></div>
              <div class="campo"><label for="ap-op">Mínimo de operações</label><input id="ap-op" type="number" inputmode="numeric" min="0" [value]="f.operacoes" #op (input)="set({ operacoes: op.value })" /></div>
              <div class="campo"><label for="ap-gi">Giro máximo por ano (× patrimônio)</label><input id="ap-gi" type="number" inputmode="decimal" min="0" placeholder="Sem limite" [value]="f.giro" #gi (input)="set({ giro: gi.value })" /></div>
              <div class="campo"><label for="ap-pe">Peso máximo de um ativo (%)</label><input id="ap-pe" type="number" inputmode="decimal" min="1" max="100" placeholder="Sem limite" [value]="f.peso" #pe (input)="set({ peso: pe.value })" /></div>
            </div>
            <label class="check"><input type="checkbox" [checked]="f.manter" (change)="set({ manter: !f.manter })" /> Precisa render mais que não fazer nada</label>
            <label class="check"><input type="checkbox" [checked]="f.cdi" (change)="set({ cdi: !f.cdi })" /> Precisa render mais que o CDI</label>
          </details>
          <details class="nota"><summary>Custos e regras das operações</summary>
            <div class="form-linha">
              <div class="campo"><label for="ap-cu">Custo por operação (%)</label><input id="ap-cu" type="number" inputmode="decimal" min="0" step="0.01" [value]="f.custo" #cu (input)="set({ custo: cu.value })" /></div>
              <div class="campo"><label for="ap-mi">Valor mínimo por operação (R$)</label><input id="ap-mi" type="number" inputmode="decimal" min="100" step="50" [value]="f.minimo" #mi (input)="set({ minimo: mi.value })" /></div>
              <div class="campo"><label for="ap-re">Manter sempre ao menos (cotas)</label><input id="ap-re" type="number" inputmode="numeric" min="0" [value]="f.residual" #re (input)="set({ residual: re.value })" /></div>
              <div class="campo"><label for="ap-ca">Vendas voltam a comprar após (dias)</label><input id="ap-ca" type="number" inputmode="numeric" min="0" max="365" [value]="f.carencia" #cx (input)="set({ carencia: cx.value })" /></div>
              <div class="campo"><label for="ap-cd">Caixa rende (% do CDI)</label><input id="ap-cd" type="number" inputmode="decimal" min="0" max="300" [value]="f.caixa" #cd (input)="set({ caixa: cd.value })" /></div>
            </div>
          </details>
          <details class="nota"><summary>Limites desta pesquisa</summary>
            @if (config.value(); as c) { <div class="form-linha">
              <div class="campo"><label for="ap-ga">Gasto máximo (US$)</label><input id="ap-ga" type="number" inputmode="decimal" min="0.1" step="0.1" [max]="c.limites.custoPesquisaUsd" [placeholder]="'' + c.limites.custoPesquisaUsd" [value]="f.gasto" #ga (input)="set({ gasto: ga.value })" /></div>
              <div class="campo"><label for="ap-ex">Experimentos</label><input id="ap-ex" type="number" inputmode="numeric" min="3" [max]="c.limites.experimentosPesquisa" [placeholder]="'' + c.limites.experimentosPesquisa" [value]="f.experimentos" #ex (input)="set({ experimentos: ex.value })" /></div>
            </div> }
          </details>
          <details class="nota"><summary>Tipos de estratégia ({{ f.tipos.length || 'todos' }})</summary>
            @for (t of tipos(); track t.tipo) { <label class="check"><input type="checkbox" [checked]="f.tipos.includes(t.tipo)" (change)="alternarTipo(t.tipo)" /> {{ t.nome }}</label> }
          </details>
          @if (erro()) { <div class="aviso aviso-erro">{{ erro() }}</div> }
        </div>
        <div rodape class="acoes"><button class="btn btn-primario" type="button" [disabled]="falta() !== null || salvando()" (click)="criar()">{{ salvando() ? 'Montando…' : 'Ver o plano' }}</button><span class="pequeno suave">{{ falta() ?? 'Nada é gasto ainda.' }}</span></div>
      </app-folha>
    }
  `,
  styles: `
    .desligado p { margin: 6px 0 14px; } .desligado h2 { margin: 0; }
    .filtros { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 150px); gap: 8px; margin-bottom: 10px; }
    .item .badge { justify-self: end; } .linha-toda .badge { margin-left: 6px; }
    .campos { display: grid; gap: 14px; } .campos > * { min-width: 0; } .campo textarea { resize: vertical; }
    .rotulo { font-size: 12px; font-weight: 500; color: var(--cor-texto-suave); } .campo app-segmentos { margin: 0; }
    details.nota { margin: 0; } details .form-linha { margin: 10px 0; } .form-linha .campo { flex: 1 1 200px; } .partes .campo { flex: 1 1 100px; }
  `,
})
export class AgentePage {
  private readonly agente = inject(AgenteService);
  private readonly rota = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly tela = inject(TelaService);
  private readonly consulta = toSignal(this.rota.queryParamMap, { initialValue: this.rota.snapshot.queryParamMap });
  protected readonly usd = fmtUSD;
  protected readonly rotulos = ESTADO_PESQUISA;
  protected readonly andando = emAndamento;
  protected readonly hoje = hojeISO();
  protected readonly visoes: Opcao<Visao>[] = [{ id: 'pesquisas', rotulo: 'Pesquisas' }, { id: 'conversa', rotulo: 'Conversa' }];
  protected readonly partidas: Opcao<TipoPartida>[] = [{ id: 'CAPITAL', rotulo: 'Dinheiro' }, { id: 'ALOCACAO', rotulo: 'Mistura' }, { id: 'REAL', rotulo: 'Carteira' }, { id: 'CENARIO', rotulo: 'Cenário' }];
  protected readonly estados = (Object.keys(ESTADO_PESQUISA) as EstadoPesquisa[]).map((id) => ({ id, rotulo: ESTADO_PESQUISA[id].rotulo }));

  protected readonly visao = computed<Visao>(() => (this.consulta().get('ver') === 'conversa' ? 'conversa' : 'pesquisas'));
  protected readonly pesquisaDaConversa = computed(() => Number(this.consulta().get('pesquisa')) || null);
  protected readonly busca = signal('');
  private readonly termo = signal('');
  protected readonly estado = signal<EstadoPesquisa | ''>('');
  protected readonly pagina = signal(0);
  protected readonly config = recurso<ConfigAgente>(() => `${AGENTE}/config`);
  protected readonly semLogin = computed(() => (this.config.error() as HttpErrorResponse | undefined)?.status === 401);
  protected readonly lista = recurso<PaginaPesquisas>(() => (this.config.value() ? { url: `${AGENTE}/pesquisas`, params: ApiService.params({ texto: this.termo(), estado: this.estado(), pagina: this.pagina() + 1 }) } : undefined), () => 'pesquisas');

  protected readonly folha = signal(false);
  protected readonly form = signal<Formulario>(formularioVazio());
  protected readonly erro = signal<string | null>(null);
  protected readonly salvando = signal(false);
  protected readonly cenarios = recurso<CenarioResumo[]>(() => (this.folha() && this.form().partida === 'CENARIO' ? `${LAB}/carteiras` : undefined), () => 'cenarios');
  private readonly catalogo = recurso<TipoEstrategia[]>(() => (this.folha() ? `${LAB}/estrategias/tipos` : undefined), () => 'tipos');
  protected readonly tipos = computed(() => (this.catalogo.value() ?? []).filter((t) => t.tipo !== 'APORTES'));
  protected readonly ativos = computed(() => lerAtivos(this.form().ativos));
  private readonly origem = recurso<DetalhePesquisa>(() => (Number(this.consulta().get('nova')) ? `${AGENTE}/pesquisas/${Number(this.consulta().get('nova'))}` : undefined));

  /** O que ainda impede de montar o plano (null = pronto). */
  protected readonly falta = computed(() => {
    const f = this.form();
    if (f.objetivo.trim().length < 10) return 'Escreva o objetivo.';
    if (!this.ativos().length) return 'Informe os ativos.';
    if (this.ativos().length > 12) return 'Use no máximo 12 ativos.';
    if (!f.inicio) return 'Informe a data.';
    if ((f.partida === 'CAPITAL' || f.partida === 'ALOCACAO') && !(Number(f.capital) >= 1000)) return 'Capital mínimo de R$ 1.000.';
    if (f.partida === 'ALOCACAO' && !this.ativos().some((t) => Number(f.alocacao[t]) > 0)) return 'Informe os percentuais.';
    if (f.partida === 'CENARIO' && !f.cenarioId) return 'Escolha o cenário.';
    return null;
  });

  constructor() {
    this.tela.usar({
      titulo: () => 'Agente',
      principal: () => (this.config.value() && this.visao() === 'pesquisas' && this.lista.value()?.pesquisas.length ? { rotulo: 'Nova pesquisa', icone: 'mais', fn: () => this.abrirNova() } : null),
    });
    acompanhar(() => !!this.lista.value()?.pesquisas.some((p) => emAndamento(p.estado)), () => this.lista.reload(), 5000);
    // "Nova a partir desta": abre o formulário com o plano da pesquisa de origem
    effect(() => {
      const p = this.origem.value();
      if (p) untracked(() => (this.form.set(this.copiar(p)), this.folha.set(true), void this.router.navigate([], { queryParams: {}, replaceUrl: true })));
    });
  }

  protected mudarVisao(v: Visao) {
    void this.router.navigate([], { queryParams: v === 'conversa' ? { ver: v } : {}, replaceUrl: true });
  }
  private espera?: ReturnType<typeof setTimeout>;
  protected buscar(t: string) {
    this.busca.set(t);
    clearTimeout(this.espera);
    this.espera = setTimeout(() => (this.termo.set(t.trim()), this.pagina.set(0)), 300);
  }

  protected set(d: Partial<Formulario>) {
    this.form.update((f) => ({ ...f, ...d }));
  }
  protected definirParte(ticker: string, v: string) {
    this.set({ alocacao: { ...this.form().alocacao, [ticker]: v } });
  }
  protected alternarTipo(t: string) {
    const l = this.form().tipos;
    this.set({ tipos: l.includes(t) ? l.filter((x) => x !== t) : [...l, t] });
  }
  protected abrirNova() {
    if (this.form().origemId) this.form.set(formularioVazio());
    this.erro.set(null);
    this.folha.set(true);
  }

  private copiar(p: DetalhePesquisa): Formulario {
    const { plano } = p;
    const q = plano.partida;
    return {
      origemId: p.id, nome: `${p.nome} (nova)`.slice(0, 120), objetivo: p.objetivo, ativos: plano.universo.join(', '), partida: q.tipo, capital: 'capital' in q ? `${q.capital}` : '100000',
      cenarioId: q.tipo === 'CENARIO' ? `${q.cenarioId}` : '', alocacao: q.tipo === 'ALOCACAO' ? Object.fromEntries(q.alocacao.map((a) => [a.ticker, `${a.percentual}`])) : {},
      inicio: plano.inicio, tipos: plano.tipos,
      minimo: `${plano.politicas.valorMinimoOperacao}`, residual: `${plano.politicas.cotaResidual}`, carencia: `${plano.politicas.carenciaVendaDias}`, custo: `${plano.politicas.custoOperacaoPct}`, caixa: `${plano.politicas.caixaPctCdi}`,
      queda: `${plano.criterios.drawdownMaximoPct}`, manter: plano.criterios.superarManter, cdi: plano.criterios.superarCdi, operacoes: `${plano.criterios.minimoOperacoes}`,
      giro: `${plano.criterios.giroMaximoAnual ?? ''}`, peso: `${plano.criterios.pesoMaximoAtivoPct ?? ''}`, gasto: `${plano.limites.custoUsd}`, experimentos: `${plano.limites.experimentos}`,
    };
  }

  private partida(f: Formulario): PartidaPesquisa {
    if (f.partida === 'CAPITAL') return { tipo: 'CAPITAL', capital: Number(f.capital) };
    if (f.partida === 'CENARIO') return { tipo: 'CENARIO', cenarioId: Number(f.cenarioId) };
    if (f.partida === 'REAL') return { tipo: 'REAL' };
    return { tipo: 'ALOCACAO', capital: Number(f.capital), alocacao: this.ativos().map((ticker) => ({ ticker, percentual: Number(f.alocacao[ticker]) || 0 })).filter((a) => a.percentual > 0) };
  }

  protected async criar() {
    const f = this.form();
    this.salvando.set(true);
    this.erro.set(null);
    try {
      const p = await this.agente.criar({
        nome: f.nome.trim().length >= 3 ? f.nome.trim() : resumir(f.objetivo), objetivo: f.objetivo.trim(), origemId: f.origemId,
        plano: {
          universo: this.ativos(), partida: this.partida(f), inicio: f.inicio, tipos: f.tipos,
          politicas: { valorMinimoOperacao: Number(f.minimo) || 100, cotaResidual: Math.round(Number(f.residual) || 0), carenciaVendaDias: Math.round(Number(f.carencia) || 0), custoOperacaoPct: Number(f.custo) || 0, caixaPctCdi: Number(f.caixa) || 0 },
          criterios: { drawdownMaximoPct: Number(f.queda) || 20, superarManter: f.manter, superarCdi: f.cdi, minimoOperacoes: Math.round(Number(f.operacoes) || 0), giroMaximoAnual: Number(f.giro) || null, pesoMaximoAtivoPct: Number(f.peso) || null },
        },
        limites: { ...(Number(f.gasto) ? { custoUsd: Number(f.gasto) } : {}), ...(Number(f.experimentos) ? { experimentos: Math.round(Number(f.experimentos)) } : {}) },
      });
      this.folha.set(false);
      this.form.set(formularioVazio());
      await this.router.navigate(['/laboratorio/agente', p.id]);
    } catch (e) {
      this.erro.set(msgErro(e));
    } finally {
      this.salvando.set(false);
    }
  }
}
