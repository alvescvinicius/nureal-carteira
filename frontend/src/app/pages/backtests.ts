import { DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { msgErro } from '../core/api.service';
import { recurso } from '../core/atualizacao';
import {
  BacktestSalvo, CenarioResumo, ConfigBacktest, Estrategia, LAB, LaboratorioService, NOME_PARTIDA, NOME_PERIODO, PartidaBacktest,
  PeriodoBacktest, ResultadoBacktest, resumoParametros, TipoEstrategia, Campo,
} from '../core/laboratorio';
import { EstadoComponent } from '../shared/estado.component';
import { fmtPct, FORMATOS, hojeISO, sinalClasse } from '../shared/formatos';
import { CORES, GraficoComponent } from '../shared/grafico.component';
import { ResultadoBacktestComponent } from '../shared/resultado-backtest.component';
import { ParametrosComponent } from '../shared/parametros.component';
import { ExplicacaoComponent } from '../shared/explicacao.component';
import { VariacoesComponent } from '../shared/variacoes.component';
import { OtimizadorComponent } from '../shared/otimizador.component';

interface LinhaAlocacao {
  ticker: string;
  percentual: number;
}

type Rodado = ResultadoBacktest & { nome: string };

/** JSON com chaves em ordem, para comparar parâmetros. */
const normalizar = (o: unknown): string =>
  JSON.stringify(o, (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v));

interface Rodada {
  n: number;
  r: Rodado;
  /** "Estratégia — parâmetros" de cada uma (* = ajustada só na simulação). */
  linhas: string[];
  periodo: string;
  com: number;
  sem: number;
  queda: number;
}

/**
 * Backtest separado dos cenários: monte uma carteira (ativos e %), parta da carteira real ou de um cenário, escolha
 * estratégias (opcional) e o período, e veja a evolução até hoje. Simulações podem ser salvas, comparadas e virar cenário.
 */
@Component({
  selector: 'app-backtests',
  imports: [DecimalPipe, EstadoComponent, GraficoComponent, ResultadoBacktestComponent, ParametrosComponent, ExplicacaoComponent, VariacoesComponent, OtimizadorComponent, ...FORMATOS],
  template: `
    <header class="page-header">
      <div>
        <h1>Backtest</h1>
        <p class="suave">Monte uma carteira, escolha estratégias e um período no passado e veja como ela teria evoluído até hoje.
          Nada aqui mexe na carteira real nem nos cenários.</p>
      </div>
      <div class="acoes">
        <button class="btn btn-primario" type="button" (click)="nova()">+ Nova simulação</button>
      </div>
    </header>

    <section class="card">
      <h2>Simulações salvas</h2>
      <app-estado [carregando]="salvos.isLoading()" [erro]="salvos.error()" />
      @if ((salvos.value() ?? []).length) {
        <div class="tabela-wrap"><table>
          <thead><tr>
            <th style="width: 28px"></th><th>Simulação</th><th>Período</th><th>Estratégias</th>
            <th class="num">Resultado</th><th class="num">Sem estratégias</th><th class="num">CDI</th><th class="num">Maior queda</th><th></th>
          </tr></thead>
          <tbody>
            @for (b of salvos.value() ?? []; track b.id) {
              <tr [class.selecionada]="editandoId() === b.id">
                <td><input type="checkbox" [checked]="comparar().includes(b.id)" (change)="alternarComparar(b.id)" [attr.aria-label]="'Comparar ' + b.nome" /></td>
                <td><a href="" (click)="$event.preventDefault(); abrir(b)"><strong>{{ b.nome }}</strong></a>
                  <div class="pequeno suave">{{ resumoPartida(b.config) }}</div></td>
                <td>{{ rotuloPeriodo(b.config) }}<div class="pequeno suave">desde {{ b.inicio | dataBr }}</div></td>
                <td class="pequeno">@for (n of nomesVersoes(b.config.versaoIds); track $index) { <div>{{ n }}</div> } @empty { <span class="suave">nenhuma (manter)</span> }</td>
                @if (b.ultimoResultado; as u) {
                  <td class="num" [class]="cls(u.com)">{{ u.com | pct: true }}<div class="pequeno suave">rodada {{ u.rodadoEm | dataBr }}</div></td>
                  <td class="num" [class]="cls(u.sem)">{{ b.config.versaoIds.length ? (u.sem | pct: true) : '—' }}</td>
                  <td class="num">{{ u.cdi | pct: true }}</td>
                  <td class="num neg">{{ u.drawdown | pct }}</td>
                } @else {
                  <td class="num suave" colspan="4">ainda não rodada</td>
                }
                <td class="num"><button class="btn btn-mini" type="button" (click)="rodarSalvo(b)" [disabled]="rodando()">Rodar</button></td>
              </tr>
            }
          </tbody>
        </table></div>
        <div class="acoes" style="margin-top: 10px">
          <button class="btn" type="button" (click)="rodarComparacao()" [disabled]="comparar().length < 2 || rodando()">
            Comparar selecionadas ({{ comparar().length }})</button>
          <span class="pequeno suave">Marque duas ou mais para ver as curvas lado a lado.</span>
        </div>
      } @else if (!salvos.isLoading()) {
        <p class="suave">Nenhuma simulação salva ainda. Monte uma abaixo e clique em <strong>Salvar</strong> para guardar e rodar de novo depois.</p>
      }
    </section>

    @if (comparacao().length) {
      <section class="card">
        <div class="page-header" style="margin-bottom: 6px">
          <h2 style="margin: 0">Comparação</h2>
          <button class="btn btn-mini" type="button" (click)="comparacao.set([])">Fechar</button>
        </div>
        <p class="pequeno suave" style="margin-top: 0">Cada curva começa em 100 na sua data de início; o CDI acompanha a simulação mais longa.</p>
        @if (graficoComparacao(); as cfg) { <app-grafico [config]="cfg" [altura]="320" /> }
        <div class="tabela-wrap" style="margin-top: 10px"><table>
          <thead><tr><th>Simulação</th><th>Desde</th><th class="num">Resultado</th><th class="num">Sem estratégias</th><th class="num">CDI</th>
            <th class="num">% do CDI</th><th class="num">Maior queda</th><th class="num">Volatilidade</th><th class="num">Final</th></tr></thead>
          <tbody>
            @for (c of comparacao(); track c.nome; let i = $index) {
              <tr>
                <td><span class="bolinha" [style.background]="cor(i)"></span> <strong>{{ c.nome }}</strong></td>
                <td>{{ c.inicio | dataBr }}</td>
                <td class="num" [class]="cls(c.comEstrategias.metricas?.rentabilidade)">{{ c.comEstrategias.metricas?.rentabilidade | pct: true }}</td>
                <td class="num">{{ c.estrategias.length ? (c.semEstrategias.metricas?.rentabilidade | pct: true) : '—' }}</td>
                <td class="num">{{ c.comEstrategias.metricas?.cdiPeriodo | pct: true }}</td>
                <td class="num">{{ c.comEstrategias.metricas?.percentualCdi | pct }}</td>
                <td class="num neg">{{ c.comEstrategias.metricas?.drawdownMaximo | pct }}</td>
                <td class="num">{{ c.comEstrategias.metricas?.volatilidadeAnual | pct }}</td>
                <td class="num">{{ c.patrimonioFinal | brl }}</td>
              </tr>
            }
          </tbody>
        </table></div>
      </section>
    }

    <section class="card" id="montar">
      <h2>{{ editandoId() ? 'Simulação: ' + nome() : 'Montar simulação' }}</h2>

      <div class="form-linha">
        <div class="campo" style="flex: 1; min-width: 220px"><label for="bt-nome">Nome</label>
          <input id="bt-nome" type="text" maxlength="120" placeholder="Ex.: 50% WRLD11 + 50% IVVB11 com realização" [value]="nome()" #nm (input)="nome.set(nm.value)" /></div>
      </div>

      <div class="campo" style="margin-top: 12px"><label>Período (até hoje)</label>
        <div class="chips">
          @for (p of periodos; track p) { <button class="chip" type="button" [class.ativo]="periodo() === p" (click)="periodo.set(p)">{{ nomePeriodo[p] }}</button> }
          @if (periodo() === 'data') { <input type="date" aria-label="Data de início" [max]="hoje" [value]="inicioData()" #di (change)="inicioData.set(di.value)" /> }
        </div>
        <div class="pequeno suave" style="margin-top: 4px">De {{ inicioEfetivo() | dataBr }} até o último pregão.
          @if (periodo() === 'ano') { Salva como "este ano": em 2027 passa a valer desde 01/01/2027. }
          @else if (periodo() !== 'data') { Salva como "últimos {{ nomePeriodo[periodo()] }}": ao rodar de novo depois, a janela anda junto. }
          Plano gratuito da brapi: cotações de ~3 meses; períodos maiores começam onde houver dados.</div>
      </div>

      <div class="campo" style="margin-top: 12px"><label>Começar com</label>
        <div class="chips">
          @for (p of partidas; track p) { <button class="chip" type="button" [class.ativo]="partida() === p" (click)="partida.set(p)">{{ rotuloPartida[p] }}</button> }
        </div>
      </div>

      @if (partida() === 'ALOCACAO' || partida() === 'CAPITAL') {
        <div class="form-linha" style="margin-top: 10px">
          <div class="campo"><label for="bt-cap">Capital inicial (R$)</label>
            <input id="bt-cap" type="number" min="0" step="1000" style="width: 160px" [value]="capital()" #cp (input)="capital.set(+cp.value)" /></div>
        </div>
      }
      @if (partida() === 'ALOCACAO') {
        <div class="tabela-wrap" style="margin-top: 10px; max-width: 520px"><table>
          <thead><tr><th>Ativo (código B3)</th><th class="num">% do capital</th><th class="num">Valor</th><th></th></tr></thead>
          <tbody>
            @for (l of alocacao(); track $index; let i = $index) {
              <tr>
                <td><input type="text" style="width: 120px; text-transform: uppercase" placeholder="WRLD11" [value]="l.ticker" #tk (change)="mudarLinha(i, { ticker: tk.value.trim().toUpperCase() })" [attr.aria-label]="'Ativo ' + (i + 1)" /></td>
                <td class="num"><input type="number" min="0" max="100" step="1" style="width: 80px" [value]="l.percentual" #pc (input)="mudarLinha(i, { percentual: +pc.value })" [attr.aria-label]="'Percentual ' + (i + 1)" /></td>
                <td class="num">{{ (capital() * l.percentual) / 100 | brl }}</td>
                <td><button class="btn btn-mini" type="button" (click)="removerLinha(i)" aria-label="Remover">✕</button></td>
              </tr>
            }
          </tbody>
          <tfoot><tr>
            <td><button class="btn btn-mini" type="button" (click)="adicionarLinha()">+ Ativo</button>
              <button class="btn btn-mini" type="button" (click)="distribuir()" [disabled]="!alocacao().length">Dividir igual</button></td>
            <td class="num" [class.neg]="totalPct() > 100"><strong>{{ totalPct() | number: '1.0-2' }}%</strong></td>
            <td class="num pequeno suave" colspan="2">caixa {{ (100 - totalPct()) > 0 ? ((100 - totalPct()) | number: '1.0-2') + '%' : '0%' }}</td>
          </tr></tfoot>
        </table></div>
        <div class="pequeno suave" style="margin-top: 4px">Compra cotas inteiras no fechamento do primeiro dia; a sobra fica em caixa rendendo o % do CDI abaixo.</div>
      }
      @if (partida() === 'CENARIO') {
        <div class="form-linha" style="margin-top: 10px">
          <div class="campo"><label for="bt-cen">Cenário</label>
            <select id="bt-cen" #ce (change)="cenarioId.set(+ce.value || null)">
              <option value="">Escolha…</option>
              @for (c of cenarios.value() ?? []; track c.id) { <option [value]="c.id" [selected]="cenarioId() === c.id">{{ c.nome }}</option> }
            </select></div>
        </div>
        <div class="pequeno suave" style="margin-top: 4px">Usa as posições que o cenário tem hoje, compradas aos preços da data de início.</div>
      }
      @if (partida() === 'REAL') {
        <div class="pequeno suave" style="margin-top: 8px">Sua carteira real como estava na data de início (renda fixa vira caixa rendendo o % do CDI).</div>
      }

      <div class="campo" style="margin-top: 14px"><label>Estratégias {{ partida() === 'CAPITAL' ? '' : '(opcional)' }}</label>
        <div class="chips">
          @for (e of estrategiasDisponiveis(); track e.versaoId) {
            <button class="chip" type="button" [class.ativo]="versaoIds().includes(e.versaoId)" (click)="alternarVersao(e.versaoId)">{{ e.nome }}@if (ajustado(e.versaoId)) { * }</button>
          } @empty { <span class="pequeno suave">Nenhuma estratégia criada ainda.</span> }
          <button class="chip" type="button" [class.ativo]="criandoEstr()" (click)="abrirNovaEstrategia()">+ Nova estratégia</button>
        </div>
        @if (!versaoIds().length && partida() !== 'CAPITAL') { <div class="pequeno suave" style="margin-top: 4px">Sem estratégias: mostra só como a carteira de partida teria ido, sem mexer nela.</div> }
      </div>

      @if (criandoEstr()) {
        <div class="estr-card">
          <div class="form-linha">
            <div class="campo"><label for="ne-tipo">Tipo</label>
              <select id="ne-tipo" #nt (change)="escolherTipoNova(nt.value)">
                @for (t of tipos.value() ?? []; track t.tipo) { <option [value]="t.tipo" [selected]="novaEstr().tipo === t.tipo">{{ t.nome }}</option> }
              </select></div>
            <div class="campo" style="flex: 1; min-width: 200px"><label for="ne-nome">Nome</label>
              <input id="ne-nome" type="text" maxlength="120" [value]="novaEstr().nome" #nn (input)="novaEstr.set({ ...novaEstr(), nome: nn.value })" placeholder="Ex.: Tendência 8/5" /></div>
          </div>
          @if (tipoPorNome(novaEstr().tipo); as t) {
            <p class="pequeno suave" style="margin: 6px 0">{{ t.descricao }}</p>
            <app-parametros [campos]="t.campos" [valor]="novaEstr().parametros" (valorChange)="novaEstr.set({ ...novaEstr(), parametros: $event })" />
            <app-explicacao [tipo]="t.tipo" [parametros]="novaEstr().parametros" />
          }
          <div class="acoes" style="margin-top: 8px">
            <button class="btn btn-primario" type="button" (click)="criarEstrategia()" [disabled]="ocupado() || !novaEstr().nome.trim()">Criar e usar nesta simulação</button>
            <button class="btn" type="button" (click)="criandoEstr.set(false)">Cancelar</button>
          </div>
        </div>
      }

      @for (e of selecionadas(); track e.versaoId) {
        <div class="estr-card" [class.ajustada]="ajustado(e.versaoId)">
          <div class="estr-topo">
            <div>
              <strong>{{ e.nome }}</strong><span class="pequeno suave" style="margin: 0 6px">{{ e.tipo?.nome }}</span>
              @if (ajustado(e.versaoId)) { <span class="badge badge-alerta">ajustada só nesta simulação</span> }
            </div>
            <div class="acoes">
              <button class="btn btn-mini" type="button" (click)="editando.set(editando() === e.versaoId ? null : e.versaoId)">{{ editando() === e.versaoId ? 'Fechar' : 'Ajustar parâmetros' }}</button>
              @if (ajustado(e.versaoId)) {
                <button class="btn btn-mini" type="button" (click)="desfazerAjuste(e.versaoId)">Desfazer ajuste</button>
                <button class="btn btn-mini" type="button" (click)="salvarNaEstrategia(e.versaoId)" [disabled]="ocupado()">Salvar na estratégia</button>
              }
              <button class="btn btn-mini" type="button" (click)="alternarVersao(e.versaoId)" aria-label="Tirar da simulação">✕</button>
            </div>
          </div>
          @if (e.tipo) { <app-explicacao [tipo]="e.tipo.tipo" [parametros]="paramsEfetivos(e.versaoId)" [compacto]="editando() !== e.versaoId" /> }
          @if (editando() === e.versaoId && e.tipo) {
            <div style="margin-top: 8px">
              <app-parametros [campos]="e.tipo.campos" [valor]="paramsEfetivos(e.versaoId)" (valorChange)="ajustar(e.versaoId, $event)" />
              @if (numericos(e.tipo.campos).length) {
                <div class="chips" style="margin-top: 8px">
                  <span class="pequeno suave">Ver o efeito no resultado de:</span>
                  @for (c of numericos(e.tipo.campos); track c.chave) {
                    <button class="chip" type="button" [class.ativo]="testando()?.versaoId === e.versaoId && testando()?.chave === c.chave"
                      (click)="alternarTeste(e.versaoId, c.chave)">{{ c.rotulo }}</button>
                  }
                </div>
                @if (testando(); as t) {
                  @if (t.versaoId === e.versaoId && campoDe(e.tipo.campos, t.chave); as c) {
                    <app-variacoes [config]="cfgAtual()" [versaoId]="e.versaoId" [campo]="c" [parametros]="paramsEfetivos(e.versaoId)"
                      (usar)="usarValor(e.versaoId, c.chave, $event)" />
                  }
                }
              }
              <p class="pequeno suave" style="margin: 6px 0 0">Os ajustes valem só para as simulações desta tela até você clicar em "Salvar na estratégia"
                (que muda a estratégia e refaz desde o começo os cenários que a usam). Clique em <strong>Simular</strong> para ver a diferença.</p>
            </div>
          }
        </div>
      }

      <div class="form-linha" style="margin-top: 12px">
        <div class="campo"><label for="bt-cdi">Caixa rende (% do CDI)</label>
          <input id="bt-cdi" type="number" min="0" max="300" step="5" style="width: 100px" [value]="caixaPctCdi()" #cd (input)="caixaPctCdi.set(+cd.value)" /></div>
        <div class="campo"><label for="bt-custo">Custo por operação (%)</label>
          <input id="bt-custo" type="number" min="0" max="10" step="0.05" style="width: 100px" [value]="custoPct()" #cu (input)="custoPct.set(+cu.value)" /></div>
      </div>

      <div class="acoes" style="margin-top: 14px; flex-wrap: wrap">
        <button class="btn btn-primario" type="button" (click)="simular()" [disabled]="rodando() || !!invalido()">{{ rodando() ? 'Simulando…' : 'Simular' }}</button>
        <button class="btn" type="button" (click)="salvar(false)" [disabled]="ocupado() || !!invalido() || !nome().trim()">{{ editandoId() ? 'Salvar alterações' : 'Salvar' }}</button>
        @if (editandoId()) {
          <button class="btn" type="button" (click)="salvar(true)" [disabled]="ocupado() || !!invalido() || !nome().trim()">Salvar como nova</button>
          <button class="btn btn-perigo" type="button" (click)="excluir()" [disabled]="ocupado()">Excluir</button>
        }
        <button class="btn" type="button" (click)="criandoCenario.set(!criandoCenario())" [disabled]="!!invalido() || temAjustes()"
          [title]="temAjustes() ? 'Salve os ajustes na estratégia antes de virar cenário' : ''">Virar cenário…</button>
        @if (invalido(); as m) { <span class="pequeno suave">{{ m }}</span> }
      </div>
      @if (criandoCenario()) {
        <div class="aviso aviso-info" style="margin-top: 10px">
          Cria um cenário com esta partida em {{ inicioEfetivo() | dataBr }} e as estratégias escolhidas. Ele refaz o período até hoje e daí em diante é acompanhado a cada pregão.
          <div class="form-linha" style="margin-top: 8px">
            <input type="text" maxlength="120" placeholder="Nome do cenário" [value]="nomeCenario()" #nc (input)="nomeCenario.set(nc.value)" aria-label="Nome do cenário" />
            <button class="btn btn-primario" type="button" (click)="virarCenario()" [disabled]="ocupado() || !nomeCenario().trim()">Criar cenário</button>
          </div>
        </div>
      }
      @if (msg(); as m) { <div class="aviso" [class]="m.tipo" style="margin-top: 10px">{{ m.texto }}@for (a of m.lista ?? []; track $index) { <div class="pequeno">• {{ a }}</div> }</div> }
    </section>

    <section class="card" id="otimizador">
      <div class="page-header" style="margin-bottom: 6px">
        <div>
          <h2 style="margin: 0">Encontrar a melhor estratégia</h2>
          <p class="pequeno suave" style="margin: 4px 0 0">Usa a partida e o período montados acima e testa centenas de combinações de estratégia e parâmetros
            para ver o que teria rendido mais que só manter. Nada é gravado; "Usar" cria a estratégia e marca na simulação.</p>
        </div>
        <button class="btn btn-mini" type="button" (click)="mostrarOtimizador.set(!mostrarOtimizador())">{{ mostrarOtimizador() ? 'Fechar' : 'Abrir' }}</button>
      </div>
      @if (mostrarOtimizador()) {
        <app-otimizador [config]="cfgPartida()" [ativosSugeridos]="ativosDaPartida()" [tiposEstrategia]="tipos.value() ?? []" (escolher)="usarOtimizada($event)" />
      }
    </section>

    @if (rodadas().length > 1) {
      <section class="card" id="rodadas">
        <div class="page-header" style="margin-bottom: 6px">
          <h2 style="margin: 0">Rodadas desta tela ({{ rodadas().length }})</h2>
          <button class="btn btn-mini" type="button" (click)="limparRodadas()">Limpar</button>
        </div>
        <p class="pequeno suave" style="margin-top: 0">Cada "Simular" vira uma rodada: ajuste parâmetros, simule de novo e compare aqui. Clique numa linha para ver os detalhes dela abaixo.</p>
        @if (graficoRodadas(); as cfg) { <app-grafico [config]="cfg" [altura]="280" /> }
        <div class="tabela-wrap" style="margin-top: 10px"><table>
          <thead><tr><th>Rodada</th><th>Estratégias e parâmetros</th><th class="num">Resultado</th><th class="num">vs. manter</th><th class="num">vs. rodada anterior</th>
            <th class="num">Maior queda</th><th class="num">Operações</th><th class="num">Final</th><th></th></tr></thead>
          <tbody>
            @for (x of rodadas(); track x.n; let i = $index) {
              <tr class="clicavel" [class.selecionada]="rodadaVista() === x.n" (click)="rodadaVista.set(x.n)">
                <td><span class="bolinha" [style.background]="cor(i)"></span> <strong>#{{ x.n }}</strong><div class="pequeno suave">{{ x.periodo }}</div></td>
                <td class="pequeno">@for (l of x.linhas; track $index) { <div>{{ l }}</div> } @empty { <span class="suave">sem estratégias</span> }</td>
                <td class="num" [class]="cls(x.com)"><strong>{{ x.com | pct: true }}</strong></td>
                <td class="num" [class]="cls(x.com - x.sem)">{{ x.linhas.length ? pp(x.com - x.sem) : '—' }}</td>
                <td class="num" [class]="cls(i ? x.com - rodadas()[i - 1].com : null)">{{ i ? pp(x.com - rodadas()[i - 1].com) : '' }}</td>
                <td class="num neg">{{ x.queda | pct }}</td>
                <td class="num">{{ x.r.operacoes.length }}</td>
                <td class="num">{{ x.r.patrimonioFinal | brl }}</td>
                <td class="num"><button class="btn btn-mini" type="button" (click)="$event.stopPropagation(); removerRodada(x.n)" aria-label="Remover rodada">✕</button></td>
              </tr>
            }
          </tbody>
        </table></div>
      </section>
    }

    @if (resultado(); as r) {
      <section class="card" id="resultado">
        <h2>Resultado{{ r.nome ? ': ' + r.nome : '' }}@if (rodadas().length > 1 && rodadaVista()) { <span class="suave"> · rodada #{{ rodadaVista() }}</span> }</h2>
        <app-resultado-backtest [r]="r" [titulo]="r.nome" />
      </section>
    }
  `,
  styles: `
    tr.selecionada td { background: var(--azul-claro); }
    tr.clicavel { cursor: pointer; }
    .estr-card { border: 1px solid var(--borda); border-radius: var(--raio); padding: 10px 12px; margin-top: 8px; background: #fafbfc; }
    .estr-card.ajustada { border-color: var(--ambar, #b7791f); background: #fffbf0; }
    .estr-topo { display: flex; justify-content: space-between; gap: 10px; align-items: flex-start; flex-wrap: wrap; }
    .estr-topo .acoes { margin: 0; }
    .bolinha { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 4px; }
  `,
})
export class BacktestsPage {
  private readonly lab = inject(LaboratorioService);
  private readonly router = inject(Router);
  protected readonly salvos = recurso<BacktestSalvo[]>(() => `${LAB}/backtests`);
  protected readonly estrategias = recurso<Estrategia[]>(() => `${LAB}/estrategias`);
  protected readonly cenarios = recurso<CenarioResumo[]>(() => `${LAB}/carteiras`);
  protected readonly cls = sinalClasse;
  protected readonly hoje = hojeISO();
  protected readonly periodos: PeriodoBacktest[] = ['1m', '3m', '6m', 'ano', '1a', '2a', '3a', '5a', 'data'];
  protected readonly nomePeriodo = NOME_PERIODO;
  protected readonly partidas: PartidaBacktest[] = ['ALOCACAO', 'REAL', 'CENARIO', 'CAPITAL'];
  protected readonly rotuloPartida: Record<PartidaBacktest, string> = {
    ALOCACAO: 'Montar carteira (ativos e %)', REAL: 'Minha carteira real na data', CENARIO: 'Posições de um cenário', CAPITAL: 'Só capital em caixa',
  };

  // Editor
  protected readonly editandoId = signal<number | null>(null);
  protected readonly nome = signal('');
  protected readonly periodo = signal<PeriodoBacktest>('3m');
  protected readonly inicioData = signal(this.menosMeses(3));
  protected readonly partida = signal<PartidaBacktest>('ALOCACAO');
  protected readonly capital = signal(100000);
  protected readonly alocacao = signal<LinhaAlocacao[]>([{ ticker: '', percentual: 50 }, { ticker: '', percentual: 50 }]);
  protected readonly cenarioId = signal<number | null>(null);
  protected readonly versaoIds = signal<number[]>([]);
  protected readonly caixaPctCdi = signal(100);
  protected readonly custoPct = signal(0);

  protected readonly rodando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly msg = signal<{ tipo: string; texto: string; lista?: string[] } | null>(null);
  /** Cada "Simular" vira uma rodada; a vista aparece em detalhe abaixo. */
  protected readonly rodadas = signal<Rodada[]>([]);
  protected readonly rodadaVista = signal<number | null>(null);
  private contadorRodadas = 0;
  protected readonly resultado = computed(() => this.rodadas().find((x) => x.n === this.rodadaVista())?.r ?? null);

  // Estratégias editáveis nesta tela
  protected readonly tipos = recurso<TipoEstrategia[]>(() => `${LAB}/estrategias/tipos`);
  /** Parâmetros ajustados só na simulação, por id da estratégia. */
  protected readonly ajustes = signal<Record<number, Record<string, unknown>>>({});
  protected readonly editando = signal<number | null>(null);
  /** Parâmetro cujo efeito está sendo testado (vários backtests com valores diferentes). */
  protected readonly testando = signal<{ versaoId: number; chave: string } | null>(null);
  protected readonly cfgAtual = computed(() => (this.invalido() ? null : this.config()));
  protected readonly mostrarOtimizador = signal(false);
  /** Partida e período (sem estratégias), para o otimizador. Só capital em caixa não serve: as estratégias testadas operam posições. */
  protected readonly cfgPartida = computed(() => {
    if (this.partida() === 'CAPITAL') return null;
    const m = this.invalido();
    if (m && !m.startsWith('Só capital')) return null;
    return { ...this.config(), versaoIds: [], parametros: {} };
  });
  protected readonly ativosDaPartida = computed(() =>
    this.partida() === 'ALOCACAO' ? this.alocacao().filter((l) => l.ticker && l.percentual > 0).map((l) => l.ticker) : [],
  );
  protected async usarOtimizada(e: { tipo: string; nome: string; parametros: Record<string, unknown> }) {
    this.ocupado.set(true);
    this.msg.set(null);
    try {
      let nome = e.nome;
      let r: { versaoId: number } | null = null;
      for (let n = 2; !r && n < 20; n++) {
        try {
          r = await this.lab.criarEstrategia({ nome, tipo: e.tipo, parametros: e.parametros });
        } catch (err) {
          if (!String(msgErro(err)).includes('Já existe')) throw err;
          nome = `${e.nome} (${n})`;
        }
      }
      if (!r) return;
      this.versaoIds.update((l) => [...l, r!.versaoId]);
      this.msg.set({ tipo: 'aviso-ok', texto: `Estratégia "${nome}" criada e marcada. Clique em Simular para ver o resultado completo.` });
      document.getElementById('montar')?.scrollIntoView({ behavior: 'smooth' });
    } catch (err) {
      this.msg.set({ tipo: 'aviso-erro', texto: msgErro(err) });
    } finally {
      this.ocupado.set(false);
    }
  }
  protected numericos(campos: Campo[]) {
    return campos.filter((c) => c.tipo === 'numero');
  }
  protected campoDe(campos: Campo[], chave: string) {
    return campos.find((c) => c.chave === chave) ?? null;
  }
  protected usarValor(versaoId: number, chave: string, valor: number) {
    this.ajustar(versaoId, { ...this.paramsEfetivos(versaoId), [chave]: valor });
  }
  protected alternarTeste(versaoId: number, chave: string) {
    const t = this.testando();
    this.testando.set(t && t.versaoId === versaoId && t.chave === chave ? null : { versaoId, chave });
  }
  protected readonly criandoEstr = signal(false);
  protected readonly novaEstr = signal<{ tipo: string; nome: string; parametros: Record<string, unknown> }>({ tipo: '', nome: '', parametros: {} });
  protected readonly comparar = signal<number[]>([]);
  protected readonly comparacao = signal<Rodado[]>([]);
  protected readonly criandoCenario = signal(false);
  protected readonly nomeCenario = signal('');

  protected readonly totalPct = computed(() => this.alocacao().reduce((s, l) => s + (l.percentual || 0), 0));

  protected readonly inicioEfetivo = computed(() => {
    const p = this.periodo();
    if (p === 'data') return this.inicioData();
    if (p === 'ano') return `${hojeISO().slice(0, 4)}-01-01`;
    const meses = { '1m': 1, '3m': 3, '6m': 6, '1a': 12, '2a': 24, '3a': 36, '5a': 60 }[p];
    return this.menosMeses(meses);
  });

  /** Estratégias para escolher (o id é o da configuração atual de cada uma). */
  protected readonly estrategiasDisponiveis = computed(() =>
    (this.estrategias.value() ?? []).filter((e) => e.atual).map((e) => ({
      versaoId: e.atual!.id, estrategiaId: e.id, nome: e.nome, salvos: e.atual!.parametros, tipo: this.tipoPorNome(e.tipo),
    })),
  );
  /** As escolhidas, na ordem em que foram marcadas. */
  protected readonly selecionadas = computed(() =>
    this.versaoIds().map((id) => this.estrategiasDisponiveis().find((e) => e.versaoId === id)).filter((e) => !!e),
  );
  protected readonly temAjustes = computed(() => this.versaoIds().some((id) => this.ajustado(id)));

  protected tipoPorNome(tipo: string): TipoEstrategia | undefined {
    return (this.tipos.value() ?? []).find((t) => t.tipo === tipo);
  }
  protected paramsEfetivos(id: number): Record<string, unknown> {
    return this.ajustes()[id] ?? this.estrategiasDisponiveis().find((e) => e.versaoId === id)?.salvos ?? {};
  }
  protected ajustado(id: number): boolean {
    const a = this.ajustes()[id];
    const e = this.estrategiasDisponiveis().find((x) => x.versaoId === id);
    return !!a && !!e && normalizar(a) !== normalizar(e.salvos);
  }
  protected resumo(id: number): string {
    const e = this.estrategiasDisponiveis().find((x) => x.versaoId === id);
    return resumoParametros(e?.tipo, this.paramsEfetivos(id));
  }
  protected ajustar(id: number, p: Record<string, unknown>) {
    this.ajustes.update((a) => ({ ...a, [id]: p }));
  }
  protected desfazerAjuste(id: number) {
    this.ajustes.update((a) => {
      const { [id]: _, ...resto } = a;
      return resto;
    });
  }
  protected async salvarNaEstrategia(id: number) {
    const e = this.estrategiasDisponiveis().find((x) => x.versaoId === id);
    if (!e) return;
    this.ocupado.set(true);
    this.msg.set(null);
    try {
      const r = await this.lab.atualizarEstrategia(e.estrategiaId, { parametros: this.paramsEfetivos(id) });
      this.desfazerAjuste(id);
      this.msg.set({
        tipo: 'aviso-ok',
        texto: `"${e.nome}" salva com os novos parâmetros.${r.reprocessados.length ? ` ${r.reprocessados.length} cenário(s) que a usam foram refeitos desde o começo.` : ''}`,
      });
    } catch (err) {
      this.msg.set({ tipo: 'aviso-erro', texto: msgErro(err) });
    } finally {
      this.ocupado.set(false);
    }
  }
  protected abrirNovaEstrategia() {
    if (this.criandoEstr()) return this.criandoEstr.set(false);
    const t = this.novaEstr().tipo || this.tipos.value()?.[0]?.tipo || '';
    this.escolherTipoNova(t);
    this.criandoEstr.set(true);
  }
  protected escolherTipoNova(tipo: string) {
    const t = this.tipoPorNome(tipo);
    this.novaEstr.update((n) => ({ ...n, tipo, parametros: t ? structuredClone(t.padrao) : {} }));
  }
  protected async criarEstrategia() {
    const n = this.novaEstr();
    this.ocupado.set(true);
    this.msg.set(null);
    try {
      const r = await this.lab.criarEstrategia({ nome: n.nome.trim(), tipo: n.tipo, parametros: n.parametros });
      this.versaoIds.update((l) => [...l, r.versaoId]);
      this.criandoEstr.set(false);
      this.novaEstr.set({ tipo: n.tipo, nome: '', parametros: {} });
      this.msg.set({ tipo: 'aviso-ok', texto: `Estratégia "${n.nome.trim()}" criada e marcada nesta simulação.` });
    } catch (err) {
      this.msg.set({ tipo: 'aviso-erro', texto: msgErro(err) });
    } finally {
      this.ocupado.set(false);
    }
  }

  // Rodadas
  private registrarRodada(r: Rodado) {
    const linhas = r.estrategias.map((e) => {
      const t = this.tipoPorNome(e.tipo);
      const p = resumoParametros(t, e.parametros ?? {});
      return `${e.nome}${e.ajustada ? '*' : ''}${p ? ' — ' + p : ''}`;
    });
    const rodada: Rodada = {
      n: ++this.contadorRodadas, r, linhas,
      periodo: `${r.inicio.split('-').reverse().join('/')} → hoje`,
      com: (r.estrategias.length ? r.comEstrategias.metricas?.rentabilidade : r.semEstrategias.metricas?.rentabilidade) ?? 0,
      sem: r.semEstrategias.metricas?.rentabilidade ?? 0,
      queda: (r.estrategias.length ? r.comEstrategias.metricas?.drawdownMaximo : r.semEstrategias.metricas?.drawdownMaximo) ?? 0,
    };
    this.rodadas.update((l) => [...l, rodada].slice(-8));
    this.rodadaVista.set(rodada.n);
    setTimeout(() => document.getElementById(this.rodadas().length > 1 ? 'rodadas' : 'resultado')?.scrollIntoView({ behavior: 'smooth' }));
  }
  protected removerRodada(n: number) {
    this.rodadas.update((l) => l.filter((x) => x.n !== n));
    if (this.rodadaVista() === n) this.rodadaVista.set(this.rodadas().at(-1)?.n ?? null);
  }
  protected limparRodadas() {
    const ultima = this.rodadas().at(-1);
    this.rodadas.set(ultima ? [ultima] : []);
    this.rodadaVista.set(ultima?.n ?? null);
  }
  protected pp(x: number): string {
    return `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2).replace('.', ',')} p.p.`;
  }
  protected readonly graficoRodadas = computed(() => {
    const lista = this.rodadas();
    if (lista.length < 2) return null;
    const curva = (r: Rodado) => (r.estrategias.length ? r.comEstrategias.pontos : r.semEstrategias.pontos);
    const ultima = lista[lista.length - 1].r;
    const datas = [...new Set([...lista.flatMap((x) => curva(x.r).map((p) => p.data)), ...ultima.cdi.map((p) => p.data)])].sort();
    const serie = (pts: { data: string; cota: number }[]) => {
      const m = new Map(pts.map((p) => [p.data, p.cota]));
      return datas.map((d) => m.get(d) ?? null);
    };
    return {
      type: 'line' as const,
      data: {
        labels: datas.map((d) => d.split('-').reverse().join('/')),
        datasets: [
          ...lista.map((x, i) => ({
            label: `#${x.n}`, data: serie(curva(x.r)), borderColor: this.cor(i), backgroundColor: this.cor(i),
            borderWidth: x.n === this.rodadaVista() ? 3.5 : 1.8, pointRadius: 0, tension: 0.1, spanGaps: true,
          })),
          { label: 'Sem estratégias', data: serie(ultima.semEstrategias.pontos), borderColor: '#111827', backgroundColor: '#111827', borderWidth: 1.5, borderDash: [6, 3], pointRadius: 0, spanGaps: true },
          { label: 'CDI', data: serie(ultima.cdi), borderColor: '#98a2b3', backgroundColor: '#98a2b3', borderWidth: 1.5, pointRadius: 0, borderDash: [2, 3], spanGaps: true },
        ],
      },
      options: {
        interaction: { mode: 'index' as const, intersect: false },
        plugins: { tooltip: { callbacks: { label: (c: { dataset: { label?: string }; parsed: { y: number } }) => ` ${c.dataset.label}: ${fmtPct((c.parsed.y - 100) / 100)}` } } },
        scales: { x: { ticks: { maxTicksLimit: 8 } } },
      },
    };
  });

  /** Ids guardados em simulações antigas → id atual da mesma estratégia. */
  private atualDe(id: number): number {
    const e = (this.estrategias.value() ?? []).find((x) => x.versoes.some((v) => v.id === id));
    return e?.atual?.id ?? id;
  }

  /** Motivo para não poder simular (ou null). */
  protected readonly invalido = computed((): string | null => {
    if (this.periodo() === 'data' && !this.inicioData()) return 'Escolha a data de início.';
    switch (this.partida()) {
      case 'ALOCACAO': {
        const linhas = this.alocacao().filter((l) => l.ticker && l.percentual > 0);
        if (!(this.capital() > 0)) return 'Informe o capital.';
        if (!linhas.length) return 'Inclua ao menos um ativo com %.';
        if (this.totalPct() > 100.0001) return 'Os percentuais passam de 100%.';
        if (new Set(linhas.map((l) => l.ticker)).size !== linhas.length) return 'Há ativo repetido.';
        return null;
      }
      case 'CAPITAL':
        if (!(this.capital() > 0)) return 'Informe o capital.';
        return this.versaoIds().length ? null : 'Só capital em caixa precisa de ao menos uma estratégia (que compre).';
      case 'CENARIO':
        return this.cenarioId() ? null : 'Escolha o cenário.';
      default:
        return null;
    }
  });

  protected readonly graficoComparacao = computed(() => {
    const lista = this.comparacao();
    if (!lista.length) return null;
    const curva = (r: Rodado) => (r.estrategias.length ? r.comEstrategias.pontos : r.semEstrategias.pontos);
    const maisLonga = [...lista].sort((a, b) => a.inicio.localeCompare(b.inicio))[0];
    const datas = [...new Set([...lista.flatMap((r) => curva(r).map((p) => p.data)), ...maisLonga.cdi.map((p) => p.data)])].sort();
    const serie = (pts: { data: string; cota: number }[]) => {
      const m = new Map(pts.map((p) => [p.data, p.cota]));
      return datas.map((d) => m.get(d) ?? null);
    };
    return {
      type: 'line' as const,
      data: {
        labels: datas.map((d) => d.split('-').reverse().join('/')),
        datasets: [
          ...lista.map((r, i) => ({ label: r.nome, data: serie(curva(r)), borderColor: this.cor(i), backgroundColor: this.cor(i), borderWidth: 2.5, pointRadius: 0, tension: 0.1, spanGaps: true })),
          { label: 'CDI', data: serie(maisLonga.cdi), borderColor: '#98a2b3', backgroundColor: '#98a2b3', borderWidth: 1.5, pointRadius: 0, borderDash: [2, 3], spanGaps: true },
        ],
      },
      options: {
        interaction: { mode: 'index' as const, intersect: false },
        plugins: {
          tooltip: {
            callbacks: {
              label: (c: { dataset: { label?: string }; parsed: { y: number } }) =>
                ` ${c.dataset.label}: ${fmtPct((c.parsed.y - 100) / 100)}`,
            },
          },
        },
        scales: { x: { ticks: { maxTicksLimit: 8 } } },
      },
    };
  });

  protected cor(i: number) {
    return CORES[i % CORES.length];
  }

  private menosMeses(meses: number): string {
    const d = new Date(`${hojeISO()}T12:00:00`);
    d.setMonth(d.getMonth() - meses);
    return d.toISOString().slice(0, 10);
  }

  protected rotuloPeriodo(c: ConfigBacktest): string {
    return !c.periodo || c.periodo === 'data' ? 'Data fixa' : c.periodo === 'ano' ? 'Este ano' : `Últimos ${NOME_PERIODO[c.periodo]}`;
  }

  protected resumoPartida(c: ConfigBacktest): string {
    const brl = (v?: number) => (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
    if (c.partida === 'ALOCACAO') return `${brl(c.capital)} em ${(c.alocacao ?? []).map((a) => `${a.ticker} ${a.percentual}%`).join(' · ')}`;
    if (c.partida === 'CAPITAL') return `${brl(c.capital)} em caixa`;
    if (c.partida === 'CENARIO') return `Posições de ${(this.cenarios.value() ?? []).find((x) => x.id === c.cenarioId)?.nome ?? 'um cenário'}`;
    return NOME_PARTIDA[c.partida];
  }

  protected nomesVersoes(ids: number[]): string[] {
    const todas = (this.estrategias.value() ?? []).flatMap((e) => e.versoes.map((v) => ({ id: v.id, nome: e.nome })));
    return [...new Set(ids.map((id) => todas.find((x) => x.id === id)?.nome ?? 'estratégia excluída'))];
  }

  // ---- edição da alocação ----
  protected mudarLinha(i: number, d: Partial<LinhaAlocacao>) {
    this.alocacao.update((l) => l.map((x, j) => (j === i ? { ...x, ...d } : x)));
  }
  protected adicionarLinha() {
    this.alocacao.update((l) => [...l, { ticker: '', percentual: Math.max(0, Math.round((100 - this.totalPct()) * 100) / 100) }]);
  }
  protected removerLinha(i: number) {
    this.alocacao.update((l) => l.filter((_, j) => j !== i));
  }
  protected distribuir() {
    const n = this.alocacao().length;
    const cada = Math.floor((10000 / n)) / 100;
    this.alocacao.update((l) => l.map((x) => ({ ...x, percentual: cada })));
  }

  protected alternarVersao(id: number) {
    this.versaoIds.update((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
  }
  protected alternarComparar(id: number) {
    this.comparar.update((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
  }

  private config(): ConfigBacktest {
    const p = this.partida();
    return {
      periodo: this.periodo(),
      inicio: this.periodo() === 'data' ? this.inicioData() : undefined,
      partida: p,
      versaoIds: this.versaoIds(),
      capital: p === 'ALOCACAO' || p === 'CAPITAL' ? this.capital() : undefined,
      alocacao: p === 'ALOCACAO' ? this.alocacao().filter((l) => l.ticker && l.percentual > 0) : undefined,
      cenarioId: p === 'CENARIO' ? this.cenarioId() ?? undefined : undefined,
      caixaPctCdi: this.caixaPctCdi(),
      custoOperacaoPct: this.custoPct(),
      parametros: Object.fromEntries(this.versaoIds().filter((id) => this.ajustado(id)).map((id) => [String(id), this.ajustes()[id]])),
    };
  }

  private carregar(b: BacktestSalvo) {
    const c = b.config;
    this.editandoId.set(b.id);
    this.nome.set(b.nome);
    this.periodo.set(c.periodo ?? 'data');
    if (c.inicio) this.inicioData.set(c.inicio);
    this.partida.set(c.partida);
    if (c.capital) this.capital.set(c.capital);
    this.alocacao.set(c.alocacao?.length ? c.alocacao.map((a) => ({ ...a })) : [{ ticker: '', percentual: 100 }]);
    this.cenarioId.set(c.cenarioId ?? null);
    this.versaoIds.set([...new Set(c.versaoIds.map((id) => this.atualDe(id)))]);
    this.ajustes.set(Object.fromEntries(Object.entries(c.parametros ?? {}).map(([k, v]) => [this.atualDe(Number(k)), v as Record<string, unknown>])));
    this.editando.set(null);
    this.caixaPctCdi.set(c.caixaPctCdi ?? 100);
    this.custoPct.set(c.custoOperacaoPct ?? 0);
    this.nomeCenario.set(b.nome);
    this.criandoCenario.set(false);
    this.msg.set(null);
  }

  protected nova() {
    this.editandoId.set(null);
    this.nome.set('');
    this.periodo.set('3m');
    this.partida.set('ALOCACAO');
    this.alocacao.set([{ ticker: '', percentual: 50 }, { ticker: '', percentual: 50 }]);
    this.versaoIds.set([]);
    this.ajustes.set({});
    this.editando.set(null);
    this.msg.set(null);
    this.criandoCenario.set(false);
    document.getElementById('montar')?.scrollIntoView({ behavior: 'smooth' });
  }

  protected async abrir(b: BacktestSalvo) {
    this.carregar(b);
    document.getElementById('montar')?.scrollIntoView({ behavior: 'smooth' });
    await this.rodarSalvo(b);
  }

  protected async rodarSalvo(b: BacktestSalvo) {
    this.rodando.set(true);
    this.msg.set(null);
    try {
      this.registrarRodada(await this.lab.simularSalvo(b.id));
    } catch (e) {
      this.msg.set({ tipo: 'aviso-erro', texto: `${b.nome}: ${msgErro(e)}` });
    } finally {
      this.rodando.set(false);
    }
  }

  protected async simular() {
    this.rodando.set(true);
    this.msg.set(null);
    try {
      const r = await this.lab.backtest(this.config());
      this.registrarRodada({ ...r, nome: this.nome().trim() });
    } catch (e) {
      this.msg.set({ tipo: 'aviso-erro', texto: msgErro(e) });
    } finally {
      this.rodando.set(false);
    }
  }

  protected async salvar(comoNova: boolean) {
    this.ocupado.set(true);
    this.msg.set(null);
    try {
      let nome = this.nome().trim();
      if (comoNova && this.salvos.value()?.some((b) => b.nome === nome)) nome = `${nome} (cópia)`;
      const b = await this.lab.salvarBacktest({ nome, config: this.config() }, comoNova ? undefined : this.editandoId() ?? undefined);
      this.carregar(b);
      this.msg.set({ tipo: 'aviso-ok', texto: `Simulação "${b.nome}" salva.` });
    } catch (e) {
      this.msg.set({ tipo: 'aviso-erro', texto: msgErro(e) });
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async excluir() {
    const id = this.editandoId();
    if (!id) return;
    this.ocupado.set(true);
    try {
      await this.lab.excluirBacktest(id);
      this.comparar.update((l) => l.filter((x) => x !== id));
      const nome = this.nome();
      this.nova();
      this.msg.set({ tipo: 'aviso-ok', texto: `Simulação "${nome}" excluída.` });
    } catch (e) {
      this.msg.set({ tipo: 'aviso-erro', texto: msgErro(e) });
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async rodarComparacao() {
    const ids = this.comparar();
    const lista = (this.salvos.value() ?? []).filter((b) => ids.includes(b.id));
    this.rodando.set(true);
    this.msg.set(null);
    const out: Rodado[] = [];
    const erros: string[] = [];
    for (const b of lista) {
      try {
        out.push(await this.lab.simularSalvo(b.id));
      } catch (e) {
        erros.push(`${b.nome}: ${msgErro(e)}`);
      }
    }
    this.comparacao.set(out);
    if (erros.length) this.msg.set({ tipo: 'aviso-erro', texto: 'Algumas simulações não rodaram:', lista: erros });
    this.rodando.set(false);
  }

  protected async virarCenario() {
    this.ocupado.set(true);
    this.msg.set(null);
    try {
      const r = await this.lab.cenarioDeBacktest({ nome: this.nomeCenario().trim(), config: this.config() });
      await this.router.navigate(['/laboratorio', r.id]);
    } catch (e) {
      this.msg.set({ tipo: 'aviso-erro', texto: msgErro(e) });
    } finally {
      this.ocupado.set(false);
    }
  }
}
