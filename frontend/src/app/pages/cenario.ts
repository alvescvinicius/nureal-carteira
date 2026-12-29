import { PainelRecolhivelComponent } from '../ui/painel-recolhivel.component';
import { recurso } from '../core/atualizacao';
import { Component, computed, DestroyRef, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { msgErro } from '../core/api.service';
import { Campo, DetalheCenario, Estrategia, EstrategiaNoCenario, LAB, LaboratorioService, LimiteCompra, OperacaoVirtual, Proposta, Rentabilidade, resumoParametros, ROTULO_PAPEL_ESTRATEGIA, TipoEstrategia, TipoOpVirtual } from '../core/laboratorio';
import { comprarPorValor, ModoCompra, MODOS_COMPRA, numero } from '../core/compra';
import { baseDoPeriodo, NOME_PERIODO, Opcao, PERIODO_PADRAO, PERIODOS_TELA, PeriodoTela } from '../core/periodo';
import { AcaoTela, TelaService } from '../core/tela.service';
import { SinaisService } from '../core/sinais';
import { EstadoComponent } from '../ui/estado.component';
import { FolhaComponent } from '../ui/folha.component';
import { SegmentosComponent } from '../ui/segmentos.component';
import { AcompanhamentoCenarioComponent } from '../shared/acompanhamento-cenario.component';
import { RentabilidadeComponent } from '../shared/rentabilidade.component';
import { ParametrosComponent } from '../shared/parametros.component';
import { BacktestComponent } from '../shared/backtest.component';
import { FatiaComponent, FatiaForm, fatiaDoForm, formDaFatia, SEM_FATIA } from '../shared/fatia.component';
import { fmtBRL, fmtPct, FORMATOS, hojeISO, sinalClasse } from '../core/formatos';
import { eixoPct, GraficoComponent } from '../shared/grafico.component';
import { paleta } from '../core/tema';
import { baixarArquivo, Coluna, copiarTexto, dataBr as dataTxt, nomeArquivo, numBr, tabelaCSV, tabelaTSV } from '../shared/exportar';
import { EvolucaoAtivosComponent, indiceBase, PrecosOperacoesComponent, recortarPeriodo } from '../shared/evolucao-ativos.component';
import { ItemListaGenerica, ListaGenericaComponent } from '../ui/lista-generica.component';
import { PaginacaoComponent } from '../ui/paginacao.component';
import { OCULTO_QTD, valoresOcultos } from '../core/privacidade';

const NOME_OP: Record<TipoOpVirtual, string> = { APORTE: 'Aporte', RETIRADA: 'Retirada', COMPRA: 'Compra', VENDA: 'Venda', PROVENTO: 'Provento' };
const NOME_ORIGEM: Record<OperacaoVirtual['origem'], string> = { MANUAL: 'Manual', ESTRATEGIA: 'Estratégia', CLONE: 'Carteira real' };

@Component({
  selector: 'app-cenario',
  imports: [PainelRecolhivelComponent, RouterLink, EstadoComponent, FolhaComponent, SegmentosComponent, PaginacaoComponent, GraficoComponent, RentabilidadeComponent, ParametrosComponent, BacktestComponent, FatiaComponent, EvolucaoAtivosComponent, PrecosOperacoesComponent, ListaGenericaComponent, AcompanhamentoCenarioComponent, ...FORMATOS],
  template: `
    <div class="lab-stage" [class.lab-stage-backtest]="modulo() === 'backtest'">
    <app-estado [carregando]="res.isLoading() && !res.value()" [erro]="res.error()" />
    @if (res.value(); as v) {
      <header class="page-header so-desktop">
        <div>
          <p class="pequeno"><a routerLink="/laboratorio">← Laboratório</a></p>
          <h1>{{ v.carteira.nome }} @if (v.carteira.arquivada) { <span class="badge">arquivado</span> }@if (v.carteira.promovido) { <span class="badge badge-ok" title="As estratégias deste cenário mandam ordens para a carteira real">manda ordens</span> }</h1>
          <p class="suave">{{ descricao() }}</p>
        </div>
        <div class="acoes">
          <button class="btn" type="button" (click)="comparar()">Comparar com a real</button>
          <button class="btn" type="button" (click)="verProposta()">Aplicar na carteira real</button>
          @if (!v.carteira.arquivada) { <button class="btn" [class.btn-primario]="!v.carteira.promovido" type="button" (click)="promover(!v.carteira.promovido)" [disabled]="ocupado()">{{ v.carteira.promovido ? 'Parar ordens na carteira' : 'Promover para a carteira' }}</button> }
          <button class="btn" type="button" (click)="abrirEdicao()">Editar</button>
          @if (v.carteira.origem === 'CLONE') { <button class="btn" type="button" (click)="acompanharReal()" [disabled]="ocupado()" title="Traz as compras, vendas e eventos da carteira real depois da data de início">Atualizar com a carteira real</button> }
          @if (v.carteira.origem === 'CLONE') { <button class="btn" type="button" (click)="tornarFicticio()" [disabled]="ocupado()" title="As posições copiadas da carteira viram operações editáveis">Tornar fictício</button> }
          <button class="btn" type="button" (click)="duplicar()" [disabled]="ocupado()">Duplicar</button>
          <button class="btn" type="button" (click)="arquivar(!v.carteira.arquivada)">{{ v.carteira.arquivada ? 'Desarquivar' : 'Arquivar' }}</button>
          <button class="btn btn-perigo" type="button" (click)="excluir()">Excluir</button>
        </div>
      </header>

      @if (modulo() === 'inicio') {
        <section class="cenario-overview" aria-label="Visão geral do cenário">
          <div class="cenario-overview-main">
            <app-painel-recolhivel [chave]="'cenario-desempenho-' + v.carteira.id" titulo="Desempenho no período"><ng-template><section class="cenario-performance" aria-label="Desempenho no período">
              <div class="cenario-performance-top"><div><span class="cenario-kicker">Cenário · {{ nomePeriodo[periodo()] }}</span>@if (noPeriodo(); as p) { <strong [class]="cls(p.rentabilidade)">{{ p.rentabilidade | pct: true }}</strong> } @else { <strong>—</strong> }</div><app-segmentos class="cenario-periodo" [opcoes]="periodosCenario" [(valor)]="periodo" /></div>
              @if (noPeriodo(); as p) {
                <div class="cenario-performance-stats">
                  <div><span>CDI</span><b>{{ cdiPeriodo() | pct: true }}</b></div>
                  <div><span>Maior queda</span><b class="neg">{{ p.queda | pct }}</b></div>
                  <div><span>Patrimônio</span><b>{{ v.resumo.patrimonio | brl }}</b></div>
                </div>
              }
              <div class="cenario-grafico">@if (grafico(); as cfg) { <app-grafico [config]="cfg" [altura]="112" /> } @else { <span class="suave pequeno">Sem dados suficientes para o gráfico.</span> }</div>
              <div class="cenario-performance-foot"><span>{{ operacoesNoPeriodo().length }} {{ operacoesNoPeriodo().length === 1 ? 'operação' : 'operações' }}</span><span>{{ v.carteira.arquivada ? 'Arquivado' : v.carteira.promovido ? 'Envia sinais à carteira real' : 'Somente simulação' }}</span></div>
            </section></ng-template></app-painel-recolhivel>
            <button class="cenario-operacoes" type="button" (click)="abrirLista('operacoes')"><span class="cenario-operacoes-icon" aria-hidden="true">↗</span><span class="cenario-operacoes-text"><b>Operações</b><small>{{ operacoesNoPeriodo().length }} registros · {{ nomePeriodo[periodo()] }}</small></span><span class="cenario-operacoes-arrow" aria-hidden="true">›</span></button>
          </div>
          <section class="cenario-modulos" aria-label="Funções do cenário">
            <button class="modulo-card modulo-estrategias" type="button" (click)="abrirLista('estrategias')"><span class="modulo-icon" aria-hidden="true">◉</span><span class="modulo-copy"><strong>Estratégias</strong><small>{{ resumoEstrategias() }}</small></span><span class="modulo-open" aria-hidden="true">›</span></button>
            <button class="modulo-card modulo-ativos" type="button" (click)="abrirLista('ativos')"><span class="modulo-icon" aria-hidden="true">◫</span><span class="modulo-copy"><strong>Ativos</strong><small>{{ resumoAtivos() }}</small></span><span class="modulo-open" aria-hidden="true">›</span></button>
            <button class="modulo-card modulo-backtest" type="button" (click)="abrirModulo('backtest')"><span class="modulo-icon" aria-hidden="true">⚗</span><span class="modulo-copy"><strong>Otimizador</strong><small>Configurar e executar busca</small></span><span class="modulo-open" aria-hidden="true">›</span></button>
            <button class="modulo-card modulo-resultados" type="button" (click)="abrirModulo('resumo')"><span class="modulo-icon" aria-hidden="true">▤</span><span class="modulo-copy"><strong>Resultados</strong><small>{{ v.resumo.patrimonio | brl }} · {{ avisos().length }} avisos</small></span><span class="modulo-open" aria-hidden="true">›</span></button>
          </section>
            @if (v.monitoramento; as m) {
              <app-painel-recolhivel [chave]="'cenario-monitoramento-' + v.carteira.id" titulo="Acompanhamento da estratégia" padrao="recolhido"><ng-template><section class="cenario-monitoramento">

                <app-acompanhamento-cenario [monitoramento]="m" [periodo]="periodo()" [compacto]="false" />
                <button class="btn" type="button" (click)="verHistoricoAutomatico()">Ver todas as operações automáticas</button>
                <button class="btn" type="button" (click)="abrirAba('rentabilidade')">Evolução mensal e anual</button>
              </section></ng-template></app-painel-recolhivel>
            }
        </section>
      } @else {
      @if (modulo() !== 'backtest' && modulo() !== 'rentabilidade') { <app-segmentos [opcoes]="periodos" [(valor)]="periodo" /> }
      @switch (aba()) {
        @case ('resumo') {
          <nav class="cenario-subnav" aria-label="Painéis de resultado">
            @for (item of paineisResultado; track item.id) { <button type="button" [class.ativo]="painelResultado() === item.id" (click)="painelResultado.set(item.id)">{{ item.rotulo }}</button> }
          </nav>
          @if (painelResultado() === 'resumo') {
            <section class="destaque cenario-resultado-destaque">
              <div class="rotulo">Patrimônio</div><div class="valor">{{ v.resumo.patrimonio | brl }}</div>
              @if (noPeriodo(); as p) {
                <div class="variacao"><span [class]="cls(p.resultado)">{{ p.resultado | brl: true }} · {{ p.rentabilidade | pct: true }}</span> <span class="suave">{{ p.parcial ? 'desde ' + (p.desde | dataBr) : nomePeriodo[periodo()] }}</span></div>
                <div class="faixa"><div><span>CDI</span><b>{{ cdiPeriodo() | pct: true }}</b></div><div><span>Maior queda</span><b class="neg">{{ p.queda | pct }}</b></div><div><span>Caixa</span><b>{{ v.resumo.pesoCaixa | pct }}</b></div></div>
              }
              @if (avisos().length) { <button class="sinal" type="button" (click)="folha.set('avisos')">{{ avisos().length }} {{ avisos().length === 1 ? 'aviso' : 'avisos' }} · Ver detalhes</button> }
            </section>
            <button class="cenario-ir-lista" type="button" (click)="abrirLista('operacoes')">{{ operacoesNoPeriodo().length }} operações · Abrir lista <span>›</span></button>
          } @else if (painelResultado() === 'grafico') {
            <section class="card cenario-painel-unico"><h2>Evolução</h2>@if (grafico(); as cfg) { <app-grafico [config]="cfg" [altura]="300" /> } @else { <p class="vazio">Ainda sem dias suficientes neste período.</p> }</section>
          } @else if (painelResultado() === 'posicoes') {
            <section class="card cenario-painel-unico">
              <div class="titulo-lista"><h2>Posições</h2><span class="pequeno suave">{{ posicoes().length }} ativos · {{ nomePeriodo[periodo()] }}</span></div>
              <app-paginacao [total]="posicoes().length" [pagina]="paginaPosicoes()" [tamanho]="20" rotulo="ativos" (paginaChange)="paginaPosicoes.set($event)" />
              <ul class="lista">@for (p of posicoesPagina(); track p.ticker) { <li><button class="item" type="button" (click)="tickerAberto.set(p.ticker)"><span class="t">{{ p.ticker }}</span><span class="v">{{ p.valor | brl }}</span><span class="s">{{ p.peso | pct }} · {{ p.quantidade | qtd }} cotas</span><span class="x" [class]="cls(p.noPeriodo?.resultado)">{{ p.noPeriodo?.resultado | brl: true }} · {{ p.noPeriodo?.rentabilidade | pct: true }}</span></button></li> }</ul>
              <button class="cenario-ir-lista" type="button" (click)="abrirLista('ativos')">Configurar ativos <span>›</span></button>
            </section>
          } @else {
            <section class="card cenario-painel-unico"><h2>Desde o início</h2><dl class="pares"><div><dt>Aportes</dt><dd>{{ v.resumo.aportes | brl }}</dd></div>@if (v.resumo.retiradas) { <div><dt>Retiradas</dt><dd>{{ v.resumo.retiradas | brl }}</dd></div> }<div><dt>Resultado</dt><dd [class]="cls(v.metricas?.resultado)">{{ v.metricas?.resultado | brl: true }}</dd></div><div><dt>Lucro realizado</dt><dd [class]="cls(v.resumo.lucroRealizado)">{{ v.resumo.lucroRealizado | brl: true }}</dd></div>@if (v.resumo.proventos) { <div><dt>Proventos</dt><dd>{{ v.resumo.proventos | brl }}</dd></div> }@if (v.resumo.taxas) { <div><dt>Custos</dt><dd>{{ v.resumo.taxas | brl }}</dd></div> }<div><dt>Oscilação ao ano</dt><dd>{{ v.metricas?.volatilidadeAnual | pct }}</dd></div></dl></section>
          }
        }
        @case ('ativos') {
          <nav class="cenario-subnav" aria-label="Visão dos ativos">
            <button type="button" [class.ativo]="painelAtivos() === 'posicoes'" (click)="painelAtivos.set('posicoes')">Desempenho</button>
            <button type="button" [class.ativo]="painelAtivos() === 'evolucao'" (click)="painelAtivos.set('evolucao')">Evolução</button>
            <button type="button" [class.ativo]="painelAtivos() === 'precos'" (click)="painelAtivos.set('precos')">Preços</button>
          </nav>
          @if (painelAtivos() === 'posicoes') {
            <section class="card cenario-painel-unico cenario-ativos-stage">
              <header class="cenario-ativos-topo"><div><h2>Ativos simulados</h2><span>{{ nomePeriodo[periodo()] }} · carteira do cenário</span></div><b>{{ posicoes().length }}</b></header>
              @if (noPeriodo(); as desempenho) { <div class="cenario-ativos-total"><span>Resultado do cenário</span><strong [class]="cls(desempenho.resultado)">{{ desempenho.resultado | brl: true }} · {{ desempenho.rentabilidade | pct: true }}</strong></div> }
              <app-paginacao [total]="posicoes().length" [pagina]="paginaPosicoes()" [tamanho]="20" rotulo="ativos" (paginaChange)="paginaPosicoes.set($event)" />
              <ul class="lista cenario-ativos-lista">
                @for (p of posicoesPagina(); track p.ticker) {
                  <li><button class="item cenario-ativo-item" type="button" (click)="tickerAberto.set(p.ticker)">
                    <span class="t">{{ p.ticker }}</span><span class="v">{{ p.valor | brl }}</span>
                    <span class="s">{{ p.quantidade | qtd }} cotas · PM {{ p.precoMedio | brl }}@if (p.noPeriodo?.nCompras || p.noPeriodo?.nVendas) { · {{ (p.noPeriodo?.nCompras ?? 0) + (p.noPeriodo?.nVendas ?? 0) }} operações }</span>
                    <span class="x" [class]="cls(p.noPeriodo?.resultado)">@if (p.noPeriodo; as n) { {{ n.resultado | brl: true }}@if (n.rentabilidade !== null) { · {{ n.rentabilidade | pct: true }} } } @else { Sem histórico }</span>
                  </button></li>
                } @empty { <li class="sem-nada">Nenhum ativo neste cenário.</li> }
              </ul>
              <p class="cenario-ativos-legenda">Resultado por ativo considera compras, vendas e valor atual simulado. Toque numa posição para ver a composição do período.</p>
            </section>
          } @else if (painelAtivos() === 'precos') {
            <section class="card cenario-painel-unico"><h2>Preço e operações</h2><app-precos-operacoes [dados]="evolucao()" [operacoes]="operacoesNoPeriodo()" /></section>
          } @else {
            <section class="card cenario-painel-unico"><h2>Evolução por ativo</h2><app-evolucao-ativos [dados]="evolucao()" /></section>
          }
        }
        @case ('operacoes') {
          <section class="card cenario-lista-stage">
            <div class="titulo-lista">
              <h2>{{ operacoesFiltradas().length | plural: 'operação' : 'operações' }} {{ nomePeriodo[periodo()] }}</h2>
              <div class="acoes so-desktop">
                <button class="btn btn-mini" type="button" (click)="copiarLivro()" [disabled]="!operacoesFiltradas().length">Copiar tabela</button>
                <button class="btn btn-mini" type="button" (click)="baixarLivro()" [disabled]="!operacoesFiltradas().length">Baixar CSV</button>
                <button class="btn btn-mini btn-primario" type="button" (click)="abrirOperar()">Nova operação</button>
              </div>
            </div>
              <div class="cenario-operacao-filtros"><input type="search" aria-label="Buscar operações" placeholder="Buscar ativo ou estratégia…" [value]="buscaLivro()" (input)="buscarLivro($any($event.target).value)" /><select aria-label="Feitas por" #fl (change)="filtrarLivro(fl.value)">
                <option value="todas" [selected]="filtroLivro() === 'todas'">Feitas por todos</option>
                <option value="ESTRATEGIA" [selected]="filtroLivro() === 'ESTRATEGIA'">Todas as automáticas</option>
                <option value="MANUAL" [selected]="filtroLivro() === 'MANUAL'">Só as manuais</option>
                @if (v.carteira.origem === 'CLONE') { <option value="CLONE" [selected]="filtroLivro() === 'CLONE'">Da carteira real</option> }
                @for (e of v.estrategias; track e.id) { <option [value]="'e' + e.id" [selected]="filtroLivro() === 'e' + e.id">E{{ e.estrategiaId }} {{ e.nome }}</option> }
              </select></div>
            <app-paginacao [total]="operacoesFiltradas().length" [pagina]="paginaOperacoes()" [tamanho]="20" rotulo="operações" (paginaChange)="paginaOperacoes.set($event)" />
            <ul class="lista cenario-itens-rolagem">
              @for (o of operacoesPagina(); track o.id) {
                <li><button class="item" type="button" (click)="operacaoAberta.set(o.id); edOp.set(null)">
                  <span class="t">{{ nomeOp[o.tipo] }} {{ o.ticker ?? '' }}</span><span class="v">{{ o.valor | brl }}</span>
                  <span class="s">{{ o.data | dataBr }} · {{ o.estrategia ?? nomeOrigem[o.origem] }}</span>
                  <span class="x" [class]="cls(o.lucro)">@if (o.lucro !== null) { {{ o.lucro | brl: true }} } @else if (o.quantidade) { {{ o.quantidade | qtd }} × {{ o.preco | brl }} }</span>
                </button></li>
              } @empty {
                <li class="sem-nada">Nenhuma operação {{ nomePeriodo[periodo()] }}.
                  @if (periodo() !== 'tudo') { <br /><button class="btn" type="button" (click)="periodo.set('tudo')">Ver todas</button> }</li>
              }
            </ul>
          </section>
        }
        @case ('estrategias') {
          <section class="card cenario-lista-stage">
            <div class="titulo-lista">
              <h2>{{ ativas().length | plural: 'ativa' : 'ativas' }} <span class="pequeno suave">resultado {{ nomePeriodo[periodo()] }}</span></h2>
              <button class="btn btn-mini btn-primario so-desktop" type="button" (click)="abrirAdicionar()">Adicionar estratégia</button>
            </div>
            <app-paginacao [total]="estrategias().length" [pagina]="paginaEstrategias()" [tamanho]="20" rotulo="estratégias" (paginaChange)="paginaEstrategias.set($event)" />
            <ul class="lista quebra cenario-itens-rolagem">
              @for (e of estrategiasPagina(); track e.id) {
                <li [class.inativa]="!e.ativa"><button class="item" type="button" (click)="abrirEstrategia(e)">
                  <span class="t"><span class="codigo">E{{ e.estrategiaId }}</span>{{ e.nome }}</span><span class="v" [class]="cls(e.noPeriodo.lucro)">{{ e.noPeriodo.lucro | brl: true }}</span>
                  <span class="s">{{ e.ativa ? e.nomeTipo : 'Desativada' }}</span><span class="x">{{ e.noPeriodo.compras | plural: 'compra' : 'compras' }} · {{ e.noPeriodo.vendas | plural: 'venda' : 'vendas' }}</span>
                  @if (e.parte; as pt) {
                    <span class="linha-toda pequeno suave" style="margin: 2px 0 0">Fatia: {{ e.descricaoFatia }} · hoje {{ pt.patrimonio | brl }} ({{ pt.resultado | brl: true }}@if (pt.metricas) { · {{ pt.metricas.rentabilidade | pct: true }} }) · caixa {{ pt.caixa | brl }}</span>
                  }
                  @for (o of e.pendentes; track $index) {
                    <span class="linha-toda aprox" style="margin: 2px 0 0">Próximo pregão: @if (o.tipo === 'APORTE') { aportar {{ o.valor | brl }} } @else { {{ o.tipo === 'COMPRA' ? 'comprar' : 'vender' }} {{ o.quantidade | qtd }} {{ o.ticker }} }</span>
                  }
                </button></li>
              } @empty {
                <li class="sem-nada">Este cenário é operado à mão.<br /><button class="btn btn-primario" type="button" (click)="abrirAdicionar()">Adicionar estratégia</button></li>
              }
            </ul>
            @if (v.parteLivre; as pl) {
              <p class="pequeno suave" style="margin-top: 10px">Parte livre (sem fatia: operações manuais e estratégias sem fatia): {{ pl.patrimonio | brl }} · caixa {{ pl.caixa | brl }}</p>
            }
          </section>
          <section class="card cenario-execucao-stage">
            <div class="titulo-lista"><h2>Execução automática</h2><button class="btn btn-mini so-desktop" type="button" (click)="reprocessar()" [disabled]="ocupado() || !temAtivas()">Refazer desde o começo</button></div>
            <p class="pequeno suave">Cenários ativos são conferidos automaticamente a cada 15 minutos. Último dia processado: {{ v.carteira.processadoAte | dataBr }}.</p>
            <button class="btn" type="button" (click)="executar()" [disabled]="ocupado() || !temAtivas()">{{ ocupado() ? 'Executando…' : 'Executar agora' }}</button>
          </section>
        }
        @case ('rentabilidade') { <app-rentabilidade [serie]="v.carteira.id" /> }
      }
      }
      <!-- Fica montado depois da primeira visita: trocar de aba não perde o que está sendo testado -->
      @if (backtestAberto()) {
        <div class="backtest-page" [hidden]="aba() !== 'backtest'"><app-backtest [cenarioId]="v.carteira.id" [doCenario]="ativas()" [situacao]="situacao()" (rascunhoChange)="rascunho.set($event)" /></div>
      }
      @if (listaTipo()) {
        <app-lista-generica [titulo]="listaTitulo()" [itens]="itensLista()" [filtros]="filtrosLista()" [primaria]="primariaLista()" [acoesLote]="acoesLista()" (fechar)="listaTipo.set(null)" (acao)="acaoLista($event)" />
      }
      @if (folha() === 'avisos') {
        <app-folha titulo="Avisos do cenário" (fechar)="folha.set(null)">
          <ul class="lista">@for (a of avisos(); track $index) { <li style="padding: 12px 0">{{ a }}</li> }</ul>
        </app-folha>
      }
      @if (folha() === 'sobre') {
        <app-folha [titulo]="v.carteira.nome" (fechar)="folha.set(null)">
          <p>{{ descricao() }}</p>
          @if (v.carteira.descricao) { <p>{{ v.carteira.descricao }}</p> }
          @if (v.carteira.origem === 'CLONE') {
            <p class="suave">Começa com a carteira real de {{ v.carteira.dataInicio | dataBr }} e segue o que ela fez depois: compras com dinheiro novo, vendas, desdobramentos e renda fixa. Sem estratégias, chega ao valor de hoje da carteira real. As posições mantêm o preço médio real.</p>
            <button class="btn" style="width: 100%; margin-bottom: 8px" type="button" (click)="acompanharReal()" [disabled]="ocupado()">Atualizar com a carteira real</button>
            <p class="pequeno suave">Ao importar extratos novos isso acontece sozinho. Quando algo muda, as estratégias são refeitas desde o começo.</p>
            <button class="btn" style="width: 100%" type="button" (click)="tornarFicticio()" [disabled]="ocupado()">Tornar fictício</button>
            <p class="pequeno suave">As posições copiadas viram operações suas, que você edita ou exclui à vontade. Nada muda nos valores.</p>
          }
          <p class="suave">A rentabilidade considera só o preço: aportes, retiradas e proventos não contam como ganho, e o rendimento do caixa conta. Valores antes do imposto de renda.</p>
        </app-folha>
      }
      @if (posicao(); as p) {
        <app-folha [titulo]="p.ticker" (fechar)="tickerAberto.set(null)">
          @if (p.nome) { <p class="suave">{{ p.nome }}</p> }
          <dl class="pares">
            @if (p.noPeriodo; as n) {
              <div><dt>Valor no início do período</dt><dd>{{ n.valorInicio | brl }}</dd></div>
              @if (n.nCompras) { <div><dt>+ Compras ({{ n.nCompras }})</dt><dd>{{ n.compras | brl }}</dd></div> }
              @if (n.nVendas) { <div><dt>− Vendas ({{ n.nVendas }})</dt><dd>{{ n.vendas | brl }}</dd></div> }
              <div><dt>Valor hoje</dt><dd>{{ n.valorFim | brl }}</dd></div>
              <div><dt>Resultado {{ nomePeriodo[periodo()] }}</dt><dd [class]="cls(n.resultado)">{{ n.resultado | brl: true }} · {{ n.rentabilidade | pct: true }}</dd></div>
              @if (n.proventos) { <div><dt>Proventos (fora do resultado)</dt><dd>{{ n.proventos | brl }}</dd></div> }
            }
          </dl>
          <p class="pequeno suave">Resultado = valor hoje − valor no início − compras + vendas. O % é o resultado sobre o capital médio que ficou aplicado no ativo durante o período (cada compra e venda pesa pelo tempo que ficou).</p>
          <dl class="pares">
            <div><dt>Sobre o preço médio</dt><dd [class]="cls(p.resultado)">{{ p.resultado | brl: true }} · {{ p.rentabilidade | pct: true }}</dd></div>
            <div><dt>Quantidade</dt><dd>{{ p.quantidade | qtd }}</dd></div>
            <div><dt>Preço médio</dt><dd>{{ p.precoMedio | brl }}</dd></div>
            <div><dt>Cotação{{ p.dataCotacao ? ' em ' + (p.dataCotacao | dataBr) : '' }}</dt><dd>{{ p.cotacao | brl }}</dd></div>
            <div><dt>Peso</dt><dd>{{ p.peso | pct }}</dd></div>
          </dl>
          <div rodape class="acoes"><button class="btn" type="button" (click)="operarCom(p.ticker, 'VENDA')">Vender</button><button class="btn btn-primario" type="button" (click)="operarCom(p.ticker, 'COMPRA')">Comprar</button></div>
        </app-folha>
      }
      @if (operacao(); as o) {
        <app-folha [titulo]="nomeOp[o.tipo] + (o.ticker ? ' de ' + o.ticker : '')" (fechar)="operacaoAberta.set(null)">
          <dl class="pares">
            <div><dt>Data</dt><dd>{{ o.data | dataBr }}</dd></div>
            <div><dt>Valor</dt><dd>{{ o.valor | brl }}</dd></div>
            @if (o.quantidade) { <div><dt>Quantidade</dt><dd>{{ o.quantidade | qtd }} × {{ o.preco | brl }}</dd></div> }
            @if (o.taxas) { <div><dt>Custos</dt><dd>{{ o.taxas | brl }}</dd></div> }
            @if (o.lucro !== null) { <div><dt>Lucro</dt><dd [class]="cls(o.lucro)">{{ o.lucro | brl: true }}</dd></div> }
            <div><dt>Feita por</dt><dd>{{ o.estrategia ?? nomeOrigem[o.origem] }}</dd></div>
          </dl>
          @if (o.motivo) { <p class="suave" style="margin-top: 10px">{{ o.motivo }}</p> }
          @if (o.origem !== 'ESTRATEGIA') {
            @if (edOp(); as f) {
              <div class="form-linha" style="margin-top: 12px">
                <div class="campo"><label for="eo-data">Data</label><input id="eo-data" type="date" [min]="v.carteira.dataInicio" [max]="hoje" [value]="f.data" #eod (input)="setEdOp('data', eod.value)" /></div>
                @if (o.tipo === 'COMPRA' || o.tipo === 'VENDA') {
                  <div class="campo"><label for="eo-qtd">Quantidade</label><input id="eo-qtd" type="number" inputmode="decimal" min="0" [value]="f.quantidade" #eoq (input)="setEdOp('quantidade', eoq.value)" /></div>
                  <div class="campo"><label for="eo-preco">Preço (R$)</label><input id="eo-preco" type="number" inputmode="decimal" min="0" step="0.01" [value]="f.preco" #eop (input)="setEdOp('preco', eop.value)" /></div>
                } @else {
                  <div class="campo"><label for="eo-valor">Valor (R$)</label><input id="eo-valor" type="number" inputmode="decimal" min="0" step="0.01" [value]="f.valor" #eov (input)="setEdOp('valor', eov.value)" /></div>
                }
              </div>
              <div class="campo"><label for="eo-motivo">Observação</label><input id="eo-motivo" type="text" maxlength="255" [value]="f.motivo" #eom (input)="setEdOp('motivo', eom.value)" /></div>
              @if (temAtivas() || temOpsEstrategia()) { <p class="pequeno suave">Ao salvar, as estratégias são refeitas desde o começo com o livro alterado.</p> }
              <div class="acoes" style="margin-top: 12px; display: flex; gap: 8px; justify-content: flex-end">
                <button class="btn" type="button" (click)="edOp.set(null)">Cancelar</button>
                <button class="btn btn-primario" type="button" (click)="salvarOp(o)" [disabled]="ocupado()">{{ ocupado() ? 'Salvando…' : 'Salvar' }}</button>
              </div>
            } @else {
              <div style="display: flex; gap: 8px; margin-top: 12px">
                <button class="btn" style="flex: 1" type="button" (click)="editarOp(o)">Editar</button>
                <button class="btn btn-perigo" style="flex: 1" type="button" (click)="excluirOp(o)">Excluir</button>
              </div>
            }
          }
        </app-folha>
      }
      @if (folha() === 'editar') { @if (edicao(); as ed) {
        <app-folha titulo="Editar cenário" (fechar)="folha.set(null)">
          <div class="form-linha">
            <div class="campo" style="flex: 1 1 100%"><label for="ed-nome">Nome</label><input id="ed-nome" type="text" [value]="ed.nome" #en (input)="edicao.set({ ...ed, nome: en.value })" /></div>
            <div class="campo" style="flex: 1 1 100%"><label for="ed-desc">Descrição</label><input id="ed-desc" type="text" maxlength="500" [value]="ed.descricao" #ede (input)="edicao.set({ ...ed, descricao: ede.value })" /></div>
            <div class="campo"><label for="ed-cdi">Caixa rende (% do CDI)</label><input id="ed-cdi" type="number" inputmode="decimal" min="0" step="1" [value]="ed.caixaPctCdi" #ec (input)="edicao.set({ ...ed, caixaPctCdi: +ec.value })" /></div>
            <div class="campo"><label for="ed-custo">Custo por operação (%)</label><input id="ed-custo" type="number" inputmode="decimal" min="0" step="0.01" [value]="ed.custoOperacaoPct" #eu (input)="edicao.set({ ...ed, custoOperacaoPct: +eu.value })" /></div>
            <div class="campo" style="flex: 1 1 100%"><label for="ed-car">Dinheiro de vendas volta a comprar após (dias)</label><input id="ed-car" type="number" inputmode="numeric" min="0" max="365" step="1" [value]="ed.carenciaVendaDias" #eca (input)="edicao.set({ ...ed, carenciaVendaDias: +eca.value, reprocessar: ed.reprocessar })" />
              <small class="suave">0 = na hora. Ex.: 30 = liquida em D+2 e fica 30 dias rendendo CDI (como num RDB, sem IOF) antes de as estratégias comprarem com ele.</small></div>
            <div class="campo" style="flex: 1 1 100%"><label for="ed-min">Valor mínimo por operação (R$)</label><input id="ed-min" type="number" inputmode="decimal" min="100" step="50" [value]="ed.valorMinimoOperacao" #emi (input)="edicao.set({ ...ed, valorMinimoOperacao: +emi.value, reprocessar: ed.reprocessar })" />
              <small class="suave">Mínimo de R$ 100, ajustável para cima. Compras e vendas parciais abaixo do limite são bloqueadas. Saída integral da posição é permitida. Vale também para o Backtest deste cenário.</small></div>
            <div class="campo" style="flex: 1 1 100%"><label for="ed-res">Manter sempre ao menos (cotas de cada ativo)</label><input id="ed-res" type="number" inputmode="numeric" min="0" step="1" [value]="ed.cotaResidual" #ere (input)="edicao.set({ ...ed, cotaResidual: +ere.value })" />
              <small class="suave">0 = as estratégias podem vender tudo. Com 1, por exemplo, toda venda deixa uma cota.</small></div>
          </div>
          @if (temAtivas()) {
            <label class="check" style="margin-top: 14px"><input type="checkbox" [checked]="ed.reprocessar" (change)="edicao.set({ ...ed, reprocessar: !ed.reprocessar })" /> Recalcular e substituir o histórico das estratégias com estes valores</label>
          }
          <p class="pequeno suave" style="margin-top: 10px">O rendimento do caixa vale para todo o histórico; o custo, só para as próximas operações, a menos que você refaça. A data de início ({{ v.carteira.dataInicio | dataBr }}) não muda.</p>
          <div rodape class="acoes"><button class="btn btn-primario" type="button" (click)="salvarEdicao()" [disabled]="ocupado()">{{ ocupado() ? 'Salvando…' : 'Salvar' }}</button></div>
        </app-folha>
      } }
      @if (folha() === 'operar') {
        <app-folha titulo="Nova operação" (fechar)="folha.set(null)">
          <app-segmentos rotulo="Tipo de operação" [opcoes]="tiposOp" [valor]="op().tipo" (valorChange)="setOp('tipo', $event)" />
          <div class="form-linha">
            @if (ehNegocio()) {
              <div class="campo" style="flex: 1 1 100%"><label for="o-t">Ativo</label><input id="o-t" type="text" list="o-ativos" autocapitalize="characters" autocomplete="off" style="text-transform: uppercase" [value]="op().ticker" #t (input)="setOp('ticker', t.value)" />
                <datalist id="o-ativos">@for (p of v.posicoes; track p.ticker) { <option [value]="p.ticker"></option> }</datalist></div>
              @if (op().tipo === 'COMPRA') { <app-segmentos class="inteiro" rotulo="Como comprar" [opcoes]="modosCompra" [valor]="modoCompra()" (valorChange)="mudarModoCompra($event)" /> }
              @if (porValor()) {
                <div class="campo inteiro"><label for="o-r">Quanto usar (R$) @if (limite(); as l) { · {{ l.disponivel | brl }} disponíveis }</label><input id="o-r" type="number" inputmode="decimal" min="0" step="0.01" [value]="orcamento() ?? orcamentoTxt()" #r (input)="digitarOrcamento(r.value)" />
                  <div class="atalhos-valor">@for (f of fatias; track f) { <button type="button" [class.ativo]="fatia() === f" [attr.aria-pressed]="fatia() === f" [disabled]="limite()?.disponivel === 0" (click)="usarFatia(f)">{{ f }}%</button> }</div></div>
              } @else {
              <div class="campo"><label for="o-q">Quantidade @if (op().tipo === 'VENDA' && qtdEmCarteira() !== null) { (tem {{ qtdEmCarteira() | qtd }}) }</label><input id="o-q" type="number" inputmode="numeric" min="0" step="1" [value]="op().quantidade" #q (input)="setOp('quantidade', q.value)" /></div>
              }
              <div class="campo"><label for="o-p">Preço</label><input id="o-p" type="number" inputmode="decimal" min="0" step="0.01" [placeholder]="porValor() && limite()?.preco ? (limite()!.preco | brl) : 'cotação do dia'" [value]="op().preco" #pr (input)="setOp('preco', pr.value)" /></div>
            } @else {
              @if (op().tipo === 'PROVENTO') { <div class="campo"><label for="o-tp">Ativo (opcional)</label><input id="o-tp" type="text" autocapitalize="characters" style="text-transform: uppercase" [value]="op().ticker" #tp (input)="setOp('ticker', tp.value)" /></div> }
              <div class="campo"><label for="o-v">Valor (R$)</label><input id="o-v" type="number" inputmode="decimal" min="0" step="0.01" [value]="op().valor" #vv (input)="setOp('valor', vv.value)" /></div>
            }
            <div class="campo"><label for="o-d">Data</label><input id="o-d" type="date" [min]="v.carteira.dataInicio" [max]="hoje" [value]="op().data" #d (input)="setOp('data', d.value)" /></div>
          </div>
          @if (porValor()) {
            <div class="conta-compra" aria-live="polite">
              @if (erroLimite(); as e) { {{ e }} }
              @else if (!limite()) { Consultando o caixa… }
              @else if (!op().ticker.trim()) { Informe o ativo para eu calcular quantas cotas cabem. }
              @else if (!precoCompra()) { Não tenho a cotação desse ativo nesta data. Informe o preço primeiro. }
              @else if (compra(); as c) {
                @if (c.quantidade) { <b>{{ c.quantidade | plural: 'cota' : 'cotas' }}</b> · {{ c.total | brl }} · sobra {{ c.sobra | brl }}
                  <small>{{ precoCompra() | brl }} cada{{ c.custo ? ', com ' + fmt(c.custo) + ' de custo' : '' }}</small> }
                @else { Não dá para uma cota: precisa de {{ c.minimo | brl }}. }
              } @else { Escolha quanto do caixa usar. }
              @if (limite(); as l) { @if (l.caixa - l.disponivel >= 0.02) { <small>O caixa nesse dia era {{ l.caixa | brl }}, mas parte já é usada por operações seguintes.</small> } }
            </div>
          }
          @if (erroOp(); as e) { <div class="aviso aviso-erro" style="margin: 12px 0 0">{{ e }}</div> }
          <p class="pequeno suave" style="margin-top: 10px">Não movimenta dinheiro real. Operações que deixariam o caixa ou a posição negativos em algum dia são recusadas.</p>
          <div rodape class="acoes"><button class="btn btn-primario" type="button" (click)="operar()" [disabled]="ocupado() || (porValor() && !limite() && !erroLimite())">{{ ocupado() ? 'Registrando…' : 'Registrar ' + nomeOp[op().tipo].toLowerCase() }}</button></div>
        </app-folha>
      }
      @if (estrategiaAberta(); as e) {
        <app-folha [titulo]="'E' + e.estrategiaId + ' · ' + e.nome" (fechar)="editandoEstr.set(null)">
          <p class="pequeno suave">{{ e.nomeTipo }} · versão {{ e.versao }} · desde {{ e.desde | dataBr }}</p>
          @if (e.parte; as pt) {
            <dl class="pares">
              <div><dt>Fatia</dt><dd>{{ e.descricaoFatia }}</dd></div>
              <div><dt>Recebeu</dt><dd>{{ pt.recebido | brl }}</dd></div>
              <div><dt>Patrimônio hoje</dt><dd>{{ pt.patrimonio | brl }}</dd></div>
              <div><dt>Resultado</dt><dd [class]="cls(pt.resultado)">{{ pt.resultado | brl: true }}@if (pt.metricas) { · {{ pt.metricas.rentabilidade | pct: true }} }</dd></div>
              <div><dt>Caixa</dt><dd>{{ pt.caixa | brl }}</dd></div>
              <div><dt>Posições</dt><dd>@for (x of pt.posicoes; track x.ticker) { {{ x.quantidade | qtd }} {{ x.ticker }}@if (!$last) {, } } @empty { nenhuma }</dd></div>
            </dl>
          }
          @if (e.ativa) {
            @if (tipoDe(e.tipo); as t) {
              <p class="pequeno suave">Defina os ativos que esta estratégia pode comprar. Os demais ativos continuam disponíveis às regras de venda. Os outros parâmetros são ajustados no Backtest. Esta configuração vale só para este cenário.</p>
              <app-parametros [campos]="camposAtivos(t.campos)" [(valor)]="paramsEdicao" />
            }
            <div class="campo" style="margin-top: 14px"><label for="ep-desde">Ao salvar, vale</label>
              <select id="ep-desde" #epd (change)="editandoEstr.set({ ...editandoEstr()!, desde: epd.value })">
                <option value="inicio">Desde o começo (refaz o cenário)</option>
                <option value="hoje">Daqui para frente</option>
              </select></div>
            <p class="pequeno suave" style="margin-top: 8px">A mudança vale somente neste cenário. Para testar outros parâmetros, use o Backtest.</p>
            <div style="margin-top: 16px"><app-fatia id="ep-fatia" [(valor)]="fatiaEdicao" /></div>
            <button class="btn" style="margin-top: 8px" type="button" (click)="salvarFatia()" [disabled]="ocupado()">Salvar fatia (refaz o cenário)</button>
          } @else {
            <p>{{ resumo(e.tipo, e.parametros) }}</p>
            @if (desativadaEmTodos(e.estrategiaId)) {
              <div class="aviso aviso-alerta">E{{ e.estrategiaId }} foi desativada em Laboratório › Estratégias e parou em todos os cenários.
                <div style="margin-top: 8px"><button class="btn btn-mini" type="button" (click)="reativarEstrategia(e.estrategiaId, e.nome, 1)" [disabled]="ocupado()">Reativar E{{ e.estrategiaId }}</button></div></div>
            } @else {
              <p class="pequeno suave">Desativada só neste cenário. Para voltar a usá-la aqui, adicione de novo em "Adicionar estratégia".</p>
            }
          }
          <ul class="menu-acoes">
            <li><button type="button" (click)="verOperacoes(e.id)">Ver as operações dela</button></li>
            @if (e.ativa) { <li><button type="button" class="perigo" (click)="desativar(e.id, e.nome)">Desativar neste cenário</button></li> }
          </ul>
          <div rodape class="acoes">
            @if (e.ativa) {
              <button class="btn" type="button" (click)="editandoEstr.set(null); abrirAba('backtest')">Testar</button>
              <button class="btn btn-primario" type="button" (click)="salvarParametros()" [disabled]="ocupado()">{{ ocupado() ? 'Salvando…' : 'Salvar' }}</button>
            } @else { <button class="btn" type="button" (click)="editandoEstr.set(null)">Fechar</button> }
          </div>
        </app-folha>
      }
      @if (folha() === 'adicionar') {
        <app-folha titulo="Adicionar estratégia" (fechar)="folha.set(null)">
          <app-segmentos rotulo="Origem da estratégia" [opcoes]="modosAdicionar" [(valor)]="modoAdicionar" />
          @if (modoAdicionar() === 'existente') {
            <ul class="lista">
              @for (d of disponiveis(); track d.versaoId) {
                <li><label class="item" style="grid-template-columns: auto minmax(0, 1fr)"><input type="radio" name="estr" [checked]="novaEstr().versao === '' + d.versaoId" (change)="escolherVersao('' + d.versaoId)" /><span class="t"><span class="codigo">E{{ d.id }}</span>{{ d.nome }}</span></label></li>
              } @empty { <li class="sem-nada">{{ desativadasFora().length ? 'As ativas já estão todas neste cenário.' : 'Todas as suas estratégias já estão neste cenário.' }}</li> }
            </ul>
            @if (desativadasFora().length) {
              <h3 class="pequeno" style="margin: 14px 0 4px">Desativadas <span class="suave">· reative para poder adicionar</span></h3>
              <ul class="lista">
                @for (d of desativadasFora(); track d.id) {
                  <li><div class="item" style="grid-template-columns: minmax(0, 1fr) auto; align-items: center">
                    <span class="t"><span class="codigo">E{{ d.id }}</span>{{ d.nome }} <span class="badge badge-neg">Desativada</span></span>
                    <button class="btn btn-mini" type="button" (click)="reativarEstrategia(d.id, d.nome, d.pausadas)" [disabled]="ocupado()">Reativar</button>
                  </div></li>
                }
              </ul>
            }
            @if (escolhida(); as e) {
              <p class="pequeno suave">{{ e.resumo }}</p>
              @if (tipoDe(e.tipo); as t) {
                <p class="pequeno suave">Escolha os ativos que esta estratégia pode comprar. Os demais continuam disponíveis às regras de venda. Os outros parâmetros podem ser ajustados no Backtest.</p>
                <app-parametros [campos]="camposAtivos(t.campos)" [(valor)]="paramsAdicionar" />
              }
            }
          } @else {
            <div class="form-linha">
              <div class="campo"><label for="ne-nome">Nome</label><input id="ne-nome" type="text" placeholder="ex.: Escalonada IVVB11" [value]="criar().nome" #nn (input)="criar.set({ ...criar(), nome: nn.value })" /></div>
              <div class="campo"><label for="ne-tipo">Tipo</label>
                <select id="ne-tipo" #nt (change)="escolherTipo(nt.value)">
                  @for (g of tiposAgrupados(); track g.papel) { <optgroup [label]="g.rotulo">@for (t of g.itens; track t.tipo) { <option [value]="t.tipo" [selected]="criar().tipo === t.tipo">{{ t.nome }}</option> }</optgroup> }
                </select></div>
            </div>
            @if (tipoCriar(); as t) {
              <p class="pequeno suave" style="margin-top: 8px"><b>{{ rotuloPapel[t.papel] }}.</b> {{ t.descricao }}</p>
              <p class="pequeno suave">Configure os ativos que a estratégia pode comprar. Os demais ativos continuam disponíveis às regras de venda. Os outros parâmetros ficam no Backtest.</p>
              <app-parametros [campos]="camposAtivos(t.campos)" [(valor)]="paramsCriar" />
            }
          }
          <div class="form-linha" style="margin-top: 14px">
            <div class="campo"><label for="ae-desde">Vale a partir de</label>
              <select id="ae-desde" #ad (change)="novaEstr.set({ ...novaEstr(), desde: ad.value })">
                <option value="inicio" [selected]="novaEstr().desde === 'inicio'">Início do cenário (refaz desde o começo)</option>
                <option value="hoje" [selected]="novaEstr().desde === 'hoje'">Hoje, daqui para frente</option>
                <option value="data" [selected]="novaEstr().desde === 'data'">Uma data…</option>
              </select></div>
            @if (novaEstr().desde === 'data') {
              <div class="campo"><label for="ae-data">Data</label><input id="ae-data" type="date" [min]="v.carteira.dataInicio" [max]="hoje" [value]="novaEstr().data" #adt (change)="novaEstr.set({ ...novaEstr(), data: adt.value })" /></div>
            }
          </div>
          <div style="margin-top: 14px"><app-fatia id="ae-fatia" [(valor)]="fatiaNova" /></div>
          @if (erroEstr(); as e) { <div class="aviso aviso-erro" style="margin: 12px 0 0">{{ e }}</div> }
          <div rodape class="acoes">
            @if (modoAdicionar() === 'existente') {
              <button class="btn btn-primario" type="button" (click)="adicionarEstrategia()" [disabled]="ocupado() || !novaEstr().versao">{{ ocupado() ? 'Adicionando…' : 'Adicionar' }}</button>
            } @else {
              <button class="btn btn-primario" type="button" (click)="criarEAdicionar()" [disabled]="ocupado()">{{ ocupado() ? 'Criando…' : 'Criar e adicionar' }}</button>
            }
          </div>
        </app-folha>
      }
      @if (proposta(); as p) {
        <app-folha titulo="Aplicar na carteira real" (fechar)="proposta.set(null)">
          <p class="pequeno suave">O que comprar e vender para a sua carteira ({{ p.totalReal | brl }}) ficar com os mesmos pesos do cenário. Nada é executado aqui: faça na corretora e depois importe o extrato.</p>
          <ul class="lista">
            @for (i of p.itens; track i.ativo) {
              <li><div class="item">
                <span class="t">{{ i.ativo }}</span><span class="v" [class]="i.acao === 'MANTER' ? '' : cls(i.diferenca)">{{ i.acao === 'MANTER' ? 'Manter' : (i.diferenca | brl: true) }}</span>
                <span class="s">{{ i.pesoReal | pct }} → {{ i.pesoCenario | pct }}</span>
                <span class="x">@if (i.acao !== 'MANTER') { {{ i.acao.toLowerCase() }}@if (i.quantidadeAproximada) { ≈ {{ i.quantidadeAproximada | qtd }} cotas } }</span>
              </div></li>
            }
          </ul>
        </app-folha>
      }
    }
    </div>
  `,
})
export class CenarioPage {
  readonly id = input.required<string>();
  readonly secao = input('');
  private readonly lab = inject(LaboratorioService);
  private readonly router = inject(Router);
  protected readonly res = recurso<DetalheCenario>(() => `${LAB}/carteiras/${this.id()}`);
  protected readonly cls = sinalClasse;
  protected readonly hoje = hojeISO();
  protected readonly nomeOp = NOME_OP;
  protected readonly nomeOrigem = NOME_ORIGEM;
  protected readonly tiposOp: Opcao<TipoOpVirtual>[] = (['COMPRA', 'VENDA', 'APORTE', 'RETIRADA', 'PROVENTO'] as const).map((id) => ({ id, rotulo: NOME_OP[id] }));
  protected readonly ocupado = signal(false);
  protected readonly modulo = signal<'inicio' | 'resumo' | 'estrategias' | 'backtest' | 'operacoes' | 'ativos' | 'rentabilidade'>('inicio');
  protected readonly rascunho = signal(false);
  protected readonly listaTipo = signal<'estrategias' | 'ativos' | 'operacoes' | null>(null);
  protected readonly periodosCenario: Opcao<PeriodoTela>[] = PERIODOS_TELA;
  protected readonly listaTitulo = computed(() => ({ estrategias: 'Estratégias', ativos: 'Ativos do cenário', operacoes: this.filtroLivro() === 'ESTRATEGIA' ? 'Operações automáticas' : 'Operações' }[this.listaTipo() ?? 'ativos']));
  protected readonly filtrosLista = computed(() => this.listaTipo() === 'estrategias' ? ['Todos', 'Ativa', 'Inativa'] : this.listaTipo() === 'operacoes' ? ['Todos', 'Compra', 'Venda', 'Aporte', 'Retirada', 'Provento'] : ['Todos', 'Posição atual']);
  protected readonly primariaLista = computed(() => this.listaTipo() === 'operacoes' ? '＋ Nova operação' : this.listaTipo() === 'ativos' ? '＋ Configurar compras' : '＋ Adicionar');
  protected readonly acoesLista = computed(() => this.listaTipo() === 'operacoes' ? ['Exportar CSV'] : this.listaTipo() === 'ativos' ? ['Configurar compras'] : ['Editar parâmetros']);
  protected readonly itensLista = computed<ItemListaGenerica[]>(() => {
    if (this.listaTipo() === 'estrategias') return this.estrategias().map((e) => ({ id: e.id, titulo: `E${e.estrategiaId} · ${e.nome}`, resumo: e.ativa ? `Ativa · ${e.nomeTipo}` : 'Inativa', valor: `${e.noPeriodo.compras} compras · ${e.noPeriodo.vendas} vendas`, detalhe: `${fmtBRL(e.noPeriodo.lucro)} no período`, busca: `${e.nomeTipo} ${e.estrategiaId}`, filtros: [e.ativa ? 'Ativa' : 'Inativa'] }));
    if (this.listaTipo() === 'operacoes') return this.operacoesFiltradas().map((o) => ({ id: o.id, titulo: `${NOME_OP[o.tipo]} ${o.ticker ?? ''}`, resumo: `${dataTxt(o.data)} · ${o.estrategia ?? NOME_ORIGEM[o.origem]}`, valor: fmtBRL(o.valor), detalhe: o.lucro === null ? '' : `Lucro ${fmtBRL(o.lucro)}`, busca: o.tipo, filtros: [NOME_OP[o.tipo]] }));
    return this.posicoes().map((p) => ({ id: p.ticker, titulo: p.ticker, resumo: `${valoresOcultos() ? OCULTO_QTD : new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 8 }).format(p.quantidade)} cotas · ${fmtPct(p.peso)} da carteira`, valor: fmtBRL(p.valor), detalhe: p.noPeriodo ? `Resultado no período: ${fmtBRL(p.noPeriodo.resultado)}${p.noPeriodo.rentabilidade === null ? '' : ' · ' + fmtPct(p.noPeriodo.rentabilidade)}` : (p.nome ?? 'Sem histórico no período'), busca: 'Posição atual', filtros: ['Posição atual'] }));
  });
  private readonly tela = inject(TelaService);
  private readonly sinais = inject(SinaisService);

  protected readonly abas = [
    { id: 'resumo', rotulo: 'Resultados' }, { id: 'estrategias', rotulo: 'Estratégias' }, { id: 'backtest', rotulo: 'Otimizador' },
    { id: 'operacoes', rotulo: 'Operações' }, { id: 'ativos', rotulo: 'Ativos' }, { id: 'rentabilidade', rotulo: 'Rentabilidade' },
  ] as const;
  protected readonly aba = signal<(typeof this.abas)[number]['id']>('resumo');
  protected readonly painelResultado = signal<'resumo' | 'grafico' | 'posicoes' | 'acumulado'>('resumo');
  protected readonly painelAtivos = signal<'posicoes' | 'precos' | 'evolucao'>('posicoes');
  protected readonly paineisResultado = [{ id: 'resumo', rotulo: 'Resumo' }, { id: 'grafico', rotulo: 'Gráfico' }, { id: 'posicoes', rotulo: 'Posições' }, { id: 'acumulado', rotulo: 'Acumulado' }] as const;
  protected tituloCabecalho() {
    if (this.listaTipo() === 'operacoes') return 'Operações';
    if (this.listaTipo() === 'estrategias') return 'Estratégias';
    if (this.listaTipo() === 'ativos') return 'Ativos';
    return this.modulo() === 'inicio' ? this.res.value()?.carteira.nome ?? 'Cenário' : this.tituloModulo();
  }
  protected tituloModulo() { return this.abas.find((a) => a.id === this.modulo())?.rotulo ?? 'Cenário de Ondas'; }
  protected resumoEstrategias() { return this.estrategias().filter((e) => e.ativa).map((e) => `E${e.estrategiaId}`).join(', ') || 'Nenhuma estratégia ativa'; }
  protected resumoAtivos() { return this.posicoes().slice(0, 4).map((p) => p.ticker).join(', ') || 'Nenhuma posição atual'; }
  protected abrirModulo(id: (typeof this.abas)[number]['id']) { this.modulo.set(id); this.abrirAba(id); }
  protected voltarHub() { this.listaTipo.set(null); this.modulo.set('inicio'); window.scrollTo({ top: 0 }); }
  protected abrirLista(tipo: 'estrategias' | 'ativos' | 'operacoes') { if (tipo === 'operacoes') this.filtrarLivro('todas'); this.listaTipo.set(tipo); }
  protected verHistoricoAutomatico() {
    this.periodo.set('tudo');
    this.filtrarLivro('ESTRATEGIA');
    this.listaTipo.set('operacoes');
  }
  protected acaoLista(evento: { tipo: string; ids: (string | number)[] }) {
    const tipoLista = this.listaTipo();
    if (evento.tipo === 'primaria') {
      this.listaTipo.set(null);
      if (tipoLista === 'estrategias') this.abrirAdicionar();
      else if (tipoLista === 'operacoes') this.abrirOperar();
      else this.abrirModulo('backtest');
      return;
    }
    if (evento.tipo === 'abrir' && evento.ids.length) {
      const id = evento.ids[0];
      this.listaTipo.set(null);
      if (tipoLista === 'estrategias') { const e = this.estrategias().find((x) => x.id === id); if (e) this.abrirEstrategia(e); }
      else if (tipoLista === 'operacoes') { this.operacaoAberta.set(Number(id)); this.edOp.set(null); }
      else this.tickerAberto.set(String(id));
      return;
    }
    if (evento.tipo === 'Exportar CSV') void this.baixarLivro();
    else if (evento.tipo === 'Editar parâmetros') { this.listaTipo.set(null); const e = this.estrategias().find((x) => evento.ids.includes(x.id)); if (e) this.abrirEstrategia(e); }
    else if (evento.tipo === 'Configurar compras') { this.listaTipo.set(null); this.abrirModulo('backtest'); }
  }
  protected readonly backtestAberto = signal(false);
  protected abrirAba(id: (typeof this.abas)[number]['id']) {
    if (id === 'backtest') this.backtestAberto.set(true);
    this.modulo.set(id);
    this.aba.set(id);
    window.scrollTo({ top: 0 });
  }
  protected verOperacoes(ceId: number) {
    this.editandoEstr.set(null);
    this.filtroLivro.set('e' + ceId);
    this.periodo.set('tudo');
    this.abrirAba('operacoes');
  }

  /** Painel aberto (os de detalhe têm signal próprio: tickerAberto, operacaoAberta, editandoEstr, proposta). */
  protected readonly folha = signal<'avisos' | 'sobre' | 'editar' | 'operar' | 'adicionar' | null>(null);
  /** Guardam só o código/id: o painel aberto mostra sempre os dados mais novos. */
  protected readonly tickerAberto = signal<string | null>(null);
  protected readonly posicao = computed(() => this.posicoes().find((p) => p.ticker === this.tickerAberto()) ?? null);
  protected readonly operacaoAberta = signal<number | null>(null);
  protected readonly operacao = computed(() => this.res.value()?.operacoes.find((o) => o.id === this.operacaoAberta()) ?? null);

  /* ---- período (padrão: mês atual), o mesmo em todas as abas ---- */
  protected readonly periodos = PERIODOS_TELA;
  protected readonly nomePeriodo = NOME_PERIODO;
  protected readonly periodo = signal<PeriodoTela>(PERIODO_PADRAO);
  private readonly janelas = recurso<Rentabilidade>(() => `${LAB}/rentabilidade/${this.id()}`);
  protected readonly cdiPeriodo = computed(() => {
    const id = this.periodo() === 'tudo' ? 'inicio' : this.periodo();
    return this.janelas.value()?.janelas.find((j) => j.id === id)?.cdi ?? null;
  });
  /** Série do fechamento anterior ao período até hoje (ou desde o início, se o cenário é mais novo que o período). */
  private readonly seriePeriodo = computed(() => {
    const s = this.res.value()?.serie ?? [];
    const base = baseDoPeriodo(this.periodo());
    if (!base) return s;
    const i = s.filter((p) => p.data <= base).length - 1;
    return i < 0 ? s : s.slice(i);
  });
  protected readonly noPeriodo = computed(() => {
    const s = this.seriePeriodo();
    const v = this.res.value();
    if (!s.length || !v) return null;
    const [ini, fim] = [s[0], s[s.length - 1]];
    const fluxo = v.operacoes.reduce((t, o) => (o.data <= ini.data ? t : t + (o.tipo === 'APORTE' || o.tipo === 'PROVENTO' ? o.valor : o.tipo === 'RETIRADA' ? -o.valor : 0)), 0);
    let pico = ini.cota;
    let queda = 0;
    for (const p of s) {
      pico = Math.max(pico, p.cota);
      queda = Math.min(queda, p.cota / pico - 1);
    }
    const base = baseDoPeriodo(this.periodo());
    const inteiro = ini === v.serie[0];
    return {
      rentabilidade: fim.cota / ini.cota - 1, queda, desde: inteiro ? v.carteira.dataInicio : ini.data, parcial: !!base && ini.data > base,
      resultado: inteiro && v.metricas ? v.metricas.resultado : fim.valor - ini.valor - fluxo,
      fluxo, valorInicio: ini.valor,
    };
  });

  /** Dia a dia de cada ativo, só no período e com os resultados contados a partir do começo dele. */
  protected readonly evolucao = computed(() => {
    const d = this.res.value()?.evolucaoAtivos;
    return d ? recortarPeriodo(d, baseDoPeriodo(this.periodo())) : null;
  });
  protected readonly operacoesNoPeriodo = computed(() => {
    const base = baseDoPeriodo(this.periodo());
    return (this.res.value()?.operacoes ?? []).filter((o) => o.data > base);
  });
  protected readonly rendimentoCaixa = computed(() => this.evolucao()?.rendimentoCaixa.at(-1) ?? null);
  /**
   * Posições com o que cada ativo rendeu no período, e de onde veio: valor no início + compras − vendas → valor hoje.
   * % = resultado ÷ capital médio aplicado no período: sempre com o sinal do R$.
   */
  protected readonly posicoes = computed(() => {
    const v = this.res.value();
    const d = this.evolucao();
    if (!v || !d) return [];
    const haviaAntes = indiceBase(v.evolucaoAtivos, baseDoPeriodo(this.periodo())) >= 0;
    const ops = this.operacoesNoPeriodo();
    return v.posicoes.map((p) => {
      const a = d.ativos.find((x) => x.ticker === p.ticker);
      if (!a) return { ...p, noPeriodo: null };
      const doAtivo = ops.filter((o) => o.ticker === p.ticker);
      const soma = (tipo: string, f: (o: OperacaoVirtual) => number) => doAtivo.filter((o) => o.tipo === tipo).reduce((s, o) => s + f(o), 0);
      const valorInicio = haviaAntes ? (a.valor[0] ?? 0) : 0;
      const compras = soma('COMPRA', (o) => o.valor + o.taxas);
      const vendas = soma('VENDA', (o) => o.valor - o.taxas);
      const resultado = a.resultado.at(-1) ?? 0;
      // Capital médio aplicado (Dietz modificado): cada compra/venda pesa pelo tempo que ficou no período. Com giro alto,
      // somar todas as compras inflaria a base e o % sumiria; assim o % acompanha o R$ e não depende do giro.
      const [ini, fim] = [Date.parse(d.datas[0]), Date.parse(d.datas[d.datas.length - 1])];
      const peso = (data: string) => (fim > ini ? Math.min(1, Math.max(0, (fim - Date.parse(data)) / (fim - ini))) : 1);
      const medio = valorInicio + doAtivo.reduce((t, o) => t + (o.tipo === 'COMPRA' ? (o.valor + o.taxas) * peso(o.data) : o.tipo === 'VENDA' ? -(o.valor - o.taxas) * peso(o.data) : 0), 0);
      const base = medio > 0.01 ? medio : valorInicio + compras;
      return {
        ...p,
        noPeriodo: {
          resultado, rentabilidade: base > 0 ? resultado / base : null,
          valorInicio, compras, vendas, valorFim: a.valor.at(-1) ?? 0, proventos: soma('PROVENTO', (o) => o.valor),
          nCompras: doAtivo.filter((o) => o.tipo === 'COMPRA').length, nVendas: doAtivo.filter((o) => o.tipo === 'VENDA').length,
        },
      };
    });
  });
  /** Estratégias com o que fizeram no período. */
  protected readonly estrategias = computed(() =>
    (this.res.value()?.estrategias ?? []).map((e) => {
      const dela = this.operacoesNoPeriodo().filter((o) => o.estrategiaId === e.id);
      return {
        ...e,
        noPeriodo: {
          compras: dela.filter((o) => o.tipo === 'COMPRA').length, vendas: dela.filter((o) => o.tipo === 'VENDA').length,
          lucro: dela.reduce((s, o) => s + (o.lucro ?? 0), 0),
        },
      };
    }),
  );
  /** Tudo de que depende um backtest que parte deste cenário. */
  protected readonly situacao = computed(() => {
    const v = this.res.value();
    return v ? JSON.stringify([v.posicoes.map((p) => [p.ticker, p.quantidade, p.cotacao]), v.resumo.caixa, v.carteira.caixaPctCdi, v.carteira.custoOperacaoPct, v.carteira.valorMinimoOperacao ?? 0, v.carteira.cotaResidual ?? 0]) : '';
  });

  protected readonly descricao = computed(() => {
    const c = this.res.value()?.carteira;
    if (!c) return '';
    return `${c.origem === 'CLONE' ? 'Cópia da carteira real' : 'Carteira criada do zero'} em ${dataTxt(c.dataInicio)}. Caixa a ${c.caixaPctCdi}% do CDI, custo de ${c.custoOperacaoPct}% por operação.${c.carenciaVendaDias ? ` Dinheiro de vendas volta a comprar ${c.carenciaVendaDias} dias após liquidar (D+2).` : ''}${c.valorMinimoOperacao ? ` Estratégias só operam a partir de ${fmtBRL(c.valorMinimoOperacao)} por operação.` : ''}${c.cotaResidual ? ` Vendas deixam ao menos ${c.cotaResidual} ${c.cotaResidual === 1 ? 'cota' : 'cotas'} de cada ativo.` : ''}`;
  });
  protected readonly avisos = computed(() => [...new Set([...this.avisosCriacao(), ...(this.res.value()?.avisos ?? [])])]);

  constructor() {
    const monitor = setInterval(() => { if (document.visibilityState === 'visible') this.res.reload(); }, 2 * 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(monitor));
    effect(() => {
      const secao = this.secao();
      if (secao === 'operacoes') this.listaTipo.set('operacoes');
      else if (secao === 'estrategias') this.listaTipo.set('estrategias');
      else if (secao === 'otimizador') this.abrirAba('backtest');
      else if (secao === 'ativos') this.abrirAba('ativos');
      else if (secao === 'resultados') this.abrirAba('resumo');
      else if (secao === 'rentabilidade') this.abrirAba('rentabilidade');
    });
    // Um cenário recém-criado com data histórica deve abrir mostrando o intervalo completo
    // até hoje, incluindo as compras e vendas reais trazidas depois da fotografia inicial.
    const periodoInicial = this.router.getCurrentNavigation()?.extras.state?.['periodoInicial'] as PeriodoTela | undefined;
    if (periodoInicial) this.periodo.set(periodoInicial);
    this.tela.usar({
      titulo: () => this.tituloCabecalho(),
      voltar: () => ({ rotulo: this.modulo() === 'inicio' && !this.listaTipo() ? 'Voltar para Laboratório' : 'Voltar ao cenário', fn: () => this.modulo() === 'inicio' && !this.listaTipo() ? this.router.navigate(['/laboratorio']) : this.voltarHub() }),
      estado: () => ({ texto: this.rascunho() ? 'Não salvo' : 'Salvo', salvo: !this.rascunho() }),
      atalhos: () => this.aba() === 'resumo' || this.aba() === 'estrategias'
        ? [{ rotulo: 'Abrir backtest', icone: 'laboratorio', fn: () => this.abrirAba('backtest') }]
        : this.aba() === 'backtest'
          ? [{ rotulo: 'Ver estratégias', icone: 'ajustes', fn: () => this.abrirAba('estrategias') }]
          : [{ rotulo: 'Editar cenário', icone: 'editar', fn: () => this.abrirEdicao() }],
      menu: () => this.menu(),
      principal: () =>
        this.aba() === 'estrategias' ? { rotulo: 'Estratégia', fn: () => this.abrirAdicionar() }
        : this.aba() === 'operacoes' ? { rotulo: 'Nova operação', fn: () => this.abrirOperar() } : null,
    });
  }
  private menu(): AcaoTela[] {
    const c = this.res.value()?.carteira;
    if (!c) return [];
    const livro = this.aba() === 'operacoes' && this.operacoesFiltradas().length > 0;
    return [
      { rotulo: 'Comparar com a carteira real', fn: () => this.comparar() },
      { rotulo: 'Aplicar na carteira real', detalhe: 'Mostra o que comprar e vender', fn: () => this.verProposta() },
      ...(!c.arquivada ? [c.promovido
        ? { rotulo: 'Parar ordens na carteira', detalhe: 'As estratégias seguem rodando só aqui', fn: () => this.promover(false), desabilitada: this.ocupado() }
        : { rotulo: 'Promover para a carteira', detalhe: 'As estratégias passam a mandar ordens (tela Ordens)', fn: () => this.promover(true), desabilitada: this.ocupado() }] : []),
      ...(livro ? [{ rotulo: 'Copiar operações', fn: () => this.copiarLivro() }, { rotulo: 'Baixar operações (CSV)', fn: () => this.baixarLivro() }] : []),
      ...(this.temAtivas() ? [{ rotulo: 'Refazer desde o começo', detalhe: 'Roda as estratégias de novo', fn: () => this.reprocessar(), desabilitada: this.ocupado() }] : []),
      { rotulo: 'Editar cenário', fn: () => this.abrirEdicao() },
      ...(c.origem === 'CLONE' ? [{ rotulo: 'Atualizar com a carteira real', detalhe: 'Traz compras, vendas e eventos depois do início', fn: () => this.acompanharReal(), desabilitada: this.ocupado() }] : []),
      ...(c.origem === 'CLONE' ? [{ rotulo: 'Tornar fictício', detalhe: 'As posições copiadas da carteira viram editáveis', fn: () => this.tornarFicticio(), desabilitada: this.ocupado() }] : []),
      { rotulo: 'Duplicar cenário', detalhe: 'Cópia com as mesmas estratégias e operações', fn: () => this.duplicar(), desabilitada: this.ocupado() },
      { rotulo: 'Sobre este cenário', fn: () => this.folha.set('sobre') },
      { rotulo: c.arquivada ? 'Desarquivar' : 'Arquivar', fn: () => this.arquivar(!c.arquivada) },
      { rotulo: 'Excluir cenário', perigo: true, fn: () => this.excluir() },
    ];
  }
  protected comparar() {
    return this.router.navigate(['/comparador'], { queryParams: { ids: `real,${this.id()}` } });
  }
  protected abrirOperar() {
    this.erroOp.set(null);
    this.folha.set('operar');
  }
  protected operarCom(ticker: string, tipo: TipoOpVirtual) {
    this.tickerAberto.set(null);
    this.limparCompra();
    this.op.update((x) => ({ ...x, ticker, tipo, quantidade: '', preco: '' }));
    this.abrirOperar();
  }
  private avisar(m: { tipo: string; texto: string }) {
    this.tela.avisar(m.texto, m.tipo);
  }
  protected readonly erroOp = signal<string | null>(null);
  protected readonly proposta = signal<Proposta | null>(null);
  protected readonly avisosCriacao = signal<string[]>(
    ((this.router.getCurrentNavigation()?.extras.state ?? history.state)?.avisos as string[] | undefined) ?? [],
  );

  protected readonly todasEstrategias = recurso<Estrategia[]>(() => `${LAB}/estrategias`);
  protected readonly novaEstr = signal({ versao: '', desde: 'inicio', data: hojeISO() });
  /** Fatia do patrimônio da estratégia a adicionar e da que está aberta. */
  protected readonly fatiaNova = signal<FatiaForm>({ ...SEM_FATIA });
  protected readonly fatiaEdicao = signal<FatiaForm>({ ...SEM_FATIA });
  protected readonly filtroLivro = signal<string>('todas');
  protected readonly buscaLivro = signal('');
  protected readonly paginaOperacoes = signal(0);
  protected readonly paginaPosicoes = signal(0);
  protected readonly paginaEstrategias = signal(0);
  protected readonly posicoesPagina = computed(() => this.posicoes().slice(this.paginaPosicoes() * 20, this.paginaPosicoes() * 20 + 20));
  protected readonly operacoesPagina = computed(() => this.operacoesFiltradas().slice(this.paginaOperacoes() * 20, this.paginaOperacoes() * 20 + 20));
  protected readonly estrategiasPagina = computed(() => this.estrategias().slice(this.paginaEstrategias() * 20, this.paginaEstrategias() * 20 + 20));
  protected buscarLivro(termo: string) { this.buscaLivro.set(termo); this.paginaOperacoes.set(0); }
  protected filtrarLivro(valor: string) { this.filtroLivro.set(valor); this.paginaOperacoes.set(0); }
  private readonly colunasLivro: Coluna<OperacaoVirtual>[] = [
    { titulo: 'Data', valor: (o) => dataTxt(o.data) },
    { titulo: 'Operação', valor: (o) => NOME_OP[o.tipo] },
    { titulo: 'Ativo', valor: (o) => o.ticker },
    { titulo: 'Quantidade', valor: (o) => (o.quantidade ? numBr(o.quantidade, 4).replace(/,?0+$/, '') : '') },
    { titulo: 'Preço', valor: (o) => numBr(o.preco) },
    { titulo: 'Valor', valor: (o) => numBr(o.valor) },
    { titulo: 'Custos', valor: (o) => numBr(o.taxas) },
    { titulo: 'Lucro', valor: (o) => numBr(o.lucro) },
    { titulo: 'Feita por', valor: (o) => o.estrategia ?? NOME_ORIGEM[o.origem] },
    { titulo: 'Motivo', valor: (o) => o.motivo },
  ];
  private livroOrdenado() {
    return [...this.operacoesFiltradas()].sort((a, b) => a.data.localeCompare(b.data) || a.id - b.id);
  }
  protected async copiarLivro() {
    const ok = await copiarTexto(tabelaTSV(this.livroOrdenado(), this.colunasLivro));
    this.tela.avisar(ok ? 'Operações copiadas: cole numa planilha.' : 'Não consegui copiar.', ok ? 'aviso-ok' : 'aviso-erro');
  }
  protected baixarLivro() {
    const nome = this.res.value()?.carteira.nome ?? 'cenario';
    baixarArquivo(`${nomeArquivo(`operacoes ${nome}`)}.csv`, tabelaCSV(this.livroOrdenado(), this.colunasLivro));
  }
  protected readonly temAtivas = computed(() => (this.res.value()?.estrategias ?? []).some((e) => e.ativa));
  protected readonly operacoesFiltradas = computed(() => {
    const ops = this.operacoesNoPeriodo();
    const f = this.filtroLivro();
    const q = this.buscaLivro().trim().toLocaleLowerCase('pt-BR');
    return ops.filter((o) => (f === 'todas' || (f === 'MANUAL' || f === 'CLONE' || f === 'ESTRATEGIA' ? o.origem === f : 'e' + o.estrategiaId === f))
      && (!q || `${o.ticker ?? ''} ${o.estrategia ?? ''} ${NOME_OP[o.tipo]} ${o.data}`.toLocaleLowerCase('pt-BR').includes(q)));
  });

  protected readonly tipos = recurso<TipoEstrategia[]>(() => `${LAB}/estrategias/tipos`);
  protected readonly rotuloPapel = ROTULO_PAPEL_ESTRATEGIA;
  protected readonly tiposAgrupados = computed(() => (['COMPRA', 'VENDA', 'COMPRA_E_VENDA', 'GESTAO', 'APORTE'] as const).map((papel) => ({
    papel, rotulo: ROTULO_PAPEL_ESTRATEGIA[papel], itens: (this.tipos.value() ?? []).filter((t) => t.papel === papel),
  })).filter((g) => g.itens.length));
  protected readonly modosAdicionar: Opcao<'existente' | 'nova'>[] = [{ id: 'existente', rotulo: 'Das minhas' }, { id: 'nova', rotulo: 'Criar nova' }];
  protected readonly modoAdicionar = signal<'existente' | 'nova'>('existente');
  protected readonly erroEstr = signal<string | null>(null);
  protected readonly criar = signal({ nome: '', tipo: 'VENDA_ESCALONADA' });
  protected readonly paramsCriar = signal<Record<string, unknown>>({});
  protected readonly paramsAdicionar = signal<Record<string, unknown>>({});
  protected readonly tipoCriar = computed(() => this.tipos.value()?.find((t) => t.tipo === this.criar().tipo));

  /** Versões atuais das estratégias cadastradas que ainda não estão ativas neste cenário. */
  protected readonly disponiveis = computed(() => {
    const ativasNoCenario = new Set((this.res.value()?.estrategias ?? []).filter((e) => e.ativa).map((e) => e.versaoId));
    return (this.todasEstrategias.value() ?? [])
      .filter((s) => s.atual && s.ativa !== false && !ativasNoCenario.has(s.atual.id))
      .map((s) => ({ id: s.id, versaoId: s.atual!.id, versao: s.atual!.versao, nome: s.nome, tipo: s.tipo, parametros: s.atual!.parametros }));
  });
  /** Desativadas em Laboratório › Estratégias: aparecem aqui com "Reativar", para não sumirem sem explicação. */
  protected readonly desativadasFora = computed(() =>
    (this.todasEstrategias.value() ?? [])
      .filter((s) => s.atual && s.ativa === false)
      .map((s) => ({ id: s.id, nome: s.nome, pausadas: (s.cenarios ?? []).filter((c) => !c.arquivado && !c.ativa).length })),
  );
  /** A estratégia salva está desativada (em todo lugar), e não só neste cenário. */
  protected desativadaEmTodos(estrategiaId: number) {
    return (this.todasEstrategias.value() ?? []).some((s) => s.id === estrategiaId && s.ativa === false);
  }
  protected async reativarEstrategia(id: number, nome: string, pausadas: number) {
    if (pausadas && !(await this.tela.confirmar(`Reativar E${id}?`,
      `"${nome}" também volta a decidir em ${pausadas} cenário(s) onde foi pausada, a partir do próximo pregão.`, 'Reativar', false))) return;
    await this.acao(() => this.lab.ativarEstrategia(id, true), `E${id} "${nome}" reativada.${pausadas ? ` Voltou a decidir em ${pausadas} cenário(s).` : ' Já pode adicioná-la.'}`);
  }
  protected readonly escolhida = computed(() => {
    const d = this.disponiveis().find((x) => '' + x.versaoId === this.novaEstr().versao);
    return d ? { resumo: resumoParametros(this.tipos.value()?.find((t) => t.tipo === d.tipo), d.parametros), tipo: d.tipo } : null;
  });

  protected readonly edicao = signal<{ nome: string; descricao: string; caixaPctCdi: number; custoOperacaoPct: number; carenciaVendaDias: number; valorMinimoOperacao: number; cotaResidual: number; reprocessar: boolean } | null>(null);
  protected readonly editandoEstr = signal<{ ceId: number; desde: string } | null>(null);
  protected readonly paramsEdicao = signal<Record<string, unknown>>({});
  protected readonly ativas = computed(() => (this.res.value()?.estrategias ?? []).filter((e) => e.ativa));
  protected resumo(tipo: string, parametros: Record<string, unknown>) {
    return resumoParametros(this.tipoDe(tipo), parametros);
  }
  protected tipoDe(tipo: string) {
    return this.tipos.value()?.find((t) => t.tipo === tipo);
  }
  protected camposAtivos(campos: Campo[]) { return campos.filter((c) => c.tipo === 'ativos' || c.tipo === 'alocacao'); }
  private parametrosComAtivos(tipo: string, parametros: Record<string, unknown>) {
    const out = structuredClone(parametros);
    for (const c of this.camposAtivos(this.tipoDe(tipo)?.campos ?? [])) {
      if (c.tipo === 'ativos' && Array.isArray(out[c.chave]) && !(out[c.chave] as unknown[]).length) out[c.chave] = this.posicoes().map((p) => p.ticker);
    }
    return out;
  }
  protected escolherVersao(versao: string) {
    this.novaEstr.set({ ...this.novaEstr(), versao });
    const d = this.disponiveis().find((x) => '' + x.versaoId === versao);
    this.paramsAdicionar.set(d ? this.parametrosComAtivos(d.tipo, d.parametros) : {});
  }

  protected abrirEdicao() {
    const c = this.res.value()?.carteira;
    if (!c) return;
    this.edicao.set({ nome: c.nome, descricao: c.descricao ?? '', caixaPctCdi: c.caixaPctCdi, custoOperacaoPct: c.custoOperacaoPct, carenciaVendaDias: c.carenciaVendaDias ?? 0, valorMinimoOperacao: c.valorMinimoOperacao ?? 0, cotaResidual: c.cotaResidual ?? 0, reprocessar: false });
    this.folha.set('editar');
  }

  protected async salvarEdicao() {
    const ed = this.edicao();
    if (!ed) return;
    if (!ed.nome.trim()) return this.avisar({ tipo: 'aviso-erro', texto: 'O nome não pode ficar vazio.' });
    const ok = await this.acao(
      () => this.lab.atualizarCenario(Number(this.id()), {
        nome: ed.nome.trim(), descricao: ed.descricao.trim() || null, caixaPctCdi: ed.caixaPctCdi, custoOperacaoPct: ed.custoOperacaoPct,
        carenciaVendaDias: Math.max(0, Math.round(ed.carenciaVendaDias || 0)),
        valorMinimoOperacao: Math.max(0, ed.valorMinimoOperacao || 0), cotaResidual: Math.max(0, Math.round(ed.cotaResidual || 0)), reprocessar: ed.reprocessar,
      }),
      ed.reprocessar ? 'Cenário salvo e refeito com as novas configurações.' : 'Cenário salvo.',
    );
    if (ok) this.folha.set(null);
  }

  protected readonly estrategiaAberta = computed(() => {
    const id = this.editandoEstr()?.ceId;
    return id === undefined ? null : (this.res.value()?.estrategias.find((e) => e.id === id) ?? null);
  });
  protected abrirEstrategia(e: EstrategiaNoCenario) {
    this.editarParametros(e.id, e.tipo, this.parametrosComAtivos(e.tipo, e.parametros));
    this.fatiaEdicao.set(formDaFatia(e.fatia));
  }

  protected async salvarFatia() {
    const ed = this.editandoEstr();
    if (!ed) return;
    const f = this.fatiaEdicao();
    if (f.tipo && !fatiaDoForm(f)) return this.avisar({ tipo: 'aviso-erro', texto: 'Informe o tamanho da fatia.' });
    const ok = await this.acao(
      () => this.lab.definirFatia(Number(this.id()), ed.ceId, fatiaDoForm(f)),
      (r) => `Fatia salva. Cenário refeito desde o começo: ${r?.novas ?? 0} operação(ões).`,
    );
    if (ok) this.editandoEstr.set(null);
  }
  private editarParametros(ceId: number, tipo: string, parametros: Record<string, unknown>) {
    this.editandoEstr.set({ ceId, desde: 'inicio' });
    this.paramsEdicao.set(structuredClone(parametros ?? this.tipoDe(tipo)?.padrao ?? {}));
  }

  protected async salvarParametros() {
    const ed = this.editandoEstr();
    if (!ed) return;
    const ok = await this.acao(
      () => this.lab.trocarParametros(Number(this.id()), ed.ceId, this.paramsEdicao(), ed.desde === 'hoje' ? 'hoje' : 'inicio'),
      (r) => `Ativos salvos neste cenário.${r?.reprocessado ? ' Cenário refeito desde o começo.' : ' Valem daqui para frente.'}`,
    );
    if (ok) this.editandoEstr.set(null);
  }

  protected abrirAdicionar() {
    this.folha.set('adicionar');
    this.erroEstr.set(null);
    this.modoAdicionar.set(this.disponiveis().length || this.desativadasFora().length ? 'existente' : 'nova');
    if (!Object.keys(this.paramsCriar()).length) this.escolherTipo(this.criar().tipo);
  }

  protected escolherTipo(tipo: string) {
    this.criar.set({ ...this.criar(), tipo });
    const t = this.tipos.value()?.find((x) => x.tipo === tipo);
    if (t) this.paramsCriar.set(this.parametrosComAtivos(tipo, t.padrao));
  }

  private desdeEscolhido() {
    const f = this.novaEstr();
    return f.desde === 'hoje' ? 'hoje' : f.desde === 'inicio' ? 'inicio' : f.data;
  }

  /** Cria a estratégia (com os parâmetros do formulário) e já a adiciona a este cenário. */
  protected async criarEAdicionar() {
    const c = this.criar();
    this.erroEstr.set(null);
    if (!c.nome.trim()) return this.erroEstr.set('Dê um nome à estratégia.');
    this.ocupado.set(true);
    try {
      const nova = await this.lab.criarEstrategia({ nome: c.nome.trim(), tipo: c.tipo, parametros: this.paramsCriar() });
      const r = await this.lab.adicionarEstrategia(Number(this.id()), nova.versaoId, this.desdeEscolhido(), fatiaDoForm(this.fatiaNova()), this.paramsCriar());
      this.avisar({ tipo: 'aviso-ok', texto: `"${c.nome.trim()}" criada e adicionada ao cenário.${r.reprocessado ? ' O cenário foi refeito desde o início.' : ''} ${r.execucao?.novas ?? 0} operação(ões) nova(s).` });
      this.folha.set(null);
      this.criar.set({ nome: '', tipo: c.tipo });
      this.novaEstr.set({ versao: '', desde: 'inicio', data: hojeISO() });
      this.fatiaNova.set({ ...SEM_FATIA });
    } catch (e) {
      this.erroEstr.set(msgErro(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async adicionarEstrategia() {
    const f = this.novaEstr();
    if (!f.versao) return;
    this.erroEstr.set(null);
    const ok = await this.acao(
      () => this.lab.adicionarEstrategia(Number(this.id()), Number(f.versao), this.desdeEscolhido(), fatiaDoForm(this.fatiaNova()), this.paramsAdicionar()),
      (r) => `Estratégia adicionada.${r?.reprocessado ? ' O cenário foi refeito desde o início com todas as estratégias ativas.' : ''} ${r?.execucao?.novas ?? 0} operação(ões) nova(s).${r?.avisos?.length ? ' ' + r.avisos.join(' ') : ''}`,
    );
    if (!ok) return;
    this.novaEstr.set({ versao: '', desde: 'inicio', data: hojeISO() });
    this.fatiaNova.set({ ...SEM_FATIA });
    this.folha.set(null);
  }

  protected async desativar(ceId: number, nome: string) {
    if (!(await this.tela.confirmar(`Desativar "${nome}"?`, 'Ela para de operar neste cenário a partir de agora e as ordens pendentes dela são canceladas. O que ela já fez continua nas operações.', 'Desativar'))) return;
    this.editandoEstr.set(null);
    await this.acao(() => this.lab.desativarEstrategia(Number(this.id()), ceId), `${nome} desativada.`);
  }

  protected readonly op = signal({ tipo: 'COMPRA' as TipoOpVirtual, ticker: '', quantidade: '', preco: '', valor: '', data: hojeISO() });
  protected readonly ehNegocio = computed(() => this.op().tipo === 'COMPRA' || this.op().tipo === 'VENDA');
  protected readonly qtdEmCarteira = computed(() => {
    const t = this.op().ticker.trim().toUpperCase();
    return t ? (this.res.value()?.posicoes.find((p) => p.ticker === t)?.quantidade ?? 0) : null;
  });

  /* ---- compra por valor: o app calcula as cotas ---- */
  protected readonly modosCompra = MODOS_COMPRA;
  protected readonly fatias = [25, 50, 100];
  protected readonly modoCompra = signal<ModoCompra>('valor');
  /** Atalho escolhido (% do caixa disponível); null = valor digitado. */
  protected readonly fatia = signal<number | null>(null);
  protected readonly orcamentoTxt = signal('');
  protected readonly porValor = computed(() => this.op().tipo === 'COMPRA' && this.modoCompra() === 'valor');
  private readonly resLimite = recurso<LimiteCompra>(() => {
    if (this.folha() !== 'operar' || !this.porValor()) return undefined;
    const { ticker, data } = this.op();
    const params: Record<string, string> = {};
    if (data) params['data'] = data;
    if (ticker.trim().length >= 4) params['ticker'] = ticker.trim().toUpperCase();
    return { url: `${LAB}/carteiras/${this.id()}/limite-compra`, params };
  });
  protected readonly limite = computed(() => (this.resLimite.hasValue() ? this.resLimite.value() : undefined));
  protected readonly erroLimite = computed(() => (this.resLimite.error() ? msgErro(this.resLimite.error()) : null));
  protected readonly orcamento = computed(() => {
    const f = this.fatia();
    if (f === null) return numero(this.orcamentoTxt());
    const l = this.limite();
    return l ? Math.floor(l.disponivel * f + 1e-6) / 100 : null;
  });
  protected readonly precoCompra = computed(() => numero(this.op().preco) ?? this.limite()?.preco ?? null);
  protected readonly compra = computed(() => {
    const l = this.limite();
    return l ? comprarPorValor(this.orcamento() ?? 0, this.precoCompra() ?? 0, l.custoOperacaoPct) : null;
  });
  protected readonly fmt = fmtBRL;
  protected usarFatia(f: number) {
    this.erroOp.set(null);
    this.fatia.set(f);
  }
  protected digitarOrcamento(v: string) {
    this.erroOp.set(null);
    this.fatia.set(null);
    this.orcamentoTxt.set(v);
  }
  protected mudarModoCompra(m: ModoCompra) {
    const q = this.compra()?.quantidade;
    if (m === 'quantidade' && q) this.setOp('quantidade', String(q));
    this.modoCompra.set(m);
  }
  private limparCompra() {
    this.fatia.set(null);
    this.orcamentoTxt.set('');
  }

  protected setOp(k: string, v: string) {
    this.erroOp.set(null);
    this.op.update((x) => ({ ...x, [k]: v }));
  }

  protected readonly grafico = computed(() => {
    const s = this.seriePeriodo();
    if (s.length < 2) return null;
    const base = s[0].cota;
    return {
      type: 'line' as const,
      data: {
        labels: s.map((p) => p.data.split('-').reverse().join('/')),
        datasets: [
          { label: 'Rentabilidade', data: s.map((p) => (p.cota / base - 1) * 100), borderColor: paleta()[0], backgroundColor: paleta()[0], borderWidth: 2, pointRadius: 0, tension: 0.1, yAxisID: 'y' },
        ],
      },
      options: {
        interaction: { mode: 'index' as const, intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: (c: { dataIndex: number; parsed: { y: number } }) => ` ${c.parsed.y.toFixed(2).replace('.', ',')}% · ${fmtBRL(s[c.dataIndex].valor)}` } },
        },
        scales: {
          x: { ticks: { maxTicksLimit: 8 } },
          y: { position: 'left' as const, ticks: { callback: eixoPct } },
        },
      },
    };
  });

  protected async operar() {
    const f = this.op();
    this.erroOp.set(null);
    const c = this.porValor() ? this.compra() : null;
    if (this.porValor()) {
      if (!f.ticker.trim()) return this.erroOp.set('Informe o ativo.');
      if (this.erroLimite()) return this.erroOp.set(this.erroLimite());
      if (!this.precoCompra()) return this.erroOp.set('Informe o preço.');
      if (!c) return this.erroOp.set('Escolha quanto do caixa usar.');
      if (!c.quantidade) return this.erroOp.set('O valor escolhido não chega a uma cota.');
    }
    let ok: string | null = null;
    this.ocupado.set(true);
    try {
      const n = (s: string) => (s.trim() === '' ? undefined : Number(s.replace(',', '.')));
      const r = await this.lab.operar(Number(this.id()), {
        tipo: f.tipo, data: f.data || undefined, ticker: f.ticker.trim() || null,
        quantidade: c ? c.quantidade : this.ehNegocio() ? n(f.quantidade) : undefined, preco: c ? this.precoCompra()! : this.ehNegocio() ? n(f.preco) : undefined,
        valor: this.ehNegocio() ? undefined : n(f.valor),
      });
      this.avisar({ tipo: 'aviso-ok', texto: `${NOME_OP[r.tipo]} registrada: ${r.ticker ? r.ticker + ' ' : ''}${r.quantidade ? r.quantidade + ' × ' + fmtBRL(r.preco) + ' = ' : ''}${fmtBRL(r.valor)}.` });
      this.op.update((x) => ({ ...x, quantidade: '', preco: '', valor: '' }));
      this.limparCompra();
      this.folha.set(null);
      if (r.data <= baseDoPeriodo(this.periodo())) this.periodo.set('tudo'); // senão a operação registrada não aparece
      ok = r.data;
    } catch (e) {
      this.erroOp.set(msgErro(e));
    } finally {
      this.ocupado.set(false);
    }
    if (ok && this.estrategiasJaAvaliaram(ok)) {
      const sim = await this.tela.confirmar('Refazer as estratégias?', 'Elas já tinham avaliado essa data sem a operação nova. Refazer apaga as operações delas e recalcula desde o começo; as suas ficam.', 'Refazer', false, 'Deixar como está');
      if (sim) await this.refazer();
    }
  }

  /** Mudar o passado do cenário só altera o que as estratégias decidiram se elas forem refeitas. */
  private estrategiasJaAvaliaram(data: string) {
    const ate = this.res.value()?.carteira.processadoAte;
    return !!ate && data <= ate && this.temAtivas();
  }

  /* ---- editar operação (manual ou posição copiada) ---- */
  protected readonly edOp = signal<{ id: number; data: string; quantidade: string; preco: string; valor: string; motivo: string } | null>(null);
  protected editarOp(o: OperacaoVirtual) {
    this.edOp.set({ id: o.id, data: o.data, quantidade: String(o.quantidade || ''), preco: String(o.preco ?? ''), valor: String(o.valor), motivo: o.motivo ?? '' });
  }
  protected setEdOp(k: string, v: string) {
    this.edOp.update((x) => (x ? { ...x, [k]: v } : x));
  }
  protected temOpsEstrategia() {
    return (this.res.value()?.operacoes ?? []).some((o) => o.origem === 'ESTRATEGIA');
  }
  protected async salvarOp(o: OperacaoVirtual) {
    const f = this.edOp();
    if (!f) return;
    const negocio = o.tipo === 'COMPRA' || o.tipo === 'VENDA';
    const ok = await this.acao(
      () => this.lab.editarOperacao(Number(this.id()), o.id, {
        data: f.data || undefined,
        ...(negocio ? { quantidade: Number(f.quantidade), preco: Number(f.preco) } : { valor: Number(f.valor) }),
        motivo: f.motivo.trim() || null,
      }),
      (r) => (r.refeito ? `Operação alterada e estratégias refeitas: ${r.execucao?.novas ?? 0} operação(ões) delas.` : 'Operação alterada.'),
    );
    if (ok) this.edOp.set(null);
  }
  protected async acompanharReal() {
    if (this.temAtivas() && !(await this.tela.confirmar('Atualizar com a carteira real?', 'O que a carteira real fez depois da data de início entra no cenário. Como o passado muda, as operações das estratégias são refeitas desde o começo.', 'Atualizar e refazer', false))) return;
    this.folha.set(null);
    await this.acao(() => this.lab.acompanharReal(Number(this.id())), (r) => `${r.semMudancas ? 'O cenário já estava em dia com a carteira real.' : `${r.operacoes} operação(ões) da carteira real no cenário${r.refeito ? ', estratégias refeitas' : ''}.`} ${r.avisos.join(' ')}`.trim());
  }

  protected async tornarFicticio() {
    if (!(await this.tela.confirmar('Tornar este cenário fictício?', 'As posições copiadas da carteira real viram operações suas: dá para mudar quantidade, preço e data, ou excluir. Os valores de agora não mudam.', 'Tornar fictício', false))) return;
    this.folha.set(null);
    await this.acao(() => this.lab.tornarFicticio(Number(this.id())), (r) => `Cenário fictício: ${r.operacoes} operação(ões) copiada(s) agora são editáveis.`);
  }

  protected async excluirOp(o: OperacaoVirtual) {
    if (!(await this.tela.confirmar(`Excluir ${NOME_OP[o.tipo].toLowerCase()}?`, `${o.data.split('-').reverse().join('/')} · ${fmtBRL(o.valor)}`, 'Excluir'))) return;
    this.operacaoAberta.set(null);
    const refazer = this.estrategiasJaAvaliaram(o.data)
      && (await this.tela.confirmar('Refazer as estratégias sem ela?', 'Elas já tinham avaliado essa data contando com a operação. Refazer apaga as operações delas e recalcula desde o começo; as suas ficam.', 'Excluir e refazer', false, 'Só excluir'));
    await this.acao(() => this.lab.excluirOperacao(Number(this.id()), o.id, refazer), refazer ? 'Operação excluída e estratégias refeitas sem ela.' : 'Operação excluída.');
  }

  protected executar() {
    return this.acao(() => this.lab.executar(Number(this.id())), (r) => `Estratégia avaliada até ${r?.processadoAte?.split('-').reverse().join('/') ?? '—'}: ${r?.novas ?? 0} operação(ões) nova(s).`);
  }

  protected async reprocessar() {
    if (!(await this.tela.confirmar('Refazer desde o começo?', 'As operações feitas pelas estratégias são apagadas e refeitas desde a data de início. As manuais e as do clone ficam.', 'Refazer', false))) return;
    return this.refazer();
  }
  private refazer() {
    return this.acao(() => this.lab.reprocessar(Number(this.id())), (r) => `Reprocessado: ${r?.novas ?? 0} operação(ões) em ${r?.diasProcessados ?? 0} dia(s) útil(eis).`);
  }

  /** Promovido: as estratégias ativas deste cenário mandam ordens para a carteira real (tela Ordens). */
  protected async promover(promovido: boolean) {
    const ok = promovido
      ? await this.tela.confirmar('Promover para a carteira real?', 'As estratégias ativas deste cenário passam a mandar ordens para o próximo pregão, na tela Ordens. Nada é comprado sozinho: você executa na corretora.', 'Promover', false)
      : await this.tela.confirmar('Parar as ordens deste cenário?', 'As estratégias continuam rodando aqui no Laboratório, mas deixam de aparecer na fila de Ordens.', 'Parar ordens', false);
    if (!ok) return;
    await this.acao(() => this.lab.promover(Number(this.id()), promovido), promovido ? 'Cenário promovido: as ordens dele aparecem em Ordens.' : 'Este cenário não manda mais ordens para a carteira.');
    this.sinais.conferir();
  }

  protected async arquivar(arquivada: boolean) {
    await this.acao(() => this.lab.atualizarCenario(Number(this.id()), { arquivada }), arquivada ? 'Cenário arquivado: sai das listas e a estratégia deixa de rodar.' : 'Cenário reativado.');
  }

  /** Cópia exata deste cenário; abre a cópia. */
  protected async duplicar() {
    try {
      const r = await this.lab.duplicarCenario(Number(this.id()));
      await this.router.navigate(['/laboratorio', r.id]);
      this.tela.avisar(`Cenário duplicado como "${r.nome}", com ${r.estrategias} estratégia(s) e ${r.operacoes} operação(ões). Para renomear, use Editar.`, 'aviso-ok');
    } catch (e) {
      this.avisar({ tipo: 'aviso-erro', texto: msgErro(e) });
    }
  }

  protected async excluir() {
    if (!(await this.tela.confirmar(`Excluir "${this.res.value()?.carteira.nome}"?`, 'O cenário e todo o histórico dele são apagados. Não dá para desfazer.', 'Excluir'))) return;
    try {
      await this.lab.excluirCenario(Number(this.id()));
      await this.router.navigate(['/laboratorio']);
    } catch (e) {
      this.avisar({ tipo: 'aviso-erro', texto: msgErro(e) });
    }
  }

  protected async verProposta() {
    try {
      this.proposta.set(await this.lab.proposta(Number(this.id())));
    } catch (e) {
      this.avisar({ tipo: 'aviso-erro', texto: msgErro(e) });
    }
  }

  private async acao<T>(fn: () => Promise<T>, texto: string | ((r: T) => string)): Promise<boolean> {
    this.ocupado.set(true);
    try {
      const r = await fn();
      this.avisar({ tipo: 'aviso-ok', texto: typeof texto === 'string' ? texto : texto(r) });
      this.avisosCriacao.set([]);
      return true;
    } catch (e) {
      this.avisar({ tipo: 'aviso-erro', texto: msgErro(e) });
      return false;
    } finally {
      this.ocupado.set(false);
    }
  }
}
