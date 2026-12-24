import { Component, computed, effect, input, signal, untracked } from '@angular/core';
import { valoresOcultos } from '../core/privacidade';
import { baixarArquivo, Coluna, copiarTexto, dataBr as dataTxt, nomeArquivo, numBr, tabelaCSV, tabelaTSV } from './exportar';
import { NOME_PARTIDA, ResultadoBacktest } from '../core/laboratorio';
import { ContextoRelatorio, gerarRelatorioBacktest, verificarBacktest } from './relatorio-backtest';
import { fmtBRL, FORMATOS, sinalClasse } from '../core/formatos';
import { FolhaComponent } from '../ui/folha.component';
import { PaginacaoComponent } from '../ui/paginacao.component';
import { CORES, GraficoComponent } from './grafico.component';
import { GRAFICO } from '../core/tema';
import { EvolucaoAtivosComponent, PrecosOperacoesComponent, ResultadoAtivosComponent } from './evolucao-ativos.component';

/** Resultado de um backtest: indicadores, gráfico, estratégias, operações e conferência dos dados. */
@Component({
  selector: 'app-resultado-backtest',
  imports: [FolhaComponent, PaginacaoComponent, GraficoComponent, EvolucaoAtivosComponent, ResultadoAtivosComponent, PrecosOperacoesComponent, ...FORMATOS],
  template: `
      @if (r(); as r) {
        @if (verificacoes(); as v) { @if (v.falhas) {
          <button class="btn-link pequeno neg aviso-verificacao" type="button" (click)="verConferencia.set(true)">{{ v.falhas }} verificações para revisar · Ver detalhes</button>
        } }
        @if (verConferencia()) {
          <app-folha titulo="Conferência da simulação" (fechar)="verConferencia.set(false)">
            <p class="pequeno suave">Estas verificações comparam os dados da própria simulação; não comprovam os preços de mercado nem garantem resultados futuros.</p>
            <ul class="conferencia-lista">
              @for (v of itensConferencia(); track $index) {
                <li><strong [class.neg]="v.ok === false">{{ v.ok === false ? 'Revisar' : v.ok === null ? 'Não conferido' : 'OK' }} · {{ v.item }}</strong>
                  @if (!valoresOcultos()) { <p>{{ v.como }}</p><p>Esperado: {{ v.esperado }} · Encontrado: {{ v.encontrado }}</p> }
                  @else { <p>Valores ocultos pelo controle de privacidade.</p> }
                </li>
              }
            </ul>
          </app-folha>
        }
        @if (verAvisos()) {
          <app-folha titulo="Avisos da simulação" (fechar)="verAvisos.set(false)"><ul class="lista">@for (a of r.avisos; track $index) { <li style="padding: 12px 0">{{ a }}</li> }</ul></app-folha>
        }

        <nav class="abas" aria-label="Seções do resultado">
          @for (a of abas(); track a.id) {
            <button class="aba" type="button" [class.ativa]="aba() === a.id" (click)="aba.set(a.id)">{{ a.rotulo }}@if (a.id === 'operacoes') { <span class="contador">{{ r.operacoes.length }}</span> }@if (a.id === 'precisao' && alertasDados()) { <span class="contador" style="background: var(--cor-alerta-suave); color: var(--cor-alerta)">{{ alertasDados() }}</span> }</button>
          }
        </nav>

        <div class="resultado-painel-conteudo">
        @switch (aba()) {
          @case ('resumo') {
        @if (!comEstrategias()) {
          <div class="grid kpis">
            <div class="card kpi"><div class="rotulo">Partida</div><div class="valor">{{ r.capitalInicial | brl }}</div><div class="sub">{{ nomePartida[r.partida] }}</div></div>
            <div class="card kpi"><div class="rotulo">Rentabilidade no período</div>
              <div class="valor" [class]="cls(r.semEstrategias.metricas?.rentabilidade)">{{ r.semEstrategias.metricas?.rentabilidade | pct: true }}</div>
              <div class="sub">final {{ r.patrimonioFinal | brl }}</div></div>
            <div class="card kpi"><div class="rotulo">CDI no período</div>
              <div class="valor">{{ r.semEstrategias.metricas?.cdiPeriodo | pct: true }}</div>
              <div class="sub">a carteira fez {{ r.semEstrategias.metricas?.percentualCdi | pct }} do CDI</div></div>
            <div class="card kpi"><div class="rotulo">Maior queda</div>
              <div class="valor neg">{{ r.semEstrategias.metricas?.drawdownMaximo | pct }}</div>
              <div class="sub">volatilidade {{ r.semEstrategias.metricas?.volatilidadeAnual | pct }} a.a.</div></div>
          </div>
        } @else {
        <div class="grid kpis">
          <div class="card kpi"><div class="rotulo">Partida</div><div class="valor">{{ r.capitalInicial | brl }}</div><div class="sub">{{ nomePartida[r.partida] }}</div></div>
          <div class="card kpi"><div class="rotulo">Com as estratégias</div>
            <div class="valor" [class]="cls(r.comEstrategias.metricas?.rentabilidade)">{{ r.comEstrategias.metricas?.rentabilidade | pct: true }}</div>
            <div class="sub">final {{ r.patrimonioFinal | brl }}@if (r.precisao.aportesEstrategias) { (com {{ r.precisao.aportesEstrategias | brl }} de aportes, que aumentam o patrimônio mas não contam como rentabilidade) } · maior queda {{ r.comEstrategias.metricas?.drawdownMaximo | pct }}</div></div>
          <div class="card kpi"><div class="rotulo">Sem estratégias (manter)</div>
            <div class="valor" [class]="cls(r.semEstrategias.metricas?.rentabilidade)">{{ r.semEstrategias.metricas?.rentabilidade | pct: true }}</div>
            <div class="sub">maior queda {{ r.semEstrategias.metricas?.drawdownMaximo | pct }}</div></div>
          <div class="card kpi"><div class="rotulo">Diferença das estratégias</div>
            <div class="valor" [class]="cls(diferenca())">{{ diferenca() === null ? '—' : ((diferenca()! * 100).toFixed(2).replace('.', ',') + ' p.p.') }}</div>
            <div class="sub">CDI no período {{ r.comEstrategias.metricas?.cdiPeriodo | pct }}</div></div>
        </div>
        }

            <div class="grid principal">
              <div>
                <div class="cab-grafico"><h3>Evolução</h3>
                  <div class="modo" role="group" aria-label="Mostrar o gráfico em">
                    <button type="button" [class.ativo]="modoGrafico() === 'pct'" [attr.aria-pressed]="modoGrafico() === 'pct'" (click)="modoGrafico.set('pct')">Rentabilidade %</button>
                    <button type="button" [class.ativo]="modoGrafico() === 'brl'" [attr.aria-pressed]="modoGrafico() === 'brl'" (click)="modoGrafico.set('brl')">Patrimônio R$</button>
                  </div></div>
        @if (grafico(); as cfg) { <app-grafico [config]="cfg" [altura]="280" /> }
                <p class="pequeno suave" style="margin: 6px 0 0">{{ modoGrafico() === 'pct'
                  ? 'Rentabilidade acumulada desde a partida: aportes e retiradas não contam como ganho (por isso o % pode ser diferente do patrimônio).'
                  : 'Patrimônio em reais, com os mesmos aportes nas três linhas: quanto o mesmo dinheiro teria virado com as estratégias, parado ou no CDI.' }}</p>
              </div>
              <div>
                <h3>Resultado final por ativo</h3>
                <app-resultado-ativos [dados]="r.evolucaoAtivos" />
              </div>
            </div>
          }
          @case ('estrategias') {
        <h3>Por estratégia</h3>
        <p class="pequeno suave">Ordenado pelo lucro realizado nas vendas. Não inclui valorização das posições ainda em carteira e não mede o desempenho isolado de cada estratégia.</p>
        <div class="tabela-wrap so-desktop"><table>
          <thead><tr><th>Estratégia</th><th class="num">Operações</th><th class="num">Lucro realizado</th><th>Ordens que ficariam para o próximo pregão</th></tr></thead>
          <tbody>
            @for (e of estrategiasOrdenadas(); track e.versaoId) {
              <tr>
                <td>@if (e.codigo) { <span class="codigo">{{ e.codigo }}</span> }<strong>{{ e.nome }}</strong><div class="pequeno suave">{{ e.nomeTipo }}</div></td>
                <td class="num">{{ e.operacoes }}<div class="pequeno suave">{{ e.compras }} compra(s) · {{ e.vendas }} venda(s)</div></td>
                <td class="num" [class]="cls(e.lucroRealizado)">{{ e.lucroRealizado | brl: true }}</td>
                <td class="pequeno">@for (o of e.pendentes; track $index) { <div>@if (o.tipo === 'APORTE') { Aportar {{ o.valor | brl }} } @else { {{ o.tipo === 'COMPRA' ? 'Comprar' : 'Vender' }} {{ o.quantidade | qtd }} {{ o.ticker }} }</div> } @empty { <span class="suave">—</span> }</td>
              </tr>
            }
          </tbody>
        </table></div>
        <ul class="estrategias-resultado so-movel" aria-label="Resultado por estratégia">
          @for (e of estrategiasOrdenadas(); track e.versaoId) {
            <li><div class="estrategia-resultado-topo"><strong>@if (e.codigo) { <span class="codigo">{{ e.codigo }}</span> } {{ e.nome }}</strong><strong [class]="cls(e.lucroRealizado)">{{ e.lucroRealizado | brl: true }}</strong></div>
              <div class="pequeno suave">{{ e.nomeTipo }} · {{ e.operacoes }} operações · {{ e.compras }} compras · {{ e.vendas }} vendas</div>
              <div class="pequeno suave">Lucro realizado</div>
              @if (e.pendentes.length) { <details class="pequeno"><summary>{{ e.pendentes.length | plural: 'ordem para o próximo pregão' : 'ordens para o próximo pregão' }}</summary>
                @for (o of e.pendentes; track $index) { <div>@if (o.tipo === 'APORTE') { Aportar {{ o.valor | brl }} } @else { {{ o.tipo === 'COMPRA' ? 'Comprar' : 'Vender' }} {{ o.quantidade | qtd }} {{ o.ticker }} }</div> }
              </details> }
            </li>
          } @empty { <li class="pequeno suave">Nenhuma estratégia nesta simulação.</li> }
        </ul>

          }
          @case ('ativos') {
            <h3>Preço e operações</h3>
            <app-precos-operacoes [dados]="r.evolucaoAtivos" [operacoes]="r.operacoes" />
            <h3 style="margin-top: 16px">Evolução por ativo</h3>
            <app-evolucao-ativos [dados]="r.evolucaoAtivos" [altura]="320" />
            @if (r.precisao; as pr) {
              <div style="margin-top: 16px">
          <h3>De onde veio o resultado</h3>
          <div class="aviso" [class]="pr.conferencia.diferenca !== null && abs(pr.conferencia.diferenca) < 1 ? 'aviso-ok' : 'aviso-alerta'" style="margin-bottom: 10px">
            <strong>Prova dos números:</strong> patrimônio final pela série dia a dia {{ pr.conferencia.patrimonioSerie | brl }} ·
            recalculado operação por operação (compras, vendas, taxas, rendimento do caixa e preço final de cada ativo) {{ pr.conferencia.patrimonioRecalculado | brl }}
            @if (pr.conferencia.diferenca !== null && abs(pr.conferencia.diferenca) < 1) { — bate ✓ } @else { — diferença de {{ pr.conferencia.diferenca | brl }}: me avise. }
          </div>
          <div class="tabela-wrap"><table>
            <thead><tr>
              <th>Ativo</th><th class="num">Variação do preço</th>
              @if (comEstrategias()) { <th class="num">Resultado com estratégias</th><th class="num">Sem estratégias</th><th class="num">Diferença</th><th class="num">Operações das estratégias</th> }
              @else { <th class="num">Resultado</th> }
            </tr></thead>
            <tbody>
              @for (l of pr.porAtivo; track l.ticker) {
                <tr>
                  <td><strong>{{ l.ticker }}</strong>
                    @if (comEstrategias()) { <div class="pequeno suave">fim: {{ l.quantidadeFinalCom | qtd }} com · {{ l.quantidadeFinalSem | qtd }} sem</div> }</td>
                  <td class="num" [class]="cls(l.variacaoPreco)">{{ l.variacaoPreco | pct: true }}</td>
                  @if (comEstrategias()) {
                    <td class="num" [class]="cls(l.com)">{{ l.com | brl: true }}</td>
                    <td class="num" [class]="cls(l.sem)">{{ l.sem | brl: true }}</td>
                    <td class="num" [class]="cls(l.diferenca)"><strong>{{ l.diferenca | brl: true }}</strong></td>
                    <td class="num">{{ l.operacoes || '—' }}</td>
                  } @else {
                    <td class="num" [class]="cls(l.sem)">{{ l.sem | brl: true }}</td>
                  }
                </tr>
              }
              <tr>
                <td><strong>Caixa rendendo CDI</strong></td><td></td>
                @if (comEstrategias()) {
                  <td class="num pos">{{ pr.caixa.com | brl: true }}</td><td class="num pos">{{ pr.caixa.sem | brl: true }}</td>
                  <td class="num" [class]="cls(pr.caixa.diferenca)"><strong>{{ pr.caixa.diferenca | brl: true }}</strong></td><td></td>
                } @else { <td class="num pos">{{ pr.caixa.sem | brl: true }}</td> }
              </tr>
            </tbody>
            @if (comEstrategias()) {
              <tfoot><tr><td colspan="4"><strong>Diferença total no resultado</strong>@if (pr.aportesEstrategias) { <div class="pequeno suave">sem contar {{ pr.aportesEstrategias | brl }} de aportes das estratégias (dinheiro novo, não é ganho)</div> }</td>
                <td class="num" [class]="cls(pr.diferencaTotal)"><strong>{{ pr.diferencaTotal | brl: true }}</strong></td><td></td></tr></tfoot>
            }
          </table></div>
          <p class="pequeno suave" style="margin-top: 4px">Resultado de cada ativo = valor final + vendas − compras − custos, desde a partida. A diferença mostra
            em que ativos as estratégias ganharam ou perderam em relação a só manter.</p>

              </div>
            }
        <div style="margin-top: 14px">
          <h3>Carteira no fim da simulação ({{ r.posicoesFinais.length | plural: 'ativo' : 'ativos' }} + caixa {{ r.caixaFinal | brl }})</h3>
          <table>
            <thead><tr><th>Ativo</th><th class="num">Quantidade</th><th class="num">Preço médio</th><th class="num">Valor</th><th class="num">Peso</th></tr></thead>
            <tbody>
              @for (p of r.posicoesFinais; track p.ticker) {
                <tr><td>{{ p.ticker }}</td><td class="num">{{ p.quantidade | qtd }}</td><td class="num">{{ p.precoMedio | brl }}</td><td class="num">{{ p.valor | brl }}</td><td class="num">{{ p.peso | pct }}</td></tr>
              }
            </tbody>
          </table>
        </div>
          }
          @case ('operacoes') {
        <div class="painel-operacoes" style="margin-top: 14px">
          <div class="barra-exportar">
            <h3 style="margin: 0">Operações</h3>
            <details class="resultado-relatorio-acoes">
              <summary class="btn btn-mini">Exportar</summary>
              <div class="acoes">
                <button class="btn btn-mini" type="button" (click)="copiarTabela()" [disabled]="!r.operacoes.length">Copiar tabela</button>
                <button class="btn btn-mini" type="button" (click)="copiarComResumo()">Copiar com resumo</button>
                <button class="btn btn-mini" type="button" (click)="baixarCsv()" [disabled]="!r.operacoes.length">Baixar CSV</button>
                @if (copiado(); as c) { <span class="pequeno pos">{{ c }}</span> }
              </div>
            </details>
          </div>
          <div class="operacoes-controles">
            <button class="btn btn-mini" type="button" [attr.aria-expanded]="mostrarBuscaOps() || !!buscaOps()" (click)="mostrarBuscaOps.update(v => !v)">⌕ {{ buscaOps() ? 'Busca ativa' : 'Buscar' }}</button>
            @if (mostrarBuscaOps() || buscaOps()) { <input type="search" aria-label="Buscar operações" placeholder="Ativo, tipo ou estratégia" [value]="buscaOps()" (input)="buscarOperacoes($any($event.target).value)" /> }
            <app-paginacao [total]="filtradasOps().length" [pagina]="paginaOps()" [tamanho]="tamanhoOps()" rotulo="operações" (paginaChange)="paginaOps.set($event)" />
          </div>
          <ul class="lista lista-operacoes so-movel">
            @for (o of operacoesPagina(); track o.id) {
              <li><details class="operacao-movel"><summary class="item">
                <span class="t">{{ nomeOp[o.tipo] ?? o.tipo }} {{ o.ticker }}</span><span class="v">{{ o.valor | brl }}</span>
                <span class="s">{{ o.data | dataBr }}@if (o.estrategia) { · {{ o.estrategia }} }</span>
                <span class="x" [class.pos]="o.lucro !== null && o.lucro > 0" [class.neg]="o.lucro !== null && o.lucro < 0">@if (o.lucro !== null) { {{ o.lucro | brl: true }} }</span>
              </summary>
              <div class="operacao-detalhe pequeno">
                @if (o.quantidade && o.preco !== null) { <span>{{ o.quantidade | qtd }} × {{ o.preco | brl }}</span> }
                @if (o.taxas) { <span>Custos {{ o.taxas | brl }}</span> }
                @if (o.lucro !== null) { @let percentual = percentualLucro(o); <span>{{ o.lucro >= 0 ? 'Lucro' : 'Prejuízo' }} realizado {{ o.lucro | brl: true }}@if (percentual !== null) { · {{ percentual | pct: true }} }</span> }
                @if (o.motivo) { <span>{{ o.motivo }}</span> }
              </div></details></li>
            } @empty { <li class="sem-nada">As regras não dispararam no período.</li> }
          </ul>
          <div class="tabela-wrap rolagem so-desktop"><table>
            <thead><tr><th>Data</th><th>Operação</th><th>Ativo</th><th class="num">Quantidade</th><th class="num">Preço unitário</th><th class="num">Valor da operação</th><th class="num">Custos</th><th class="num">Lucro realizado</th><th>Feita por</th></tr></thead>
            <tbody>
              @for (o of operacoesPagina(); track o.id) {
                <tr>
                  <td>{{ o.data | dataBr }}</td><td>{{ nomeOp[o.tipo] ?? o.tipo }}</td><td>{{ o.ticker }}</td>
                  <td class="num">{{ o.quantidade ? (o.quantidade | qtd) : '' }}</td><td class="num">{{ o.preco ? (o.preco | brl) : '' }}</td><td class="num">{{ o.valor | brl }}</td>
                  <td class="num">{{ o.taxas ? (o.taxas | brl) : '' }}</td>
                  <td class="num resultado-op" [class]="cls(o.lucro)">
                    @if (o.lucro !== null) {
                      @let percentual = percentualLucro(o);
                      <strong>{{ o.lucro >= 0 ? 'Lucro' : 'Prejuízo' }} <span class="valor-resultado" [class.pos-resultado]="o.lucro > 0" [class.neg-resultado]="o.lucro < 0">{{ o.lucro | brl: true }}</span></strong>
                      @if (percentual !== null) { <div class="pequeno"><strong class="valor-resultado" [class.pos-resultado]="percentual > 0" [class.neg-resultado]="percentual < 0">{{ percentual | pct: true }}</strong> sobre o custo da posição</div> }
                    }
                  </td>
                  <td>@if (o.estrategia) { <span class="badge regra-op">Regra: {{ o.estrategia }}</span> }@if (o.motivo) { <div class="pequeno suave">{{ o.motivo }}</div> }</td>
                </tr>
              } @empty { <tr><td colspan="9" class="suave">Nenhuma operação: as regras não dispararam no período.</td></tr> }
            </tbody>
          </table></div>
        </div>
          }
          @case ('precisao') {
        <p class="pequeno suave resultado-periodo" style="margin: 0 0 10px">{{ r.inicio | dataBr }} a {{ r.fim | dataBr }} · nada foi gravado
          @if (r.avisos.length) { <button class="btn-link" type="button" (click)="verAvisos.set(true)">{{ r.avisos.length | plural: 'aviso' : 'avisos' }}</button> }</p>
        <div class="barra-relatorio">
          @if (verificacoes(); as v) { <button class="btn-link pequeno" type="button" (click)="verConferencia.set(true)" [class.neg]="v.falhas > 0">{{ v.falhas ? v.falhas + ' verificações para revisar' : 'Verificações automáticas ✓' }} · Ver detalhes</button> }
          <details class="resultado-relatorio-acoes">
            <summary class="btn btn-mini">Relatório</summary>
            <div class="acoes">
              <button class="btn btn-mini" type="button" (click)="abrirRelatorio()">Abrir / imprimir</button>
              <button class="btn btn-mini" type="button" (click)="baixarRelatorio()">Baixar</button>
              @if (podeCompartilhar) { <button class="btn btn-mini" type="button" (click)="compartilharRelatorio()">Compartilhar</button> }
              @if (avisoRelatorio(); as a) { <span class="pequeno pos">{{ a }}</span> }
            </div>
          </details>
        </div>
            @if (r.precisao; as pr) {
          <h3>Custos e limites da simulação</h3>
          <div class="tabela-wrap"><table>
            <tbody>
              <tr><td><strong>Custos das operações</strong></td>
                <td class="pequeno">{{ pr.foraDoCalculo.operacoes }} operação(ões) das estratégias, giro de {{ pr.foraDoCalculo.giro | brl }}; custo configurado {{ pr.foraDoCalculo.custoConfigurado }}% por operação.
                  A 0,1% seriam {{ pr.foraDoCalculo.custo01 | brl }} ({{ pp(-pr.foraDoCalculo.custo01pp) }}); a 0,5% (spread em ativo pouco negociado), {{ pr.foraDoCalculo.custo05 | brl }} ({{ pp(-pr.foraDoCalculo.custo05pp) }}).</td></tr>
              <tr><td><strong>Imposto de renda</strong></td>
                <td class="pequeno">A rentabilidade e o patrimônio final com estratégias já descontam {{ pr.foraDoCalculo.impostoEstimado | brl }} de IR estimado, apurado por mês com as regras de ações, ETF/BDR, FII, day trade, isenção de vendas de ações até R$ 20 mil e prejuízos compensáveis. O lucro realizado pelas estratégias foi {{ pr.foraDoCalculo.lucroRealizado | brl: true }}.
                  O CDI do caixa segue bruto. A estimativa começa com prejuízos fiscais anteriores zerados; posições transferidas para a partida têm o custo fiscal aproximado pelo preço de mercado no início do teste.</td></tr>
              <tr><td><strong>Proventos</strong></td>
                <td class="pequeno">Não entram (só preço). Quem fica mais tempo em FIIs e ações deixa de receber dividendos no cálculo, e o caixa recebe o CDI inteiro:
                  isso <strong>favorece as estratégias que vendem e ficam em caixa</strong>. Em FIIs, conte ~0,8% a 1% ao mês de rendimento não considerado em quem manteve.</td></tr>
              <tr><td><strong>Preço de execução</strong></td>
                <td class="pequeno">Fechamento oficial do pregão seguinte à decisão, sem deslizamento: na vida real a ordem sai um pouco pior, principalmente em ativos com pouco volume.</td></tr>
              <tr><td><strong>Dados de cotação</strong></td>
                <td class="pequeno">
                  @if (pr.foraDoCalculo.semCotacaoNoInicio.length) {
                    {{ pr.foraDoCalculo.semCotacaoNoInicio.length }} de {{ pr.foraDoCalculo.ativos | plural: 'ativo' : 'ativos' }} sem cotação desde o início ({{ pr.foraDoCalculo.semCotacaoNoInicio.join(', ') }}): eles só entram onde há dados.
                  } @else { Todos os {{ pr.foraDoCalculo.ativos | plural: 'ativo' : 'ativos' }} têm cotação desde o início do período. }
                  Veja também a Conferência dos dados abaixo.</td></tr>
            </tbody>
          </table></div>
            }
        <h3 style="margin-top: 18px">Conferência dos dados</h3>
        <details class="nota pequeno suave" style="margin: 0 0 8px"><summary>Como ler</summary>Os dias em que a carteira simulada mais se moveu e o ativo que causou cada movimento, com os fechamentos usados.
          Confira esses preços num gráfico de cotações (B3, Google, TradingView): se baterem, a simulação está certa.</details>
        @if (r.auditoria.saltos.length || r.auditoria.lacunas.length) {
          <div class="aviso aviso-alerta" style="margin-bottom: 10px">
            @for (s of r.auditoria.saltos; track s.ticker + s.data) {
              <div>• <strong>{{ s.ticker }}</strong> {{ s.variacao | pct: true }} de {{ s.anterior | dataBr }} ({{ s.de | brl }}) para {{ s.data | dataBr }} ({{ s.para | brl }}): variação grande para um dia. Pode ser desdobramento/grupamento ou cotação errada — confira.</div>
            }
            @for (l of r.auditoria.lacunas; track l.ticker + l.de) {
              <div>• <strong>{{ l.ticker }}</strong> sem cotação de {{ l.de | dataBr }} a {{ l.ate | dataBr }} ({{ l.dias }} pregões): o valor fica parado e pula quando a cotação volta.</div>
            }
          </div>
        } @else {
          <div class="pequeno pos" style="margin-bottom: 8px">✓ Nenhum salto acima de 12% num dia e nenhuma falta de cotação por 3 pregões ou mais.</div>
        }
        <div class="tabela-wrap"><table>
          <thead><tr><th>Dia</th><th class="num">Carteira</th><th>Principais responsáveis (fechamento anterior → do dia)</th></tr></thead>
          <tbody>
            @for (d of r.auditoria.maioresDias; track d.data) {
              <tr>
                <td>{{ d.data | dataBr }}<div class="pequeno suave">vs. {{ d.anterior | dataBr }}</div></td>
                <td class="num" [class]="cls(d.variacao)">{{ d.variacao | pct: true }}</td>
                <td class="pequeno">
                  @for (c of d.contribuicoes; track c.ticker) {
                    <div><strong>{{ c.ticker }}</strong> {{ c.de | brl }} → {{ c.para | brl }} ({{ c.variacaoAtivo | pct: true }}) =
                      <span [class]="cls(c.contribuicao)">{{ pp(c.contribuicao) }}</span> na carteira</div>
                  } @empty { <span class="suave">rendimento do caixa</span> }
                </td>
              </tr>
            }
          </tbody>
        </table></div>

        <details style="margin-top: 10px">
          <summary>Como esta simulação é calculada</summary>
          <ul class="pequeno" style="margin: 6px 0 0; padding-left: 18px; line-height: 1.6">
            <li>Preços de fechamento oficiais da brapi (buscados de novo a cada dia) e CDI do Banco Central{{ r.cdiDesde ? ' (disponível desde ' + (r.cdiDesde | dataBr) + ')' : '' }}.</li>
            <li>As estratégias decidem no fechamento de um dia e executam no fechamento do pregão seguinte: nada usa preço que ainda não existia.</li>
            <li><strong>Só preço:</strong> dividendos e rendimentos não entram. O CDI inclui todos os juros, então ativos que pagam muito provento (FIIs, por exemplo) aparecem abaixo do que de fato renderam.</li>
            @if (r.partida === 'CENARIO') {
              <li><strong>Visão em retrospecto:</strong> a partida usa as posições que o cenário tem <em>hoje</em>, compradas a preços de {{ r.inicio | dataBr }}. Mostra como esta carteira teria ido, não como você teria escolhido na época.</li>
            }
            @if (r.partida === 'REAL') {
              <li>A partida é a sua carteira real como ela estava em {{ r.inicio | dataBr }}; renda fixa vira caixa rendendo o % do CDI do cenário.</li>
            }
            @if (r.partida === 'ALOCACAO') {
              <li>A carteira montada compra cotas inteiras no fechamento de {{ r.inicio | dataBr }} (ativo sem cotação nessa data: no primeiro pregão com cotação); a sobra fica em caixa rendendo o % do CDI.</li>
            }
            @if (comEstrategias()) {
            <li>As duas linhas ficam iguais até a primeira operação de alguma estratégia{{ primeiraOp() ? ' (' + (primeiraOp()! | dataBr) + ')' : '' }}.</li>
            }
          </ul>
        </details>
          }
        }
        </div>
      }
  `,
  styles: `
    :host { display:flex; flex-direction:column; width:100%; min-width:0; min-height:0; overflow:hidden; }
    .resultado-painel-conteudo { flex:1 1 auto; min-width:0; min-height:0; overflow-x:hidden; overflow-y:auto; overscroll-behavior-x:none; overscroll-behavior-y:contain; touch-action:pan-y; -webkit-overflow-scrolling:touch; padding:0 2px 8px; }
    .resultado-painel-conteudo > *:first-child { margin-top:0; }
    .aviso-verificacao { flex:none; align-self:flex-start; margin:0 0 5px; text-align:left; }
    .conferencia-lista { list-style:none; margin:0; padding:0; }
    .conferencia-lista li { padding:10px 0; border-bottom:1px solid var(--cor-borda); }
    .conferencia-lista p { margin:4px 0 0; color:var(--cor-texto-suave); font-size:12px; }
    .estrategias-resultado { list-style:none; padding:0; margin:0; }
    .estrategias-resultado li { display:grid; gap:4px; padding:10px 0; border-bottom:1px solid var(--cor-borda); }
    .estrategia-resultado-topo { display:flex; justify-content:space-between; align-items:flex-start; gap:10px; }
    .estrategia-resultado-topo > :first-child { min-width:0; overflow-wrap:anywhere; }
    .estrategia-resultado-topo > :last-child { flex:none; font-variant-numeric:tabular-nums; }
    .cab-grafico { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
    .modo { display: inline-flex; padding: 2px; border-radius: 8px; background: var(--cor-fundo); }
    .modo button { border: none; background: none; font: inherit; font-size: 12px; padding: 4px 10px; border-radius: 6px; cursor: pointer; color: var(--cor-texto-suave); }
    .modo button.ativo { background: var(--cor-superficie); color: inherit; font-weight: 600; box-shadow: var(--sombra); }
    .barra-relatorio { display: flex; justify-content: space-between; align-items: center; gap: 8px 12px; flex-wrap: wrap; margin: 0 0 6px; padding: 5px 9px; border: 1px solid var(--cor-borda); border-radius: 10px; }
    .resultado-relatorio-acoes { position:relative; }
    .resultado-relatorio-acoes summary { list-style:none; cursor:pointer; }
    .resultado-relatorio-acoes summary::-webkit-details-marker { display:none; }
    .resultado-relatorio-acoes[open] .acoes { position:absolute; right:0; top:calc(100% + 5px); z-index:20; display:grid; min-width:160px; padding:7px; margin:0; border:1px solid var(--cor-borda); border-radius:12px; background:var(--cor-superficie); box-shadow:var(--sombra); }
    .barra-exportar { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 8px; }
    .regra-op { background: var(--cor-acao-bolsa-fundo); color: var(--cor-acao-bolsa-texto); font-weight: 700; }
    .resultado-op { font-variant-numeric: tabular-nums; }
    .valor-resultado.pos-resultado { color: var(--cor-positivo); }
    .valor-resultado.neg-resultado { color: var(--cor-negativo); }
    .operacoes-controles { display:flex; align-items:center; gap:7px; flex-wrap:wrap; margin:8px 0; }
    .operacoes-controles input { flex:1 1 220px; min-width:120px; }
    .operacoes-controles select { width:auto; min-height:34px; padding:5px 24px 5px 8px; }
    .operacoes-controles > span { margin-left:auto; color:var(--cor-texto-suave); font-size:11px; white-space:nowrap; }
    .operacoes-controles > button { min-width:34px; }
    .operacao-movel { padding:0; }
    .operacao-movel summary { list-style:none; cursor:pointer; }
    .operacao-movel summary::-webkit-details-marker { display:none; }
    .operacao-movel summary .v::after { content:'⌄'; margin-left:5px; color:var(--cor-texto-suave); font-size:11px; }
    .operacao-detalhe { display:grid; gap:3px; padding:0 8px 10px; color:var(--cor-texto-suave); }
    @media (max-width:600px) {
      .resultado-painel-conteudo .tabela-wrap { width:100%; max-width:100%; margin:0; padding:0; overflow-x:hidden; touch-action:pan-y; }
      .resultado-painel-conteudo .tabela-wrap table { width:100%; max-width:100%; table-layout:fixed; }
      .resultado-painel-conteudo .tabela-wrap th,.resultado-painel-conteudo .tabela-wrap td { padding:6px 4px; white-space:normal; overflow-wrap:anywhere; font-size:10px; }
      .resultado-painel-conteudo .tabela-wrap th:first-child,.resultado-painel-conteudo .tabela-wrap td:first-child { position:static; max-width:none; box-shadow:none; }
      .resultado-painel-conteudo:has(.operacoes-controles) { display:flex; flex-direction:column; overflow:hidden; }
      .resultado-painel-conteudo:has(.operacoes-controles) > .painel-operacoes { display:flex; flex:1 1 auto; flex-direction:column; min-height:0; overflow:hidden; margin:0!important; }
      .painel-operacoes > .lista-operacoes { flex:1 1 auto; min-height:0; overflow-x:hidden; overflow-y:auto; overscroll-behavior-y:contain; touch-action:pan-y; -webkit-overflow-scrolling:touch; }
      .barra-relatorio { flex:none; padding:4px 8px; margin-bottom:3px; }
      .barra-relatorio > span { font-size:11px; }
      .barra-relatorio > span > .suave { display:none; }
      .resultado-periodo { margin-bottom:3px!important; font-size:11px; }
      .barra-exportar { margin-bottom:3px; }
      .barra-exportar .btn-mini { min-height:36px; }
      .operacoes-controles { gap:5px; margin:4px 0; }
      .operacoes-controles app-paginacao { margin-left:auto; }
      .lista-operacoes > li { padding:0; margin:7px 0; border:1px solid var(--cor-borda); border-radius:var(--raio-item); background:var(--fundo-item); }
      .lista-operacoes > li:last-child { border-bottom:1px solid var(--cor-borda); }
      .lista-operacoes .item { padding:8px; }
      .lista-operacoes .item { min-height:52px; padding:7px 6px; gap:0 8px; }
      .lista-operacoes .item .t,.lista-operacoes .item .v { font-size:13px; }
      .lista-operacoes .item .s,.lista-operacoes .item .x { font-size:11px; }
      .operacao-detalhe { padding:0 6px 8px; }
      .abas { flex:none; overflow-x:auto; scrollbar-width:none; }
      .abas::-webkit-scrollbar { display:none; }
      .abas .aba { min-height:44px; flex:none; }
      .abas { display:grid; grid-template-columns:repeat(auto-fit,minmax(60px,1fr)); gap:2px; width:100%; max-width:100%; overflow:hidden; touch-action:pan-y; }
      .abas .aba { min-width:0; min-height:42px; padding:4px 2px; font-size:11px; white-space:normal; }
      .abas .contador { margin-left:2px; padding:1px 4px; font-size:9px; }
      .grid.kpis { flex:none; grid-template-columns:repeat(2,minmax(0,1fr)); gap:6px; margin:6px 0; }
      .grid.kpis .card { padding:8px; margin:0; }
      .grid.kpis .valor { font-size:1.1rem; }
    }
  `,
})
export class ResultadoBacktestComponent {
  readonly r = input<ResultadoBacktest | null>(null);
  /** Nome da simulação (para o resumo e o arquivo). */
  readonly titulo = input<string>('');
  /** Configuração, cenário e tipos de estratégia que entram no relatório. */
  readonly contexto = input<Omit<ContextoRelatorio, 'geradoEm'> | null>(null);
  protected readonly avisoRelatorio = signal<string | null>(null);
  protected readonly verConferencia = signal(false);
  protected readonly valoresOcultos = valoresOcultos;
  protected readonly itensConferencia = computed(() => {
    const r = this.r();
    return r ? verificarBacktest(r, this.contexto() ?? {}) : [];
  });
  protected readonly verificacoes = computed(() => {
    if (!this.r()) return null;
    const v = this.itensConferencia();
    return { total: v.filter((x) => x.ok !== null).length, falhas: v.filter((x) => x.ok === false).length };
  });
  protected readonly podeCompartilhar = (() => {
    try {
      return typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File([''], 'teste.html', { type: 'text/html' })] });
    } catch {
      return false;
    }
  })();

  private relatorio(): { nome: string; html: string } | null {
    const r = this.r();
    if (!r) return null;
    const ctx = { ...(this.contexto() ?? {}), titulo: this.contexto()?.titulo || this.titulo() || undefined, geradoEm: new Date() };
    // Sem acentos no nome: alguns navegadores trocam o nome inteiro por "download"
    const base = `relatorio backtest ${ctx.titulo ?? ''} ${r.inicio} a ${r.fim ?? ''}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return { nome: `${nomeArquivo(base)}.html`, html: gerarRelatorioBacktest(r, ctx) };
  }
  private avisarRelatorio(texto: string) {
    this.avisoRelatorio.set(texto);
    setTimeout(() => this.avisoRelatorio.set(null), 3000);
  }
  protected baixarRelatorio() {
    const rel = this.relatorio();
    if (!rel) return;
    baixarArquivo(rel.nome, rel.html, 'text/html;charset=utf-8');
    this.avisarRelatorio('Relatório baixado ✓');
  }
  protected abrirRelatorio() {
    const rel = this.relatorio();
    if (!rel) return;
    const url = URL.createObjectURL(new Blob([rel.html], { type: 'text/html;charset=utf-8' }));
    const janela = window.open(url, '_blank');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    // Bloqueador de pop-up: baixa o arquivo
    if (!janela) this.baixarRelatorio();
  }
  protected async compartilharRelatorio() {
    const rel = this.relatorio();
    if (!rel) return;
    const arquivo = new File([rel.html], rel.nome, { type: 'text/html' });
    try {
      await navigator.share({ files: [arquivo], title: rel.nome.replace(/\.html$/, '') });
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return;
      this.baixarRelatorio();
    }
  }
  protected readonly verAvisos = signal(false);
  protected readonly copiado = signal<string | null>(null);
  protected readonly nomeOp: Record<string, string> = { COMPRA: 'Compra', VENDA: 'Venda', APORTE: 'Aporte', RETIRADA: 'Retirada', PROVENTO: 'Provento' };

  private readonly colunas: Coluna<ResultadoBacktest['operacoes'][number]>[] = [
    { titulo: 'Data', valor: (o) => dataTxt(o.data) },
    { titulo: 'Operação', valor: (o) => this.nomeOp[o.tipo] ?? o.tipo },
    { titulo: 'Ativo', valor: (o) => o.ticker },
    { titulo: 'Quantidade', valor: (o) => (o.quantidade ? numBr(o.quantidade, 4).replace(/,?0+$/, '') : '') },
    { titulo: 'Preço', valor: (o) => numBr(o.preco) },
    { titulo: 'Valor', valor: (o) => numBr(o.valor) },
    { titulo: 'Custos', valor: (o) => numBr(o.taxas) },
    { titulo: 'Lucro', valor: (o) => numBr(o.lucro) },
    { titulo: 'Estratégia', valor: (o) => o.estrategia },
    { titulo: 'Motivo', valor: (o) => o.motivo },
  ];

  private avisar(texto: string) {
    this.copiado.set(texto);
    setTimeout(() => this.copiado.set(null), 2500);
  }
  /** Do mais antigo para o mais novo (melhor para analisar). */
  private ops() {
    return [...(this.r()?.operacoes ?? [])].sort((a, b) => a.data.localeCompare(b.data) || (a.id ?? 0) - (b.id ?? 0));
  }
  protected async copiarTabela() {
    this.avisar((await copiarTexto(tabelaTSV(this.ops(), this.colunas))) ? 'Copiado ✓ — cole no Excel/Sheets' : 'Não consegui copiar');
  }
  protected async copiarComResumo() {
    const r = this.r();
    if (!r) return;
    const pct = (x: number | null | undefined) => (x === null || x === undefined ? '—' : `${x >= 0 ? '+' : ''}${numBr(x * 100)}%`);
    const brl = (x: number) => `R$ ${numBr(x)}`;
    const com = r.comEstrategias.metricas;
    const sem = r.semEstrategias.metricas;
    const params = (p?: Record<string, unknown>) =>
      Object.entries(p ?? {})
        .map(([k, v]) => `${k}=${Array.isArray(v) ? v.map((x) => (typeof x === 'object' ? Object.values(x as object).join(' ') : x)).join(', ') : v}`)
        .join('; ');
    const linhas = [
      `BACKTEST${this.titulo() ? ` — ${this.titulo()}` : ''}`,
      `Período: ${dataTxt(r.inicio)} a ${dataTxt(r.fim)}`,
      `Partida: ${this.nomePartida[r.partida]} — ${brl(r.capitalInicial)}`,
      `Resultado com estratégias: ${pct(com?.rentabilidade)} | sem estratégias (manter): ${pct(sem?.rentabilidade)} | CDI: ${pct(com?.cdiPeriodo)}`,
      `Maior queda: com ${pct(com?.drawdownMaximo)} / sem ${pct(sem?.drawdownMaximo)} | volatilidade a.a.: ${com?.volatilidadeAnual === undefined ? '—' : numBr(com.volatilidadeAnual * 100) + '%'}`,
      `Patrimônio final: ${brl(r.patrimonioFinal)}${r.precisao?.aportesEstrategias ? ` (inclui ${brl(r.precisao.aportesEstrategias)} de aportes)` : ''}`,
      '',
      'Estratégias:',
      ...(r.estrategias.length
        ? r.estrategias.map((e) => `- ${e.nome} (${e.nomeTipo})${e.ajustada ? ' [parâmetros ajustados na simulação]' : ''}: ${params(e.parametros)} — ${e.operacoes} operações, lucro realizado ${brl(e.lucroRealizado)}`)
        : ['- nenhuma (só mantém a partida)']),
    ];
    if (r.precisao?.porAtivo.length) {
      linhas.push('', 'Resultado por ativo (com estratégias | sem | diferença | variação do preço):');
      for (const a of r.precisao.porAtivo) linhas.push(`- ${a.ticker}: ${brl(a.com)} | ${brl(a.sem)} | ${brl(a.diferenca)} | ${pct(a.variacaoPreco)}`);
      linhas.push(`- Caixa (CDI): ${brl(r.precisao.caixa.com)} | ${brl(r.precisao.caixa.sem)} | ${brl(r.precisao.caixa.diferenca)}`);
    }
    linhas.push('', 'Observações: só preço (sem proventos); IR mensal estimado já descontado do resultado com estratégias; CDI do caixa bruto; execução no fechamento do pregão seguinte à decisão.', '');
    linhas.push(`Operações (${r.operacoes.length}), separadas por tabulação:`, tabelaTSV(this.ops(), this.colunas));
    this.avisar((await copiarTexto(linhas.join('\n'))) ? 'Resumo + operações copiados ✓' : 'Não consegui copiar');
  }
  protected baixarCsv() {
    const r = this.r();
    if (!r) return;
    baixarArquivo(`${nomeArquivo(`backtest ${this.titulo() || ''} ${r.inicio} a ${r.fim ?? ''}`)}.csv`, tabelaCSV(this.ops(), this.colunas));
    this.avisar('CSV baixado ✓');
  }
  protected readonly cls = sinalClasse;
  protected readonly buscaOps = signal('');
  protected readonly mostrarBuscaOps = signal(false);
  protected readonly paginaOps = signal(0);
  protected readonly tamanhoOps = signal(8);
  protected readonly filtradasOps = computed(() => {
    const termo = this.buscaOps().trim().toLocaleLowerCase('pt-BR');
    return (this.r()?.operacoes ?? []).filter((o) => !termo || `${o.ticker} ${o.tipo} ${o.estrategia ?? ''} ${o.motivo ?? ''} ${o.data}`.toLocaleLowerCase('pt-BR').includes(termo));
  });
  protected readonly paginasOps = computed(() => Math.max(1, Math.ceil(this.filtradasOps().length / this.tamanhoOps())));
  protected readonly operacoesPagina = computed(() => this.filtradasOps().slice(this.paginaOps() * this.tamanhoOps(), (this.paginaOps() + 1) * this.tamanhoOps()));
  protected readonly inicioOps = computed(() => this.filtradasOps().length ? this.paginaOps() * this.tamanhoOps() + 1 : 0);
  protected readonly fimOps = computed(() => Math.min((this.paginaOps() + 1) * this.tamanhoOps(), this.filtradasOps().length));
  /** Lucro líquido da venda dividido pelo custo médio da quantidade vendida. */
  protected percentualLucro(o: ResultadoBacktest['operacoes'][number]): number | null {
    if (o.lucro === null) return null;
    const custo = o.valor - o.taxas - o.lucro;
    return custo > 0 ? o.lucro / custo : null;
  }
  protected buscarOperacoes(termo: string) { this.buscaOps.set(termo); this.paginaOps.set(0); }
  protected mudarTamanho(valor: string) { this.tamanhoOps.set(Number(valor) || 10); this.paginaOps.set(0); }
  protected readonly aba = signal<'resumo' | 'estrategias' | 'ativos' | 'operacoes' | 'precisao'>('resumo');
  protected readonly abas = computed(() => [
    { id: 'resumo' as const, rotulo: 'Resumo' },
    ...(this.comEstrategias() ? [{ id: 'estrategias' as const, rotulo: 'Estratégias' }] : []),
    { id: 'ativos' as const, rotulo: 'Por ativo' },
    ...((this.r()?.operacoes.length ?? 0) ? [{ id: 'operacoes' as const, rotulo: 'Operações' }] : []),
    { id: 'precisao' as const, rotulo: 'Dados' },
  ]);
  /** Saltos e lacunas nas cotações (aparecem como alerta na aba). */
  protected readonly alertasDados = computed(() => (this.r()?.auditoria.saltos.length ?? 0) + (this.r()?.auditoria.lacunas.length ?? 0));
  protected readonly abs = Math.abs;
  protected readonly nomePartida = NOME_PARTIDA;

  constructor() {
    // Continua na mesma seção a cada nova simulação; só sai dela se deixar de existir
    effect(() => {
      const abas = this.abas();
      if (!abas.some((a) => a.id === untracked(this.aba))) this.aba.set('resumo');
    });
  }

  /** Houve estratégias na simulação (senão é só a carteira de partida mantida). */
  protected readonly estrategiasOrdenadas = computed(() => [...(this.r()?.estrategias ?? [])].sort((a, b) => b.lucroRealizado - a.lucroRealizado));
  protected readonly comEstrategias = computed(() => (this.r()?.estrategias.length ?? 0) > 0);

  /** Data da primeira operação feita por alguma estratégia. */
  protected readonly primeiraOp = computed(() => {
    const ops = this.r()?.operacoes ?? [];
    return ops.length ? ops.map((o) => o.data).sort()[0] : null;
  });

  protected pp(x: number): string {
    return `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2).replace('.', ',')} p.p.`;
  }

  protected readonly diferenca = computed(() => {
    const r = this.r();
    const a = r?.comEstrategias.metricas?.rentabilidade;
    const b = r?.semEstrategias.metricas?.rentabilidade;
    return a === undefined || b === undefined ? null : a - b;
  });

  /** Gráfico em rentabilidade acumulada (%) ou em patrimônio (R$). */
  protected readonly modoGrafico = signal<'pct' | 'brl'>('pct');
  protected readonly grafico = computed(() => {
    const r = this.r();
    if (!r || r.comEstrategias.pontos.length < 2) return null;
    const emReais = this.modoGrafico() === 'brl';
    const datas = r.comEstrategias.pontos.map((p) => p.data);
    const partida = r.comEstrategias.pontos[0]?.valor ?? r.capitalInicial;
    // Aportes/retiradas de cada intervalo (o que o patrimônio mudou além do rendimento): em R$, as três linhas os recebem
    const com = r.comEstrategias.pontos;
    const fluxos = new Map<string, number>();
    for (let i = 1; i < com.length; i++) fluxos.set(com[i].data, com[i].valor - (com[i - 1].valor * com[i].cota) / com[i - 1].cota);
    // % = cota − 100; R$ = partida rendendo como a série + os mesmos aportes (assim as linhas são comparáveis)
    const mapa = (pts: { data: string; cota: number }[]) => {
      const m = new Map(pts.map((p) => [p.data, p.cota]));
      if (!emReais) return datas.map((d) => { const c = m.get(d); return c === undefined ? null : c - 100; });
      let v = partida;
      let cAnt: number | undefined;
      return datas.map((d, i) => {
        const c = m.get(d);
        if (c === undefined) return null;
        if (i > 0 && cAnt !== undefined) v = (v * c) / cAnt + (fluxos.get(d) ?? 0);
        cAnt = c;
        return v;
      });
    };
    const valores = new Map(r.comEstrategias.pontos.map((p) => [p.data, p.valor]));
    return {
      type: 'line' as const,
      data: {
        labels: datas.map((d) => d.split('-').reverse().join('/')),
        datasets: [
          ...(this.comEstrategias()
            ? [
                { label: 'Com as estratégias', data: mapa(r.comEstrategias.pontos), borderColor: CORES[0], backgroundColor: CORES[0], borderWidth: 3, pointRadius: 0, tension: 0.1 },
                { label: 'Sem estratégias (manter)', data: mapa(r.semEstrategias.pontos), borderColor: GRAFICO.referencia, backgroundColor: GRAFICO.referencia, borderWidth: 2, pointRadius: 0, tension: 0.1, borderDash: [6, 3] },
              ]
            : [{ label: 'Carteira', data: mapa(r.semEstrategias.pontos), borderColor: CORES[0], backgroundColor: CORES[0], borderWidth: 3, pointRadius: 0, tension: 0.1 }]),
          { label: 'CDI', data: mapa(r.cdi), borderColor: GRAFICO.cdi, backgroundColor: GRAFICO.cdi, borderWidth: 1.5, pointRadius: 0, tension: 0.1, borderDash: [2, 3], spanGaps: true },
        ],
      },
      options: {
        interaction: { mode: 'index' as const, intersect: false },
        plugins: {
          tooltip: {
            callbacks: {
              label: (c: { dataset: { label?: string }; parsed: { y: number }; dataIndex: number }) =>
                emReais
                  ? ` ${c.dataset.label}: ${fmtBRL(c.parsed.y)}`
                  : ` ${c.dataset.label}: ${(c.parsed.y >= 0 ? '+' : '') + c.parsed.y.toFixed(2).replace('.', ',')}%` +
                    (c.dataset.label === 'Com as estratégias' || c.dataset.label === 'Carteira' ? ` · ${fmtBRL(valores.get(datas[c.dataIndex]))}` : ''),
            },
          },
        },
        scales: {
          x: { ticks: { maxTicksLimit: 8 } },
          y: {
            ticks: {
              callback: (v: number | string) => {
                const n = Number(v);
                return emReais
                  ? (valoresOcultos() ? '' : Math.abs(n) >= 1000 ? `R$ ${(n / 1000).toFixed(0)} mil` : fmtBRL(n))
                  : `${n > 0 ? '+' : ''}${n.toFixed(0)}%`;
              },
            },
          },
        },
      },
    };
  });
}
