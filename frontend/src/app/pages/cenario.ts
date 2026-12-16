import { recurso } from '../core/atualizacao';
import { Component, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { msgErro } from '../core/api.service';
import { DetalheCenario, Estrategia, LAB, LaboratorioService, OperacaoVirtual, Proposta, resumoParametros, TipoEstrategia, TipoOpVirtual } from '../core/laboratorio';
import { EstadoComponent } from '../shared/estado.component';
import { RentabilidadeComponent } from '../shared/rentabilidade.component';
import { ParametrosComponent } from '../shared/parametros.component';
import { ExplicacaoComponent } from '../shared/explicacao.component';
import { BacktestComponent } from '../shared/backtest.component';
import { fmtBRL, fmtCompacto, FORMATOS, hojeISO, sinalClasse } from '../shared/formatos';
import { CORES, GraficoComponent } from '../shared/grafico.component';
import { baixarArquivo, Coluna, copiarTexto, dataBr as dataTxt, nomeArquivo, numBr, tabelaCSV, tabelaTSV } from '../shared/exportar';
import { EvolucaoAtivosComponent, PrecosOperacoesComponent, ResultadoAtivosComponent } from '../shared/evolucao-ativos.component';

const NOME_OP: Record<TipoOpVirtual, string> = { APORTE: 'Aporte', RETIRADA: 'Retirada', COMPRA: 'Compra', VENDA: 'Venda', PROVENTO: 'Provento' };
const NOME_ORIGEM: Record<OperacaoVirtual['origem'], string> = { MANUAL: 'Manual', ESTRATEGIA: 'Estratégia', CLONE: 'Clone' };

@Component({
  selector: 'app-cenario',
  imports: [RouterLink, EstadoComponent, GraficoComponent, RentabilidadeComponent, ParametrosComponent, ExplicacaoComponent, BacktestComponent, EvolucaoAtivosComponent, ResultadoAtivosComponent, PrecosOperacoesComponent, ...FORMATOS],
  template: `
    <app-estado [carregando]="res.isLoading() && !res.value()" [erro]="res.error()" />
    @if (res.value(); as v) {
      <header class="page-header mostrar-titulo">
        <div>
          <p class="pequeno so-desktop"><a routerLink="/laboratorio">← Laboratório</a></p>
          <h1>{{ v.carteira.nome }} @if (v.carteira.arquivada) { <span class="badge">arquivado</span> }</h1>
          <p class="suave">
            {{ v.carteira.origem === 'CLONE' ? 'Clone da carteira real' : 'Carteira zerada' }} desde {{ v.carteira.dataInicio | dataBr }} ·
            caixa a {{ v.carteira.caixaPctCdi }}% do CDI · custo por operação {{ v.carteira.custoOperacaoPct }}%
            @if (temAtivas()) { · estratégias em dia até {{ v.carteira.processadoAte | dataBr }} (rodam sozinhas) }
          </p>
        </div>
        <div class="acoes acoes-rolagem">
          <a class="btn" routerLink="/comparador" [queryParams]="{ ids: 'real,' + v.carteira.id }">Comparar com a real</a>
          <button class="btn" type="button" (click)="verProposta()">Aplicar na carteira real</button>
          <button class="btn" type="button" (click)="abrirEdicao()">Editar</button>
          <button class="btn" type="button" (click)="aba.set('backtest')">Backtest</button>
          <button class="btn" type="button" (click)="arquivar(!v.carteira.arquivada)">{{ v.carteira.arquivada ? 'Desarquivar' : 'Arquivar' }}</button>
          <button class="btn btn-perigo" type="button" (click)="excluir()">Excluir</button>
        </div>
      </header>
      @if (v.carteira.origem === 'CLONE') {
        <details class="aviso aviso-info"><summary>Fotografia da carteira real em {{ v.carteira.dataInicio | dataBr }} — não muda ao reimportar extratos; posições com o preço médio real.</summary>
          <div class="pequeno" style="margin-top: 6px">É isso que permite comparar com a carteira real. Para partir da carteira atual, crie um novo clone. As posições clonadas mantêm o
            <strong>preço médio real</strong> (resultado e lucro nas vendas iguais aos da carteira real); a rentabilidade do cenário começa a contar no valor de mercado da data do clone.</div></details>
      }
      @for (a of avisosCriacao(); track $index) { <div class="aviso aviso-alerta">{{ a }}</div> }
      @if (v.avisos.length === 1) { <div class="aviso aviso-alerta">{{ v.avisos[0] }}</div> }
      @else if (v.avisos.length > 1) {
        <details class="aviso aviso-alerta">
          <summary><span class="resumo"><strong>{{ v.avisos.length }} avisos</strong> sobre cotações e dados deste cenário</span></summary>
          <ul class="lista-simples pequeno">@for (a of v.avisos; track $index) { <li>{{ a }}</li> }</ul>
        </details>
      }
      @if (edicao(); as ed) {
        <section class="card">
          <h2>Editar cenário</h2>
          <div class="form-linha">
            <div class="campo"><label for="ed-nome">Nome</label><input id="ed-nome" type="text" style="width: 240px" [value]="ed.nome" #en (input)="edicao.set({ ...ed, nome: en.value })" /></div>
            <div class="campo" style="flex: 1; min-width: 220px"><label for="ed-desc">Descrição</label><input id="ed-desc" type="text" maxlength="500" style="width: 100%" [value]="ed.descricao" #ede (input)="edicao.set({ ...ed, descricao: ede.value })" /></div>
            <div class="campo"><label for="ed-cdi">Caixa rende (% do CDI)</label><input id="ed-cdi" type="number" min="0" step="1" style="width: 110px" [value]="ed.caixaPctCdi" #ec (input)="edicao.set({ ...ed, caixaPctCdi: +ec.value })" /></div>
            <div class="campo"><label for="ed-custo">Custo por operação (%)</label><input id="ed-custo" type="number" min="0" step="0.01" style="width: 110px" [value]="ed.custoOperacaoPct" #eu (input)="edicao.set({ ...ed, custoOperacaoPct: +eu.value })" /></div>
          </div>
          @if (temAtivas()) {
            <label class="check pequeno" style="margin-top: 8px"><input type="checkbox" [checked]="ed.reprocessar" (change)="edicao.set({ ...ed, reprocessar: !ed.reprocessar })" /> Refazer as operações das estratégias desde o início com essas configurações</label>
          }
          <details class="nota pequeno suave"><summary>Como ler</summary>O % do CDI vale para todo o histórico do caixa; o custo por operação vale para as próximas operações (ou para todas, refazendo).
            A data de início ({{ v.carteira.dataInicio | dataBr }}) não muda — o histórico do cenário está ancorado nela; para testar outra data use o <a href="" (click)="$event.preventDefault(); abrirAba('backtest')">backtest</a>.
            Os parâmetros de cada estratégia são editados na tabela "Estratégias do cenário".</details>
          <div class="acoes"><button class="btn btn-primario" type="button" (click)="salvarEdicao()" [disabled]="ocupado()">Salvar</button><button class="btn" type="button" (click)="edicao.set(null)">Cancelar</button></div>
        </section>
      }
      @if (msg(); as m) { <div class="aviso" [class]="m.tipo">{{ m.texto }}</div> }

      @if (aba() !== 'backtest') {
      <section class="grid kpis">
        <div class="card kpi"><div class="rotulo">Patrimônio</div><div class="valor">{{ v.resumo.patrimonio | brl }}</div>
          <div class="sub">aportes {{ v.resumo.aportes | brl }}@if (v.resumo.retiradas) { · retiradas {{ v.resumo.retiradas | brl }} }</div></div>
        <div class="card kpi"><div class="rotulo">Rentabilidade</div><div class="valor" [class]="cls(v.metricas?.rentabilidade)">{{ v.metricas?.rentabilidade | pct: true }}</div>
          <div class="sub">{{ v.metricas?.resultado | brl: true }} · {{ v.metricas?.percentualCdi | pct }} do CDI</div></div>
        <div class="card kpi"><div class="rotulo">Maior queda (drawdown)</div><div class="valor neg">{{ v.metricas?.drawdownMaximo | pct }}</div>
          <div class="sub">volatilidade {{ v.metricas?.volatilidadeAnual | pct }} ao ano</div></div>
        <div class="card kpi"><div class="rotulo">Caixa</div><div class="valor">{{ v.resumo.caixa | brl }}</div>
          <div class="sub">{{ v.resumo.pesoCaixa | pct }} do patrimônio · rendeu {{ v.resumo.rendimentoCaixa | brl }}</div></div>
        <div class="card kpi"><div class="rotulo">Lucro realizado</div><div class="valor" [class]="cls(v.resumo.lucroRealizado)">{{ v.resumo.lucroRealizado | brl: true }}</div>
          <div class="sub">custos {{ v.resumo.taxas | brl }}@if (v.resumo.proventos) { · proventos {{ v.resumo.proventos | brl }} }</div></div>
      </section>
      }

      @if (proposta(); as p) {
        <section class="card">
          <div class="page-header" style="margin-bottom: 8px"><h2 style="margin: 0">Levar a carteira real para a alocação deste cenário</h2><button class="btn btn-mini" (click)="proposta.set(null)">Fechar</button></div>
          <details class="nota pequeno suave"><summary>Como ler</summary>Carteira real hoje: {{ p.totalReal | brl }}. Diferença por ativo para ficar com os mesmos pesos do cenário. Execute no banco/corretora e depois importe a planilha da B3. Renda fixa real e caixa do cenário formam o mesmo grupo.</details>
          <div class="tabela-wrap"><table>
            <thead><tr><th>Ativo</th><th class="num">Peso real</th><th class="num">Peso no cenário</th><th class="num">Valor atual</th><th class="num">Valor alvo</th><th class="num">Diferença</th><th>Ação</th><th class="num">≈ Cotas</th></tr></thead>
            <tbody>
              @for (i of p.itens; track i.ativo) {
                <tr>
                  <td><strong>{{ i.ativo }}</strong></td><td class="num">{{ i.pesoReal | pct }}</td><td class="num">{{ i.pesoCenario | pct }}</td>
                  <td class="num">{{ i.valorAtual | brl }}</td><td class="num">{{ i.valorAlvo | brl }}</td>
                  <td class="num" [class]="cls(i.diferenca)">{{ i.diferenca | brl: true }}</td>
                  <td><span class="badge" [class.badge-ok]="i.acao === 'COMPRAR' || i.acao === 'APLICAR'" [class.badge-neg]="i.acao === 'VENDER' || i.acao === 'RESGATAR'">{{ i.acao.toLowerCase() }}</span></td>
                  <td class="num">{{ i.acao === 'MANTER' ? '' : (i.quantidadeAproximada | qtd) }}</td>
                </tr>
              }
            </tbody>
          </table></div>
        </section>
      }

      <nav class="abas" aria-label="Seções do cenário">
        @for (a of abas; track a.id) {
          <button class="aba" type="button" [class.ativa]="aba() === a.id" (click)="abrirAba(a.id); $any($event.currentTarget).scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' })">{{ a.rotulo }}@if (a.id === 'operacoes') { <span class="contador">{{ v.operacoes.length }}</span> }@if (a.id === 'estrategias') { <span class="contador">{{ ativasCount() }}</span> }</button>
        }
      </nav>

      @switch (aba()) {
        @case ('resumo') {
          <section class="grid principal">
            <div class="card">
              <h2>Evolução</h2>
              @if (grafico(); as cfg) { <app-grafico [config]="cfg" [altura]="260" /> } @else { <p class="vazio">Ainda sem dias suficientes.</p> }
              <p class="pequeno suave" style="margin-top: 8px">Cota em base 100, só de preço: aportes, retiradas e proventos não contam como ganho (o rendimento do caixa conta). Valores brutos de IR.</p>
            </div>
            <div class="card">
              <h2>Resultado por ativo</h2>
              <app-resultado-ativos [dados]="v.evolucaoAtivos" />
            </div>
          </section>
          <section class="card">
            <h2>Posições</h2>
            @if (v.posicoes.length) {
              <div class="tabela-wrap"><table>
                <thead><tr><th>Ativo</th><th class="num">Quantidade</th><th class="num">Preço médio</th><th class="num">Cotação</th><th class="num">Valor</th><th class="num">Resultado</th><th class="num">Peso</th></tr></thead>
                <tbody>
                  @for (p of v.posicoes; track p.ticker) {
                    <tr>
                      <td><strong>{{ p.ticker }}</strong>@if (p.nome) { <div class="pequeno suave nome">{{ p.nome }}</div> }</td>
                      <td class="num">{{ p.quantidade | qtd }}</td><td class="num">{{ p.precoMedio | brl }}</td>
                      <td class="num">{{ p.cotacao | brl }}@if (p.dataCotacao) { <div class="pequeno suave">{{ p.dataCotacao | dataBr }}</div> }</td>
                      <td class="num">{{ p.valor | brl }}</td>
                      <td class="num" [class]="cls(p.resultado)">{{ p.resultado | brl: true }}<div class="pequeno">{{ p.rentabilidade | pct: true }}</div></td>
                      <td class="num">{{ p.peso | pct }}</td>
                    </tr>
                  }
                  <tr><td><strong>Caixa</strong><div class="pequeno suave">{{ v.carteira.caixaPctCdi }}% do CDI</div></td><td colspan="3"></td><td class="num">{{ v.resumo.caixa | brl }}</td><td></td><td class="num">{{ v.resumo.pesoCaixa | pct }}</td></tr>
                </tbody>
              </table></div>
            } @else { <p class="vazio">Só caixa por enquanto ({{ v.resumo.caixa | brl }}).</p> }
          </section>
        }
        @case ('ativos') {
          <section class="card">
            <h2>Preço e operações</h2>
            <app-precos-operacoes [dados]="v.evolucaoAtivos" [operacoes]="v.operacoes" />
          </section>
          <section class="card">
            <h2>Evolução por ativo</h2>
            <app-evolucao-ativos [dados]="v.evolucaoAtivos" [altura]="340" />
          </section>
          <section class="card">
            <h2>Resultado final por ativo</h2>
            <app-resultado-ativos [dados]="v.evolucaoAtivos" />
          </section>
        }
        @case ('operacoes') {
          <section class="grid duas">
            <div class="card">
              <h2>Operar no cenário</h2>
              <div class="chips" style="margin-bottom: 10px">
                @for (t of tiposOp; track t) { <button class="chip" type="button" [class.ativo]="op().tipo === t" (click)="setOp('tipo', t)">{{ nomeOp[t] }}</button> }
              </div>
              <div class="form-linha">
                @if (ehNegocio()) {
                  <div class="campo"><label for="o-t">Ativo</label><input id="o-t" type="text" list="o-ativos" style="width: 110px; text-transform: uppercase" [value]="op().ticker" #t (input)="setOp('ticker', t.value)" />
                    <datalist id="o-ativos">@for (p of v.posicoes; track p.ticker) { <option [value]="p.ticker"></option> }</datalist></div>
                  <div class="campo"><label for="o-q">Quantidade</label><input id="o-q" type="number" min="0" step="1" style="width: 100px" [value]="op().quantidade" #q (input)="setOp('quantidade', q.value)" /></div>
                  <div class="campo"><label for="o-p">Preço <span class="suave">(vazio = cotação)</span></label><input id="o-p" type="number" min="0" step="0.01" style="width: 110px" [value]="op().preco" #pr (input)="setOp('preco', pr.value)" /></div>
                } @else {
                  @if (op().tipo === 'PROVENTO') { <div class="campo"><label for="o-tp">Ativo (opcional)</label><input id="o-tp" type="text" style="width: 110px; text-transform: uppercase" [value]="op().ticker" #tp (input)="setOp('ticker', tp.value)" /></div> }
                  <div class="campo"><label for="o-v">Valor (R$)</label><input id="o-v" type="number" min="0" step="0.01" style="width: 130px" [value]="op().valor" #vv (input)="setOp('valor', vv.value)" /></div>
                }
                <div class="campo"><label for="o-d">Data</label><input id="o-d" type="date" [min]="v.carteira.dataInicio" [max]="hoje" [value]="op().data" #d (input)="setOp('data', d.value)" /></div>
              </div>
              @if (ehNegocio() && op().tipo === 'VENDA' && qtdEmCarteira() !== null) { <p class="pequeno suave" style="margin-top: 6px">Em carteira: {{ qtdEmCarteira() | qtd }}</p> }
              @if (erroOp(); as e) { <div class="aviso aviso-erro" style="margin-top: 8px">{{ e }}</div> }
              <button class="btn btn-primario" style="margin-top: 10px" type="button" (click)="operar()" [disabled]="ocupado()">Registrar {{ nomeOp[op().tipo].toLowerCase() }}</button>
              <p class="pequeno suave" style="margin-top: 8px">Nada aqui movimenta dinheiro real. O caixa e a posição são conferidos em todas as datas: uma operação que deixaria qualquer dia negativo é recusada.</p>
            </div>

          </section>
          <section class="card">
            <div class="page-header" style="margin-bottom: 8px; align-items: center">
              <h2 style="margin: 0">Livro de operações ({{ operacoesFiltradas().length }})</h2>
              <div class="acoes" style="margin: 0">
                <button class="btn btn-mini" type="button" (click)="copiarLivro()" [disabled]="!operacoesFiltradas().length">Copiar tabela</button>
                <button class="btn btn-mini" type="button" (click)="baixarLivro()" [disabled]="!operacoesFiltradas().length">Baixar CSV</button>
                @if (copiado(); as c) { <span class="pequeno pos">{{ c }}</span> }
              </div>
            </div>
            <div class="chips" style="margin-bottom: 10px">
              <button class="chip" type="button" [class.ativo]="filtroLivro() === 'todas'" (click)="filtroLivro.set('todas')">Todas</button>
              <button class="chip" type="button" [class.ativo]="filtroLivro() === 'MANUAL'" (click)="filtroLivro.set('MANUAL')">Manuais</button>
              @if (v.carteira.origem === 'CLONE') { <button class="chip" type="button" [class.ativo]="filtroLivro() === 'CLONE'" (click)="filtroLivro.set('CLONE')">Clone</button> }
              @for (e of v.estrategias; track e.id) {
                <button class="chip" type="button" [class.ativo]="filtroLivro() === 'e' + e.id" (click)="filtroLivro.set('e' + e.id)">{{ e.nome }}</button>
              }
            </div>
            <div class="tabela-wrap rolagem"><table>
              <thead><tr><th>Data</th><th>Operação</th><th>Ativo</th><th class="num">Quantidade</th><th class="num">Preço</th><th class="num">Valor</th><th class="num">Custos</th><th class="num">Lucro</th><th>Feita por</th><th></th></tr></thead>
              <tbody>
                @for (o of operacoesFiltradas(); track o.id) {
                  <tr>
                    <td>{{ o.data | dataBr }}</td><td>{{ nomeOp[o.tipo] }}</td><td>{{ o.ticker ?? '' }}</td>
                    <td class="num">{{ o.quantidade ? (o.quantidade | qtd) : '' }}</td><td class="num">{{ o.preco ? (o.preco | brl) : '' }}</td>
                    <td class="num">{{ o.valor | brl }}</td><td class="num">{{ o.taxas ? (o.taxas | brl) : '' }}</td>
                    <td class="num" [class]="cls(o.lucro)">{{ o.lucro === null ? '' : (o.lucro | brl: true) }}</td>
                    <td>@if (o.estrategia) { <span class="badge t-ETF">{{ o.estrategia }}</span> } @else { <span class="badge">{{ nomeOrigem[o.origem] }}</span> }
                      @if (o.motivo) { <div class="pequeno suave">{{ o.motivo }}</div> }</td>
                    <td class="num">@if (o.origem === 'MANUAL') { <button class="btn btn-mini btn-perigo" type="button" (click)="excluirOp(o)">Excluir</button> }</td>
                  </tr>
                } @empty { <tr><td colspan="10" class="suave">Nenhuma operação neste filtro.</td></tr> }
              </tbody>
            </table></div>
          </section>
        }
        @case ('estrategias') {
          <section class="card" id="estrategias-do-cenario">
            <div class="page-header" style="margin-bottom: 8px">
              <h2 style="margin: 0">Estratégias do cenário</h2>
              <button class="btn btn-primario" type="button" (click)="painelAdicionar() ? painelAdicionar.set(false) : abrirAdicionar()">{{ painelAdicionar() ? 'Fechar' : '+ Adicionar estratégia' }}</button>
            </div>

            @if (painelAdicionar()) {
              <div class="card" style="background: var(--bg); box-shadow: none">
                <div class="chips" style="margin-bottom: 10px">
                  <button class="chip" type="button" [class.ativo]="modoAdicionar() === 'existente'" (click)="modoAdicionar.set('existente')">Usar uma existente ({{ disponiveis().length }})</button>
                  <button class="chip" type="button" [class.ativo]="modoAdicionar() === 'nova'" (click)="modoAdicionar.set('nova')">Criar uma nova</button>
                </div>

                @if (modoAdicionar() === 'existente') {
                  @if (disponiveis().length) {
                    <div class="campo"><label>Estratégia</label>
                      <div class="chips">
                        @for (d of disponiveis(); track d.versaoId) {
                          <button class="chip" type="button" [class.ativo]="novaEstr().versao === '' + d.versaoId" (click)="novaEstr.set({ ...novaEstr(), versao: '' + d.versaoId })">{{ d.nome }}</button>
                        }
                      </div>
                      @if (escolhida(); as e) { <p class="pequeno suave" style="margin: 6px 0 0">{{ e.resumo }}</p> }
                    </div>
                  } @else {
                    <p class="pequeno">Todas as estratégias cadastradas já estão neste cenário. <button class="btn-link" type="button" (click)="modoAdicionar.set('nova')">Criar uma nova</button>.</p>
                  }
                } @else {
                  <div class="form-linha" style="margin-bottom: 10px">
                    <div class="campo"><label for="ne-nome">Nome</label><input id="ne-nome" type="text" style="width: 220px" placeholder="ex.: Escalonada IVVB11" [value]="criar().nome" #nn (input)="criar.set({ ...criar(), nome: nn.value })" /></div>
                    <div class="campo"><label for="ne-tipo">Tipo</label>
                      <select id="ne-tipo" #nt (change)="escolherTipo(nt.value)">
                        @for (t of tipos.value() ?? []; track t.tipo) { <option [value]="t.tipo" [selected]="criar().tipo === t.tipo">{{ t.nome }}</option> }
                      </select>
                    </div>
                  </div>
                  @if (tipoCriar(); as t) {
                    <p class="pequeno suave">{{ t.descricao }}</p>
                    <app-parametros [campos]="t.campos" [(valor)]="paramsCriar" />
                    <app-explicacao [tipo]="t.tipo" [parametros]="paramsCriar()" />
                  }
                }

                <div class="form-linha" style="margin-top: 12px">
                  <div class="campo"><label for="ae-desde">Vale a partir de</label>
                    <select id="ae-desde" #ad (change)="novaEstr.set({ ...novaEstr(), desde: ad.value })">
                      <option value="inicio" [selected]="novaEstr().desde === 'inicio'">Início do cenário (refaz desde o começo)</option>
                      <option value="hoje" [selected]="novaEstr().desde === 'hoje'">Hoje (daqui para frente)</option>
                      <option value="data" [selected]="novaEstr().desde === 'data'">Uma data…</option>
                    </select>
                  </div>
                  @if (novaEstr().desde === 'data') {
                    <div class="campo"><label for="ae-data">Data</label><input id="ae-data" type="date" [min]="v.carteira.dataInicio" [max]="hoje" [value]="novaEstr().data" #adt (change)="novaEstr.set({ ...novaEstr(), data: adt.value })" /></div>
                  }
                  @if (modoAdicionar() === 'existente') {
                    <button class="btn btn-primario" type="button" (click)="adicionarEstrategia()" [disabled]="ocupado() || !novaEstr().versao">Adicionar ao cenário</button>
                  } @else {
                    <button class="btn btn-primario" type="button" (click)="criarEAdicionar()" [disabled]="ocupado()">Criar e adicionar ao cenário</button>
                  }
                </div>
                @if (erroEstr(); as e) { <div class="aviso aviso-erro" style="margin-top: 10px">{{ e }}</div> }
                <p class="pequeno suave" style="margin-top: 8px">"Início do cenário" ou uma data já avaliada refaz o cenário desde o começo com todas as estratégias ativas. Para só testar, use a aba Backtest.</p>
              </div>
            }

            @if (v.estrategias.length) {
              <ul class="lista-estrategias">
                @for (e of v.estrategias; track e.id) {
                  <li [class.inativa]="!e.ativa">
                    <div class="linha-dupla">
                      <div><strong>{{ e.nome }}</strong> @if (!e.ativa) { <span class="badge">desativada</span> }
                        <div class="pequeno suave">{{ e.nomeTipo }} · desde {{ e.desde | dataBr }}</div></div>
                      @if (e.ativa) {
                        <button class="btn btn-mini" type="button" (click)="editandoEstr()?.ceId === e.id ? editandoEstr.set(null) : editarParametros(e.id, e.tipo, e.parametros)">{{ editandoEstr()?.ceId === e.id ? 'Fechar' : 'Editar' }}</button>
                      }
                    </div>
                    @if (editandoEstr()?.ceId === e.id) {
                      <div class="painel-edicao">
                        @if (tipoDe(e.tipo); as t) { <app-parametros [campos]="t.campos" [(valor)]="paramsEdicao" /><app-explicacao [tipo]="t.tipo" [parametros]="paramsEdicao()" [compacto]="true" /> }
                        <div class="form-linha" style="margin-top: 12px">
                          <div class="campo"><label for="ep-desde">Aplicar</label>
                            <select id="ep-desde" #epd (change)="editandoEstr.set({ ...editandoEstr()!, desde: epd.value })">
                              <option value="inicio">Desde o começo (refaz os cenários que usam a estratégia)</option>
                              <option value="hoje">Daqui para frente (o que já foi feito fica)</option>
                            </select>
                          </div>
                          <button class="btn btn-primario" type="button" (click)="salvarParametros()" [disabled]="ocupado()">{{ ocupado() ? 'Salvando…' : 'Salvar' }}</button>
                        </div>
                        <p class="pequeno suave" style="margin-top: 8px">Salvar muda a estratégia em todos os cenários que a usam. Para testar antes, sem mudar nada, use a aba
                          <a href="" (click)="$event.preventDefault(); abrirAba('backtest')">Backtest</a>.</p>
                      </div>
                    } @else {
                      <p class="pequeno suave" style="margin: 6px 0 0">{{ resumo(e.tipo, e.parametros) }}</p>
                      <div class="metricas-mini pequeno">
                        <span><em>Lucro realizado</em> <span [class]="cls(e.lucroRealizado)">{{ e.lucroRealizado | brl: true }}</span></span>
                        <span><em>Compras</em> {{ e.compras }}</span><span><em>Vendas</em> {{ e.vendas }}</span>
                        @if (e.ultimaOperacao) { <span><em>Última</em> {{ e.ultimaOperacao | dataBr }}</span> }
                      </div>
                      @for (o of e.pendentes; track $index) {
                        <div class="pequeno aprox" style="margin: 6px 0 0">Próximo pregão: @if (o.tipo === 'APORTE') { aportar {{ o.valor | brl }} } @else { {{ o.tipo === 'COMPRA' ? 'comprar' : 'vender' }} {{ o.quantidade | qtd }} {{ o.ticker }} } — {{ o.motivo }}</div>
                      }
                      <div class="acoes" style="margin-top: 10px">
                        <button class="btn btn-mini" type="button" (click)="verOperacoes(e.id)">Ver operações</button>
                        @if (e.ativa) { <button class="btn btn-mini btn-perigo" type="button" (click)="desativar(e.id, e.nome)">Desativar</button> }
                      </div>
                    }
                  </li>
                }
              </ul>
              <p class="pequeno suave" style="margin-top: 8px">Lucro realizado = vendas feitas pela estratégia contra o preço médio do momento. Desativar para a estratégia daqui para frente; o que ela já fez continua no livro.</p>
            } @else if (!painelAdicionar()) {
              <p class="vazio">Nenhuma estratégia: este cenário é operado à mão. Clique em "+ Adicionar estratégia" para automatizar.</p>
            }
          </section>
          <details class="card recolhivel">
            <summary><h2>Execução automática</h2></summary>
            <p class="pequeno">Avaliadas até <strong>{{ v.carteira.processadoAte ? (v.carteira.processadoAte | dataBr) : 'ainda não avaliadas' }}</strong>. Depois de cada pregão fechado (a partir das 19h), as estratégias ativas
              rodam sozinhas e registram as operações no livro. Elas dividem o mesmo caixa e as mesmas posições.</p>
            <div class="acoes" style="margin-top: 8px">
              <button class="btn" type="button" (click)="executar()" [disabled]="ocupado() || !temAtivas()">Executar agora</button>
              <button class="btn" type="button" (click)="reprocessar()" [disabled]="ocupado() || !temAtivas()">Refazer desde o começo</button>
            </div>
            <p class="pequeno suave" style="margin-top: 8px">"Refazer" apaga as operações das estratégias e roda de novo com as ativas; operações manuais e do clone ficam.</p>
          </details>
        }
        @case ('rentabilidade') {
          <app-rentabilidade [serie]="v.carteira.id" />
        }
      }
      <!-- Fica montado depois da primeira visita: trocar de aba não perde o que está sendo testado -->
      @if (backtestAberto()) {
        <div [hidden]="aba() !== 'backtest'"><app-backtest [cenarioId]="v.carteira.id" [doCenario]="ativas()" /></div>
      }
    }
  `,
})
export class CenarioPage {
  readonly id = input.required<string>();
  private readonly lab = inject(LaboratorioService);
  private readonly router = inject(Router);
  protected readonly res = recurso<DetalheCenario>(() => `${LAB}/carteiras/${this.id()}`);
  protected readonly cls = sinalClasse;
  protected readonly hoje = hojeISO();
  protected readonly nomeOp = NOME_OP;
  protected readonly nomeOrigem = NOME_ORIGEM;
  protected readonly tiposOp: TipoOpVirtual[] = ['COMPRA', 'VENDA', 'APORTE', 'RETIRADA', 'PROVENTO'];
  protected readonly ocupado = signal(false);
  protected readonly abas = [
    { id: 'resumo', rotulo: 'Resumo' }, { id: 'ativos', rotulo: 'Por ativo' }, { id: 'operacoes', rotulo: 'Operações' },
    { id: 'estrategias', rotulo: 'Estratégias' }, { id: 'rentabilidade', rotulo: 'Rentabilidade' }, { id: 'backtest', rotulo: 'Backtest' },
  ] as const;
  protected readonly aba = signal<'resumo' | 'ativos' | 'operacoes' | 'estrategias' | 'rentabilidade' | 'backtest'>('resumo');
  protected readonly backtestAberto = signal(false);
  protected abrirAba(id: 'resumo' | 'ativos' | 'operacoes' | 'estrategias' | 'rentabilidade' | 'backtest') {
    if (id === 'backtest') this.backtestAberto.set(true);
    this.aba.set(id);
  }
  protected verOperacoes(ceId: number) {
    this.filtroLivro.set('e' + ceId);
    this.abrirAba('operacoes');
  }
  protected readonly msg = signal<{ tipo: string; texto: string } | null>(null);
  protected readonly erroOp = signal<string | null>(null);
  protected readonly proposta = signal<Proposta | null>(null);
  protected readonly avisosCriacao = signal<string[]>(
    ((this.router.getCurrentNavigation()?.extras.state ?? history.state)?.avisos as string[] | undefined) ?? [],
  );

  protected readonly todasEstrategias = recurso<Estrategia[]>(() => `${LAB}/estrategias`);
  protected readonly novaEstr = signal({ versao: '', desde: 'inicio', data: hojeISO() });
  protected readonly filtroLivro = signal<string>('todas');
  protected readonly copiado = signal<string | null>(null);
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
    this.copiado.set(ok ? 'Copiado ✓ — cole no Excel/Sheets' : 'Não consegui copiar');
    setTimeout(() => this.copiado.set(null), 2500);
  }
  protected baixarLivro() {
    const nome = this.res.value()?.carteira.nome ?? 'cenario';
    baixarArquivo(`${nomeArquivo(`operacoes ${nome}`)}.csv`, tabelaCSV(this.livroOrdenado(), this.colunasLivro));
  }
  protected readonly temAtivas = computed(() => (this.res.value()?.estrategias ?? []).some((e) => e.ativa));
  protected readonly operacoesFiltradas = computed(() => {
    const ops = this.res.value()?.operacoes ?? [];
    const f = this.filtroLivro();
    if (f === 'todas') return ops;
    if (f === 'MANUAL' || f === 'CLONE') return ops.filter((o) => o.origem === f);
    return ops.filter((o) => 'e' + o.estrategiaId === f);
  });

  protected readonly tipos = recurso<TipoEstrategia[]>(() => `${LAB}/estrategias/tipos`);
  protected readonly painelAdicionar = signal(false);
  protected readonly modoAdicionar = signal<'existente' | 'nova'>('existente');
  protected readonly erroEstr = signal<string | null>(null);
  protected readonly criar = signal({ nome: '', tipo: 'VENDA_ESCALONADA' });
  protected readonly paramsCriar = signal<Record<string, unknown>>({});
  protected readonly tipoCriar = computed(() => this.tipos.value()?.find((t) => t.tipo === this.criar().tipo));
  protected readonly ativasCount = computed(() => (this.res.value()?.estrategias ?? []).filter((e) => e.ativa).length);

  /** Versões atuais das estratégias cadastradas que ainda não estão ativas neste cenário. */
  protected readonly disponiveis = computed(() => {
    const ativasNoCenario = new Set((this.res.value()?.estrategias ?? []).filter((e) => e.ativa).map((e) => e.versaoId));
    return (this.todasEstrategias.value() ?? [])
      .filter((s) => s.atual && !ativasNoCenario.has(s.atual.id))
      .map((s) => ({ versaoId: s.atual!.id, versao: s.atual!.versao, nome: s.nome, tipo: s.tipo, parametros: s.atual!.parametros }));
  });
  protected readonly escolhida = computed(() => {
    const d = this.disponiveis().find((x) => '' + x.versaoId === this.novaEstr().versao);
    return d ? { resumo: resumoParametros(this.tipos.value()?.find((t) => t.tipo === d.tipo), d.parametros) } : null;
  });

  protected readonly edicao = signal<{ nome: string; descricao: string; caixaPctCdi: number; custoOperacaoPct: number; reprocessar: boolean } | null>(null);
  protected readonly editandoEstr = signal<{ ceId: number; desde: string } | null>(null);
  protected readonly paramsEdicao = signal<Record<string, unknown>>({});
  protected readonly ativas = computed(() => (this.res.value()?.estrategias ?? []).filter((e) => e.ativa));
  protected resumo(tipo: string, parametros: Record<string, unknown>) {
    return resumoParametros(this.tipoDe(tipo), parametros);
  }
  protected tipoDe(tipo: string) {
    return this.tipos.value()?.find((t) => t.tipo === tipo);
  }

  protected abrirEdicao() {
    const c = this.res.value()?.carteira;
    if (!c) return;
    this.edicao.set({ nome: c.nome, descricao: c.descricao ?? '', caixaPctCdi: c.caixaPctCdi, custoOperacaoPct: c.custoOperacaoPct, reprocessar: false });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  protected async salvarEdicao() {
    const ed = this.edicao();
    if (!ed) return;
    if (!ed.nome.trim()) return this.msg.set({ tipo: 'aviso-erro', texto: 'O nome não pode ficar vazio.' });
    await this.acao(
      () => this.lab.atualizarCenario(Number(this.id()), {
        nome: ed.nome.trim(), descricao: ed.descricao.trim() || null, caixaPctCdi: ed.caixaPctCdi, custoOperacaoPct: ed.custoOperacaoPct, reprocessar: ed.reprocessar,
      }),
      ed.reprocessar ? 'Cenário salvo e refeito com as novas configurações.' : 'Cenário salvo.',
    );
    this.edicao.set(null);
  }

  protected editarParametros(ceId: number, tipo: string, parametros: Record<string, unknown>) {
    this.editandoEstr.set({ ceId, desde: 'inicio' });
    this.paramsEdicao.set(structuredClone(parametros ?? this.tipoDe(tipo)?.padrao ?? {}));
  }

  protected async salvarParametros() {
    const ed = this.editandoEstr();
    if (!ed) return;
    await this.acao(
      () => this.lab.trocarParametros(Number(this.id()), ed.ceId, this.paramsEdicao(), ed.desde === 'hoje' ? 'hoje' : 'inicio'),
      (r) =>
        `Parâmetros salvos.${r?.reprocessado ? ` Cenário refeito desde o começo${r.outrosCenarios ? ` (e mais ${r.outrosCenarios} cenário(s) que usam a estratégia)` : ''}.` : ' Valem daqui para frente.'}`,
    );
    this.editandoEstr.set(null);
  }

  protected abrirAdicionar() {
    this.aba.set('estrategias');
    this.painelAdicionar.set(true);
    this.erroEstr.set(null);
    this.modoAdicionar.set(this.disponiveis().length ? 'existente' : 'nova');
    if (!Object.keys(this.paramsCriar()).length) this.escolherTipo(this.criar().tipo);
    setTimeout(() => document.getElementById('estrategias-do-cenario')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  protected escolherTipo(tipo: string) {
    this.criar.set({ ...this.criar(), tipo });
    const t = this.tipos.value()?.find((x) => x.tipo === tipo);
    if (t) this.paramsCriar.set(structuredClone(t.padrao));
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
      const r = await this.lab.adicionarEstrategia(Number(this.id()), nova.versaoId, this.desdeEscolhido());
      this.msg.set({ tipo: 'aviso-ok', texto: `"${c.nome.trim()}" criada e adicionada ao cenário.${r.reprocessado ? ' O cenário foi refeito desde o início.' : ''} ${r.execucao?.novas ?? 0} operação(ões) nova(s).` });
      this.painelAdicionar.set(false);
      this.criar.set({ nome: '', tipo: c.tipo });
      this.novaEstr.set({ versao: '', desde: 'inicio', data: hojeISO() });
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
    await this.acao(
      () => this.lab.adicionarEstrategia(Number(this.id()), Number(f.versao), this.desdeEscolhido()),
      (r) => `Estratégia adicionada.${r?.reprocessado ? ' O cenário foi refeito desde o início com todas as estratégias ativas.' : ''} ${r?.execucao?.novas ?? 0} operação(ões) nova(s).${r?.avisos?.length ? ' ' + r.avisos.join(' ') : ''}`,
    );
    this.novaEstr.set({ versao: '', desde: 'inicio', data: hojeISO() });
    this.painelAdicionar.set(false);
  }

  protected async desativar(ceId: number, nome: string) {
    if (!confirm(`Desativar "${nome}" neste cenário?\n\nEla para de operar a partir de agora e as ordens pendentes dela são canceladas. O que ela já fez continua no livro.`)) return;
    await this.acao(() => this.lab.desativarEstrategia(Number(this.id()), ceId), `${nome} desativada.`);
  }

  protected readonly op = signal({ tipo: 'COMPRA' as TipoOpVirtual, ticker: '', quantidade: '', preco: '', valor: '', data: hojeISO() });
  protected readonly ehNegocio = computed(() => this.op().tipo === 'COMPRA' || this.op().tipo === 'VENDA');
  protected readonly qtdEmCarteira = computed(() => {
    const t = this.op().ticker.trim().toUpperCase();
    return t ? (this.res.value()?.posicoes.find((p) => p.ticker === t)?.quantidade ?? 0) : null;
  });
  protected setOp(k: string, v: string) {
    this.op.update((x) => ({ ...x, [k]: v }));
  }

  protected readonly grafico = computed(() => {
    const s = this.res.value()?.serie ?? [];
    if (s.length < 2) return null;
    return {
      type: 'line' as const,
      data: {
        labels: s.map((p) => p.data.split('-').reverse().join('/')),
        datasets: [
          { label: 'Cota (base 100)', data: s.map((p) => p.cota), borderColor: CORES[0], backgroundColor: CORES[0], borderWidth: 2, pointRadius: 0, tension: 0.1, yAxisID: 'y' },
          { label: 'Patrimônio', data: s.map((p) => p.valor), borderColor: CORES[6], backgroundColor: CORES[6], borderWidth: 1, borderDash: [4, 3], pointRadius: 0, tension: 0.1, yAxisID: 'y2' },
        ],
      },
      options: {
        interaction: { mode: 'index' as const, intersect: false },
        plugins: { tooltip: { callbacks: { label: (c: { dataset: { label?: string; yAxisID?: string }; parsed: { y: number } }) => ` ${c.dataset.label}: ${c.dataset.yAxisID === 'y2' ? fmtBRL(c.parsed.y) : c.parsed.y.toFixed(2)}` } } },
        scales: {
          x: { ticks: { maxTicksLimit: 8 } },
          y: { position: 'left' as const },
          y2: { position: 'right' as const, grid: { drawOnChartArea: false }, ticks: { callback: (x: string | number) => fmtCompacto(Number(x)) } },
        },
      },
    };
  });

  protected async operar() {
    const f = this.op();
    this.erroOp.set(null);
    this.ocupado.set(true);
    try {
      const n = (s: string) => (s.trim() === '' ? undefined : Number(s.replace(',', '.')));
      const r = await this.lab.operar(Number(this.id()), {
        tipo: f.tipo, data: f.data || undefined, ticker: f.ticker.trim() || null,
        quantidade: this.ehNegocio() ? n(f.quantidade) : undefined, preco: this.ehNegocio() ? n(f.preco) : undefined,
        valor: this.ehNegocio() ? undefined : n(f.valor),
      });
      this.msg.set({ tipo: 'aviso-ok', texto: `${NOME_OP[r.tipo]} registrada: ${r.ticker ? r.ticker + ' ' : ''}${r.quantidade ? r.quantidade + ' × ' + fmtBRL(r.preco) + ' = ' : ''}${fmtBRL(r.valor)}.` });
      this.op.update((x) => ({ ...x, quantidade: '', preco: '', valor: '' }));
      this.res.reload();
    } catch (e) {
      this.erroOp.set(msgErro(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async excluirOp(o: OperacaoVirtual) {
    if (!confirm(`Excluir ${NOME_OP[o.tipo].toLowerCase()} de ${o.data.split('-').reverse().join('/')} (${fmtBRL(o.valor)})?`)) return;
    await this.acao(() => this.lab.excluirOperacao(Number(this.id()), o.id), 'Operação excluída.');
  }

  protected executar() {
    return this.acao(() => this.lab.executar(Number(this.id())), (r) => `Estratégia avaliada até ${r?.processadoAte?.split('-').reverse().join('/') ?? '—'}: ${r?.novas ?? 0} operação(ões) nova(s).`);
  }

  protected reprocessar() {
    if (!confirm('Apagar as operações feitas pela estratégia e rodar de novo desde a data de início?')) return;
    return this.acao(() => this.lab.reprocessar(Number(this.id())), (r) => `Reprocessado: ${r?.novas ?? 0} operação(ões) em ${r?.diasProcessados ?? 0} dia(s) útil(eis).`);
  }

  protected async arquivar(arquivada: boolean) {
    await this.acao(() => this.lab.atualizarCenario(Number(this.id()), { arquivada }), arquivada ? 'Cenário arquivado: sai das listas e a estratégia deixa de rodar.' : 'Cenário reativado.');
  }

  protected async excluir() {
    if (!confirm(`Excluir o cenário "${this.res.value()?.carteira.nome}" e todo o seu histórico?`)) return;
    try {
      await this.lab.excluirCenario(Number(this.id()));
      await this.router.navigate(['/laboratorio']);
    } catch (e) {
      this.msg.set({ tipo: 'aviso-erro', texto: msgErro(e) });
    }
  }

  protected async verProposta() {
    try {
      this.proposta.set(await this.lab.proposta(Number(this.id())));
    } catch (e) {
      this.msg.set({ tipo: 'aviso-erro', texto: msgErro(e) });
    }
  }

  private async acao<T>(fn: () => Promise<T>, texto: string | ((r: T) => string)) {
    this.ocupado.set(true);
    this.msg.set(null);
    try {
      const r = await fn();
      this.msg.set({ tipo: 'aviso-ok', texto: typeof texto === 'string' ? texto : texto(r) });
      this.avisosCriacao.set([]);
      this.res.reload();
    } catch (e) {
      this.msg.set({ tipo: 'aviso-erro', texto: msgErro(e) });
    } finally {
      this.ocupado.set(false);
    }
  }
}
