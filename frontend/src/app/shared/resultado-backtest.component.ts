import { Component, computed, input, signal } from '@angular/core';
import { valoresOcultos } from '../core/privacidade';
import { baixarArquivo, Coluna, copiarTexto, dataBr as dataTxt, nomeArquivo, numBr, tabelaCSV, tabelaTSV } from './exportar';
import { NOME_PARTIDA, ResultadoBacktest } from '../core/laboratorio';
import { ContextoRelatorio, gerarRelatorioBacktest, verificarBacktest } from './relatorio-backtest';
import { fmtBRL, FORMATOS, sinalClasse } from '../core/formatos';
import { FolhaComponent } from '../ui/folha.component';
import { GraficoComponent } from './grafico.component';
import { GRAFICO, paleta } from '../core/tema';
import { linhasOperacoes, LinhaOperacao } from './operacoes-backtest';
import { OperacoesBacktestComponent } from './operacoes-backtest.component';
import { barras, sinaisDoTeste } from './veredito-backtest';
import { EvolucaoAtivosComponent, PrecosOperacoesComponent, ResultadoAtivosComponent } from './evolucao-ativos.component';

/** Resultado de um backtest: indicadores, gráfico, estratégias, operações e conferência dos dados. */
@Component({
  selector: 'app-resultado-backtest',
  imports: [FolhaComponent, GraficoComponent, EvolucaoAtivosComponent, ResultadoAtivosComponent, PrecosOperacoesComponent, OperacoesBacktestComponent, ...FORMATOS],
  template: `
      @if (r(); as r) {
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

        @if (comEstrategias()) {
          <section class="card veredito" aria-label="Resultado do teste">
            <p class="frase">As estratégias renderam</p>
            <p class="destaque-num" [class]="cls(diferenca())">{{ pp(abs(diferenca() ?? 0), false) }} <span>{{ (diferenca() ?? 0) >= 0 ? 'a mais' : 'a menos' }} que não mexer</span></p>
            <div class="barras">
              @for (b of comparacao(); track b.rotulo) {
                <span>{{ b.rotulo }}</span><i><b [class]="b.classe" [style.margin-left.%]="b.esquerda" [style.width.%]="b.largura"></b></i><strong [class]="cls(b.valor)">{{ b.valor | pct: true }}</strong>
              }
            </div>
            <p class="de-para">{{ r.capitalInicial | brl }} → <b>{{ r.patrimonioFinal | brl }}</b>@if (r.precisao.aportesEstrategias) { <span> com {{ r.precisao.aportesEstrategias | brl }} de aportes</span> }</p>
          </section>

          <section class="card sinais" aria-label="Sinais para decidir">
            <div class="cab"><h2>Vale usar?</h2><strong>{{ aFavor() }} de {{ sinais().length }} a favor</strong></div>
            <ul>
              @for (s of sinais(); track s.id) {
                <li [class.ok]="s.ok"><span class="marca" [attr.aria-label]="s.ok ? 'A favor' : 'Contra'">{{ s.ok ? '✓' : '✕' }}</span><span>{{ s.rotulo }}</span>
                  <strong>@switch (s.id) {
                    @case ('queda') { {{ s.com | pct }} <small>contra {{ s.ref | pct }}</small> }
                    @case ('metades') { {{ pp(s.com) }} <small>e</small> {{ pp(s.ref) }} }
                    @default { {{ pp(s.com - s.ref) }} }
                  }</strong></li>
              }
            </ul>
            @if (vendas() < 10) { <p class="atencao">Só {{ vendas() | plural: 'venda' : 'vendas' }} no período: amostra pequena. Teste um período maior.</p> }
            @if (verificacoes(); as v) { @if (v.falhas) { <button class="btn-link pequeno" type="button" (click)="verConferencia.set(true)">{{ v.falhas | plural: 'verificação dos dados' : 'verificações dos dados' }} para revisar ›</button> } }
          </section>
        } @else {
          <section class="card veredito" aria-label="Resultado do teste">
            <p class="frase">Sem estratégias, a carteira rendeu</p>
            <p class="destaque-num" [class]="cls(r.semEstrategias.metricas?.rentabilidade)">{{ r.semEstrategias.metricas?.rentabilidade | pct: true }}</p>
            <div class="barras">
              @for (b of comparacao(); track b.rotulo) {
                <span>{{ b.rotulo }}</span><i><b [class]="b.classe" [style.margin-left.%]="b.esquerda" [style.width.%]="b.largura"></b></i><strong [class]="cls(b.valor)">{{ b.valor | pct: true }}</strong>
              }
            </div>
            <p class="de-para">{{ r.capitalInicial | brl }} → <b>{{ r.patrimonioFinal | brl }}</b></p>
          </section>
        }

        <section class="card evolucao" aria-label="Evolução">
                <div class="cab-grafico"><h2>Evolução</h2>
                  <div class="modo" role="group" aria-label="Mostrar o gráfico em">
                    <button type="button" [class.ativo]="modoGrafico() === 'pct'" [attr.aria-pressed]="modoGrafico() === 'pct'" (click)="modoGrafico.set('pct')">%</button>
                    <button type="button" [class.ativo]="modoGrafico() === 'brl'" [attr.aria-pressed]="modoGrafico() === 'brl'" (click)="modoGrafico.set('brl')">R$</button>
                  </div></div>
        @if (grafico(); as cfg) { <app-grafico [config]="cfg" [altura]="240" /> }
        </section>

        @if (r.operacoes.length) {
          <section class="historia" aria-label="Operações"><app-operacoes-backtest [r]="r" /></section>
        } @else if (comEstrategias()) { <p class="card vazio">As regras não dispararam nenhuma operação no período.</p> }

        <section class="detalhes" aria-label="Detalhes do teste">
          @for (s of secoes(); track s.id) {
            <div class="card secao">
              <button type="button" class="secao-cab" [attr.aria-expanded]="aberta() === s.id" (click)="aberta.set(aberta() === s.id ? null : s.id)"><strong>{{ s.rotulo }}</strong><span>{{ s.resumo }}</span><i aria-hidden="true">⌄</i></button>
              @if (aberta() === s.id) { <div class="secao-corpo">
                @switch (s.id) {
                  @case ('estrategias') {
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
            <h3>Resultado final</h3>
            <app-resultado-ativos [dados]="r.evolucaoAtivos" />
            <h3 style="margin-top: 16px">Preço e operações</h3>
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
                  @case ('precisao') {
        <p class="pequeno suave resultado-periodo" style="margin: 0 0 10px">{{ r.inicio | dataBr }} a {{ r.fim | dataBr }} · nada foi gravado
          @if (r.avisos.length) { <button class="btn-link" type="button" (click)="verAvisos.set(true)">{{ r.avisos.length | plural: 'aviso' : 'avisos' }}</button> }</p>
        <div class="barra-relatorio">
            <details class="resultado-relatorio-acoes">
              <summary class="btn btn-mini">Exportar</summary>
              <div class="acoes">
                <button class="btn btn-mini" type="button" (click)="copiarTabela()" [disabled]="!r.operacoes.length">Copiar tabela</button>
                <button class="btn btn-mini" type="button" (click)="copiarComResumo()">Copiar com resumo</button>
                <button class="btn btn-mini" type="button" (click)="baixarCsv()" [disabled]="!r.operacoes.length">Baixar CSV</button>
                @if (copiado(); as c) { <span class="pequeno pos">{{ c }}</span> }
              </div>
            </details>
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
              </div> }
            </div>
          }
        </section>
      }
  `,
  styles: `
    :host { display:grid; grid-template-columns:minmax(0,1fr); gap:10px; min-width:0; }
    @media (min-width:900px) {
      :host { grid-template-columns:minmax(0,1fr) minmax(0,1fr); }
      .evolucao,.historia,.detalhes,.vazio { grid-column:1 / -1; }
    }
    .card { margin:0; min-width:0; }
    h2 { margin:0; font-size:15px; }
    .veredito p { margin:0; }
    .frase,.de-para { color:var(--cor-texto-suave); font-size:13px; } .de-para b { color:var(--cor-texto); }
    .destaque-num { font-size:28px; font-weight:750; line-height:1.2; letter-spacing:-.02em; font-variant-numeric:tabular-nums; }
    .destaque-num span { font-size:14px; font-weight:500; letter-spacing:0; color:var(--cor-texto-medio); }
    .barras { display:grid; grid-template-columns:auto minmax(0,1fr) auto; align-items:center; gap:8px 10px; margin:12px 0 10px; font-size:13px; }
    .barras span { color:var(--cor-texto-medio); } .barras strong { text-align:right; font-variant-numeric:tabular-nums; }
    .barras i { display:block; height:10px; border-radius:3px; background:var(--cor-neutro-suave); overflow:hidden; }
    .barras b { display:block; height:100%; border-radius:3px; }
    .barras .com { background:var(--grafico-1); } .barras .sem { background:var(--grafico-referencia); } .barras .cdi { background:var(--grafico-cdi); }
    .sinais .cab { display:flex; justify-content:space-between; align-items:baseline; gap:8px; } .sinais .cab strong { font-size:13px; color:var(--cor-texto-medio); }
    .sinais ul { list-style:none; margin:6px 0 0; padding:0; }
    .sinais li { display:grid; grid-template-columns:20px minmax(0,1fr) auto; align-items:center; gap:8px; padding:8px 0; font-size:13px; }
    .sinais li + li { border-top:1px solid var(--cor-borda); }
    .sinais li strong { text-align:right; font-variant-numeric:tabular-nums; } .sinais small { font-weight:400; color:var(--cor-texto-suave); font-size:11px; }
    .marca { display:grid; place-items:center; width:20px; height:20px; border-radius:50%; font-size:11px; font-weight:800; background:var(--cor-negativo-suave); color:var(--cor-negativo-texto); }
    .ok .marca { background:var(--cor-positivo-suave); color:var(--cor-positivo-texto); }
    .atencao { margin:6px 0 0; padding:7px 10px; border-radius:var(--raio-p); background:var(--cor-alerta-suave); color:var(--cor-atencao-texto); font-size:12px; }
    .detalhes { display:grid; gap:8px; min-width:0; } .secao { padding:0; overflow:hidden; }
    .secao-cab { display:flex; align-items:center; gap:10px; width:100%; min-height:48px; padding:8px 14px; border:0; background:none; color:inherit; font:inherit; text-align:left; cursor:pointer; }
    .secao-cab span { flex:1; min-width:0; text-align:right; color:var(--cor-texto-suave); font-size:12px; } .secao-cab i { font-style:normal; color:var(--cor-texto-suave); transition:transform .15s; }
    .secao-cab[aria-expanded=true] i { transform:rotate(180deg); }
    .secao-corpo { padding:4px 14px 14px; min-width:0; }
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
    @media (max-width:600px) {
      .secao-corpo .tabela-wrap { width:100%; max-width:100%; margin:0; padding:0; overflow-x:hidden; touch-action:pan-y; }
      .secao-corpo .tabela-wrap table { width:100%; max-width:100%; table-layout:fixed; }
      .secao-corpo .tabela-wrap th,.resultado-painel-conteudo .tabela-wrap td { padding:6px 4px; white-space:normal; overflow-wrap:anywhere; font-size:11px; }
      .secao-corpo .tabela-wrap th:first-child,.resultado-painel-conteudo .tabela-wrap td:first-child { position:static; max-width:none; box-shadow:none; }
      .barra-relatorio { flex:none; padding:4px 8px; margin-bottom:3px; }
      .barra-relatorio > span { font-size:11px; }
      .barra-relatorio > span > .suave { display:none; }
      .resultado-periodo { margin-bottom:3px!important; font-size:11px; }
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

  private readonly colunas: Coluna<LinhaOperacao<ResultadoBacktest['operacoes'][number]>>[] = [
    { titulo: 'Data', valor: (l) => dataTxt(l.op.data) },
    { titulo: 'Operação', valor: (l) => this.nomeOp[l.op.tipo] ?? l.op.tipo },
    { titulo: 'Ativo', valor: (l) => l.op.ticker },
    { titulo: 'Quantidade', valor: (l) => (l.op.quantidade ? numBr(l.op.quantidade, 4).replace(/,?0+$/, '') : '') },
    { titulo: 'Preço', valor: (l) => numBr(l.op.preco) },
    { titulo: 'Preço médio de compra', valor: (l) => numBr(l.precoCompra) },
    { titulo: 'Valor', valor: (l) => numBr(l.op.valor) },
    { titulo: 'Custos', valor: (l) => numBr(l.op.taxas) },
    { titulo: 'Lucro', valor: (l) => numBr(l.op.lucro) },
    { titulo: 'Lucro %', valor: (l) => (l.percentual === null ? '' : numBr(l.percentual * 100)) },
    { titulo: 'Lucro acumulado', valor: (l) => (l.op.lucro === null ? '' : numBr(l.acumulado)) },
    { titulo: 'Estratégia', valor: (l) => l.op.estrategia },
    { titulo: 'Motivo', valor: (l) => l.op.motivo },
  ];

  private avisar(texto: string) {
    this.copiado.set(texto);
    setTimeout(() => this.copiado.set(null), 2500);
  }
  /** Do mais antigo para o mais novo (melhor para analisar). */
  private ops() {
    return linhasOperacoes(this.r()?.operacoes ?? []);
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
  protected readonly aberta = signal<'estrategias' | 'ativos' | 'precisao' | null>(null);
  protected readonly secoes = computed(() => {
    const r = this.r();
    const n = (x: number, um: string, varios: string) => `${x} ${x === 1 ? um : varios}`;
    return [
      ...(this.comEstrategias() ? [{ id: 'estrategias' as const, rotulo: 'Por estratégia', resumo: n(r!.estrategias.length, 'estratégia', 'estratégias') }] : []),
      { id: 'ativos' as const, rotulo: 'Por ativo', resumo: n(r?.precisao.porAtivo.length ?? 0, 'ativo', 'ativos') },
      { id: 'precisao' as const, rotulo: 'Dados e exportação', resumo: this.alertasDados() ? n(this.alertasDados(), 'alerta de cotação', 'alertas de cotação') : 'custos, conferência, CSV' },
    ];
  });
  protected readonly sinais = computed(() => (this.r() ? sinaisDoTeste(this.r()!) : []));
  protected readonly aFavor = computed(() => this.sinais().filter((s) => s.ok).length);
  protected readonly vendas = computed(() => (this.r()?.operacoes ?? []).filter((o) => o.lucro !== null).length);
  /** Os três caminhos do mesmo dinheiro no período. */
  protected readonly comparacao = computed(() => {
    const com = this.r()?.comEstrategias.metricas;
    const sem = this.r()?.semEstrategias.metricas;
    const l = [
      ...(this.comEstrategias() ? [{ rotulo: 'Com estratégias', classe: 'com', valor: com?.rentabilidade ?? 0 }] : []),
      { rotulo: this.comEstrategias() ? 'Não mexer' : 'Carteira', classe: 'sem', valor: sem?.rentabilidade ?? 0 },
      { rotulo: 'CDI', classe: 'cdi', valor: (com ?? sem)?.cdiPeriodo ?? 0 },
    ];
    const b = barras(l.map((x) => x.valor));
    return l.map((x, i) => ({ ...x, ...b[i] }));
  });
  /** Saltos e lacunas nas cotações (aparecem como alerta na aba). */
  protected readonly alertasDados = computed(() => (this.r()?.auditoria.saltos.length ?? 0) + (this.r()?.auditoria.lacunas.length ?? 0));
  protected readonly abs = Math.abs;
  protected readonly nomePartida = NOME_PARTIDA;

  /** Houve estratégias na simulação (senão é só a carteira de partida mantida). */
  protected readonly estrategiasOrdenadas = computed(() => [...(this.r()?.estrategias ?? [])].sort((a, b) => b.lucroRealizado - a.lucroRealizado));
  protected readonly comEstrategias = computed(() => (this.r()?.estrategias.length ?? 0) > 0);

  /** Data da primeira operação feita por alguma estratégia. */
  protected readonly primeiraOp = computed(() => {
    const ops = this.r()?.operacoes ?? [];
    return ops.length ? ops.map((o) => o.data).sort()[0] : null;
  });

  protected pp(x: number, sinal = true): string {
    return `${sinal && x >= 0 ? '+' : ''}${(x * 100).toFixed(2).replace('.', ',')} p.p.`;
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
                { label: 'Com as estratégias', data: mapa(r.comEstrategias.pontos), borderColor: paleta()[0], backgroundColor: paleta()[0], borderWidth: 3, pointRadius: 0, tension: 0.1 },
                { label: 'Não mexer', data: mapa(r.semEstrategias.pontos), borderColor: GRAFICO.referencia, backgroundColor: GRAFICO.referencia, borderWidth: 2, pointRadius: 0, tension: 0.1, borderDash: [6, 3] },
              ]
            : [{ label: 'Carteira', data: mapa(r.semEstrategias.pontos), borderColor: paleta()[0], backgroundColor: paleta()[0], borderWidth: 3, pointRadius: 0, tension: 0.1 }]),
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
