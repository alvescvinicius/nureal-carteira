import { Component, computed, DestroyRef, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { msgErro } from '../core/api.service';
import { recurso } from '../core/atualizacao';
import {
  Campo, CenarioResumo, ConfigBacktest, ConfigFatia, Estrategia, EstrategiaDoCenario, LAB, LaboratorioService, ResultadoBacktest, resumoParametros, TipoEstrategia,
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
type AcaoAplicar = 'alterar' | 'adicionar' | 'fatia' | 'desativar';
/** Como gravar parâmetros alterados: na estratégia salva (vale em todos os cenários que a usam) ou numa cópia só para este cenário. */
type ModoGravar = 'estrategia' | 'copia';
type EstadoPasso = 'pendente' | 'andando' | 'ok' | 'erro';
const ROTULO_ACAO: Record<AcaoAplicar, string> = { alterar: 'Parâmetros alterados', adicionar: 'Entra no cenário', fatia: 'Fatia alterada', desativar: 'Sai do cenário' };
const descreverFatia = (f: ConfigFatia | null) =>
  !f ? 'sem fatia (usa o caixa livre)' : f.tipo === 'PCT' ? `${f.valor.toLocaleString('pt-BR')}% do patrimônio` : `R$ ${f.valor.toLocaleString('pt-BR')} fixos`;

/**
 * Parâmetros com a lista "Ativos para comprar" (igual ao servidor, `comAtivos`): troca a lista de ativos, limita "ficar
 * com os N melhores" ao tamanho dela e deixa na alocação só os ativos da lista (o peso de quem sai vai para os que
 * ficam; se nenhum ficar, divide igualmente entre os da lista).
 */
function comAtivos(p: Params, ativos: string[]): Params {
  const x: Params = { ...p };
  if (Array.isArray(x['ativos'])) x['ativos'] = ativos;
  if (typeof x['quantos'] === 'number' && x['quantos'] > ativos.length) x['quantos'] = ativos.length;
  if (Array.isArray(x['alocacao'])) {
    const aloc = x['alocacao'] as { ticker: string; percentual: number }[];
    const total = aloc.reduce((s, a) => s + a.percentual, 0);
    const ficam = aloc.filter((a) => ativos.includes(a.ticker));
    const somaFicam = ficam.reduce((s, a) => s + a.percentual, 0);
    const arred = (v: number) => Math.floor(v * 100) / 100;
    x['alocacao'] = ficam.length
      ? ficam.map((a) => ({ ticker: a.ticker, percentual: arred((a.percentual / somaFicam) * total) }))
      : ativos.map((t) => ({ ticker: t, percentual: arred(total / ativos.length) }));
  }
  return JSON.stringify(x) === JSON.stringify(p) ? p : x;
}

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
    <section class="bt-contexto-fixo" aria-label="Contexto do backtest">
      <app-segmentos rotulo="Período" [opcoes]="janelas" [valor]="janela()" (valorChange)="escolherJanela($event)" />
      <div class="placar" aria-live="polite" [class.velho]="velho()">
        @if (r(); as x) {
          <div><span>Com estratégias</span><strong [class]="cls(x.comEstrategias.metricas?.rentabilidade)">{{ x.comEstrategias.metricas?.rentabilidade | pct: true }}</strong></div>
          <div><span>Sem estratégias</span><strong>{{ x.semEstrategias.metricas?.rentabilidade | pct: true }}</strong></div>
          <div><span>CDI</span><strong>{{ x.comEstrategias.metricas?.cdiPeriodo | pct: true }}</strong></div>
        } @else { <div><span>Resultado</span><strong>{{ rodando() ? 'Simulando…' : '—' }}</strong></div> }
      </div>
      @if (r(); as x) { <p class="bt-contexto-resumo pequeno suave" [class.velho]="velho()">{{ x.inicio | dataBr }}–{{ x.fim | dataBr }} · {{ x.operacoes.length | plural: 'operação' : 'operações' }} · queda {{ x.comEstrategias.metricas?.drawdownMaximo | pct }}</p> }
    </section>

    <div class="bt-accordions" aria-label="Etapas do otimizador">
    <section class="bt-accordion" [class.aberto]="etapa() === 'configuracao'">
      <h2 class="bt-accordion-head"><button class="bt-accordion-trigger" type="button" [attr.aria-expanded]="etapa() === 'configuracao'" aria-controls="bt-config-panel" (click)="alternarEtapa('configuracao')"><span class="bt-accordion-titulo"><b>01</b> Configurar</span><span class="bt-accordion-resumo">{{ resumoConfiguracao() }}</span><span class="bt-accordion-chevron" aria-hidden="true">⌄</span></button></h2>
      <div class="bt-accordion-body" [class.aberto]="etapa() === 'configuracao'"><div class="bt-accordion-inner" id="bt-config-panel" role="region" aria-label="Configurar cenário" [attr.aria-hidden]="etapa() !== 'configuracao'" [attr.inert]="etapa() !== 'configuracao' ? '' : null">
    <div class="bt-montagem">

      <section class="card bt-resumo-estrategias">
        <div class="titulo-lista">
          <h2>Estratégias <span class="pequeno suave">{{ ligadasCount() }} ativas · {{ cartoes().length }} disponíveis</span></h2>
          <button class="btn btn-mini" type="button" (click)="estrategiasAbertas.set(true)">Lista</button>
          <button class="btn btn-mini" type="button" (click)="alternarAdicionar()">+ Adicionar</button>
        </div>
        <div class="bt-selecao-resumo">
          @for (e of cartoes(); track e.versaoId) { @if (e.ligada) { <span><i></i>{{ e.id ? 'E' + e.id + ' ' : '' }}{{ e.nome }}</span> } }
          @if (!ligadasCount()) { <span class="suave">Nenhuma estratégia ativa nesta simulação.</span> }
        </div>
        <div class="bt-parametros-rapidos">
          <label class="campo" for="bt-ativos">Ativos para compra<input id="bt-ativos" type="text" style="text-transform: uppercase" placeholder="Lista das estratégias" [value]="ativosCompra().join(', ')" #ac (change)="setAtivosCompra(ac.value)" /></label>
          <label class="campo" for="bt-partida-rapida">Ponto de partida<select id="bt-partida-rapida" #pr (change)="partida.set($any(pr.value))">
            @for (p of partidas; track p) { <option [value]="p" [selected]="partida() === p">{{ p === 'CENARIO' ? 'Cenário atual' : p === 'REAL' ? 'Carteira real' : 'Capital em caixa' }}</option> }
          </select></label>
          @if (partida() === 'CAPITAL') { <label class="campo" for="bt-capital-rapido">Capital (R$)<input id="bt-capital-rapido" type="number" inputmode="decimal" min="0" step="1000" [value]="capital()" #cr (input)="capital.set(+cr.value)" /></label> }
          <button class="btn btn-mini bt-data-rapida" type="button" (click)="partindo.set(true)">Data inicial · {{ inicio() | dataBr }} ✎</button>
        </div>
      </section>

      @if (temMudancas()) {
        <section class="card aplicar" aria-labelledby="bt-pendentes">
          <div class="aplicar-cab"><span class="badge badge-aviso">Não salvo · {{ quantasMudancas() }}</span><button class="btn btn-mini btn-primario" id="bt-pendentes" type="button" (click)="abrirAplicar()">Revisar e aplicar</button></div>
          <ul class="lista-mudancas pequeno" hidden>
            @for (i of itensAplicar(); track i.chave) {
              <li><span class="codigo">E{{ i.id }}</span>{{ i.nome }}: {{ rotuloAcao[i.acao].toLowerCase() }}@if (i.bloqueio) { · <b class="neg">desativada, precisa de ação antes de aplicar</b> }</li>
            }
            @if (mudaCenario() && ajusteCenario(); as a) { <li>Cenário: valor mínimo R$ {{ a.valorMinimoOperacao }} · carência {{ a.carenciaVendaDias }} dias</li> }
          </ul>
          <button class="btn-link pequeno" type="button" (click)="descartar()" [disabled]="ocupado()">Descartar alterações</button>
        </section>
      }
    </div>
      </div></div>
    </section>

    <section class="bt-accordion" [class.aberto]="etapa() === 'busca'">
      <h2 class="bt-accordion-head"><button class="bt-accordion-trigger" type="button" [attr.aria-expanded]="etapa() === 'busca'" aria-controls="bt-busca-panel" (click)="alternarEtapa('busca')"><span class="bt-accordion-titulo"><b>02</b> Buscar configurações</span><span class="bt-accordion-resumo">{{ resumoBusca() }}</span><span class="bt-accordion-chevron" aria-hidden="true">⌄</span></button><button class="btn btn-mini btn-primario bt-accordion-acao" type="button" [disabled]="!configSemEstrategias()" (click)="etapa.set('busca'); executarBusca()">Buscar</button></h2>
      <div class="bt-accordion-body" [class.aberto]="etapa() === 'busca'"><div class="bt-accordion-inner" id="bt-busca-panel" role="region" aria-label="Buscar configurações" [attr.aria-hidden]="etapa() !== 'busca'" [attr.inert]="etapa() !== 'busca' ? '' : null">
    <section class="busca-principal" aria-label="Busca e otimização">
      <app-segmentos rotulo="Ferramenta de busca" [opcoes]="modosBusca" [valor]="modoBusca()" (valorChange)="modoBusca.set($event)" />
      <div class="bt-modo-busca" [hidden]="modoBusca() !== 'combinar'"><app-combinador #combinador [cenarioId]="cenarioId()" [config]="configSemEstrategias()" [situacao]="situacao()" [estrategias]="combinaveis()" [atuais]="idsCenario()" [tipos]="tipos.value() ?? []" (escolher)="usarCombinacao($event)" /></div>
      <div class="bt-modo-busca" [hidden]="modoBusca() !== 'parametros'"><app-otimizador #otimizador [cenarioId]="cenarioId()" [config]="configSemEstrategias()" [situacao]="situacao()" [ativosSugeridos]="ativos()" [tiposEstrategia]="tipos.value() ?? []" (escolher)="usarOtimizada($event)" /></div>
    </section>
      </div></div>
    </section>

    <section class="bt-accordion" [class.aberto]="etapa() === 'resultado'">
      <h2 class="bt-accordion-head"><button class="bt-accordion-trigger" type="button" [attr.aria-expanded]="etapa() === 'resultado'" aria-controls="bt-resultado-panel" (click)="alternarEtapa('resultado')" [disabled]="!r()"><span class="bt-accordion-titulo"><b>03</b> Resultado @if (r()) { <i>Pronto</i> }</span><span class="bt-accordion-resumo">{{ resumoResultado() }}</span><span class="bt-accordion-chevron" aria-hidden="true">⌄</span></button><button class="btn btn-mini bt-accordion-acao" type="button" (click)="etapa.set('resultado'); simular()" [disabled]="rodando() || !config()">{{ rodando() ? 'Simulando…' : 'Reexecutar' }}</button></h2>
      <div class="bt-accordion-body" [class.aberto]="etapa() === 'resultado'"><div class="bt-accordion-inner" id="bt-resultado-panel" role="region" aria-label="Resultado do backtest" [attr.aria-hidden]="etapa() !== 'resultado'" [attr.inert]="etapa() !== 'resultado' ? '' : null">
    <div class="bt-etapa-conteudo resultado-etapa">
    <section class="card" [class.velho]="velho()">
      <div class="titulo-lista">
        <h2>Resultado</h2>
      </div>
      @if (!config() && carregado()) { <p class="vazio">Ligue ao menos uma estratégia e confira a data e o capital.</p> }
      @if (erro(); as e) { <div class="aviso aviso-erro" style="margin-top: 10px">{{ e }}</div> }
      <app-resultado-backtest [r]="r()" [contexto]="contextoRelatorio()" />
    </section>
    </div>
      </div></div>
    </section>
    </div>

    @if (estrategiasAbertas()) {
      <app-folha [telaCheia]="true" titulo="Estratégias da simulação" (fechar)="estrategiasAbertas.set(false)">
        <div class="bt-lista-controles">
          <input type="search" placeholder="Buscar estratégia…" aria-label="Buscar estratégia" [value]="buscaEstrategias()" (input)="buscarEstrategias($any($event.target).value)" />
          <div class="chips" role="group" aria-label="Filtrar estratégias">
            <button class="chip" [class.ativo]="filtroEstrategias() === 'todas'" (click)="filtrarEstrategias('todas')">Todas</button>
            <button class="chip" [class.ativo]="filtroEstrategias() === 'ativas'" (click)="filtrarEstrategias('ativas')">Ativas</button>
            <button class="chip" [class.ativo]="filtroEstrategias() === 'inativas'" (click)="filtrarEstrategias('inativas')">Inativas</button>
          </div>
          <div class="bt-lista-registros">{{ inicioEstrategias() }}–{{ fimEstrategias() }} de {{ cartoesFiltrados().length }}</div>
        </div>
        <ul class="lista quebra bt-lista-estrategias">
          @for (e of cartoesPagina(); track e.versaoId) {
            <li class="estr" [class.desligada]="!e.ligada">
              <label class="chave"><input type="checkbox" role="switch" [checked]="e.ligada" (change)="alternar(e.versaoId)" [attr.aria-label]="'Usar ' + e.nome + ' na simulação'" /><span></span></label>
              <button class="item" type="button" (click)="alternarEdicao(e.versaoId)">
                <span class="t">@if (e.id) { <span class="codigo">E{{ e.id }}</span> }{{ e.nome }}</span><span class="v seta">›</span>
                <span class="s etiquetas" style="grid-column: 1 / -1">@if (!e.ativa) { <span class="badge badge-neg">Desativada</span> } @if (e.noCenario) { <span class="badge">No cenário</span> } @else { <span class="badge badge-ok">Só na simulação</span> } @if (e.ajustada) { <span class="badge badge-aviso">Parâmetros alterados</span> } {{ e.tipo?.nome }}</span>
              </button>
            </li>
          } @empty { <li class="sem-nada">Nenhuma estratégia encontrada.</li> }
        </ul>
        <div rodape class="bt-lista-paginacao">
          <label>Por página <select [value]="tamanhoEstrategias()" (change)="mudarTamanhoEstrategias($any($event.target).value)"><option value="10">10</option><option value="25">25</option><option value="50">50</option></select></label>
          <button class="btn" type="button" [disabled]="paginaEstrategias() === 0" (click)="paginaEstrategias.update(p => p - 1)">Anterior</button>
          <span>{{ paginaEstrategias() + 1 }} / {{ paginasEstrategias() }}</span>
          <button class="btn" type="button" [disabled]="paginaEstrategias() + 1 >= paginasEstrategias()" (click)="paginaEstrategias.update(p => p + 1)">Próxima</button>
        </div>
      </app-folha>
    }

    @if (partindo()) {
      <app-folha [telaCheia]="true" titulo="Ponto de partida" (fechar)="partindo.set(false)">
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
      <app-folha [telaCheia]="true" [titulo]="e.nome" (fechar)="editando.set(null)">
        <div class="placar placar-folha" aria-live="polite" [class.velho]="velho()">
          @if (r(); as x) {
            <div><span>Com estratégias</span><strong [class]="cls(x.comEstrategias.metricas?.rentabilidade)">{{ x.comEstrategias.metricas?.rentabilidade | pct: true }}</strong></div>
            <div><span>Sem estratégias</span><strong>{{ x.semEstrategias.metricas?.rentabilidade | pct: true }}</strong></div>
            <div><span>CDI</span><strong>{{ x.comEstrategias.metricas?.cdiPeriodo | pct: true }}</strong></div>
          } @else { <div><span>Resultado</span><strong>{{ rodando() ? 'Simulando…' : '—' }}</strong></div> }
          @if (velho()) { <span class="calculando">simulando…</span> }
        </div>
        @if (!e.ativa) {
          <div class="aviso aviso-alerta" style="margin-bottom: 12px">
            <b>E{{ e.id }} está desativada</b> (Laboratório › Estratégias, grupo "Desativadas"). Dá para simular com ela, mas para levar ao cenário é preciso reativá-la ou usar uma cópia ativa.
            <div class="acoes-inline"><button class="btn btn-mini" type="button" (click)="reativar(e.id)" [disabled]="ocupado()">Reativar E{{ e.id }}</button>
              <button class="btn btn-mini" type="button" (click)="escolherModo(e.versaoId, 'copia')" [disabled]="modoDe(e.versaoId) === 'copia'">{{ modoDe(e.versaoId) === 'copia' ? 'Vai como cópia ao aplicar' : 'Usar uma cópia ao aplicar' }}</button></div>
          </div>
        }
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
          <p class="pequeno suave">A fatia é deste cenário (não muda a estratégia salva). Ao aplicar a simulação, ela vai junto.</p>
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
      <app-folha [telaCheia]="true" [titulo]="criando() ? 'Nova estratégia' : 'Adicionar à simulação'" (fechar)="adicionando.set(false)">
        @if (!criando()) {
          <ul class="menu-acoes">
            @for (d of disponiveis(); track d.versaoId) {
              @if (d.ativa) { <li><button type="button" (click)="incluir(d.versaoId)"><span><span class="codigo">E{{ d.id }}</span>{{ d.nome }}</span><small>{{ tipoDe(d.tipo)?.nome }} · {{ resumoDe(d) }}</small></button></li> }
            }
            <li><button type="button" (click)="abrirNova()" style="color: var(--cor-acao-forte)">Criar uma nova</button></li>
          </ul>
          @if (desativadasDisponiveis().length) {
            <h3 class="sub-lista">Desativadas <span class="suave pequeno">simulam, mas para aplicar é preciso reativar ou usar uma cópia</span></h3>
            <ul class="menu-acoes">
              @for (d of desativadasDisponiveis(); track d.versaoId) {
                <li><button type="button" (click)="incluir(d.versaoId)"><span><span class="codigo">E{{ d.id }}</span>{{ d.nome }} <span class="badge badge-neg">Desativada</span></span><small>{{ tipoDe(d.tipo)?.nome }} · {{ resumoDe(d) }}</small></button></li>
              }
            </ul>
          }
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
      <app-folha [telaCheia]="true" [titulo]="aplicado() ? 'Aplicado ao cenário' : passos() ? 'Gravando no cenário' : 'Revisar e aplicar ao cenário'" (fechar)="fecharAplicar()">
        @if (passos(); as ps) {
          <ol class="passos" aria-live="polite">
            @for (p of ps; track $index) {
              <li [class]="'p-' + p.estado">
                <span class="marca" aria-hidden="true">{{ p.estado === 'ok' ? '✓' : p.estado === 'erro' ? '✕' : p.estado === 'andando' ? '…' : '○' }}</span>
                <div><span>{{ p.texto }}</span> <span class="estado-passo">{{ rotuloPasso[p.estado] }}</span>
                  @if (p.erro) { <div class="aviso aviso-erro" role="alert" style="margin: 6px 0 0">{{ p.erro }}</div> }</div>
              </li>
            }
          </ol>
          @if (aplicado()) {
            <p class="pequeno" style="margin-top: 12px">Tudo gravado. {{ desde() === 'inicio' ? 'O cenário foi refeito desde o começo com a nova configuração.' : 'A nova configuração vale daqui para frente.' }}</p>
          } @else if (falhou()) {
            <p class="pequeno" style="margin-top: 12px">O que está com ✓ já foi gravado. O resto continua pendente na simulação, com os parâmetros que você escolheu: nada se perdeu. Revise o problema e tente de novo.</p>
          }
          <ng-container ngProjectAs="[rodape]"><div rodape class="acoes">
            @if (aplicado()) { <button class="btn btn-primario" type="button" (click)="fecharAplicar()">Fechar</button> }
            @else if (falhou()) { <button class="btn btn-primario" type="button" (click)="passos.set(null)">Revisar e tentar de novo</button> }
            @else { <button class="btn btn-primario" type="button" disabled>Gravando…</button> }
          </div></ng-container>
        } @else {
          @if (bloqueios().length) {
            <div class="aviso aviso-erro" role="alert" style="margin-bottom: 12px">
              {{ bloqueios().length === 1 ? 'Uma estratégia impede' : bloqueios().length + ' estratégias impedem' }} a gravação: {{ nomesBloqueios() }}. Resolva abaixo para liberar o botão.
            </div>
          }
          @if (!itensAplicar().length && !mudaCenario()) { <p class="vazio">A simulação já é igual ao cenário.</p> }
          <ul class="itens-aplicar">
            @for (i of itensAplicar(); track i.chave) {
              <li [class.bloqueado]="!!i.bloqueio">
                <div class="cab"><span class="codigo">E{{ i.id }}</span><strong>{{ i.nome }}</strong>
                  <span class="badge" [class.badge-ok]="i.acao === 'adicionar'" [class.badge-aviso]="i.acao === 'alterar' || i.acao === 'fatia'">{{ rotuloAcao[i.acao] }}</span>
                  @if (!i.ativa) { <span class="badge badge-neg">Desativada</span> }</div>
                @if (i.diffs.length) {
                  <ul class="diffs pequeno">
                    @for (d of i.diffs; track d.rotulo) { <li>{{ d.rotulo }}: <span class="de">{{ d.de }}</span> → <b>{{ d.para }}</b></li> }
                  </ul>
                } @else if (i.acao === 'adicionar') { <p class="pequeno suave">Com os parâmetros salvos: {{ i.resumo }}</p> }
                @if (i.fatiaTexto) { <p class="pequeno">Fatia: <b>{{ i.fatiaTexto }}</b> <span class="suave">· vale só neste cenário</span></p> }
                @if (i.bloqueio) {
                  <div class="aviso aviso-alerta" style="margin: 8px 0 0">
                    E{{ i.id }} está desativada em Laboratório › Estratégias, então não pode entrar em cenários.
                    <div class="acoes-inline">
                      <button class="btn btn-mini" type="button" (click)="reativar(i.id)" [disabled]="ocupado()">Reativar E{{ i.id }}</button>
                      <button class="btn btn-mini" type="button" (click)="escolherModo(i.versaoId, 'copia')">Usar uma cópia ativa</button>
                    </div>
                    <small class="suave">Reativar{{ i.pausadas ? ' também volta a ligá-la em ' + i.pausadas + ' cenário(s) onde foi pausada' : ' a devolve à lista de estratégias' }}. A cópia nasce ativa, com os parâmetros desta simulação, e a original fica como está.</small>
                  </div>
                } @else if (i.escolheModo && i.acao === 'adicionar') {
                  <fieldset class="modo">
                    <legend class="pequeno">Como adicionar</legend>
                    <label class="check"><input type="radio" [name]="'modo-' + i.versaoId" [checked]="i.modo === 'estrategia'" (change)="escolherModo(i.versaoId, 'estrategia')" [disabled]="!i.ativa" />
                      <span>Usar só neste cenário<small>Parâmetros aplicados ficam nesta associação</small></span></label>
                    <label class="check"><input type="radio" [name]="'modo-' + i.versaoId" [checked]="i.modo === 'copia'" (change)="escolherModo(i.versaoId, 'copia')" />
                      <span>Numa cópia só para este cenário<small>Cria uma estratégia nova (ativa); E{{ i.id }} não muda</small></span></label>
                  </fieldset>
                } @else { <p class="pequeno suave">{{ i.acao === 'alterar' ? 'Parâmetros aplicados só neste cenário.' : i.destino }}</p> }
              </li>
            }
            @if (mudaCenario() && ajusteCenario(); as a) {
              <li><div class="cab"><strong>Configuração do cenário</strong><span class="badge badge-aviso">Alterada</span></div>
                <p class="pequeno">Valor mínimo por operação: <b>R$ {{ a.valorMinimoOperacao }}</b> · dinheiro das vendas volta a comprar <b>{{ a.carenciaVendaDias }} dias</b> após liquidar
                  <button class="btn-link pequeno" type="button" (click)="ajusteCenario.set(null)">não mudar</button></p></li>
            }
          </ul>
          <div class="campo" style="margin-top: 14px"><label for="bt-desde">Valer</label>
            <select id="bt-desde" #de (change)="desde.set($any(de.value))">
              <option value="inicio" [selected]="desde() === 'inicio'">Desde o começo (refaz o cenário)</option>
              <option value="hoje" [selected]="desde() === 'hoje'">Daqui para frente</option>
            </select></div>
          @if (temFatia() && desde() === 'hoje') { <p class="pequeno suave">Mudança de fatia sempre refaz o cenário desde o começo.</p> }
          <ng-container ngProjectAs="[rodape]"><div rodape class="acoes">
            <button class="btn" type="button" (click)="fecharAplicar()">Voltar à simulação</button>
            <button class="btn btn-primario" type="button" (click)="aplicar()" [disabled]="ocupado() || !!bloqueios().length || !temMudancas()">
              {{ ocupado() ? 'Gravando…' : bloqueios().length ? 'Resolva o bloqueio acima' : 'Gravar ' + (quantasMudancas() | plural: 'mudança' : 'mudanças') }}</button>
          </div></ng-container>
        }
      </app-folha>
    }
  `,
  styles: `
    :host { display:flex; flex-direction:column; min-height:0; height:100%; gap:10px; }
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
    .aplicar { border: 2px dashed var(--cor-destaque) !important; background: var(--cor-alerta-suave); }
    .aplicar-cab { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .aplicar .lista-mudancas { margin: 8px 0 4px; padding-left: 18px; }
    .aplicar .lista-mudancas li { margin: 2px 0; }
    .aplicar .acoes { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 10px; }
    .contexto { margin: -6px 0 12px; }
    .etiquetas .badge { margin-right: 4px; }
    .sub-lista { margin: 14px 0 4px; font-size: 13px; }
    .acoes-inline { display: flex; flex-wrap: wrap; gap: 8px; margin: 8px 0 4px; }
    .itens-aplicar { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
    .itens-aplicar > li { padding: 10px 12px; border: 1px solid var(--cor-borda); border-radius: var(--raio); }
    .itens-aplicar > li.bloqueado { border: 2px solid var(--cor-negativo); }
    .itens-aplicar .cab { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 4px; }
    .diffs { margin: 4px 0; padding-left: 18px; }
    .diffs .de { text-decoration: line-through; color: var(--cor-texto-suave); }
    .modo { border: 0; margin: 8px 0 0; padding: 0; display: grid; gap: 6px; }
    .modo legend { padding: 0; margin-bottom: 4px; font-weight: 600; }
    .modo label { align-items: flex-start; }
    .modo small { display: block; color: var(--cor-texto-suave); }
    .passos { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
    .passos li { display: flex; gap: 10px; align-items: flex-start; }
    .passos .marca { flex: none; width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; font-size: 12px; font-weight: 700; background: var(--cor-neutro-suave); }
    .passos .p-ok .marca { background: var(--cor-positivo-suave); color: var(--cor-positivo-texto); }
    .passos .p-erro .marca { background: var(--cor-negativo-suave); color: var(--cor-negativo); }
    .passos .p-pendente { color: var(--cor-texto-suave); }
    .estado-passo { font-size: 11px; font-weight: 600; color: var(--cor-texto-suave); }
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
  readonly rascunhoChange = output<boolean>();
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
  protected readonly etapa = signal<'configuracao' | 'busca' | 'resultado' | null>('configuracao');
  private readonly etapaInteragida = signal(false);
  private readonly combinador = viewChild(CombinadorComponent);
  private readonly otimizador = viewChild(OtimizadorComponent);
  protected readonly resumoConfiguracao = computed(() => `${this.ligadasCount()} ativas · ${this.ativosCompra().join(', ') || 'todos os ativos'} · ${this.partida() === 'CENARIO' ? 'cenário atual' : this.partida() === 'REAL' ? 'carteira real' : 'capital em caixa'} · ${new Date(`${this.inicio()}T00:00:00`).toLocaleDateString('pt-BR')}`);
  protected readonly resumoBusca = computed(() => `${this.modoBusca() === 'combinar' ? 'Combinar estratégias' : 'Ajustar parâmetros'} · ${this.velho() ? 'configuração alterada' : 'pronta para buscar'}`);
  protected readonly resumoResultado = computed(() => {
    const r = this.r();
    if (!r) return 'Ainda não executado';
    const pct = r.comEstrategias.metricas?.rentabilidade;
    return `${this.velho() ? 'Desatualizado · ' : ''}${pct == null ? 'Resultado pronto' : `${pct > 0 ? '+' : ''}${pct.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`} · ${r.operacoes.length} operações`;
  });
  protected alternarEtapa(etapa: 'configuracao' | 'busca' | 'resultado') {
    if (etapa === 'resultado' && !this.r()) return;
    this.etapaInteragida.set(true);
    this.etapa.update(atual => atual === etapa ? null : etapa);
  }
  protected executarBusca() {
    this.etapaInteragida.set(true);
    this.etapa.set('busca');
    if (this.modoBusca() === 'combinar') void this.combinador()?.procurar();
    else void this.otimizador()?.procurar();
  }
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
  protected readonly estrategiasAbertas = signal(false);
  protected readonly buscaEstrategias = signal('');
  protected readonly filtroEstrategias = signal<'todas' | 'ativas' | 'inativas'>('todas');
  protected readonly paginaEstrategias = signal(0);
  protected readonly tamanhoEstrategias = signal(10);
  protected readonly ligadasCount = computed(() => this.cartoes().filter((e) => e.ligada).length);
  protected readonly cartoesFiltrados = computed(() => {
    const termo = this.buscaEstrategias().trim().toLocaleLowerCase('pt-BR');
    return this.cartoes().filter((e) => (this.filtroEstrategias() === 'todas' || e.ligada === (this.filtroEstrategias() === 'ativas')) &&
      (!termo || `${e.nome} ${e.tipo?.nome ?? ''} E${e.id}`.toLocaleLowerCase('pt-BR').includes(termo)));
  });
  protected readonly paginasEstrategias = computed(() => Math.max(1, Math.ceil(this.cartoesFiltrados().length / this.tamanhoEstrategias())));
  protected readonly cartoesPagina = computed(() => this.cartoesFiltrados().slice(this.paginaEstrategias() * this.tamanhoEstrategias(), (this.paginaEstrategias() + 1) * this.tamanhoEstrategias()));
  protected readonly inicioEstrategias = computed(() => this.cartoesFiltrados().length ? this.paginaEstrategias() * this.tamanhoEstrategias() + 1 : 0);
  protected readonly fimEstrategias = computed(() => Math.min((this.paginaEstrategias() + 1) * this.tamanhoEstrategias(), this.cartoesFiltrados().length));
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
  protected buscarEstrategias(valor: string) { this.buscaEstrategias.set(valor); this.paginaEstrategias.set(0); }
  protected filtrarEstrategias(valor: 'todas' | 'ativas' | 'inativas') { this.filtroEstrategias.set(valor); this.paginaEstrategias.set(0); }
  protected mudarTamanhoEstrategias(valor: string) { this.tamanhoEstrategias.set(Number(valor) || 10); this.paginaEstrategias.set(0); }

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
  /** Configuração que gerou o resultado na tela (vai para o relatório). */
  private readonly configDoResultado = signal<ConfigBacktest | null>(null);
  protected readonly contextoRelatorio = computed(() => {
    const c = this.cenarios.value()?.find((x) => x.id === this.cenarioId());
    return {
      titulo: c?.nome,
      config: this.configDoResultado(),
      cenario: c ? { nome: c.nome, caixaPctCdi: c.caixaPctCdi, custoOperacaoPct: c.custoOperacaoPct, carenciaVendaDias: c.carenciaVendaDias, valorMinimoOperacao: c.valorMinimoOperacao } : null,
      tipos: this.tipos.value() ?? [],
    };
  });

  protected readonly modosBusca: Opcao<'combinar' | 'parametros'>[] = [{ id: 'combinar', rotulo: 'Combinar minhas estratégias' }, { id: 'parametros', rotulo: 'Ajustar parâmetros' }];
  protected readonly modoBusca = signal<'combinar' | 'parametros'>('combinar');
  protected readonly idsCenario = computed(() => this.doCenario().map((e) => e.versaoId));
  private readonly chaveCenario = computed(() => [...this.idsCenario()].sort((a, b) => a - b).join(','));
  protected readonly carregado = computed(() => !!this.estrategias.value() && !!this.tipos.value());

  private readonly catalogo = computed(() =>
    (this.estrategias.value() ?? []).filter((e) => e.atual).map((e) => ({
      id: e.id, versaoId: e.atual!.id, nome: e.nome, tipo: e.tipo, parametros: e.atual!.parametros as Params, ativa: e.ativa !== false,
      /** Cenários em que ela foi pausada ao ser desativada (reativar volta a ligá-la neles). */
      pausadas: (e.cenarios ?? []).filter((c) => !c.arquivado && !c.ativa).length,
    })),
  );
  /** Estratégias salvas que o combinador pode juntar. */
  protected readonly combinaveis = computed<EstrategiaCombinavel[]>(() =>
    (this.estrategias.value() ?? []).filter((e) => e.atual).map((e) => ({ versaoId: e.atual!.id, id: e.id, nome: e.nome, nomeTipo: this.tipoDe(e.tipo)?.nome ?? e.tipo, papel: this.tipoDe(e.tipo)?.papel ?? 'GESTAO', ativa: e.ativa !== false })),
  );
  protected readonly cartoes = computed(() => {
    const noCenario = new Set(this.idsCenario());
    const ids = [...new Set([...noCenario, ...this.trazidas()])];
    return ids.flatMap((versaoId) => {
      const e = this.catalogo().find((x) => x.versaoId === versaoId);
      if (!e) return [];
      const tipo = this.tipoDe(e.tipo);
      const parametrosCenario = this.doCenario().find((x) => x.versaoId === versaoId)?.parametros ?? e.parametros;
      const ajuste = this.ajustes()[versaoId];
      // "Ativos para comprar" troca a lista de ativos das estratégias na simulação: é uma mudança como as outras, e
      // precisa ir para o cenário ao aplicar (antes ficava só na simulação e o cenário seguia com a lista antiga)
      const proprios = ajuste ?? parametrosCenario;
      const ativosSim = this.ativosCompra();
      // "ficar com os N melhores" não passa do tamanho da lista (igual ao servidor)
      const parametros = ativosSim.length ? comAtivos(proprios, ativosSim) : proprios;
      const fatiaCenario = this.doCenario().find((x) => x.versaoId === versaoId)?.fatia ?? null;
      const fatia = this.fatiasAjuste()[versaoId] ?? formDaFatia(fatiaCenario);
      return [{
        id: e.id, versaoId, nome: e.nome, tipo, parametros, salvos: parametrosCenario, resumo: resumoParametros(tipo, parametros), ativa: e.ativa, pausadas: e.pausadas,
        ajustada: JSON.stringify(parametros) !== JSON.stringify(parametrosCenario), noCenario: noCenario.has(versaoId), ligada: this.ligadas().includes(versaoId),
        fatia, fatiaMudou: JSON.stringify(fatiaDoForm(fatia)) !== JSON.stringify(fatiaDoForm(formDaFatia(fatiaCenario))),
      }];
    });
  });
  protected readonly disponiveis = computed(() => {
    const ja = new Set(this.cartoes().map((c) => c.versaoId));
    return this.catalogo().filter((e) => !ja.has(e.versaoId));
  });
  protected readonly desativadasDisponiveis = computed(() => this.disponiveis().filter((d) => !d.ativa));
  protected resumoDe(d: { tipo: string; parametros: Params }) {
    return resumoParametros(this.tipoDe(d.tipo), d.parametros);
  }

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
      fatias: c.filter((e) => e.noCenario && e.ligada && e.fatiaMudou),
      novas: c.filter((e) => !e.noCenario && e.ligada),
      removidas: c.filter((e) => e.noCenario && !e.ligada),
    };
  });
  protected readonly temMudancas = computed(() => this.mudaCenario() || Object.values(this.mudancas()).some((l) => l.length > 0));

  /* ---------- Aplicar ao cenário ---------- */

  protected readonly rotuloAcao = ROTULO_ACAO;
  protected readonly rotuloPasso: Record<EstadoPasso, string> = { pendente: 'pendente', andando: 'gravando…', ok: 'gravado', erro: 'falhou' };
  /** Onde gravar cada estratégia com parâmetros novos (ou desativada): escolha da pessoa, por versaoId. */
  protected readonly modos = signal<Record<number, ModoGravar>>({});
  protected modoDe(v: number): ModoGravar {
    return this.modos()[v] ?? 'estrategia';
  }
  protected escolherModo(v: number, m: ModoGravar) {
    this.modos.update((x) => ({ ...x, [v]: m }));
  }
  /** Cada mudança da simulação, como vai ser gravada: diferenças de parâmetros, fatia, onde grava e o que impede. */
  protected readonly itensAplicar = computed(() => {
    const m = this.mudancas();
    const lista = this.cartoes();
    const item = (e: (typeof lista)[number], acao: AcaoAplicar) => {
      const grava = acao === 'alterar' || acao === 'adicionar';
      const modo: ModoGravar = grava ? this.modoDe(e.versaoId) : 'estrategia';
      const outros = acao === 'adicionar' && grava && e.ajustada ? this.cenariosQueUsam([e.id]) : [];
      const fatiaNova = fatiaDoForm(e.fatia);
      return {
        chave: `${acao}-${e.versaoId}`, acao, id: e.id, versaoId: e.versaoId, nome: e.nome, ativa: e.ativa, pausadas: e.pausadas, parametros: e.parametros,
        resumo: e.resumo, fatia: fatiaNova, modo, outros,
        diffs: grava && e.ajustada ? this.diferencas(e.tipo?.campos ?? [], e.salvos, e.parametros) : [],
        fatiaTexto: (acao === 'fatia' || (acao === 'adicionar' && fatiaNova)) ? descreverFatia(fatiaNova) : null,
        // desativada: só entra no cenário como cópia (ou depois de reativar)
        bloqueio: acao === 'adicionar' && !e.ativa && modo !== 'copia' ? 'desativada' : null,
        escolheModo: acao === 'adicionar' && !e.ativa,
        destino: acao === 'desativar' ? `Para de decidir neste cenário (as operações já feitas ficam). E${e.id} continua salva.`
          : acao === 'fatia' ? `Muda só a fatia deste cenário; a estratégia salva E${e.id} não muda. Refaz o cenário desde o começo.`
          : e.ajustada ? `Adiciona com parâmetros locais a este cenário.`
          : `Adiciona a estratégia a este cenário.`,
      };
    };
    return [
      ...m.removidas.map((e) => item(e, 'desativar')),
      ...m.alteradas.map((e) => item(e, 'alterar')),
      ...m.fatias.map((e) => item(e, 'fatia')),
      ...m.novas.map((e) => item(e, 'adicionar')),
    ];
  });
  protected readonly quantasMudancas = computed(() => this.itensAplicar().length + (this.mudaCenario() ? 1 : 0));
  protected readonly bloqueios = computed(() => this.itensAplicar().filter((i) => i.bloqueio));
  protected readonly nomesBloqueios = computed(() => this.bloqueios().map((i) => `E${i.id} ${i.nome} (desativada)`).join(', '));
  protected readonly temFatia = computed(() => this.itensAplicar().some((i) => i.acao === 'fatia'));
  /** Passos da gravação em andamento ou da última (null = ainda revisando). */
  protected readonly passos = signal<{ texto: string; estado: EstadoPasso; erro?: string }[] | null>(null);
  protected readonly aplicado = computed(() => !!this.passos()?.length && this.passos()!.every((p) => p.estado === 'ok'));
  protected readonly falhou = computed(() => !!this.passos()?.some((p) => p.estado === 'erro'));

  private diferencas(campos: Campo[], antes: Params, depois: Params) {
    const chaves = [...new Set([...campos.map((c) => c.chave), ...Object.keys(depois)])];
    return chaves.flatMap((k) => {
      if (JSON.stringify(antes?.[k]) === JSON.stringify(depois?.[k])) return [];
      const c = campos.find((x) => x.chave === k);
      return [{ rotulo: c?.rotulo ?? k, de: this.formatar(c, antes?.[k]), para: this.formatar(c, depois?.[k]) }];
    });
  }
  private formatar(c: Campo | undefined, v: unknown): string {
    if (v === null || v === undefined || v === '') return '—';
    if (c?.tipo === 'alocacao' && Array.isArray(v)) return (v as { ticker: string; percentual: number }[]).map((a) => `${a.ticker} ${a.percentual}%`).join(' · ') || '—';
    if (c?.tipo === 'ativos' && Array.isArray(v)) return v.length ? v.join(', ') : 'todos os ativos';
    if (c?.tipo === 'opcao') return c.opcoes?.find((o) => o.valor === v)?.rotulo ?? String(v);
    if (typeof v === 'number') {
      const n = v.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
      return c?.sufixo === 'R$' ? `R$ ${n}` : c?.sufixo?.startsWith('%') ? `${n}%` : c?.sufixo ? `${n} ${c.sufixo}` : n;
    }
    if (typeof v === 'boolean') return v ? 'sim' : 'não';
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
  }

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
    effect(() => this.rascunhoChange.emit(this.temMudancas()));
    // Cenário salvo abre no resultado válido; qualquer escolha manual passa a controlar o painel aberto.
    effect(() => {
      const atual = this.r();
      if (atual && !this.etapaInteragida()) this.etapa.set('resultado');
    });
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
  protected usarOtimizada(o: { tipo: string; nome: string; parametros: Params; regras?: { tipo: string; nomeTipo: string; parametros: Params }[] }) {
    return this.gravar(async () => {
      if (o.regras?.length) {
        for (const r of o.regras) await this.criarETrazer({
          nome: `${r.tipo === o.regras[0].tipo ? 'Compra' : 'Venda'} otimizada · ${r.nomeTipo}`.slice(0, 120), tipo: r.tipo, parametros: r.parametros,
        });
        return `Par de compra e venda criado e incluído na simulação.`;
      }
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
    if (this.temMudancas()) this.abrirAplicar();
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

  protected abrirAplicar() {
    this.passos.set(null);
    this.aplicando.set(true);
  }
  protected fecharAplicar() {
    if (this.ocupado() && this.passos()) return; // gravando: espera terminar
    this.aplicando.set(false);
    if (!this.falhou()) this.passos.set(null);
  }

  /** Reativa a estratégia (em todos os cenários onde foi pausada) para poder levá-la ao cenário. */
  protected async reativar(id: number) {
    const e = this.catalogo().find((x) => x.id === id);
    if (!e) return;
    if (e.pausadas && !(await this.tela.confirmar(`Reativar E${id}?`,
      `"${e.nome}" também volta a decidir em ${e.pausadas} cenário(s) onde foi pausada, a partir do próximo pregão.`, 'Reativar', false))) return;
    return this.gravar(async () => {
      await this.lab.ativarEstrategia(id, true);
      this.modos.update(({ [e.versaoId]: _, ...resto }) => resto);
      return `E${id} "${e.nome}" reativada. Já pode ir para o cenário.`;
    });
  }

  /**
   * Leva para o cenário o que está diferente na simulação, um passo por vez. Cada passo que dá certo sai da simulação;
   * se um falha, os seguintes ficam pendentes e a simulação continua com tudo o que faltou, para corrigir e tentar de novo.
   */
  protected async aplicar() {
    if (this.bloqueios().length || this.ocupado()) return;
    const itens = this.itensAplicar();
    const desde = this.desde();
    const id = this.cenarioId();
    const ceId = (v: number) => {
      const ce = this.doCenario().find((e) => e.versaoId === v);
      if (!ce) throw new Error('A estratégia não está mais ativa neste cenário. Recarregue a tela.');
      return ce.id;
    };
    const cenario = this.mudaCenario() ? this.ajusteCenario() : null;
    const soFatiaOuNada = itens.every((i) => i.acao === 'fatia');
    const esquecer = (v: number) => {
      this.desfazer(v);
      this.fatiasAjuste.update(({ [v]: _, ...resto }) => resto);
      this.modos.update(({ [v]: _, ...resto }) => resto);
    };
    const tirarDaSimulacao = (v: number) => {
      this.trazidas.update((l) => l.filter((x) => x !== v));
      esquecer(v);
    };
    /**
     * Cópia criada: na simulação ela entra no lugar da original (com a mesma fatia). Se um passo seguinte falhar, o que
     * falta já aparece certo para tentar de novo (pôr a cópia, tirar a original), sem criar outra cópia.
     */
    const trocarPelaCopia = (v: number, copia: number, fatia: ConfigFatia | null) => {
      esquecer(v);
      this.trazidas.update((l) => [...new Set([...l.filter((x) => x !== v), copia])]);
      this.ligadas.update((l) => [...new Set([...l.filter((x) => x !== v), copia])]);
      this.fatiasAjuste.update((a) => ({ ...a, [copia]: formDaFatia(fatia) }));
    };
    const plano: { texto: string; fazer: () => Promise<unknown> }[] = [];
    // a configuração do cenário vai antes: o que vier depois já é refeito com ela
    if (cenario) {
      plano.push({
        texto: `Configuração do cenário: mínimo R$ ${cenario.valorMinimoOperacao}, carência ${cenario.carenciaVendaDias} dias`,
        fazer: async () => {
          await this.lab.atualizarCenario(id, { ...cenario, reprocessar: desde === 'inicio' && soFatiaOuNada && !itens.length });
          this.ajusteCenario.set(null);
        },
      });
    }
    for (const i of itens) {
      const rot = `E${i.id} ${i.nome}`;
      if (i.acao === 'desativar') {
        plano.push({ texto: `Tirar ${rot} do cenário`, fazer: () => this.lab.desativarEstrategia(id, ceId(i.versaoId)) });
      } else if (i.acao === 'alterar') {
        plano.push({
          texto: `Aplicar os parâmetros de ${rot} só neste cenário`,
          fazer: async () => {
            await this.lab.trocarParametros(id, ceId(i.versaoId), i.parametros, desde);
            this.desfazer(i.versaoId);
          },
        });
      } else if (i.acao === 'fatia') {
        plano.push({
          texto: `Fatia de ${rot}: ${i.fatiaTexto}`,
          fazer: async () => {
            await this.lab.definirFatia(id, ceId(i.versaoId), i.fatia);
            this.fatiasAjuste.update(({ [i.versaoId]: _, ...resto }) => resto);
          },
        });
      } else if (i.modo === 'copia') {
        plano.push({
          texto: `Criar uma cópia ativa de ${rot}${i.diffs.length ? ' com os parâmetros da simulação' : ''} e pôr no cenário`,
          fazer: async () => {
            const c = await this.lab.duplicarEstrategia(i.id, undefined, i.parametros);
            trocarPelaCopia(i.versaoId, c.versaoId, i.fatia);
            await this.lab.adicionarEstrategia(id, c.versaoId, desde, i.fatia, i.parametros);
            tirarDaSimulacao(c.versaoId);
          },
        });
      } else {
        plano.push({
          texto: `${i.diffs.length ? `Gravar os parâmetros novos em ${rot} e pôr` : `Pôr ${rot}`} no cenário${i.fatia ? ` com fatia de ${i.fatiaTexto}` : ''}`,
          fazer: async () => {
            await this.lab.adicionarEstrategia(id, i.versaoId, desde, i.fatia, i.parametros);
            tirarDaSimulacao(i.versaoId);
          },
        });
      }
    }
    if (desde === 'inicio' && itens.length && itens.every((i) => i.acao === 'desativar')) {
      plano.push({ texto: 'Refazer o cenário desde o começo', fazer: () => this.lab.reprocessar(id) });
    }

    const marcar = (k: number, estado: EstadoPasso, erro?: string) =>
      this.passos.update((ps) => ps && ps.map((p, j) => (j === k ? { ...p, estado, erro } : p)));
    this.passos.set(plano.map((p) => ({ texto: p.texto, estado: 'pendente' as EstadoPasso })));
    this.ocupado.set(true);
    try {
      for (let k = 0; k < plano.length; k++) {
        marcar(k, 'andando');
        try {
          await plano[k].fazer();
          marcar(k, 'ok');
        } catch (e) {
          marcar(k, 'erro', msgErro(e));
          this.tela.avisar('Nem tudo foi gravado: veja o que ficou pendente.', 'aviso-erro');
          return;
        }
      }
      this.editando.set(null);
      this.tela.avisar(desde === 'inicio' ? 'Aplicado: o cenário foi refeito desde o começo.' : 'Aplicado: vale daqui para frente.');
    } finally {
      this.ocupado.set(false);
    }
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
      this.configDoResultado.set(c);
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
