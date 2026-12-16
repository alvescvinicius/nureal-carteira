import { Component, computed, DestroyRef, effect, inject, input, signal, untracked } from '@angular/core';
import { msgErro } from '../core/api.service';
import { recurso } from '../core/atualizacao';
import {
  Campo, CenarioResumo, ConfigBacktest, Estrategia, EstrategiaDoCenario, LAB, LaboratorioService, ResultadoBacktest, resumoParametros, TipoEstrategia,
} from '../core/laboratorio';
import { ExplicacaoComponent } from './explicacao.component';
import { FORMATOS, hojeISO, sinalClasse } from './formatos';
import { OtimizadorComponent } from './otimizador.component';
import { ParametrosComponent } from './parametros.component';
import { ResultadoBacktestComponent } from './resultado-backtest.component';
import { VariacoesComponent } from './variacoes.component';

type Partida = 'CENARIO' | 'REAL' | 'CAPITAL';
type Params = Record<string, unknown>;

/** Espera depois da última mudança antes de simular de novo. */
const ESPERA_MS = 800;

/**
 * Backtest do cenário: uma visão isolada. Parte das estratégias ativas do cenário e recalcula sozinha quando uma
 * estratégia é ligada, desligada, adicionada ou tem os parâmetros alterados. Nada muda no cenário até "Aplicar ao cenário".
 */
@Component({
  selector: 'app-backtest',
  imports: [ResultadoBacktestComponent, ParametrosComponent, ExplicacaoComponent, VariacoesComponent, OtimizadorComponent, ...FORMATOS],
  template: `
    <div class="bt-montagem">
      <div class="placar" aria-live="polite" [class.velho]="rodando()">
        @if (r(); as x) {
          <div><span>Com estratégias</span><strong [class]="cls(x.comEstrategias.metricas?.rentabilidade)">{{ x.comEstrategias.metricas?.rentabilidade | pct: true }}</strong></div>
          <div><span>Sem estratégias</span><strong>{{ x.semEstrategias.metricas?.rentabilidade | pct: true }}</strong></div>
          <div><span>CDI</span><strong>{{ x.comEstrategias.metricas?.cdiPeriodo | pct: true }}</strong></div>
        } @else { <div><span>Resultado</span><strong>{{ rodando() ? 'Simulando…' : '—' }}</strong></div> }
      </div>

      <section class="card">
        <h2>Simulação</h2>
        <p class="pequeno suave">Ligue, desligue, altere ou adicione estratégias e o resultado se refaz sozinho. <strong>Nada muda no cenário</strong> até você aplicar.</p>
        <div class="campo"><label>Período</label>
          <div class="chips">
            @for (j of janelas; track j.meses) { <button class="chip" type="button" [class.ativo]="!dataLivre() && inicio() === dataDe(j.meses)" (click)="dataLivre.set(false); inicio.set(dataDe(j.meses))">{{ j.rotulo }}</button> }
            <button class="chip" type="button" [class.ativo]="dataLivre()" (click)="dataLivre.set(true)">Outra data</button>
          </div>
        </div>
        @if (dataLivre()) {
          <div class="campo" style="margin-top: 10px"><label for="bt-inicio">Desde</label>
            <input id="bt-inicio" type="date" [max]="hoje" [value]="inicio()" #di (change)="inicio.set(di.value)" /></div>
        }
        <details class="nota"><summary>Ponto de partida: {{ rotuloPartida[partida()] }}</summary>
          <div class="form-linha" style="margin-top: 8px">
            <div class="campo"><label for="bt-partida">Começar com</label>
              <select id="bt-partida" #pa (change)="partida.set($any(pa.value))">
                @for (p of partidas; track p) { <option [value]="p" [selected]="partida() === p">{{ rotuloPartida[p] }}</option> }
              </select>
            </div>
            @if (partida() === 'CAPITAL') {
              <div class="campo"><label for="bt-cap">Capital (R$)</label><input id="bt-cap" type="number" inputmode="decimal" min="0" step="1000" [value]="capital()" #cp (input)="capital.set(+cp.value)" /></div>
            }
          </div>
          <p class="pequeno suave" style="margin-top: 6px">As posições são compradas aos preços da data de início. Os fechamentos vêm da brapi (plano gratuito: cerca de 3 meses) e o CDI, do Banco Central.</p>
        </details>
      </section>

      <section class="card">
        <div class="linha-dupla" style="margin-bottom: 6px">
          <h2 style="margin: 0">Estratégias</h2>
          <button class="btn btn-mini" type="button" (click)="alternarAdicionar()">{{ adicionando() ? 'Fechar' : '+ Adicionar' }}</button>
        </div>

        @if (adicionando()) {
          <div class="painel">
            @if (disponiveis().length) {
              <div class="campo"><label>Já cadastradas</label>
                <div class="chips">
                  @for (d of disponiveis(); track d.versaoId) { <button class="chip" type="button" (click)="incluir(d.versaoId)">+ {{ d.nome }}</button> }
                </div>
              </div>
            }
            @if (!criando()) {
              <button class="btn" type="button" style="margin-top: 10px" (click)="abrirNova()">Criar uma nova</button>
            } @else {
              <h3 style="margin-top: 14px">Nova estratégia</h3>
              <div class="form-linha">
                <div class="campo"><label for="bn-nome">Nome</label><input id="bn-nome" type="text" maxlength="120" placeholder="ex.: Escalonada IVVB11" [value]="nova().nome" #nn (input)="nova.set({ ...nova(), nome: nn.value })" /></div>
                <div class="campo"><label for="bn-tipo">Tipo</label>
                  <select id="bn-tipo" #nt (change)="escolherTipo(nt.value)">
                    @for (t of tipos.value() ?? []; track t.tipo) { <option [value]="t.tipo" [selected]="nova().tipo === t.tipo">{{ t.nome }}</option> }
                  </select></div>
              </div>
              @if (tipoDe(nova().tipo); as t) {
                <p class="pequeno suave" style="margin: 8px 0">{{ t.descricao }}</p>
                <app-parametros [campos]="t.campos" [valor]="nova().parametros" (valorChange)="nova.set({ ...nova(), parametros: $event })" />
                <app-explicacao [tipo]="t.tipo" [parametros]="nova().parametros" />
              }
              <div class="acoes" style="margin-top: 12px">
                <button class="btn btn-primario" type="button" (click)="criarNova()" [disabled]="ocupado() || !nova().nome.trim()">Criar e simular</button>
                <button class="btn" type="button" (click)="criando.set(false)">Cancelar</button>
              </div>
              <p class="pequeno suave" style="margin-top: 8px">Ela fica salva na sua lista de estratégias, mas só entra no cenário se você aplicar.</p>
            }
          </div>
        }

        <ul class="estrategias">
          @for (e of cartoes(); track e.versaoId) {
            <li [class.desligada]="!e.ligada">
              <div class="topo">
                <label class="chave"><input type="checkbox" role="switch" [checked]="e.ligada" (change)="alternar(e.versaoId)" [attr.aria-label]="'Usar ' + e.nome + ' na simulação'" /><span></span></label>
                <div class="nome-estr"><strong>{{ e.nome }}</strong>
                  <div class="pequeno suave">{{ e.tipo?.nome }}</div></div>
                <button class="btn btn-mini" type="button" (click)="alternarEdicao(e.versaoId)" [attr.aria-expanded]="editando() === e.versaoId">{{ editando() === e.versaoId ? 'Fechar' : 'Editar' }}</button>
              </div>
              @if (e.ajustada || !e.noCenario || !e.ligada) {
                <div class="selos">
                  @if (e.ajustada) { <span class="badge badge-aviso">alterada</span> }
                  @if (!e.noCenario) { <span class="badge badge-ok">só na simulação</span> }
                  @else if (!e.ligada) { <span class="badge">fora da simulação</span> }
                </div>
              }
              @if (editando() !== e.versaoId) { <p class="pequeno suave resumo-estr">{{ e.resumo }}</p> }
              @else if (e.tipo) {
                <div class="painel">
                  <app-parametros [campos]="e.tipo.campos" [valor]="e.parametros" (valorChange)="ajustar(e.versaoId, $event)" />
                  <app-explicacao [tipo]="e.tipo.tipo" [parametros]="e.parametros" [compacto]="true" />
                  @if (e.ligada && numericos(e.tipo.campos).length) {
                    <details class="nota"><summary>Comparar vários valores de um parâmetro</summary>
                      <div class="chips" style="margin-top: 8px">
                        @for (c of numericos(e.tipo.campos); track c.chave) {
                          <button class="chip" type="button" [class.ativo]="testando() === c.chave" (click)="testando.set(testando() === c.chave ? null : c.chave)">{{ c.rotulo }}</button>
                        }
                      </div>
                      @for (c of numericos(e.tipo.campos); track c.chave) {
                        @if (testando() === c.chave) {
                          <app-variacoes [config]="config()" [versaoId]="e.versaoId" [campo]="c" [parametros]="e.parametros" (usar)="ajustarValor(e.versaoId, e.parametros, c.chave, $event)" />
                        }
                      }
                    </details>
                  }
                  @if (e.ajustada) {
                    <div class="acoes" style="margin-top: 12px">
                      <button class="btn btn-mini" type="button" (click)="desfazer(e.versaoId)">Desfazer alterações</button>
                      <button class="btn btn-mini" type="button" (click)="salvarNaEstrategia(e.versaoId)" [disabled]="ocupado()">Salvar na estratégia</button>
                    </div>
                  }
                  @if (!e.noCenario) { <button class="btn-link pequeno" style="margin-top: 12px" type="button" (click)="tirar(e.versaoId)">Tirar da lista</button> }
                </div>
              }
            </li>
          } @empty { <li class="vazio">Nenhuma estratégia ainda. Toque em "+ Adicionar" para testar uma.</li> }
        </ul>

        @if (temMudancas()) {
          <div class="aplicar">
            <strong>Diferente do cenário</strong>
            <ul class="lista-simples pequeno">
              @for (x of mudancas().alteradas; track x.versaoId) { <li>Alterar parâmetros de {{ x.nome }}</li> }
              @for (x of mudancas().novas; track x.versaoId) { <li>Adicionar {{ x.nome }}{{ x.ajustada ? ' com os parâmetros novos' : '' }}</li> }
              @for (x of mudancas().removidas; track x.versaoId) { <li>Desativar {{ x.nome }}</li> }
            </ul>
            @if (outrosAfetados().length) {
              <p class="pequeno" style="color: var(--ambar)">Os parâmetros são da estratégia: a alteração também vale em {{ outrosAfetados().join(', ') }}.</p>
            }
            <div class="form-linha" style="margin-top: 8px">
              <div class="campo"><label for="bt-desde">Quando aplicar, valer</label>
                <select id="bt-desde" #de (change)="desde.set($any(de.value))">
                  <option value="inicio" [selected]="desde() === 'inicio'">Desde o começo (refaz o cenário)</option>
                  <option value="hoje" [selected]="desde() === 'hoje'">Daqui para frente</option>
                </select></div>
              <button class="btn btn-primario" type="button" (click)="aplicar()" [disabled]="ocupado()">{{ ocupado() ? 'Aplicando…' : 'Aplicar ao cenário' }}</button>
              <button class="btn" type="button" (click)="descartar()" [disabled]="ocupado()">Descartar</button>
            </div>
          </div>
        }
        @if (msg(); as m) { <div class="aviso" [class]="m.tipo" style="margin: 12px 0 0">{{ m.texto }}</div> }
      </section>
    </div>

    <section class="card" [class.velho]="rodando()">
      <div class="linha-dupla">
        <h2 style="margin: 0">Resultado</h2>
        <button class="btn btn-mini" type="button" (click)="simular()" [disabled]="rodando() || !config()">{{ rodando() ? 'Simulando…' : 'Atualizar' }}</button>
      </div>
      @if (!config() && carregado()) { <p class="vazio">Ligue ao menos uma estratégia e confira a data e o capital.</p> }
      @if (erro(); as e) { <div class="aviso aviso-erro" style="margin-top: 10px">{{ e }}</div> }
      <app-resultado-backtest [r]="r()" />
    </section>

    <details class="card recolhivel">
      <summary><h2>Encontrar a melhor estratégia</h2></summary>
      <p class="pequeno suave">Testa centenas de combinações no mesmo período e ponto de partida. "Usar" cria a estratégia e a coloca nesta simulação.</p>
      <app-otimizador [config]="configSemEstrategias()" [ativosSugeridos]="ativos()" [tiposEstrategia]="tipos.value() ?? []" (escolher)="usarOtimizada($event)" />
    </details>
  `,
  styles: `
    .placar { display: flex; gap: 8px; margin-bottom: 14px; padding: 10px 16px; border-radius: var(--raio); background: var(--nureal-preto); color: #fff; }
    .placar > div { flex: 1 1 0; min-width: 0; }
    .placar span { display: block; font-size: 11px; color: rgba(255, 255, 255, 0.66); white-space: nowrap; }
    .placar strong { font-size: 17px; font-variant-numeric: tabular-nums; letter-spacing: -0.02em; }
    .placar .pos { color: #74e086; }
    .placar .neg { color: #ff9a8c; }
    .velho { opacity: 0.65; transition: opacity 0.2s; }
    .placar.velho { opacity: 1; }
    .placar.velho strong { opacity: 0.5; }
    .painel { margin-top: 10px; padding: 14px; border-radius: var(--raio-p); background: var(--bg); }
    .estrategias { list-style: none; margin: 0; padding: 0; }
    .estrategias li { padding: 14px 0; border-bottom: 1px solid var(--borda); }
    .estrategias li:last-child { border-bottom: none; }
    .estrategias li.desligada .nome-estr, .estrategias li.desligada .resumo-estr { opacity: 0.5; }
    .topo { display: flex; align-items: center; gap: 12px; }
    .nome-estr { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .selos { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0 0 56px; }
    .resumo-estr { margin: 6px 0 0 56px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .chave { position: relative; flex: none; width: 44px; height: 26px; cursor: pointer; }
    .chave input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
    .chave span { display: block; width: 44px; height: 26px; border-radius: 999px; background: var(--borda-forte); transition: background 0.15s; pointer-events: none; }
    .chave span::after { content: ''; position: absolute; top: 3px; left: 3px; width: 20px; height: 20px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25); transition: transform 0.15s; }
    .chave input:checked + span { background: var(--nureal-verde); }
    .chave input:checked + span::after { transform: translateX(18px); }
    .chave input:focus-visible + span { box-shadow: 0 0 0 3px rgba(22, 155, 43, 0.3); }
    .aplicar { margin-top: 14px; padding: 14px; border: 1px solid var(--nureal-verde); border-radius: var(--raio-p); }
    .aplicar ul { margin: 6px 0; }
    @media (max-width: 860px) {
      .placar { position: sticky; top: calc(108px + env(safe-area-inset-top)); z-index: 15; padding: 8px 14px; margin-bottom: 12px; }
      .placar strong { font-size: 15px; }
    }
  `,
})
export class BacktestComponent {
  readonly cenarioId = input.required<number>();
  /** Estratégias ativas no cenário: de onde a simulação parte. */
  readonly doCenario = input<EstrategiaDoCenario[]>([]);

  private readonly lab = inject(LaboratorioService);
  private readonly estrategias = recurso<Estrategia[]>(() => `${LAB}/estrategias`);
  private readonly cenarios = recurso<CenarioResumo[]>(() => `${LAB}/carteiras`);
  protected readonly tipos = recurso<TipoEstrategia[]>(() => `${LAB}/estrategias/tipos`);
  protected readonly cls = sinalClasse;
  protected readonly hoje = hojeISO();
  protected readonly janelas = [{ meses: 1, rotulo: '1 mês' }, { meses: 3, rotulo: '3 meses' }, { meses: 6, rotulo: '6 meses' }, { meses: 12, rotulo: '12 meses' }];
  protected readonly partidas: Partida[] = ['CENARIO', 'REAL', 'CAPITAL'];
  protected readonly rotuloPartida: Record<Partida, string> = {
    CENARIO: 'posições atuais deste cenário', REAL: 'carteira real naquela data', CAPITAL: 'capital em caixa',
  };

  protected readonly inicio = signal(this.dataDe(3));
  protected readonly dataLivre = signal(false);
  protected readonly partida = signal<Partida>('CENARIO');
  protected readonly capital = signal(100000);

  /** O que está ligado na simulação, o que foi trazido só para ela e os parâmetros alterados só nela (por versaoId). */
  private readonly ligadas = signal<number[]>([]);
  private readonly trazidas = signal<number[]>([]);
  private readonly ajustes = signal<Record<number, Params>>({});

  protected readonly editando = signal<number | null>(null);
  protected readonly testando = signal<string | null>(null);
  protected readonly adicionando = signal(false);
  protected readonly criando = signal(false);
  protected readonly nova = signal<{ nome: string; tipo: string; parametros: Params }>({ nome: '', tipo: 'VENDA_ESCALONADA', parametros: {} });
  protected readonly desde = signal<'inicio' | 'hoje'>('inicio');
  protected readonly rodando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly erro = signal<string | null>(null);
  protected readonly msg = signal<{ tipo: string; texto: string } | null>(null);
  protected readonly r = signal<ResultadoBacktest | null>(null);

  private readonly idsCenario = computed(() => this.doCenario().map((e) => e.versaoId));
  private readonly chaveCenario = computed(() => [...this.idsCenario()].sort((a, b) => a - b).join(','));
  protected readonly carregado = computed(() => !!this.estrategias.value() && !!this.tipos.value());

  private readonly catalogo = computed(() =>
    (this.estrategias.value() ?? []).filter((e) => e.atual).map((e) => ({ id: e.id, versaoId: e.atual!.id, nome: e.nome, tipo: e.tipo, parametros: e.atual!.parametros as Params })),
  );
  protected readonly cartoes = computed(() => {
    const noCenario = new Set(this.idsCenario());
    const ids = [...new Set([...noCenario, ...this.trazidas()])];
    return ids.flatMap((versaoId) => {
      const e = this.catalogo().find((x) => x.versaoId === versaoId);
      if (!e) return [];
      const tipo = this.tipoDe(e.tipo);
      const parametros = this.ajustes()[versaoId] ?? e.parametros;
      return [{
        id: e.id, versaoId, nome: e.nome, tipo, parametros, resumo: resumoParametros(tipo, parametros),
        ajustada: !!this.ajustes()[versaoId], noCenario: noCenario.has(versaoId), ligada: this.ligadas().includes(versaoId),
      }];
    });
  });
  protected readonly disponiveis = computed(() => {
    const ja = new Set(this.cartoes().map((c) => c.versaoId));
    return this.catalogo().filter((e) => !ja.has(e.versaoId));
  });

  protected readonly mudancas = computed(() => {
    const c = this.cartoes();
    return {
      alteradas: c.filter((e) => e.noCenario && e.ligada && e.ajustada),
      novas: c.filter((e) => !e.noCenario && e.ligada),
      removidas: c.filter((e) => e.noCenario && !e.ligada),
    };
  });
  protected readonly temMudancas = computed(() => Object.values(this.mudancas()).some((l) => l.length > 0));
  /** Outros cenários que usam as estratégias cujos parâmetros seriam alterados. */
  protected readonly outrosAfetados = computed(() => {
    const m = this.mudancas();
    return this.cenariosQueUsam([...m.alteradas, ...m.novas.filter((e) => e.ajustada)].map((e) => e.id));
  });

  private readonly base = computed<Omit<ConfigBacktest, 'versaoIds'> | null>(() => {
    if (!this.inicio() || (this.partida() === 'CAPITAL' && !(this.capital() > 0))) return null;
    return {
      inicio: this.inicio(), partida: this.partida(),
      cenarioId: this.partida() === 'CENARIO' ? this.cenarioId() : undefined,
      capital: this.partida() === 'CAPITAL' ? this.capital() : undefined,
    };
  });
  protected readonly configSemEstrategias = computed<ConfigBacktest | null>(() => {
    const b = this.base();
    return b && { ...b, versaoIds: [] };
  });
  protected readonly config = computed<ConfigBacktest | null>(() => {
    const b = this.base();
    const usadas = this.cartoes().filter((e) => e.ligada);
    if (!b || !this.carregado() || (b.partida === 'CAPITAL' && !usadas.length)) return null;
    return {
      ...b, versaoIds: usadas.map((e) => e.versaoId),
      parametros: Object.fromEntries(usadas.filter((e) => e.ajustada).map((e) => [String(e.versaoId), e.parametros])),
    };
  });
  /** Muda só quando muda algo que altera o resultado (recarregar a tela não dispara outra simulação). */
  private readonly assinatura = computed(() => {
    const c = this.config();
    return c && JSON.stringify([this.base(), this.cartoes().filter((e) => e.ligada).map((e) => [e.versaoId, e.parametros])]);
  });
  protected readonly ativos = computed(() => this.r()?.evolucaoAtivos ? this.r()!.posicoesFinais.map((p) => p.ticker) : []);

  private pedido = 0;

  constructor() {
    let relogio: ReturnType<typeof setTimeout> | undefined;
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(relogio);
      this.pedido++;
    });
    // Segue o cenário quando as estratégias ativas dele mudam, sem perder o que foi trazido só para a simulação
    effect(() => {
      this.chaveCenario();
      untracked(() => {
        const trazidasLigadas = this.trazidas().filter((v) => this.ligadas().includes(v));
        this.ligadas.set([...new Set([...this.idsCenario(), ...trazidasLigadas])]);
      });
    });
    effect(() => {
      const a = this.assinatura();
      clearTimeout(relogio);
      if (a) relogio = setTimeout(() => void this.simular(), untracked(this.r) ? ESPERA_MS : 0);
    });
  }

  protected dataDe(meses: number): string {
    const d = new Date(`${hojeISO()}T12:00:00`);
    d.setMonth(d.getMonth() - meses);
    return d.toISOString().slice(0, 10);
  }
  protected tipoDe(tipo: string) {
    return this.tipos.value()?.find((t) => t.tipo === tipo);
  }
  protected numericos(campos: Campo[]) {
    return campos.filter((c) => c.tipo === 'numero');
  }
  private cenariosQueUsam(ids: number[]) {
    return (this.cenarios.value() ?? [])
      .filter((c) => c.id !== this.cenarioId() && !c.arquivada && c.estrategias.some((e) => e.ativa && ids.includes(e.estrategiaId)))
      .map((c) => `"${c.nome}"`);
  }

  protected alternar(v: number) {
    this.ligadas.update((l) => (l.includes(v) ? l.filter((x) => x !== v) : [...l, v]));
  }
  protected alternarEdicao(v: number) {
    this.testando.set(null);
    this.editando.update((x) => (x === v ? null : v));
  }
  protected alternarAdicionar() {
    this.adicionando.update((x) => !x);
    this.criando.set(false);
  }
  protected incluir(v: number) {
    this.trazidas.update((l) => [...new Set([...l, v])]);
    this.ligadas.update((l) => [...new Set([...l, v])]);
    this.adicionando.set(false);
  }
  protected tirar(v: number) {
    this.trazidas.update((l) => l.filter((x) => x !== v));
    this.ligadas.update((l) => l.filter((x) => x !== v));
    this.desfazer(v);
    this.editando.set(null);
  }
  /** Guarda os parâmetros só na simulação; voltar aos salvos desfaz a alteração. */
  protected ajustar(v: number, parametros: Params) {
    const salvo = this.catalogo().find((e) => e.versaoId === v)?.parametros;
    if (JSON.stringify(salvo) === JSON.stringify(parametros)) return this.desfazer(v);
    this.ajustes.update((a) => ({ ...a, [v]: parametros }));
  }
  protected ajustarValor(v: number, parametros: Params, chave: string, valor: number) {
    this.ajustar(v, { ...parametros, [chave]: valor });
  }
  protected desfazer(v: number) {
    this.ajustes.update(({ [v]: _, ...resto }) => resto);
  }
  protected descartar() {
    this.ajustes.set({});
    this.trazidas.set([]);
    this.ligadas.set(this.idsCenario());
    this.editando.set(null);
    this.msg.set(null);
  }

  protected abrirNova() {
    if (!Object.keys(this.nova().parametros).length) this.escolherTipo(this.nova().tipo);
    this.criando.set(true);
  }
  protected escolherTipo(tipo: string) {
    this.nova.update((n) => ({ ...n, tipo, parametros: structuredClone(this.tipoDe(tipo)?.padrao ?? {}) as Params }));
  }
  protected criarNova() {
    return this.gravar(async () => {
      const n = this.nova();
      await this.criarETrazer(n);
      this.nova.set({ nome: '', tipo: n.tipo, parametros: {} });
      return `"${n.nome.trim()}" criada e incluída na simulação.`;
    });
  }
  protected usarOtimizada(o: { tipo: string; nome: string; parametros: Params }) {
    return this.gravar(async () => {
      await this.criarETrazer(o);
      return `"${o.nome}" criada e incluída na simulação.`;
    });
  }
  private async criarETrazer(d: { nome: string; tipo: string; parametros: Params }) {
    const criada = await this.lab.criarEstrategia({ nome: d.nome.trim(), tipo: d.tipo, parametros: d.parametros });
    this.incluir(criada.versaoId);
    this.criando.set(false);
  }

  protected salvarNaEstrategia(v: number) {
    const e = this.cartoes().find((x) => x.versaoId === v);
    if (!e) return;
    const usam = [...(e.noCenario ? ['este cenário'] : []), ...this.cenariosQueUsam([e.id])];
    if (usam.length && !confirm(`Salvar os parâmetros novos em "${e.nome}"?\n\nIsso refaz desde o começo: ${usam.join(', ')}.`)) return;
    return this.gravar(async () => {
      await this.lab.atualizarEstrategia(e.id, { parametros: e.parametros, reprocessar: true });
      this.desfazer(v);
      return `Parâmetros salvos em "${e.nome}".`;
    }, true);
  }

  /** Leva para o cenário o que está diferente na simulação. */
  protected aplicar() {
    const { alteradas, novas, removidas } = this.mudancas();
    const desde = this.desde();
    const id = this.cenarioId();
    const ativas = this.doCenario();
    const ceId = (v: number) => ativas.find((e) => e.versaoId === v)!.id;
    return this.gravar(async () => {
      for (const e of removidas) await this.lab.desativarEstrategia(id, ceId(e.versaoId));
      for (const e of alteradas) {
        await this.lab.trocarParametros(id, ceId(e.versaoId), e.parametros, desde);
        this.desfazer(e.versaoId);
      }
      for (const e of novas) {
        if (e.ajustada) {
          await this.lab.atualizarEstrategia(e.id, { parametros: e.parametros, reprocessar: desde === 'inicio' });
          this.desfazer(e.versaoId);
        }
        await this.lab.adicionarEstrategia(id, e.versaoId, desde);
      }
      if (desde === 'inicio' && removidas.length && !alteradas.length && !novas.length) await this.lab.reprocessar(id);
      this.trazidas.set([]);
      this.editando.set(null);
      return desde === 'inicio' ? 'Aplicado: o cenário foi refeito desde o começo.' : 'Aplicado: vale daqui para frente.';
    }, true);
  }

  private async gravar(fn: () => Promise<string>, simularDepois = false) {
    this.ocupado.set(true);
    this.msg.set(null);
    try {
      this.msg.set({ tipo: 'aviso-ok', texto: await fn() });
      if (simularDepois) void this.simular(); // as posições do cenário (ponto de partida) podem ter mudado
    } catch (e) {
      this.msg.set({ tipo: 'aviso-erro', texto: msgErro(e) });
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async simular() {
    const c = this.config();
    if (!c) return;
    const n = ++this.pedido; // só vale a resposta do pedido mais recente
    this.rodando.set(true);
    try {
      const r = await this.lab.backtest(c);
      if (n !== this.pedido) return;
      this.erro.set(null);
      this.r.set(r);
    } catch (e) {
      if (n === this.pedido) this.erro.set(msgErro(e));
    } finally {
      if (n === this.pedido) this.rodando.set(false);
    }
  }
}
