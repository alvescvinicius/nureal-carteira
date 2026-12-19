import { Component, computed, DestroyRef, effect, inject, input, signal, untracked } from '@angular/core';
import { msgErro } from '../core/api.service';
import { recurso } from '../core/atualizacao';
import {
  Campo, CenarioResumo, ConfigBacktest, Estrategia, EstrategiaDoCenario, LAB, LaboratorioService, ResultadoBacktest, resumoParametros, TipoEstrategia,
} from '../core/laboratorio';
import { MESES_BACKTEST, Opcao } from '../core/periodo';
import { TelaService } from '../core/tela.service';
import { ExplicacaoComponent } from './explicacao.component';
import { FolhaComponent } from '../ui/folha.component';
import { FORMATOS, hojeISO, sinalClasse } from '../core/formatos';
import { OtimizadorComponent } from './otimizador.component';
import { CombinacaoEscolhida, CombinadorComponent, EstrategiaCombinavel } from './combinador.component';
import { ParametrosComponent } from './parametros.component';
import { ResultadoBacktestComponent } from './resultado-backtest.component';
import { SegmentosComponent } from '../ui/segmentos.component';
import { VariacoesComponent } from './variacoes.component';
import { FatiaComponent, FatiaForm, fatiaDoForm, formDaFatia } from './fatia.component';

type Partida = 'CENARIO' | 'REAL' | 'CAPITAL';
/** Janela da tela → período salvo (o cartão do cenário refaz o mesmo backtest). */
const PERIODO_DA_JANELA: Record<string, NonNullable<ConfigBacktest['periodo']>> = { '1': '1m', '3': '3m', '6': '6m', '12': '1a' };
const MESES_DO_PERIODO: Record<string, number> = { '1m': 1, '3m': 3, '6m': 6, '1a': 12, '2a': 24, '3a': 36, '5a': 60 };
type Params = Record<string, unknown>;

/** Espera depois da última mudança antes de simular de novo. */
const ESPERA_MS = 800;

/**
 * Backtest do cenário: uma visão isolada. Parte das estratégias ativas do cenário e recalcula sozinha quando uma
 * estratégia é ligada, desligada, adicionada ou tem os parâmetros alterados. Nada muda no cenário até "Aplicar ao cenário".
 */
@Component({
  selector: 'app-backtest',
  imports: [FolhaComponent, SegmentosComponent, ResultadoBacktestComponent, ParametrosComponent, ExplicacaoComponent, VariacoesComponent, OtimizadorComponent, CombinadorComponent, FatiaComponent, ...FORMATOS],
  template: `
    <app-segmentos rotulo="Período do backtest" [opcoes]="janelas" [valor]="janela()" (valorChange)="escolherJanela($event)" />
    <div class="bt-montagem">
      <div class="placar" aria-live="polite" [class.velho]="velho()">
        @if (r(); as x) {
          <div><span>Com estratégias</span><strong [class]="cls(x.comEstrategias.metricas?.rentabilidade)">{{ x.comEstrategias.metricas?.rentabilidade | pct: true }}</strong></div>
          <div><span>Sem estratégias</span><strong>{{ x.semEstrategias.metricas?.rentabilidade | pct: true }}</strong></div>
          <div><span>CDI</span><strong>{{ x.comEstrategias.metricas?.cdiPeriodo | pct: true }}</strong></div>
        } @else { <div><span>Resultado</span><strong>{{ rodando() ? 'Simulando…' : '—' }}</strong></div> }
      </div>

      <section class="card">
        <div class="titulo-lista">
          <h2>Estratégias</h2>
          <button class="btn btn-mini" type="button" (click)="alternarAdicionar()">Adicionar</button>
        </div>
        <ul class="lista quebra">
          @for (e of cartoes(); track e.versaoId) {
            <li class="estr" [class.desligada]="!e.ligada">
              <label class="chave"><input type="checkbox" role="switch" [checked]="e.ligada" (change)="alternar(e.versaoId)" [attr.aria-label]="'Usar ' + e.nome + ' na simulação'" /><span></span></label>
              <button class="item" type="button" (click)="alternarEdicao(e.versaoId)">
                <span class="t">@if (e.id) { <span class="codigo">E{{ e.id }}</span> }{{ e.nome }}</span><span class="v seta">›</span>
                <span class="s" style="grid-column: 1 / -1">
                  @if (e.ajustada) { <span class="badge badge-aviso">alterada</span> }
                  @if (!e.noCenario) { <span class="badge badge-ok">só na simulação</span> }
                  {{ e.tipo?.nome }}</span>
              </button>
            </li>
          } @empty { <li class="sem-nada">Adicione uma estratégia para simular.</li> }
        </ul>
        <div class="campo" style="margin-top: 10px">
          <label for="bt-ativos">Ativos para comprar <span class="suave">(vale para todas as estratégias; separados por vírgula)</span></label>
          <input id="bt-ativos" type="text" style="text-transform: uppercase" placeholder="Vazio = a lista de cada estratégia" [value]="ativosCompra().join(', ')" #ac (change)="setAtivosCompra(ac.value)" />
          <div class="pequeno suave">As estratégias só compram estes ativos. Os outros da carteira continuam nas regras de venda.</div>
        </div>
        <button class="btn-link pequeno partida" type="button" (click)="partindo.set(true)">Começa com {{ rotuloPartida[partida()] }} · mudar</button>
      </section>

      @if (temMudancas()) {
        <section class="card aplicar">
          <div><strong>Simulação diferente do cenário</strong>
            <div class="pequeno suave">{{ mudancas().alteradas.length + mudancas().novas.length + mudancas().removidas.length | plural: 'mudança' : 'mudanças' }}, nada aplicado ainda</div></div>
          <div class="acoes"><button class="btn" type="button" (click)="descartar()" [disabled]="ocupado()">Descartar</button><button class="btn btn-primario" type="button" (click)="aplicando.set(true)">Aplicar</button></div>
        </section>
      }
    </div>

    <section class="card" [class.velho]="velho()">
      <div class="titulo-lista">
        <h2>Resultado</h2>
        <button class="btn btn-mini" type="button" (click)="simular()" [disabled]="rodando() || !config()">{{ rodando() ? 'Simulando…' : 'Simular de novo' }}</button>
      </div>
      @if (!config() && carregado()) { <p class="vazio">Ligue ao menos uma estratégia e confira a data e o capital.</p> }
      @if (erro(); as e) { <div class="aviso aviso-erro" style="margin-top: 10px">{{ e }}</div> }
      <app-resultado-backtest [r]="r()" />
    </section>

    <details class="card recolhivel">
      <summary><h2>Encontrar a melhor estratégia</h2></summary>
      <app-segmentos rotulo="Como procurar" [opcoes]="modosBusca" [valor]="modoBusca()" (valorChange)="modoBusca.set($event)" />
      @if (modoBusca() === 'combinar') {
        <p class="pequeno suave">Roda todas as combinações possíveis das suas estratégias salvas sobre os ativos da carteira, no mesmo período e ponto de partida, e pode testar também os parâmetros de cada uma.
          "Usar" coloca a combinação nesta simulação e abre "Aplicar ao cenário".</p>
        <app-combinador [config]="configSemEstrategias()" [situacao]="situacao()" [estrategias]="combinaveis()" [atuais]="idsCenario()" [tipos]="tipos.value() ?? []" (escolher)="usarCombinacao($event)" />
      } @else {
        <p class="pequeno suave">Testa centenas de combinações de parâmetros de cada tipo no mesmo período e ponto de partida. "Usar" cria a estratégia e a coloca nesta simulação.</p>
        <app-otimizador [config]="configSemEstrategias()" [situacao]="situacao()" [ativosSugeridos]="ativos()" [tiposEstrategia]="tipos.value() ?? []" (escolher)="usarOtimizada($event)" />
      }
    </details>

    @if (partindo()) {
      <app-folha titulo="Ponto de partida" (fechar)="partindo.set(false)">
        <div class="campo"><label for="bt-partida">Começar com</label>
          <select id="bt-partida" #pa (change)="partida.set($any(pa.value))">
            @for (p of partidas; track p) { <option [value]="p" [selected]="partida() === p">{{ rotuloPartida[p] }}</option> }
          </select></div>
        @if (partida() === 'CAPITAL') {
          <div class="campo"><label for="bt-cap">Capital (R$)</label><input id="bt-cap" type="number" inputmode="decimal" min="0" step="1000" [value]="capital()" #cp (input)="capital.set(+cp.value)" /></div>
        }
        <div class="campo"><label for="bt-inicio">Desde</label><input id="bt-inicio" type="date" [max]="hoje" [value]="inicio()" #di (change)="inicio.set(di.value)" /></div>
        <p class="pequeno suave" style="margin-top: 10px">As posições são compradas aos preços da data de início. O fim é sempre o último pregão.</p>
        <div rodape class="acoes"><button class="btn btn-primario" type="button" (click)="partindo.set(false)">Pronto</button></div>
      </app-folha>
    }

    @if (aberta(); as e) {
      <app-folha [titulo]="e.nome" (fechar)="editando.set(null)">
        <div class="placar placar-folha" aria-live="polite" [class.velho]="velho()">
          @if (r(); as x) {
            <div><span>Com estratégias</span><strong [class]="cls(x.comEstrategias.metricas?.rentabilidade)">{{ x.comEstrategias.metricas?.rentabilidade | pct: true }}</strong></div>
            <div><span>Sem estratégias</span><strong>{{ x.semEstrategias.metricas?.rentabilidade | pct: true }}</strong></div>
            <div><span>CDI</span><strong>{{ x.comEstrategias.metricas?.cdiPeriodo | pct: true }}</strong></div>
          } @else { <div><span>Resultado</span><strong>{{ rodando() ? 'Simulando…' : '—' }}</strong></div> }
          @if (velho()) { <span class="calculando">simulando…</span> }
        </div>
        @if (e.tipo; as t) {
          <app-parametros [campos]="t.campos" [valor]="e.parametros" (valorChange)="ajustar(e.versaoId, $event)" />
          <app-explicacao [tipo]="t.tipo" [parametros]="e.parametros" [compacto]="true" />
          @if (e.ligada && numericos(t.campos).length) {
            <details class="nota"><summary>Comparar vários valores de um parâmetro</summary>
              <div class="chips" style="margin-top: 8px">
                @for (c of numericos(t.campos); track c.chave) {
                  <button class="chip" type="button" [class.ativo]="testando() === c.chave" (click)="testando.set(testando() === c.chave ? null : c.chave)">{{ c.rotulo }}</button>
                }
              </div>
              @for (c of numericos(t.campos); track c.chave) {
                @if (testando() === c.chave) {
                  <app-variacoes [config]="config()" [versaoId]="e.versaoId" [campo]="c" [parametros]="e.parametros" (usar)="ajustarValor(e.versaoId, e.parametros, c.chave, $event)" />
                }
              }
            </details>
          }
        }
        @if (e.ligada) {
          <div style="margin-top: 14px"><app-fatia id="bt-fatia" [valor]="e.fatia" (valorChange)="ajustarFatia(e.versaoId, $event)" /></div>
          <p class="pequeno suave">A fatia aqui vale só para a simulação. Para usar no cenário, defina-a na estratégia, na aba Estratégias.</p>
          @if (parteDe(e.versaoId); as pt) {
            <p class="pequeno" style="margin-top: 6px">Na simulação, a fatia recebeu {{ pt.recebido | brl }} e terminou com {{ pt.patrimonio | brl }}
              (<span [class]="cls(pt.resultado)">{{ pt.resultado | brl: true }}@if (pt.metricas) { · {{ pt.metricas.rentabilidade | pct: true }} }</span>).</p>
          }
        }
        <ul class="menu-acoes" style="margin-top: 8px">
          @if (e.ajustada) {
            <li><button type="button" (click)="desfazer(e.versaoId)">Desfazer alterações</button></li>
            <li><button type="button" (click)="salvarNaEstrategia(e.versaoId)" [disabled]="ocupado()">Salvar na estratégia<small>Vale em todos os cenários que a usam</small></button></li>
          }
          @if (!e.noCenario) { <li><button type="button" class="perigo" (click)="tirar(e.versaoId)">Tirar da simulação</button></li> }
        </ul>
        <div rodape class="acoes"><button class="btn btn-primario" type="button" (click)="editando.set(null)">Pronto</button></div>
      </app-folha>
    }

    @if (adicionando()) {
      <app-folha [titulo]="criando() ? 'Nova estratégia' : 'Adicionar à simulação'" (fechar)="adicionando.set(false)">
        @if (!criando()) {
          <ul class="menu-acoes">
            @for (d of disponiveis(); track d.versaoId) { <li><button type="button" (click)="incluir(d.versaoId)">{{ d.nome }}<small>{{ tipoDe(d.tipo)?.nome }}</small></button></li> }
            <li><button type="button" (click)="abrirNova()" style="color: var(--cor-acao-forte)">Criar uma nova</button></li>
          </ul>
        } @else {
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
          <p class="pequeno suave" style="margin-top: 8px">Fica salva na sua lista, mas só entra no cenário se você aplicar.</p>
        }
        <div rodape class="acoes">
          @if (criando()) {
            <button class="btn" type="button" (click)="criando.set(false)">Voltar</button>
            <button class="btn btn-primario" type="button" (click)="criarNova()" [disabled]="ocupado() || !nova().nome.trim()">Criar e simular</button>
          } @else { <button class="btn" type="button" (click)="adicionando.set(false)">Cancelar</button> }
        </div>
      </app-folha>
    }

    @if (aplicando()) {
      <app-folha titulo="Aplicar ao cenário" (fechar)="aplicando.set(false)">
        <ul class="lista-simples">
          @for (x of mudancas().alteradas; track x.versaoId) { <li>Alterar parâmetros de {{ x.nome }}</li> }
          @for (x of mudancas().novas; track x.versaoId) { <li>Adicionar {{ x.nome }}{{ x.ajustada ? ' com os parâmetros novos' : '' }}</li> }
          @for (x of mudancas().removidas; track x.versaoId) { <li>Desativar {{ x.nome }}</li> }
          @if (mudaCenario() && ajusteCenario(); as a) {
            <li>Valor mínimo por operação: R$ {{ a.valorMinimoOperacao }} · dinheiro das vendas volta a comprar {{ a.carenciaVendaDias }} dias após liquidar
              <button class="btn-link pequeno" type="button" (click)="ajusteCenario.set(null)">não mudar</button></li>
          }
        </ul>
        @if (outrosAfetados().length) { <p class="pequeno" style="color: var(--cor-alerta); margin-top: 10px">A alteração de parâmetros também vale em {{ outrosAfetados().join(', ') }}.</p> }
        <div class="campo" style="margin-top: 14px"><label for="bt-desde">Valer</label>
          <select id="bt-desde" #de (change)="desde.set($any(de.value))">
            <option value="inicio" [selected]="desde() === 'inicio'">Desde o começo (refaz o cenário)</option>
            <option value="hoje" [selected]="desde() === 'hoje'">Daqui para frente</option>
          </select></div>
        <div rodape class="acoes"><button class="btn btn-primario" type="button" (click)="aplicar()" [disabled]="ocupado()">{{ ocupado() ? 'Aplicando…' : 'Aplicar ao cenário' }}</button></div>
      </app-folha>
    }
  `,
  styles: `
    .placar { display: flex; gap: 8px; margin-bottom: 14px; padding: 10px 16px; border-radius: var(--raio); background: var(--gradiente-escuro); color: var(--cor-sobre-escuro); }
    .placar > div { flex: 1 1 0; min-width: 0; }
    .placar span { display: block; font-size: 11px; color: var(--cor-sobre-escuro-suave); white-space: nowrap; }
    .placar strong { font-size: 17px; font-variant-numeric: tabular-nums; letter-spacing: -0.02em; }
    .placar .pos { color: var(--cor-positivo-sobre-escuro); }
    .placar .neg { color: var(--cor-negativo-sobre-escuro); }
    .velho { opacity: 0.65; transition: opacity 0.2s; }
    .placar.velho { opacity: 1; }
    .placar.velho strong { opacity: 0.5; }
    .estr { display: flex; align-items: center; gap: 12px; }
    .estr .item { flex: 1; min-width: 0; }
    .estr.desligada .item { opacity: 0.5; }
    .seta { color: var(--cor-texto-suave); font-size: 20px !important; font-weight: 400 !important; }
    .partida { display: block; min-height: 40px; text-align: left; }
    .chave { position: relative; flex: none; width: 44px; height: 26px; cursor: pointer; }
    .chave input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
    .chave span { display: block; width: 44px; height: 26px; border-radius: 999px; background: var(--cor-borda-forte); transition: background 0.15s; pointer-events: none; }
    .chave span::after { content: ''; position: absolute; top: 3px; left: 3px; width: 20px; height: 20px; border-radius: 50%; background: var(--cor-superficie); box-shadow: var(--sombra-chave); transition: transform 0.15s; }
    .chave input:checked + span { background: var(--cor-acao); }
    .chave input:checked + span::after { transform: translateX(18px); }
    .chave input:focus-visible + span { box-shadow: 0 0 0 3px var(--cor-foco-chave); }
    .aplicar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; border: 1px solid var(--cor-acao) !important; }
    /* No painel de edição: fica preso no alto enquanto os parâmetros rolam, sempre à vista */
    .placar.placar-folha { position: sticky; top: -4px; z-index: 2; margin: 0 -8px 14px; padding: 8px 14px; box-shadow: var(--sombra-alta); }
    .placar-folha .calculando { position: absolute; right: 12px; top: 4px; font-size: 10px; color: var(--cor-sobre-escuro-suave); }
    @media (max-width: 860px) {
      .placar { position: sticky; top: calc(106px + env(safe-area-inset-top)); z-index: 15; padding: 8px 14px; margin-bottom: 12px; }
      .placar strong { font-size: 15px; }
    }
  `,
})
export class BacktestComponent {
  readonly cenarioId = input.required<number>();
  /** Estratégias ativas no cenário: de onde a simulação parte. */
  readonly doCenario = input<EstrategiaDoCenario[]>([]);
  /** Retrato do cenário (posições, caixa, custo, cotações): quando muda, a simulação que parte dele é refeita. */
  readonly situacao = input('');

  private readonly lab = inject(LaboratorioService);
  private readonly estrategias = recurso<Estrategia[]>(() => `${LAB}/estrategias`);
  private readonly cenarios = recurso<CenarioResumo[]>(() => `${LAB}/carteiras`);
  protected readonly tipos = recurso<TipoEstrategia[]>(() => `${LAB}/estrategias/tipos`);
  protected readonly cls = sinalClasse;
  protected readonly hoje = hojeISO();
  protected readonly janelas: Opcao[] = [{ id: '1', rotulo: '1M' }, { id: '3', rotulo: '3M' }, { id: '6', rotulo: '6M' }, { id: '12', rotulo: '12M' }, { id: 'data', rotulo: 'Data' }];
  protected readonly janela = computed(() => this.janelas.find((j) => j.id !== 'data' && this.dataDe(Number(j.id)) === this.inicio())?.id ?? 'data');
  protected escolherJanela(id: string) {
    if (id === 'data') this.partindo.set(true);
    else this.inicio.set(this.dataDe(Number(id)));
  }
  private readonly tela = inject(TelaService);
  protected readonly partindo = signal(false);
  protected readonly aplicando = signal(false);
  protected readonly aberta = computed(() => this.cartoes().find((c) => c.versaoId === this.editando()) ?? null);
  protected readonly partidas: Partida[] = ['CENARIO', 'REAL', 'CAPITAL'];
  protected readonly rotuloPartida: Record<Partida, string> = {
    CENARIO: 'as posições atuais deste cenário', REAL: 'a carteira real naquela data, só com os ativos que você ainda tem', CAPITAL: 'capital em caixa',
  };

  protected readonly inicio = signal(this.dataDe(MESES_BACKTEST));
  protected readonly partida = signal<Partida>('CENARIO');
  protected readonly capital = signal(100000);
  /** Ativos em que todas as estratégias podem comprar nesta simulação (guardado por cenário neste aparelho). */
  protected readonly ativosCompra = signal<string[]>([]);
  private chaveAtivos() {
    return `backtest-ativos-${this.cenarioId()}`;
  }
  protected setAtivosCompra(texto: string) {
    const l = [...new Set(texto.split(/[,;\s]+/).map((t) => t.trim().toUpperCase()).filter(Boolean))];
    this.ativosCompra.set(l);
    try {
      localStorage.setItem(this.chaveAtivos(), JSON.stringify(l));
    } catch {
      /* sem armazenamento: vale só nesta tela */
    }
  }

  /** O que está ligado na simulação, o que foi trazido só para ela e os parâmetros alterados só nela (por versaoId). */
  private readonly ligadas = signal<number[]>([]);
  private readonly trazidas = signal<number[]>([]);
  private readonly ajustes = signal<Record<number, Params>>({});
  /** Fatias alteradas só na simulação (por versaoId); sem entrada = a do cenário. */
  private readonly fatiasAjuste = signal<Record<number, FatiaForm>>({});

  protected readonly editando = signal<number | null>(null);
  protected readonly testando = signal<string | null>(null);
  protected readonly adicionando = signal(false);
  protected readonly criando = signal(false);
  protected readonly nova = signal<{ nome: string; tipo: string; parametros: Params }>({ nome: '', tipo: 'VENDA_ESCALONADA', parametros: {} });
  protected readonly desde = signal<'inicio' | 'hoje'>('inicio');
  protected readonly rodando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly erro = signal<string | null>(null);
  protected readonly r = signal<ResultadoBacktest | null>(null);
  /** Assinatura da configuração que gerou `r`. */
  private readonly assinaturaDoResultado = signal<string | null>(null);

  protected readonly modosBusca: Opcao<'combinar' | 'parametros'>[] = [{ id: 'combinar', rotulo: 'Combinar minhas estratégias' }, { id: 'parametros', rotulo: 'Ajustar parâmetros' }];
  protected readonly modoBusca = signal<'combinar' | 'parametros'>('combinar');
  protected readonly idsCenario = computed(() => this.doCenario().map((e) => e.versaoId));
  private readonly chaveCenario = computed(() => [...this.idsCenario()].sort((a, b) => a - b).join(','));
  protected readonly carregado = computed(() => !!this.estrategias.value() && !!this.tipos.value());

  private readonly catalogo = computed(() =>
    (this.estrategias.value() ?? []).filter((e) => e.atual).map((e) => ({ id: e.id, versaoId: e.atual!.id, nome: e.nome, tipo: e.tipo, parametros: e.atual!.parametros as Params })),
  );
  /** Estratégias salvas que o combinador pode juntar. */
  protected readonly combinaveis = computed<EstrategiaCombinavel[]>(() =>
    (this.estrategias.value() ?? []).filter((e) => e.atual).map((e) => ({ versaoId: e.atual!.id, id: e.id, nome: e.nome, nomeTipo: this.tipoDe(e.tipo)?.nome ?? e.tipo, ativa: e.ativa !== false })),
  );
  protected readonly cartoes = computed(() => {
    const noCenario = new Set(this.idsCenario());
    const ids = [...new Set([...noCenario, ...this.trazidas()])];
    return ids.flatMap((versaoId) => {
      const e = this.catalogo().find((x) => x.versaoId === versaoId);
      if (!e) return [];
      const tipo = this.tipoDe(e.tipo);
      const ajuste = this.ajustes()[versaoId];
      const parametros = ajuste ?? e.parametros;
      return [{
        id: e.id, versaoId, nome: e.nome, tipo, parametros, resumo: resumoParametros(tipo, parametros),
        ajustada: !!ajuste && JSON.stringify(ajuste) !== JSON.stringify(e.parametros), noCenario: noCenario.has(versaoId), ligada: this.ligadas().includes(versaoId),
        fatia: this.fatiasAjuste()[versaoId] ?? formDaFatia(this.doCenario().find((x) => x.versaoId === versaoId)?.fatia),
      }];
    });
  });
  protected readonly disponiveis = computed(() => {
    const ja = new Set(this.cartoes().map((c) => c.versaoId));
    return this.catalogo().filter((e) => !ja.has(e.versaoId));
  });

  /** Valor mínimo por operação e carência das vendas que a busca encontrou ("Usar"), até aplicar ou desfazer. */
  protected readonly ajusteCenario = signal<{ valorMinimoOperacao: number; carenciaVendaDias: number } | null>(null);
  private readonly cenarioAtual = computed(() => {
    const c = this.cenarios.value()?.find((x) => x.id === this.cenarioId());
    return { valorMinimoOperacao: c?.valorMinimoOperacao ?? 0, carenciaVendaDias: c?.carenciaVendaDias ?? 0 };
  });
  protected readonly configCenario = computed(() => this.ajusteCenario() ?? this.cenarioAtual());
  protected readonly mudaCenario = computed(() => {
    const a = this.ajusteCenario();
    const c = this.cenarioAtual();
    return !!a && (a.valorMinimoOperacao !== c.valorMinimoOperacao || a.carenciaVendaDias !== c.carenciaVendaDias);
  });

  protected readonly mudancas = computed(() => {
    const c = this.cartoes();
    return {
      alteradas: c.filter((e) => e.noCenario && e.ligada && e.ajustada),
      novas: c.filter((e) => !e.noCenario && e.ligada),
      removidas: c.filter((e) => e.noCenario && !e.ligada),
    };
  });
  protected readonly temMudancas = computed(() => this.mudaCenario() || Object.values(this.mudancas()).some((l) => l.length > 0));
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
      ativos: this.ativosCompra().length ? this.ativosCompra() : undefined,
      // valor mínimo por operação e carência das vendas: os do cenário (qualquer que seja a partida), ou os que a busca encontrou
      valorMinimoOperacao: this.configCenario().valorMinimoOperacao,
      carenciaVendaDias: this.configCenario().carenciaVendaDias,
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
      fatias: Object.fromEntries(usadas.flatMap((e) => (fatiaDoForm(e.fatia) ? [[String(e.versaoId), fatiaDoForm(e.fatia)]] : []))),
    };
  });
  /** Muda só quando muda algo que altera o resultado (recarregar a tela não dispara outra simulação). */
  private readonly assinatura = computed(() => {
    const c = this.config();
    return c && JSON.stringify([this.base(), this.situacao(), this.cartoes().filter((e) => e.ligada).map((e) => [e.versaoId, e.parametros, fatiaDoForm(e.fatia)])]);
  });
  /** O resultado na tela ainda não é o da configuração escolhida (simulando ou prestes a simular). */
  protected readonly velho = computed(() => this.rodando() || (!!this.r() && this.assinaturaDoResultado() !== this.assinatura()));
  protected readonly ativos = computed(() => this.r()?.evolucaoAtivos ? this.r()!.posicoesFinais.map((p) => p.ticker) : []);

  private pedido = 0;

  constructor() {
    let relogio: ReturnType<typeof setTimeout> | undefined;
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(relogio);
      this.pedido++;
    });
    effect(() => {
      this.cenarioId();
      untracked(() => {
        try {
          const l = JSON.parse(localStorage.getItem(this.chaveAtivos()) ?? '[]');
          this.ativosCompra.set(Array.isArray(l) ? l.filter((t) => typeof t === 'string') : []);
        } catch {
          this.ativosCompra.set([]);
        }
      });
    });
    // Volta com a última configuração usada neste cenário (período, partida, ativos e ajustes), de qualquer aparelho
    let restaurado = false;
    effect(() => {
      const lista = this.cenarios.value();
      if (restaurado || !lista) return;
      restaurado = true;
      const cfg = lista.find((c) => c.id === this.cenarioId())?.configBacktest;
      if (!cfg) return;
      untracked(() => {
        this.configGuardada = JSON.stringify(cfg);
        if (cfg.partida === 'CENARIO' || cfg.partida === 'REAL' || cfg.partida === 'CAPITAL') this.partida.set(cfg.partida);
        if (cfg.capital) this.capital.set(cfg.capital);
        const meses = cfg.periodo ? MESES_DO_PERIODO[cfg.periodo] : undefined;
        if (meses) this.inicio.set(this.dataDe(meses));
        else if (cfg.inicio) this.inicio.set(cfg.inicio);
        if (cfg.ativos) this.ativosCompra.set(cfg.ativos);
        if (cfg.parametros) this.ajustes.set(Object.fromEntries(Object.entries(cfg.parametros).map(([k, v]) => [Number(k), v as Params])));
      });
    });
    // Segue o cenário quando as estratégias ativas dele mudam, sem perder o que foi ligado, desligado ou trazido aqui
    let antes: number[] = [];
    effect(() => {
      this.chaveCenario();
      untracked(() => {
        const ids = this.idsCenario();
        const ligadas = this.ligadas();
        const novas = ids.filter((v) => !antes.includes(v));
        this.ligadas.set([...new Set([...ids, ...this.trazidas()])].filter((v) => novas.includes(v) || ligadas.includes(v)));
        antes = ids;
      });
    });
    effect(() => {
      const a = this.assinatura();
      clearTimeout(relogio);
      if (a) relogio = setTimeout(() => void this.simular(), untracked(this.r) ? ESPERA_MS : 0);
      else untracked(() => this.limpar()); // nada a simular: o resultado anterior não vale mais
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
  protected ajustarFatia(v: number, f: FatiaForm) {
    this.fatiasAjuste.update((a) => ({ ...a, [v]: f }));
  }
  protected parteDe(versaoId: number) {
    return this.velho() ? null : (this.r()?.estrategias.find((x) => x.versaoId === versaoId)?.parte ?? null);
  }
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
  /** Põe na simulação exatamente a combinação escolhida (com os ativos da carteira, se trocados) e abre "Aplicar ao cenário". */
  protected usarCombinacao(c: CombinacaoEscolhida) {
    const noCenario = new Set(this.idsCenario());
    this.trazidas.set(c.versaoIds.filter((v) => !noCenario.has(v)));
    this.ligadas.set([...c.versaoIds]);
    this.ajustes.set(Object.fromEntries(Object.entries(c.parametros).map(([v, p]) => [Number(v), p])));
    this.ajusteCenario.set(c.cenario ?? null);
    this.editando.set(null);
    if (this.temMudancas()) this.aplicando.set(true);
    else this.tela.avisar('Essa já é a combinação do cenário.');
  }
  private async criarETrazer(d: { nome: string; tipo: string; parametros: Params }) {
    const criada = await this.lab.criarEstrategia({ nome: d.nome.trim(), tipo: d.tipo, parametros: d.parametros });
    this.incluir(criada.versaoId);
    this.criando.set(false);
    this.adicionando.set(false);
  }

  protected async salvarNaEstrategia(v: number) {
    const e = this.cartoes().find((x) => x.versaoId === v);
    if (!e) return;
    const usam = [...(e.noCenario ? ['este cenário'] : []), ...this.cenariosQueUsam([e.id])];
    if (usam.length && !(await this.tela.confirmar('Salvar na estratégia?', `"${e.nome}" passa a usar os parâmetros novos. Isso refaz desde o começo: ${usam.join(', ')}.`, 'Salvar', false))) return;
    return this.gravar(async () => {
      await this.lab.atualizarEstrategia(e.id, { parametros: e.parametros, reprocessar: true });
      this.desfazer(v);
      return `Parâmetros salvos em "${e.nome}".`;
    });
  }

  /** Leva para o cenário o que está diferente na simulação. */
  protected aplicar() {
    const { alteradas, novas, removidas } = this.mudancas();
    const desde = this.desde();
    const id = this.cenarioId();
    const ativas = this.doCenario();
    const ceId = (v: number) => ativas.find((e) => e.versaoId === v)!.id;
    const cenario = this.mudaCenario() ? this.ajusteCenario() : null;
    return this.gravar(async () => {
      // a configuração do cenário vai antes: o que vier depois já é refeito com ela
      if (cenario) {
        const soCenario = !removidas.length && !alteradas.length && !novas.length;
        await this.lab.atualizarCenario(id, { ...cenario, reprocessar: desde === 'inicio' && soCenario });
        this.ajusteCenario.set(null);
      }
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
      this.aplicando.set(false);
      return desde === 'inicio' ? 'Aplicado: o cenário foi refeito desde o começo.' : 'Aplicado: vale daqui para frente.';
    });
  }

  /** Depois de gravar, o cenário e as estratégias recarregam: se algo do ponto de partida mudou, a simulação refaz sozinha. */
  private async gravar(fn: () => Promise<string>) {
    this.ocupado.set(true);
    try {
      this.tela.avisar(await fn());
    } catch (e) {
      this.tela.avisar(msgErro(e), 'aviso-erro');
    } finally {
      this.ocupado.set(false);
    }
  }

  private limpar() {
    this.pedido++;
    this.rodando.set(false);
    this.erro.set(null);
    this.r.set(null);
  }

  /** O cartão do cenário mostra o mesmo backtest que esta tela: guarda a configuração da última simulação. */
  private configGuardada: string | null = null;
  private guardarConfig(c: ConfigBacktest) {
    const periodo = PERIODO_DA_JANELA[this.janela()] ?? 'data';
    const salvar: ConfigBacktest = { ...c, periodo, inicio: periodo === 'data' ? c.inicio : undefined };
    const texto = JSON.stringify(salvar);
    if (texto === this.configGuardada) return;
    this.configGuardada = texto;
    this.lab.salvarConfigBacktest(this.cenarioId(), salvar).catch(() => (this.configGuardada = null));
  }

  protected async simular() {
    const c = this.config();
    if (!c) return;
    const assinatura = this.assinatura();
    const n = ++this.pedido; // só vale a resposta do pedido mais recente
    this.rodando.set(true);
    try {
      const r = await this.lab.backtest(c);
      if (n !== this.pedido) return;
      this.erro.set(null);
      this.r.set(r);
      this.assinaturaDoResultado.set(assinatura);
      this.guardarConfig(c);
    } catch (e) {
      if (n !== this.pedido) return;
      this.erro.set(msgErro(e));
      this.r.set(null); // o resultado que estava na tela é de outra configuração
    } finally {
      if (n === this.pedido) this.rodando.set(false);
    }
  }
}
