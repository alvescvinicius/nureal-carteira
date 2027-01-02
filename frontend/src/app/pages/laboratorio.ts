import { recurso } from '../core/atualizacao';
import { Component, computed, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { msgErro } from '../core/api.service';
import { BacktestAnual, CenarioResumo, Estrategia, LAB, LaboratorioService, SimulacaoResumo, resumoParametros, ROTULO_EVIDENCIA, ROTULO_PAPEL_ESTRATEGIA, TipoEstrategia } from '../core/laboratorio';
import { NOME_PERIODO, Opcao, PERIODO_PADRAO, PERIODOS_TELA, PeriodoTela } from '../core/periodo';
import { TelaService } from '../core/tela.service';
import { EstadoComponent } from '../ui/estado.component';
import { FolhaComponent } from '../ui/folha.component';
import { SegmentosComponent } from '../ui/segmentos.component';
import { FORMATOS, hojeISO, sinalClasse } from '../core/formatos';
import { ParametrosComponent } from '../shared/parametros.component';
import { ExplicacaoComponent } from '../shared/explicacao.component';

import { AcompanhamentoCenarioComponent } from '../shared/acompanhamento-cenario.component';
import { PreferenciasPaineis } from '../core/preferencias-paineis';
import { FolhaSimulacaoComponent, LinhaSimulacaoComponent } from '../shared/simulacao.component';
import { LabAbasComponent } from '../shared/lab-abas.component';
import { IconeComponent } from '../ui/icone.component';
import { SinaisService } from '../core/sinais';
import { resumoExecucao } from '../core/ordens-dia';
@Component({
  selector: 'app-laboratorio',
  imports: [LabAbasComponent, LinhaSimulacaoComponent, FolhaSimulacaoComponent, IconeComponent, RouterLink, EstadoComponent, FolhaComponent, SegmentosComponent, ParametrosComponent, ExplicacaoComponent, AcompanhamentoCenarioComponent, ...FORMATOS],
  template: `
    <header class="page-header so-desktop">
      <div><h1>Laboratório</h1><p class="suave">Carteiras virtuais com cotações reais. Nada aqui mexe na sua carteira.</p></div>
      <div class="acoes">
        <button class="btn" type="button" (click)="atualizarTudo()" [disabled]="ocupado()">{{ ocupado() ? 'Atualizando…' : 'Atualizar' }}</button>
        @if (visao() === 'cenarios') { <button class="btn btn-primario" type="button" (click)="abrirCenario()">Novo cenário</button> }
        @else { <button class="btn btn-primario" type="button" (click)="novaEstrategia()">Nova estratégia</button> }
      </div>
    </header>

    <app-lab-abas [atual]="visao()" />

    @if (visao() === 'cenarios') {
      <app-estado [carregando]="cenarios.isLoading() && !cenarios.value()" [erro]="cenarios.error()" />
      @if (cenarios.value()) {
        @if (lista().length) {
          <app-segmentos [opcoes]="periodos" [(valor)]="periodo" />
          <a class="card faixa-ordens" routerLink="/ordens">
            <span><b>{{ tituloOrdens() }}</b><small [class.ok]="execucao()?.ok" [class.atencao]="execucao() && !execucao()!.ok">{{ execucao()?.texto ?? 'Conferindo…' }}</small></span>
            <svg appIcone="avancar"></svg>
          </a>
          <div class="titulo-lista"><h2>{{ lista().length | plural: 'cenário' : 'cenários' }}</h2>
            <label class="ordenar"><select aria-label="Ordenar cenários" [value]="ordenacao()" (change)="ordenacao.set($any($event.target).value)">
              <option value="periodo">Maior rentabilidade</option>
              <option value="resultado">Maior resultado em R$</option>
              <option value="risco">Menor queda</option>
              <option value="acompanhamento">Melhor desde a criação</option>
              <option value="backtest">Melhor backtest</option>
              <option value="nome">Nome</option>
            </select></label>
          </div>
          <section class="card lista-cenarios" aria-label="Lista de cenários">
            @for (c of lista(); track c.id) {
              <article class="cenario" [class.inativa]="c.arquivada">
                <div class="linha-cenario">
                  <a class="corpo-cenario" [routerLink]="['/laboratorio', c.id]">
                    <strong class="nome-cenario">{{ c.nome }}</strong><strong class="num" [class]="cls(noPeriodo(c)?.rentabilidade)">{{ noPeriodo(c)?.rentabilidade | pct: true }}</strong>
                    <small class="suave">{{ c.patrimonio | brl }} · CDI {{ noPeriodo(c)?.cdiPeriodo | pct }}</small><small class="num" [class]="cls(noPeriodo(c)?.resultado)">{{ noPeriodo(c)?.resultado | brl: true }}</small>
                    <span class="selos">
                      <span class="situacao" [class.pos]="statusDaLinha(c) === 'Em dia'" [class.atencao]="statusDaLinha(c) === 'A conferir'">{{ statusDaLinha(c) }}</span>
                      @if (!c.arquivada && c.promovido) { <span class="badge badge-ok">Envia ordens</span> }
                      @if (!c.arquivada && c.monitoramento?.pendentes; as n) { <span class="badge badge-aviso">{{ n | plural: 'ordem gerada' : 'ordens geradas' }}</span> }
                    </span>
                  </a>
                  <button class="abrir-resumo" type="button" [attr.aria-expanded]="cenarioAberto(c.id)" [attr.aria-controls]="'cenario-detalhes-' + c.id" [attr.aria-label]="'Resumo de ' + c.nome" (click)="alternarCenario(c.id)"><svg [appIcone]="cenarioAberto(c.id) ? 'acima' : 'abaixo'"></svg></button>
                </div>
                <div class="cenario-detalhes" [id]="'cenario-detalhes-' + c.id" [hidden]="!cenarioAberto(c.id)">
                @if (cenarioAberto(c.id)) {
                <nav class="atalhos-cenario" aria-label="Abrir função do cenário">
                  <a class="atalho-cenario" [routerLink]="['/laboratorio', c.id, 'operacoes']">Operações</a>
                  <a class="atalho-cenario" [routerLink]="['/laboratorio', c.id, 'resultados']">Resultados</a>
                  <a class="atalho-cenario" [routerLink]="['/laboratorio', c.id, 'estrategias']">Estratégias</a>
                  <a class="atalho-cenario" routerLink="/laboratorio/simulador/nova" [queryParams]="{ cenario: c.id }">Otimizar</a>
                  <a class="atalho-cenario" [routerLink]="['/laboratorio', c.id, 'ativos']">Ativos</a>
                </nav>
                <div class="linha-dupla pequeno suave"><span>{{ c.arquivada ? 'Arquivado' : ativasDe(c).length ? (ativasDe(c).length | plural: 'estratégia' : 'estratégias') : 'Operado à mão' }}</span><span><b [class]="cls(noPeriodo(c)?.resultado)">{{ noPeriodo(c)?.resultado | brl: true }}</b> {{ desdeQuando(c) }}</span></div>
                @if (ativasDe(c).length) { <div class="pequeno suave nomes-ativas">{{ nomesAtivas(c) }}</div> }
                <div class="faixa">
                  <div><span>Patrimônio</span><b>{{ c.patrimonio | brl }}</b></div>
                  <div><span>CDI</span><b>{{ noPeriodo(c)?.cdiPeriodo | pct: true }}</b></div>
                  <div><span>Maior queda</span><b>{{ noPeriodo(c)?.drawdownMaximo | pct }}</b></div>
                </div>
                @if (c.monitoramento; as m) {
                  <app-acompanhamento-cenario [monitoramento]="m" [periodo]="periodo()" />
                }
                <div class="bt" [title]="tituloBacktest(c.id)">
                  <span>Backtest histórico · {{ rotuloBacktest(c.id) }}</span>
                  @if (bt(c.id); as b) {
                    @if (b.rentabilidade !== null) {
                      <b [class]="cls(b.rentabilidade)">{{ b.rentabilidade | pct: true }}</b>
                      <small>CDI {{ b.cdi | pct }} · parado {{ b.semEstrategias | pct: true }} · queda {{ b.drawdownMaximo | pct }}</small>
                    } @else { <small>sem dados para simular</small> }
                  } @else { <small>{{ backtests.error() ? 'não calculado' : 'calculando…' }}</small> }
                </div>

                }
                </div>
              </article>
            } @empty { <div class="sem-nada">Nenhum cenário disponível.</div> }
          </section>
            <details class="lab-informacoes"><summary>Sobre os resultados</summary><p>Cenários são virtuais e não alteram a carteira real. As rentabilidades são brutas de imposto. O acompanhamento considera a carteira simulada registrada após sua criação ou último recálculo; não é uma operação real. O backtest histórico é uma simulação separada. Compare cenários com a mesma janela, capital e risco.</p></details>
        } @else {
          <section class="card sem-nada">Crie uma carteira virtual para testar estratégias sem mexer na sua.<br /><button class="btn btn-primario" type="button" (click)="abrirCenario()">Criar cenário</button></section>
        }
      }
    } @else {
      <app-estado [carregando]="estrategias.isLoading() && !estrategias.value()" [erro]="estrategias.error()" />
      @if ((estrategias.value() ?? []).length > 3) {
        <div class="filtros-estr">
          <div class="campo"><label for="busca-estr">Buscar</label>
            <input id="busca-estr" type="search" placeholder="Nome, código (E7) ou ativo" [value]="busca()" #bq (input)="buscarEstrategia(bq.value)" /></div>
          <app-segmentos rotulo="Mostrar" [opcoes]="filtrosStatus" [valor]="filtroStatus()" (valorChange)="filtrarStatus($any($event))" />
        </div>
      }
      <div class="lab-lista-estrategias">
      @for (g of grupos(); track g.titulo) {
        @if (g.itens.length || estrategiasFiltradas().length === 0) {
          <h2 class="grupo">{{ g.titulo }}</h2>
          <section class="card">
            <ul class="lista quebra">
              @for (s of g.itens; track s.id) {
                <li [class.desligada]="s.ativa === false"><button class="item estr" type="button" (click)="acoes.set(s)">
                  <span class="t"><span class="codigo">E{{ s.id }}</span>{{ s.nome }}</span>
                  <span class="x">{{ s.ativa === false ? 'desativada' : usos(s) ? (usos(s) | plural: 'cenário' : 'cenários') : 'sem uso' }}</span>
                  <span class="s" style="grid-column: 1 / -1"><b>{{ tipoDe(s.tipo)?.nome ?? s.tipo }}</b>@if (tipoDe(s.tipo); as t) { <span class="selo-evidencia">{{ rotuloPapel[t.papel] }}</span> }@if (tipoDe(s.tipo)?.evidencia; as ev) { <span class="selo-evidencia" [class]="'ev-' + ev.nivel" [title]="ev.resumo">{{ rotuloEvidencia[ev.nivel] }}</span> } · {{ resumo(s) }}</span>
                  @if (s.cenarios?.length) { <span class="s nomes" style="grid-column: 1 / -1">{{ nomesCenarios(s) }}</span> }
                </button></li>
              } @empty { <li class="sem-nada">Nenhuma estratégia ainda.<br /><button class="btn btn-primario" type="button" (click)="novaEstrategia()">Criar estratégia</button></li> }
            </ul>
          </section>
        }
      }
      <details class="lab-informacoes"><summary>Sobre os resultados</summary><p>Cenários são virtuais e não alteram a carteira real. As rentabilidades são brutas de imposto. O acompanhamento considera a carteira simulada registrada após sua criação ou último recálculo; não é uma operação real. O backtest histórico é uma simulação separada. Compare cenários com a mesma janela, capital e risco.</p></details>
      </div>
    }

    @if (folha() === 'cenario') {
      <app-folha titulo="Novo cenário" (fechar)="folha.set(null)">
        <div class="campo"><label for="c-nome">Nome</label><input id="c-nome" type="text" placeholder="ex.: Escalonada WRLD11" [value]="nc().nome" #n (input)="setNc('nome', n.value)" /></div>
        <div class="campo"><label>Começar com</label><app-segmentos rotulo="Começar com" style="margin: 0" [opcoes]="origens" [valor]="$any(nc().origem)" (valorChange)="setNc('origem', $event)" /></div>
        <div class="form-linha">
          @if (nc().origem === 'ZERADA') {
            <div class="campo"><label for="c-cap">Capital inicial (R$)</label><input id="c-cap" type="number" inputmode="decimal" min="0" step="1000" [value]="nc().capital" #c (input)="setNc('capital', c.value)" /></div>
          } @else {
            <div class="campo"><label for="c-extra">Caixa extra (R$)</label><input id="c-extra" type="number" inputmode="decimal" min="0" step="1000" [value]="nc().extra" #x (input)="setNc('extra', x.value)" /></div>
          }
          <div class="campo"><label for="c-data">Data de início</label><input id="c-data" type="date" [max]="hoje" [value]="nc().dataInicio" #d (input)="setNc('dataInicio', d.value)" /></div>
        </div>
        @if (nc().origem === 'CLONE') {
          <label class="check" style="margin-top: 12px"><input type="checkbox" [checked]="nc().real" (change)="setNc('real', !nc().real)" /> Trazer o que a carteira fez depois do início (compras, vendas e eventos da B3)</label>
          <label class="check" style="margin-top: 8px"><input type="checkbox" [checked]="nc().rf" (change)="setNc('rf', !nc().rf)" /> Incluir a renda fixa como caixa</label>
        }
        <div class="campo" style="margin-top: 14px"><label>Simulação salva</label>
          @if (simulacoes.value()?.length) {
            <section class="card lista-sim">
              @for (s of simulacoes.value()!; track s.id) { <app-linha-simulacao [s]="s" [selecionavel]="true" [selecionada]="simulacaoNc() === s.id" (escolher)="escolherSimulacao(s)" (detalhes)="simulacaoAberta.set(s.id)" /> }
            </section>
          } @else { <p class="pequeno suave" style="margin: 0">Nenhuma ainda. <a routerLink="/laboratorio/simulador">Abra o Simulador</a> para testar e salvar um grupo de estratégias.</p> }
        </div>
        <details class="nota" [open]="estrategiasNc().length > 0"><summary>Escolher estratégias avulsas{{ estrategiasNc().length ? ' (' + estrategiasNc().length + ')' : '' }}</summary>
          <p class="pequeno suave">Entram com os parâmetros salvos nelas. Sem simulação e sem estratégias, o cenário é operado à mão.</p>
          <ul class="lista">
            @for (s of estrategias.value() ?? []; track s.id) {
              @if (s.atual && s.ativa !== false) {
                @let v = s.atual;
                <li><label class="item" style="grid-template-columns: auto minmax(0, 1fr); min-height: 46px"><input type="checkbox" [checked]="estrategiasNc().includes(v.id)" (change)="alternarEstrategiaNc(v.id)" /><span class="t"><span class="codigo">E{{ s.id }}</span>{{ s.nome }}</span></label></li>
              }
            }
          </ul>
        </details>
        <details class="nota"><summary>Caixa e custos</summary>
          <div class="form-linha" style="margin-top: 8px">
            <div class="campo"><label for="c-cdi">Caixa rende (% do CDI)</label><input id="c-cdi" type="number" inputmode="decimal" min="0" step="1" [value]="nc().cdi" #k (input)="setNc('cdi', k.value)" /></div>
            <div class="campo"><label for="c-custo">Custo por operação (%)</label><input id="c-custo" type="number" inputmode="decimal" min="0" step="0.01" [value]="nc().custo" #t (input)="setNc('custo', t.value)" /></div>
            <div class="campo" style="flex: 1 1 100%"><label for="c-car">Dinheiro de vendas volta a comprar após (dias)</label><input id="c-car" type="number" inputmode="numeric" min="0" max="365" step="1" [value]="nc().carencia" #ca (input)="setNc('carencia', ca.value)" />
              <small class="suave">0 = na hora. Ex.: 30 = liquida em D+2 e fica 30 dias rendendo CDI (como num RDB, sem IOF) antes de as estratégias comprarem com ele.</small></div>
            <div class="campo" style="flex: 1 1 100%"><label for="c-min">Valor mínimo por operação (R$)</label><input id="c-min" type="number" inputmode="decimal" min="100" step="50" [value]="nc().minimo" #mi (input)="setNc('minimo', mi.value)" />
              <small class="suave">Mínimo de R$ 100, ajustável para cima. Compras e vendas parciais abaixo do limite são bloqueadas. Saída integral da posição é permitida.</small></div>
          </div></details>
        <p class="pequeno suave" style="margin-top: 10px">Com uma data no passado, as estratégias são aplicadas desde aquele dia e o cenário segue sendo acompanhado a cada pregão.</p>
        @if (erroNc(); as e) { <div class="aviso aviso-erro" style="margin: 12px 0 0">{{ e }}</div> }
        <div rodape class="acoes"><button class="btn btn-primario" type="button" (click)="criarCenario()" [disabled]="ocupado()">{{ ocupado() ? 'Criando…' : 'Criar cenário' }}</button></div>
      </app-folha>
    }
    @if (simulacaoAberta(); as id) { <app-folha-simulacao [id]="id" (fechar)="simulacaoAberta.set(null)"><button class="btn btn-primario" type="button" (click)="escolherAberta(id)">Usar neste cenário</button></app-folha-simulacao> }
    @if (acoes(); as s) {
      <app-folha [titulo]="'E' + s.id + ' · ' + s.nome" (fechar)="acoes.set(null)">
        <p class="pequeno suave" style="margin: 0 0 4px"><b>{{ tipoDe(s.tipo)?.nome ?? s.tipo }}</b> · {{ s.ativa === false ? 'desativada' : 'ativa' }}</p>
        <p style="margin: 0 0 10px">{{ resumo(s) }}</p>
        @if (s.cenarios?.length) {
          <div class="pequeno suave">Usada em</div>
          <ul class="usos">
            @for (c of s.cenarios; track c.id) {
              <li><a [routerLink]="['/laboratorio', c.id]" (click)="acoes.set(null)">{{ c.nome }}</a>
                <span class="pequeno suave">{{ c.arquivado ? 'arquivado' : c.ativa ? 'decidindo' : 'pausada' }}</span></li>
            }
          </ul>
        }
        <ul class="menu-acoes">
          <li><button type="button" (click)="editar(s)">Editar nome e parâmetros<small>Renomear ou ajustar as regras</small></button></li>
          <li><button type="button" (click)="duplicarEstrategia(s)">Duplicar<small>Cópia com os mesmos parâmetros, para testar uma variação sem mexer nos cenários desta</small></button></li>
          @if (s.ativa === false) {
            <li><button type="button" (click)="ativar(s, true)" [disabled]="ocupado()">Reativar<small>Volta a decidir nos cenários em que foi pausada, a partir do próximo pregão</small></button></li>
          } @else {
            <li><button type="button" class="perigo" (click)="ativar(s, false)" [disabled]="ocupado()">Desativar<small>Para de decidir em todos os cenários; as operações já feitas ficam</small></button></li>
          }
          <li><button type="button" class="perigo" (click)="excluirEstrategia(s)" [disabled]="!!usos(s)">Excluir
            <small>{{ usos(s) ? 'Em uso por ' + usos(s) + ' cenário(s): exclua os cenários ou use Desativar' : 'Sai da lista. Não dá para desfazer.' }}</small></button></li>
        </ul>
      </app-folha>
    }
    @if (folha() === 'estrategia') {
      <app-folha [titulo]="edicao() ? 'Editar estratégia' : 'Nova estratégia'" (fechar)="folha.set(null)">
        <div class="form-linha">
          <div class="campo" style="flex: 1 1 100%"><label for="e-nome">Nome</label><input id="e-nome" type="text" [value]="ne().nome" #en (input)="setNe('nome', en.value)" /></div>
          <div class="campo" style="flex: 1 1 100%"><label for="e-tipo">Tipo</label>
            <select id="e-tipo" #et (change)="escolherTipo(et.value)" [disabled]="!!edicao()">
              @for (g of tiposAgrupados(); track g.papel) { <optgroup [label]="g.rotulo">@for (t of g.itens; track t.tipo) { <option [value]="t.tipo" [selected]="ne().tipo === t.tipo">{{ t.nome }}</option> }</optgroup> }
            </select></div>
        </div>
        @if (tipoAtual(); as t) {
          <p class="pequeno suave" style="margin-top: 8px"><b>{{ rotuloPapel[t.papel] }}.</b> {{ t.descricao }}</p>
          @if (t.evidencia; as ev) {
            <div class="caixa-evidencia" [class]="'ev-' + ev.nivel">
              <b>{{ rotuloEvidencia[ev.nivel] }}.</b> {{ ev.resumo }}
              <span class="pequeno suave" style="display: block; margin-top: 4px">Estudos: {{ ev.fontes.join(' · ') }}</span>
            </div>
          }
          <app-parametros [campos]="t.campos" [(valor)]="params" />
          <app-explicacao [tipo]="t.tipo" [parametros]="params()" />
        }
        <div class="campo" style="margin-top: 12px"><label for="e-desc">Descrição (opcional)</label><input id="e-desc" type="text" maxlength="500" [value]="ne().descricao" #ed (input)="setNe('descricao', ed.value)" /></div>
        @if (edicao(); as s) {
          @if (usos(s)) {
            <div class="campo"><label for="e-aplicar">Ao salvar, nos {{ usos(s) | plural: 'cenário' : 'cenários' }} que usam</label>
              <select id="e-aplicar" #ap (change)="aplicarDesde.set($any(ap.value))">
                <option value="hoje" [selected]="aplicarDesde() === 'hoje'">Preservar histórico · daqui para frente</option>
                <option value="inicio" [selected]="aplicarDesde() === 'inicio'">Recalcular e substituir histórico</option>
              </select></div>
          }
        }
        @if (erroNe(); as e) { <div class="aviso aviso-erro" style="margin: 12px 0 0">{{ e }}</div> }
        <div rodape class="acoes"><button class="btn btn-primario" type="button" (click)="salvarEstrategia()" [disabled]="salvando()">{{ salvando() ? 'Salvando…' : edicao() ? 'Salvar' : 'Criar estratégia' }}</button></div>
      </app-folha>
    }
  `,
  styles: `
    .lab-informacoes { padding: 12px 4px; color: var(--cor-texto-medio); font-size: 13px; line-height: 1.5; }
    .lab-informacoes summary { cursor: pointer; color: var(--cor-acao-forte); font-weight: 600; }
    .lab-informacoes summary:focus-visible { outline: 2px solid var(--cor-acao-forte); outline-offset: 3px; }
    .lab-informacoes p { margin: 6px 0 0; }
    :host { display:block; min-width:0; }
    .card.lista-sim { padding:0; margin:0; overflow:hidden; }
    .filtros-estr { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 12px; margin-bottom: 12px; }
    .filtros-estr app-segmentos { flex: 1 1 100%; }
    .filtros-estr .campo { flex: 1 1 220px; margin: 0; }
    .faixa-ordens { display:flex; align-items:center; justify-content:space-between; gap:10px; margin:0 0 12px; color:inherit; text-decoration:none; }
    .faixa-ordens span { display:grid; gap:3px; min-width:0; } .faixa-ordens b { font-size:15px; } .faixa-ordens small { font-size:12px; color:var(--cor-texto-suave); }
    .faixa-ordens small.ok { color:var(--cor-positivo-texto); } .faixa-ordens small.atencao { color:var(--cor-alerta); }
    .faixa-ordens svg, .abrir-resumo svg { width:20px; height:20px; flex:none; fill:none; stroke:var(--cor-texto-suave); stroke-width:2; stroke-linecap:round; stroke-linejoin:round; }
    .titulo-lista h2 { font-size:15px; }
    .card.lista-cenarios { padding:0; margin:0 0 10px; overflow:hidden; }
    .cenario + .cenario { border-top:1px solid var(--cor-borda); }
    .cenario.inativa { opacity:.55; }
    .linha-cenario { display:flex; align-items:stretch; }
    .corpo-cenario { flex:1; min-width:0; display:grid; grid-template-columns:minmax(0,1fr) auto; gap:3px 10px; padding:12px 0 12px 14px; color:inherit; font-weight:400; text-decoration:none; font-variant-numeric:tabular-nums; }
    .corpo-cenario:active { opacity:.6; }
    .corpo-cenario:focus-visible, .abrir-resumo:focus-visible { outline:2px solid var(--cor-acao-forte); outline-offset:-2px; }
    .nome-cenario { font-size:15px; overflow-wrap:anywhere; }
    .corpo-cenario .num { text-align:right; white-space:nowrap; } .corpo-cenario strong.num { font-size:16px; }
    .corpo-cenario small { font-size:12px; }
    .selos { grid-column:1 / -1; display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin-top:3px; font-size:12px; }
    .situacao { color:var(--cor-texto-suave); } .situacao.pos { color:var(--cor-positivo-texto); } .situacao.atencao { color:var(--cor-alerta); }
    .abrir-resumo { display:grid; place-items:center; width:46px; flex:none; border:0; background:none; cursor:pointer; }
    .cenario-detalhes { padding:8px 12px 14px; border-top:1px dashed var(--cor-borda); }
    .lab-lista-estrategias { min-width:0; }

    .nomes-ativas { margin-top:5px; overflow-wrap:anywhere; }
    .atalhos-cenario { display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; margin: 12px -4px -4px; padding: 4px; }
    .atalhos-cenario::-webkit-scrollbar { display: none; }
    .atalho-cenario { flex: 0 0 auto; min-height: 36px; padding: 8px 12px; border: 1px solid var(--cor-borda-forte); border-radius: 999px; background: var(--cor-superficie); color: var(--cor-texto); font-size: 12px; font-weight: 600; text-decoration: none; }
    .atalho-cenario:active { transform: scale(.97); }
    .bt { margin-top: 10px; padding-top: 10px; border-top: 1px dashed var(--cor-borda); display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; font-variant-numeric: tabular-nums; }
    .bt > span { font-size: 12px; color: var(--cor-texto-suave); }
    .bt > b { font-size: 16px; }
    .bt > small { font-size: 12px; color: var(--cor-texto-suave); }
    .grupo { font-size: 13px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; margin: 16px 0 8px; }
    li.desligada { opacity: 0.6; }
    .nomes { font-size: 12px; }
    .usos { list-style: none; margin: 4px 0 12px; padding: 0; }
    .usos li { display: flex; justify-content: space-between; gap: 10px; padding: 6px 0; border-bottom: 1px solid var(--cor-borda); }
    .ordenar { display:flex; flex-wrap:wrap; gap:6px; font-size:12px; color:var(--cor-texto-suave); align-items:center; }
    .ordenar select { max-width: min(200px, 52vw); min-width:0; font-size:12px; min-height:36px; padding:4px 8px; }
    app-acompanhamento-cenario { margin-top:10px; padding-top:10px; border-top:1px solid var(--cor-borda); }
    .cenario .faixa { margin-top: 12px; display: grid; grid-template-columns: auto auto auto; justify-content: space-between; gap: 12px; }
    @media (max-width: 600px) {
      .cenario .faixa { gap:6px; margin:8px 0 0; font-size:11px; }
      .cenario .atalhos-cenario { display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:4px;overflow:visible;margin:6px -2px 10px;padding:0; }
      .cenario .atalho-cenario { display:grid;place-items:center;min-width:0;min-height:40px;padding:5px 2px;border-radius:10px;font-size:11px;text-align:center; }
      .cenario .bt { margin-top:7px;padding-top:7px; }
    }
    `,
})
export class LaboratorioPage {
  private readonly lab = inject(LaboratorioService);
  private readonly preferencias = inject(PreferenciasPaineis);
  private readonly sinais = inject(SinaisService);
  protected readonly execucao = computed(() => { const d = this.sinais.dados(); return d?.cenarios && d.ultimoPregao ? resumoExecucao(d.cenarios, d.ultimoPregao) : null; });
  protected readonly tituloOrdens = computed(() => {
    const d = this.sinais.dados(), n = this.sinais.semDecisao();
    if (!d) return 'Ordens do dia';
    if (n) return n === 1 ? '1 ordem para decidir' : `${n} ordens para decidir`;
    return d.confirmados.length ? 'Ordens do dia decididas' : 'Nenhuma ordem para decidir';
  });
  protected cenarioAberto(id: number) { return this.preferencias.estado('laboratorio-cenario-' + id) === 'aberto'; }
  protected alternarCenario(id: number) { this.preferencias.alternar('laboratorio-cenario-' + id); }
  protected statusDaLinha(c: CenarioResumo) {
    if (c.arquivada) return 'Arquivado';
    const m = c.monitoramento;
    if (!m) return 'Sem monitoramento';
    if (!m.estrategiasAtivas) return 'Manual';
    return m.situacao === 'em_dia' && !m.cotacoesAtrasadas.length ? 'Em dia' : 'A conferir';
  }
  private readonly router = inject(Router);
  protected readonly cenarios = recurso<CenarioResumo[]>(() => `${LAB}/carteiras`);
  protected readonly estrategias = recurso<Estrategia[]>(() => `${LAB}/estrategias`);
  protected readonly tipos = recurso<TipoEstrategia[]>(() => `${LAB}/estrategias/tipos`);
  protected readonly rotuloPapel = ROTULO_PAPEL_ESTRATEGIA;
  protected readonly tiposAgrupados = computed(() => (['COMPRA', 'VENDA', 'COMPRA_E_VENDA', 'GESTAO', 'APORTE'] as const).map((papel) => ({
    papel, rotulo: ROTULO_PAPEL_ESTRATEGIA[papel], itens: (this.tipos.value() ?? []).filter((t) => t.papel === papel),
  })).filter((g) => g.itens.length));
  protected readonly rotuloEvidencia = ROTULO_EVIDENCIA;
  protected readonly cls = sinalClasse;
  protected readonly hoje = hojeISO();
  protected readonly verArquivados = signal(false);
  protected readonly ocupado = signal(false);
  private readonly tela = inject(TelaService);

  /** Cenários ou Estratégias: fica na URL (?ver=estrategias), para o voltar do navegador funcionar. */
  protected readonly visao = toSignal(inject(ActivatedRoute).queryParamMap.pipe(map((q): 'cenarios' | 'estrategias' => (q.get('ver') === 'estrategias' ? 'estrategias' : 'cenarios'))), { initialValue: 'cenarios' as const });
  protected readonly origens: Opcao<'ZERADA' | 'CLONE'>[] = [{ id: 'ZERADA', rotulo: 'Capital fictício' }, { id: 'CLONE', rotulo: 'Cópia da carteira' }];
  protected readonly folha = signal<'cenario' | 'estrategia' | null>(null);

  /* ---- período dos cartões (padrão: mês atual) ---- */
  protected readonly periodos = PERIODOS_TELA;
  protected readonly periodo = signal<PeriodoTela>(PERIODO_PADRAO);
  protected noPeriodo(c: CenarioResumo) {
    return c.monitoramento?.desempenho[this.periodo()]?.metricas ?? (this.periodo() === 'tudo' ? c.metricas : null);
  }

  /** "neste mês" ou, se o cenário é mais novo que o período, "desde" o dia em que ele começou. */
  protected desdeQuando(c: CenarioResumo) {
    const linha = c.monitoramento?.desempenho[this.periodo()];
    return linha && !linha.cobreJanela ? `desde ${c.dataInicio.split('-').reverse().join('/')}` : NOME_PERIODO[this.periodo()];
  }

  /* ---- backtest de cada cenário (o mesmo da aba Backtest dele; padrão 12 meses) ---- */
  protected readonly backtests = recurso<BacktestAnual[]>(() => `${LAB}/carteiras/backtest-anual`);
  protected bt(id: number) {
    return this.backtests.value()?.find((b) => b.id === id) ?? null;
  }
  protected rotuloBacktest(id: number) {
    const b = this.bt(id);
    const rotulos: Record<string, string> = { '1m': '1m', '3m': '3m', '6m': '6m', ano: 'no ano', '1a': '12m', '2a': '2 anos', '3a': '3 anos', '5a': '5 anos' };
    if (!b?.periodo || b.periodo === '1a') return '12m';
    return rotulos[b.periodo] ?? (b.inicio ? `desde ${b.inicio.split('-').reverse().join('/')}` : '');
  }
  protected tituloBacktest(id: number) {
    const b = this.bt(id);
    if (!b) return '';
    if (b.erro) return b.erro;
    const d = (x: string | null) => (x ? x.split('-').reverse().join('/') : '');
    return `O mesmo backtest da aba Backtest do cenário, simulado de ${d(b.inicio)} a ${d(b.fim)}. "Parado" = a mesma partida sem estratégia.`;
  }
  protected readonly ordenacao = signal<'periodo' | 'acompanhamento' | 'resultado' | 'risco' | 'nome' | 'backtest'>('periodo');
  protected readonly lista = computed(() => {
    const l = (this.cenarios.value() ?? []).filter((c) => this.verArquivados() || !c.arquivada);
    const ordem = this.ordenacao();
    const v = (c: CenarioResumo) => ({
      periodo: this.noPeriodo(c)?.rentabilidade,
      acompanhamento: c.monitoramento?.acompanhamento.metricas?.rentabilidade,
      resultado: this.noPeriodo(c)?.resultado,
      risco: this.noPeriodo(c)?.drawdownMaximo,
      backtest: this.bt(c.id)?.rentabilidade,
      nome: null,
    })[ordem] ?? -Infinity;
    return [...l].sort((a, b) => Number(a.arquivada) - Number(b.arquivada) ||
      (ordem === 'nome' ? 0 : v(b) - v(a)) || a.nome.localeCompare(b.nome));
  });

  /* ---- novo cenário ---- */
  protected readonly nc = signal({ nome: '', origem: 'ZERADA', dataInicio: hojeISO(), capital: '250000', extra: '0', rf: true, real: true, cdi: '100', custo: '0', carencia: '0', minimo: '100' });
  protected readonly estrategiasNc = signal<number[]>([]);
  /** Simulação salva que dá as estratégias, os parâmetros e as regras de operação do cenário novo. */
  protected readonly simulacoes = recurso<SimulacaoResumo[]>(() => `${LAB}/simulacoes`);
  protected readonly simulacaoNc = signal<number | null>(null);
  protected readonly simulacaoAberta = signal<number | null>(null);
  protected escolherSimulacao(s: SimulacaoResumo) {
    if (this.simulacaoNc() === s.id) return this.simulacaoNc.set(null);
    this.simulacaoNc.set(s.id);
    this.estrategiasNc.set([]);
    const nomes = (this.simulacoes.value() ?? []).map((x) => x.nome);
    this.nc.update((x) => ({
      ...x, nome: !x.nome.trim() || nomes.includes(x.nome) ? s.nome : x.nome,
      carencia: String(s.config.carenciaVendaDias ?? 0), minimo: String(Math.max(100, s.config.valorMinimoOperacao ?? 100)),
    }));
  }
  protected escolherAberta(id: number) {
    const s = this.simulacoes.value()?.find((x) => x.id === id);
    this.simulacaoAberta.set(null);
    if (s?.desativadas.length) this.tela.avisar(`Reative antes: ${s.desativadas.join(', ')}.`, 'aviso-erro');
    else if (s && this.simulacaoNc() !== id) this.escolherSimulacao(s);
  }
  protected alternarEstrategiaNc(versaoId: number) {
    this.simulacaoNc.set(null);
    this.estrategiasNc.update((l) => (l.includes(versaoId) ? l.filter((x) => x !== versaoId) : [...l, versaoId]));
  }
  protected abrirCenario() {
    this.erroNc.set(null);
    this.folha.set('cenario');
  }
  protected novaEstrategia() {
    this.cancelarEdicao();
    this.erroNe.set(null);
    this.folha.set('estrategia');
  }
  protected nomesAtivas(c: CenarioResumo) { return this.ativasDe(c).map((e) => `E${e.estrategiaId} ${e.nome}`).join(' · '); }
  protected ativasDe(c: CenarioResumo) {
    return c.estrategias.filter((e) => e.ativa);
  }
  protected readonly erroNc = signal<string | null>(null);
  protected setNc(k: string, v: unknown) {
    this.nc.update((x) => ({ ...x, [k]: v }));
  }

  protected async criarCenario() {
    const f = this.nc();
    this.erroNc.set(null);
    if (!f.nome.trim()) return this.erroNc.set('Dê um nome ao cenário.');
    const sim = this.simulacoes.value()?.find((s) => s.id === this.simulacaoNc());
    this.ocupado.set(true);
    try {
      const r = await this.lab.criarCenario({
        nome: f.nome.trim(),
        origem: f.origem as 'ZERADA' | 'CLONE',
        dataInicio: f.dataInicio || undefined,
        capitalInicial: f.origem === 'ZERADA' ? Number(f.capital) : undefined,
        caixaExtra: f.origem === 'CLONE' ? Number(f.extra) || 0 : undefined,
        incluirRendaFixa: f.rf,
        acompanharReal: f.origem === 'CLONE' ? f.real : undefined,
        caixaPctCdi: Number(f.cdi) || 0,
        custoOperacaoPct: Number(f.custo) || 0,
        carenciaVendaDias: Math.max(0, Math.round(Number(f.carencia) || 0)),
        valorMinimoOperacao: Math.max(0, Number(f.minimo) || 0),
        ...(sim ? { parametros: sim.config.parametros, fatias: sim.config.fatias, cotaResidual: sim.config.cotaResidual } : {}),
        estrategiaVersaoIds: sim ? sim.config.versaoIds : this.estrategiasNc().filter((id) => this.estrategias.value()?.some((s) => s.atual?.id === id)), // sem as excluídas depois de marcadas
      });
      await this.router.navigate(['/laboratorio', r.id], {
        state: { avisos: r.avisos, periodoInicial: f.dataInicio < hojeISO() ? 'tudo' : undefined },
      });
    } catch (e) {
      this.erroNc.set(msgErro(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async atualizarTudo() {
    this.ocupado.set(true);
    try {
      const r = await this.lab.atualizarTudo();
      const novas = r.execucoes.reduce((s, e) => s + (e.novas ?? 0), 0);
      const problemas = [...r.avisos, ...r.execucoes.filter((e) => e.erro).map((e) => `${e.nome}: ${e.erro}`)];
      const texto = novas ? `Cotações em dia e ${novas} operação(ões) nova(s).` : 'Cotações em dia, nenhuma operação nova.';
      this.tela.avisar(problemas.length ? `${texto} ${problemas.join(' ')}` : texto, problemas.length ? 'aviso-alerta' : 'aviso-ok');
    } catch (e) {
      this.tela.avisar(msgErro(e), 'aviso-erro');
    } finally {
      this.ocupado.set(false);
    }
  }

  /* ---- estratégias ---- */
  protected readonly ne = signal({ nome: '', tipo: 'VENDA_ESCALONADA', descricao: '' });
  protected readonly params = signal<Record<string, unknown>>({});
  protected readonly edicao = signal<Estrategia | null>(null);
  protected readonly erroNe = signal<string | null>(null);
  protected readonly tipoAtual = computed(() => this.tipoDe(this.ne().tipo));

  constructor() {
    if (!this.sinais.dados()) this.sinais.conferir(10_000);
    const monitor = setInterval(() => { if (document.visibilityState === 'visible' && this.visao() === 'cenarios') this.cenarios.reload(); }, 2 * 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(monitor));
    this.tela.usar({
      atualizar: () => this.atualizarTudo(),
      principal: () => this.visao() === 'cenarios' ? { rotulo: 'Cenário', fn: () => this.abrirCenario() } : { rotulo: 'Estratégia', fn: () => this.novaEstrategia() },
      atalhos: () => [
        { rotulo: 'Atualizar cotações e estratégias', icone: 'atualizar', fn: () => this.atualizarTudo(), desabilitada: this.ocupado() },
      ],
      menu: () =>
        this.visao() === 'cenarios' && (this.cenarios.value() ?? []).some((c) => c.arquivada)
          ? [{ rotulo: this.verArquivados() ? 'Esconder arquivados' : 'Mostrar arquivados', fn: () => this.verArquivados.set(!this.verArquivados()) }]
          : [],
    });
    // Veio do Simulador ("Criar cenário"): abre o formulário com a simulação escolhida
    const pedida = Number(inject(ActivatedRoute).snapshot.queryParamMap.get('simulacao'));
    let atendida = !pedida;
    effect(() => {
      const s = this.simulacoes.value()?.find((x) => x.id === pedida);
      if (atendida || !s) return;
      atendida = true;
      untracked(() => { this.escolherSimulacao(s); this.abrirCenario(); });
      void this.router.navigate([], { queryParams: {}, replaceUrl: true });
    });
    // Quando os tipos chegam da API, o formulário começa com os parâmetros padrão do tipo escolhido
    effect(() => {
      const t = this.tipoAtual();
      if (t && !untracked(() => Object.keys(this.params()).length)) this.params.set(structuredClone(t.padrao));
    });
  }

  protected tipoDe(tipo: string) {
    return this.tipos.value()?.find((t) => t.tipo === tipo);
  }
  protected readonly acoes = signal<Estrategia | null>(null);
  protected readonly busca = signal('');
  protected readonly filtrosStatus: Opcao<'todas' | 'ativas' | 'desativadas'>[] = [{ id: 'todas', rotulo: 'Todas' }, { id: 'ativas', rotulo: 'Ativas' }, { id: 'desativadas', rotulo: 'Desativadas' }];
  protected readonly filtroStatus = signal<'todas' | 'ativas' | 'desativadas'>('todas');
  protected buscarEstrategia(termo: string) { this.busca.set(termo); }
  protected filtrarStatus(status: 'todas' | 'ativas' | 'desativadas') { this.filtroStatus.set(status); }
  protected readonly estrategiasFiltradas = computed(() => {
    const termo = this.busca().trim().toLocaleLowerCase('pt-BR');
    const ordem: TipoEstrategia['papel'][] = ['COMPRA', 'VENDA', 'COMPRA_E_VENDA', 'GESTAO', 'APORTE'];
    return (this.estrategias.value() ?? []).filter((s) => (!termo
      || `e${s.id} ${s.nome} ${this.tipoDe(s.tipo)?.nome ?? s.tipo} ${this.resumo(s)}`.toLocaleLowerCase('pt-BR').includes(termo))
      && (this.filtroStatus() === 'todas' || (this.filtroStatus() === 'ativas' ? s.ativa !== false : s.ativa === false)))
      .sort((a, b) => ordem.indexOf(this.tipoDe(a.tipo)?.papel ?? 'GESTAO') - ordem.indexOf(this.tipoDe(b.tipo)?.papel ?? 'GESTAO') || a.nome.localeCompare(b.nome, 'pt-BR'));
  });
  protected readonly grupos = computed(() => {
    const itens = this.estrategiasFiltradas();
    const papeis: TipoEstrategia['papel'][] = ['COMPRA', 'VENDA', 'COMPRA_E_VENDA', 'GESTAO', 'APORTE'];
    if (!itens.length) return [{ titulo: 'Estratégias', itens }];
    return papeis.map(papel => ({ titulo: ROTULO_PAPEL_ESTRATEGIA[papel], itens: itens.filter(s => (this.tipoDe(s.tipo)?.papel ?? 'GESTAO') === papel) })).filter(g => g.itens.length);
  });
  protected resumo(s: Estrategia) {
    return resumoParametros(this.tipoDe(s.tipo), (s.atual?.parametros ?? {}) as Record<string, unknown>);
  }
  protected nomesCenarios(s: Estrategia) {
    return (s.cenarios ?? []).filter((c) => !c.arquivado).map((c) => c.nome + (c.ativa ? '' : ' (pausada)')).join(' · ') || 'só em cenários arquivados';
  }
  protected async duplicarEstrategia(s: Estrategia) {
    try {
      const r = await this.lab.duplicarEstrategia(s.id);
      this.tela.avisar(`${r.codigo} "${r.nome}" criada. Ajuste os parâmetros dela.`, 'aviso-ok');
      this.acoes.set(null);
      this.editar({ ...s, id: r.id, nome: r.nome, ativa: true, cenarios: [], versoes: [], atual: s.atual ? { ...s.atual, id: r.versaoId, cenarios: 0 } : null });
    } catch (e) {
      this.tela.avisar(msgErro(e), 'aviso-erro');
    }
  }
  protected async ativar(s: Estrategia, ativa: boolean) {
    const n = (s.cenarios ?? []).filter((c) => !c.arquivado && (ativa ? !c.ativa : c.ativa)).length;
    if (!ativa && !(await this.tela.confirmar(`Desativar "${s.nome}"?`,
      n ? `Ela para de decidir em ${n} cenário(s) e as ordens pendentes dela são canceladas. As operações já feitas ficam. Dá para reativar depois.` : 'Ela sai da lista para novos cenários. Dá para reativar depois.', 'Desativar'))) return;
    this.ocupado.set(true);
    try {
      const r = await this.lab.ativarEstrategia(s.id, ativa);
      this.tela.avisar(ativa
        ? `"${s.nome}" reativada${r.cenarios.length ? ` em ${r.cenarios.length} cenário(s), a partir do próximo pregão` : ''}.`
        : `"${s.nome}" desativada${r.cenarios.length ? ` em ${r.cenarios.length} cenário(s)` : ''}.`, 'aviso-ok');
      this.acoes.set(null);
    } catch (e) {
      this.tela.avisar(msgErro(e), 'aviso-erro');
    } finally {
      this.ocupado.set(false);
    }
  }
  protected usos(s: Estrategia) {
    return s.versoes.reduce((n, v) => n + v.cenarios, 0);
  }
  protected setNe(k: string, v: string) {
    this.ne.update((x) => ({ ...x, [k]: v }));
  }
  protected escolherTipo(tipo: string) {
    this.setNe('tipo', tipo);
    const t = this.tipoDe(tipo);
    if (t) this.params.set(structuredClone(t.padrao));
  }
  protected editar(s: Estrategia) {
    this.aplicarDesde.set('hoje');
    this.acoes.set(null);
    this.edicao.set(s);
    this.ne.set({ nome: s.nome, tipo: s.tipo, descricao: s.descricao ?? '' });
    this.params.set(structuredClone(s.atual?.parametros ?? this.tipoDe(s.tipo)?.padrao ?? {}));
    this.erroNe.set(null);
    this.folha.set('estrategia');
  }
  protected cancelarEdicao() {
    this.edicao.set(null);
    this.ne.set({ nome: '', tipo: this.ne().tipo, descricao: '' });
    this.params.set(structuredClone(this.tipoDe(this.ne().tipo)?.padrao ?? {}));
  }

  protected readonly aplicarDesde = signal<'inicio' | 'hoje'>('hoje');
  protected readonly salvando = signal(false);

  protected async salvarEstrategia() {
    const f = this.ne();
    this.erroNe.set(null);
    if (!f.nome.trim()) return this.erroNe.set('Dê um nome à estratégia.');
    this.salvando.set(true);
    try {
      const ed = this.edicao();
      if (ed) {
        const r = await this.lab.atualizarEstrategia(ed.id, { nome: f.nome.trim(), descricao: f.descricao || null, parametros: this.params(), reprocessar: this.aplicarDesde() === 'inicio' });
        const texto = !r.mudou
          ? 'Estratégia salva (parâmetros iguais aos anteriores).'
          : r.reprocessados.length
            ? `Estratégia alterada. ${r.reprocessados.length} cenário(s) refeito(s) desde o começo com os parâmetros novos.`
            : r.cenarios.length ? `Estratégia alterada. Vale daqui para frente em ${r.cenarios.length} cenário(s).` : 'Estratégia alterada.';
        this.tela.avisar(texto);
      } else {
        const nova = await this.lab.criarEstrategia({ nome: f.nome.trim(), tipo: f.tipo, descricao: f.descricao || null, parametros: this.params() });
        this.estrategiasNc.update((l) => [...l, nova.versaoId]); // já fica marcada no "Novo cenário"
        this.tela.avisar(`"${f.nome.trim()}" criada e já marcada para o próximo cenário.`);
      }
      this.folha.set(null);
    } catch (e) {
      this.erroNe.set(msgErro(e));
    } finally {
      this.salvando.set(false);
    }
  }

  protected async excluirEstrategia(s: Estrategia) {
    if (!(await this.tela.confirmar(`Excluir "${s.nome}"?`, 'A estratégia sai da sua lista. Não dá para desfazer.', 'Excluir'))) return;
    try {
      await this.lab.excluirEstrategia(s.id);
      this.folha.set(null);
      this.acoes.set(null);
    } catch (e) {
      this.erroNe.set(msgErro(e));
    }
  }
}
