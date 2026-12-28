import { PainelRecolhivelComponent } from '../ui/painel-recolhivel.component';
import { recurso } from '../core/atualizacao';
import { Component, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { API, ApiService, msgErro, resumoCotacoes } from '../core/api.service';
import { Ativo, CarteiraResp, Cotacao, NOME_TIPO, PeriodoId, PosicaoPeriodo, RelatorioIR, TipoAtivo, TIPOS_ATIVO } from '../core/models';
import { calcularMetaAnual } from '../core/meta-anual';
import { Opcao } from '../core/periodo';
import { TelaService } from '../core/tela.service';
import { EstadoComponent } from '../ui/estado.component';
import { FolhaComponent } from '../ui/folha.component';
import { SegmentosComponent } from '../ui/segmentos.component';
import { LinhaPosicaoComponent } from '../features/carteira/linha-posicao.component';
import { ResumoPatrimonioComponent } from '../features/carteira/resumo-patrimonio.component';
import { RentabilidadeComponent } from '../shared/rentabilidade.component';
import { FORMATOS, hojeISO, sinalClasse } from '../core/formatos';
import { IconeComponent } from '../ui/icone.component';
import { AlocacaoComponent, FatiaAlocacao } from '../features/carteira/alocacao.component';
import { EvolucaoPatrimonioComponent } from '../features/carteira/evolucao-patrimonio.component';
import { fotoDaCarteira, metricasDoPeriodo, noPeriodo } from '../core/contratos.adaptadores';

type Coluna = keyof PosicaoPeriodo;

const CHAVE_PERIODO = 'carteira-periodo';
type AbaCarteira = 'ativos' | 'classes' | 'rentabilidade';
function abaInicial(): AbaCarteira {
  const a = new URLSearchParams(location.search).get('aba');
  return a === 'rentabilidade' || a === 'carteira' ? 'rentabilidade' : a === 'classes' ? a : 'ativos'; // 'carteira' era a aba Resumo
}
const IDS_PERIODO: PeriodoId[] = ['mes', 'mes_anterior', '3m', '6m', '12m', 'ano', 'total'];
const LEGENDA_PERIODO: Record<PeriodoId, string> = { mes: 'no mês', mes_anterior: 'no mês anterior', '3m': 'em 3 meses', '6m': 'em 6 meses', '12m': 'em 12 meses', ano: 'no ano', total: 'desde a compra' };
function periodoInicial(): PeriodoId {
  const daUrl = new URLSearchParams(location.search).get('periodo');
  const salvo = localStorage.getItem(CHAVE_PERIODO);
  return ([daUrl, salvo].find((x) => IDS_PERIODO.includes(x as PeriodoId)) as PeriodoId | undefined) ?? 'total';
}

@Component({
  selector: 'app-carteira',
  imports: [PainelRecolhivelComponent, RouterLink, EstadoComponent, FolhaComponent, SegmentosComponent, LinhaPosicaoComponent, ResumoPatrimonioComponent, RentabilidadeComponent, IconeComponent, AlocacaoComponent, EvolucaoPatrimonioComponent, ...FORMATOS],
  host: { '(document:click)': 'popAberto.set(null)', '(document:keydown.escape)': 'popAberto.set(null)' },
  template: `
    <header class="page-header cabecalho-tela so-desktop">
      <div><h1>Carteira</h1><p class="suave">@if (precosDe(); as h) { <span title="Hora da cotação mais antiga entre os ativos abertos (o servidor busca a cada 30 min no pregão)">Preços das {{ h }}</span> }</p></div>
      <div class="acoes so-desktop">
        <button class="btn btn-primario" type="button" (click)="atualizarCotacoes()" [disabled]="atualizando()">
          <svg appIcone="atualizar" class="ico" [class.girando]="atualizando()"></svg>{{ atualizando() ? 'Atualizando…' : 'Atualizar cotações' }}
        </button>
        <div class="pop-ancora">
          <button class="btn btn-quadrado" type="button" aria-label="Mais opções" (click)="$event.stopPropagation(); popAberto.set(popAberto() === 'topo' ? null : 'topo')"><svg appIcone="opcoes" class="ico pontos"></svg></button>
          @if (popAberto() === 'topo') {
            <div class="pop" role="menu">
              <button type="button" (click)="folha.set('numeros')">Como ler os números</button>
              <button type="button" (click)="folha.set('removidos')">Ativos removidos <small>{{ removidos().length }}</small></button>
              @if (res.value()?.avisos?.length) { <button type="button" (click)="folha.set('avisos')">Avisos do histórico <small>{{ res.value()!.avisos.length }}</small></button> }
              <a routerLink="/movimentacoes">Ver extrato (movimentações)</a>
              <a routerLink="/importar">Importar extrato da B3</a>
            </div>
          }
        </div>
      </div>
    </header>

    <app-estado [carregando]="res.isLoading() && !res.value()" [erro]="res.error()" />

    @if (res.value(); as r) {
      <div class="barra-abas barra-carteira">
        <nav class="abas-linha" aria-label="Visões da carteira">
          @for (a of abas; track a.id) {
            <button type="button" [class.ativa]="aba() === a.id" [attr.aria-pressed]="aba() === a.id" (click)="trocarAba(a.id)">{{ a.rotulo }}</button>
          }
        </nav>
      </div>

      @if (aba() === 'rentabilidade') {
        <!-- 2. Desempenho: o único bloco que responde ao período -->
        <app-painel-recolhivel chave="carteira-desempenho" titulo="Desempenho"><ng-template><section class="desempenho">
          <header class="desempenho-topo">

            <app-segmentos class="segmentos-compactos" rotulo="Período" [opcoes]="periodosCurtos" [valor]="periodo()" (valorChange)="trocarPeriodo($event)" />
          </header>
          @if (metricas(); as m) {
            <div class="resultado">
              <span class="rotulo-suave">Resultado {{ legendaPeriodo() }}</span>
              <b [class]="cls(m.pnl)">{{ m.pnl | brl: true }}@if (m.return !== null) { <small>· {{ m.return | pct: true }}</small> }</b>
            </div>
            <div class="faixa faixa-clara">
              <div><span>Resultado em vendas</span><b [class]="cls(m.realizedPnl)">{{ m.realizedPnl | brl: true }}</b></div>
              <div><span>Proventos</span><b>{{ m.dividends | brl }}</b></div>
              @if (r.periodo.inicio) { <div class="so-desktop-bloco"><span>Período</span><b>{{ r.periodo.inicio | dataBr }} a {{ r.periodo.fim ? (r.periodo.fim | dataBr) : 'hoje' }}</b></div> }
            </div>
            @if (m.missingHistory.length) {
              <p class="pequeno aviso-historico">Resultado parcial: {{ m.missingHistory.length | plural: 'ativo sem histórico' : 'ativos sem histórico' }} de cotação no período.</p>
            }
            <details class="leitura-financeira">
              <summary>Como interpretar estes valores</summary>
              <p>O resultado considera a variação de preço e o lucro ou prejuízo realizado. Proventos são apresentados separadamente e não estão incluídos no resultado.</p>
              <p>Os valores de renda fixa e Tesouro podem depender dos registros informados e não representar o saldo atualizado da instituição.</p>
            </details>
          }
          <details class="graficos" [open]="graficosAbertos()" (toggle)="graficosAbertos.set($any($event.target).open)">
            <summary>Evolução do patrimônio</summary>
            @if (graficosAbertos()) {
              <app-evolucao-patrimonio [inicio]="r.periodo.inicio" [fim]="r.periodo.fim" [rotulo]="legendaPeriodo()" />
            }
          </details>
        </section></ng-template></app-painel-recolhivel>
        <!-- Por período, mês a mês e por ativo -->
        <app-rentabilidade serie="real" />
      }

      @if (aba() === 'ativos') {
      <app-resumo-patrimonio [dados]="r" />
      <!-- Celular: busca, classes e o que a lista mostra -->
      <div class="so-movel filtros-movel">
        <div class="busca-movel">
          <label class="busca-tabela"><svg appIcone="buscar"></svg><input type="search" aria-label="Buscar ativo" placeholder="Código ou nome" [value]="filtro()" #buscaMovel (input)="buscarAtivo(buscaMovel.value)" /></label>
          <button class="btn btn-quadrado" type="button" aria-label="Ordenar e filtrar" [class.marcado]="encerradas() || ordem().col !== 'valorMercado' || !agrupar()" (click)="folha.set('filtro')"><svg appIcone="ajustes" class="ico"></svg></button>
        </div>
        <div class="chips">
          <button class="chip" type="button" [class.ativo]="tipo() === 'TODOS'" (click)="selecionarTipo('TODOS')">Todas</button>
          @for (t of tiposPresentes(); track t) { <button class="chip" type="button" [class.ativo]="tipo() === t" (click)="selecionarTipo(t)">{{ nomeTipo[t] }}</button> }
        </div>
        <div class="linha-dupla rotulos-lista"><span>{{ linhas().length | plural: 'ativo' : 'ativos' }}</span>
          <label>Lucro <select aria-label="Período do lucro mostrado" #per (change)="trocarPeriodo($any(per.value))">@for (x of periodosLista; track x.id) { <option [value]="x.id" [selected]="x.id === periodo()">{{ x.rotulo }}</option> }</select></label></div>
      </div>
      <div class="so-movel">
        @for (g of grupos(); track g.tipo) {
          <section class="card grupo-classe">
            @if (g.tipo !== 'TODOS') {
              <button class="grupo-topo" type="button" [attr.aria-expanded]="!recolhidos().has(g.tipo)" (click)="alternarGrupo(g.tipo)">
                <i [style.background]="'var(--classe-' + g.tipo + ')'"></i>
                <span class="esq"><b>{{ nomeTipo[g.tipo] }}</b><small>{{ g.linhas.length | plural: 'ativo' : 'ativos' }} · {{ g.peso | pct }}</small></span>
                <span class="dir"><b>{{ g.mercado | brl }}</b><small [class]="cls(g.resultado)">@if (g.resultado) { {{ g.resultado | brl: true }} · {{ g.rent | pct: true }} } @else { — }</small></span>
                <svg [appIcone]="recolhidos().has(g.tipo) ? 'abaixo' : 'acima'"></svg>
              </button>
            }
            @if (g.tipo === 'TODOS' || !recolhidos().has(g.tipo)) {
              <ul class="lista-posicoes-linhas">@for (p of g.linhas; track p.ticker) { <li><app-linha-posicao [posicao]="p" /></li> }</ul>
            }
          </section>
        } @empty {
          <section class="card sem-nada">{{ filtrando() ? 'Nenhum ativo com esse filtro.' : 'Nenhum ativo na carteira.' }}<br />
            @if (filtrando()) { <button class="btn" type="button" (click)="limparFiltro()">Limpar filtro</button> } @else { <a class="btn btn-primario" routerLink="/importar">Importar da B3</a> }</section>
        }
      </div>
      <section class="card painel posicoes so-desktop">
        <header class="painel-topo so-desktop">
          <div><h2>Posições <span class="contagem">{{ linhas().length | plural: 'ativo' : 'ativos' }}</span></h2>
            <p class="pequeno suave">Resultado, %, vendas e proventos {{ legendaPeriodo() }}. O resto é de hoje.</p>
            @if (classeMarcada(); as cm) { <p class="pequeno suave">Só {{ nomeTipo[cm] }} · <button class="btn-link" type="button" (click)="tipo.set('TODOS')">ver todas as classes</button></p> }</div>
          <div class="ferramentas">
            <div class="chips chips-compactos">
              <button class="chip" [class.ativo]="tipo() === 'TODOS'" (click)="selecionarTipo('TODOS')">Todos</button>
              @for (t of tiposPresentes(); track t) { <button class="chip" [class.ativo]="tipo() === t" (click)="selecionarTipo(t)">{{ nomeTipo[t] }}</button> }
            </div>
            <app-segmentos class="segmentos-compactos" rotulo="Período do resultado" [opcoes]="periodosCurtos" [valor]="periodo()" (valorChange)="trocarPeriodo($event)" />
            <label class="busca-tabela"><svg appIcone="buscar"></svg><input type="search" placeholder="Buscar ativo…" #busca [value]="filtro()" (input)="buscarAtivo(busca.value)" /></label>
            <label class="check interruptor" title="Mostrar posições encerradas"><input type="checkbox" [checked]="encerradas()" #chk (change)="alternarEncerradas(chk.checked)" /> Encerradas</label>
          </div>
        </header>
        @if (filtrando()) {
          <div class="titulo-lista"><span class="pequeno suave">{{ resumoFiltro() }}</span><button class="btn-link pequeno" type="button" (click)="limparFiltro()">Limpar</button></div>
        }

        @if (linhas().length) {
          <div class="tabela-wrap so-desktop">
            <table class="tabela-densa">
              <thead>
                <tr>
                  @for (c of colunas; track c.k) {
                    <th class="ordena" [class.num]="c.num" [class.ordenada]="ordem().col === c.k" [attr.aria-sort]="ordem().col === c.k ? (ordem().dir === 1 ? 'ascending' : 'descending') : 'none'">
                      <button type="button" class="ordenar-coluna" (click)="ordenar(c.k)">{{ c.t }}<svg [appIcone]="ordem().col !== c.k ? 'ordenar' : ordem().dir === 1 ? 'acima' : 'abaixo'" class="seta"></svg></button>
                    </th>
                  }
                  <th aria-label="Ações"></th>
                </tr>
              </thead>
              <tbody>
                @for (p of linhas(); track p.ticker) {
                  <tr [class.inativa]="p.quantidade <= 0">
                    <td class="cel-ativo">
                      <a class="ativo-id" [routerLink]="['/carteira', p.ticker]">
                        <span class="sigla t-{{ p.tipo }}">{{ p.ticker.slice(0, 2) }}</span>
                        <span class="ativo-texto"><b>{{ p.ticker }}</b>@if (p.nome) { <small class="nome" [title]="p.nome">{{ p.nome }}</small> }</span>
                      </a>
                    </td>
                    <td class="num">{{ ehRendaFixa(p) || !p.quantidade ? '—' : (p.quantidade | qtd) }}</td>
                    <td class="num">{{ ehRendaFixa(p) ? '—' : (p.precoMedio | brl) }}</td>
                    <td class="num">
                      @if (p.quantidade > 0 && !ehRendaFixa(p)) {
                        <input class="cot" type="number" step="0.01" min="0" #c [value]="p.cotacao ?? ''" placeholder="—" title="Edite e tecle Enter para salvar"
                          (change)="salvarCotacao(p.ticker, c.value)" />
                        @if (cotacoes().get(p.ticker); as q) { <small class="hora-cot" [title]="'Fonte: ' + q.fonte">{{ q.hora }}</small> }
                      } @else { — }
                    </td>
                    <td class="num" [class]="cls(p.variacaoDia)">{{ ehRendaFixa(p) ? '—' : (p.variacaoDia | pct: true) }}</td>
                    <td class="num forte">{{ p.valorMercado | brl }}@if (p.precoAproximado) { <span class="aprox" title="Sem histórico de cotação para este período: usado o último preço de negociação. Clique em Atualizar cotações.">≈</span> }</td>
                    <td class="num" [class]="cls(p.resultadoPeriodo)">@if (p.resultadoIndisponivel) { <span class="suave" title="Sem cotação do início do período. Clique em Atualizar cotações (brapi) para buscar o histórico.">sem histórico</span> } @else { {{ p.resultadoPeriodo | brl: true }} }</td>
                    <td class="num">
                      @if (p.resultadoIndisponivel || !((p.quantidadePeriodo > 0 || p.valorInicio > 0) && !ehRendaFixa(p))) { <span class="suave">—</span> }
                      @else { <span class="variacao-pilula" [class]="cls(p.rentabilidadePeriodo)">{{ p.rentabilidadePeriodo | pct: true }}</span> }
                    </td>
                    <td class="num" [class]="cls(p.realizadoPeriodo)">{{ p.realizadoPeriodo | brl: true }}</td>
                    <td class="num">{{ p.proventosPeriodo | brl }}</td>
                    <td class="num">
                      @if (p.quantidade > 0) {
                        <span class="peso"><span>{{ p.participacao | pct }}</span><i><b [style.width.%]="pesoRelativo(p.participacao)"></b></i></span>
                      } @else { — }
                    </td>
                    <td class="cel-menu">
                      <div class="pop-ancora">
                        <button class="btn-icone pequeno-icone" type="button" [attr.aria-label]="'Opções de ' + p.ticker" (click)="$event.stopPropagation(); popAberto.set(popAberto() === p.ticker ? null : p.ticker)"><svg appIcone="menu" class="pontos"></svg></button>
                        @if (popAberto() === p.ticker) {
                          <div class="pop" role="menu">
                            <a [routerLink]="['/carteira', p.ticker]">Ver detalhes do ativo</a>
                            <button type="button" class="perigo" (click)="remover(p.ticker)">Remover da carteira</button>
                          </div>
                        }
                      </div>
                    </td>
                  </tr>
                }
              </tbody>
              <tfoot class="total-escuro">
                <tr>
                  <td>Total · {{ linhas().length | plural: 'ativo' : 'ativos' }}</td><td></td><td class="num total-custo" title="Custo">custo {{ totais().custo | brl }}</td><td></td><td class="num" [class]="cls(r.dia?.variacao)">{{ filtrando() ? '' : (r.dia?.variacao | pct: true) }}</td>
                  <td class="num">{{ totais().mercado | brl }}</td>
                  <td class="num" [class]="cls(totais().resultado)">{{ totais().resultado | brl: true }}</td>
                  <td class="num" [class]="cls(totais().rent)">{{ totais().rent === null ? '—' : (totais().rent | pct: true) }}</td>
                  <td class="num" [class]="cls(totais().realizado)">{{ totais().realizado | brl: true }}</td>
                  <td class="num">{{ totais().proventos | brl }}</td>
                  <td class="num">{{ totais().peso | pct }}</td><td></td>
                </tr>
              </tfoot>
            </table>
          </div>
          <details class="nota pequeno suave so-desktop">
            <summary>Como ler os números</summary>
            <strong>{{ r.periodo.rotulo }}</strong>@if (r.periodo.inicio) { ({{ r.periodo.inicio | dataBr }} a {{ r.periodo.fim ? (r.periodo.fim | dataBr) : 'hoje' }}) }:
            @if (r.periodo.id === 'total') { custo, valor e resultado são os de hoje. }
            @else {
              custo e valor de mercado são os do <em>fim</em> do período; Resultado é a variação do resultado não realizado desde o início;
              % é (Resultado + Realizado) ÷ (valor no início + compras no período). Resultado + Realizado + Proventos = ganho total no período.
              @if (r.semHistorico.length) { <span class="aprox">≈</span> {{ r.semHistorico.length | plural: 'ativo' : 'ativos' }} sem histórico de cotação neste período — resultado do período não calculado (o total acima exclui esses ativos). O histórico é buscado automaticamente; se persistir, clique em "Atualizar cotações (brapi)". }
            }
            Edite a cotação direto na tabela (Enter ou sair do campo para salvar). Renda fixa da B3 (CDB, LCI…) vale pelo último preço unitário conhecido (aplicação ou resgate); a quantidade em unidades não tem significado de preço, por isso não aparece.
            O rodapé soma as linhas mostradas (filtro e busca); o resumo no topo inclui também posições encerradas no realizado e nos proventos.
          </details>
        } @else {
          <div class="sem-nada">{{ filtrando() ? 'Nenhum ativo com esse filtro.' : 'Nenhum ativo na carteira.' }}<br />
            @if (filtrando()) { <button class="btn" type="button" (click)="limparFiltro()">Limpar filtro</button> } @else { <a class="btn btn-primario" routerLink="/importar">Importar da B3</a> }</div>
        }
      </section>
      }


      @if (aba() === 'classes' && porClasse().length) {
        <section class="card painel classes">
          @if (alocacao().length) { <app-alocacao [classes]="alocacao()" [marcada]="classeMarcada()" (escolher)="filtrarClasse($event)" /> }
          <ul class="lista-classes so-movel">
            @for (c of porClasse(); track c.tipo) {
              <li>
                <button class="btn-linha" type="button" (click)="filtrarClasse(c.tipo)">
                  <span class="badge t-{{ c.tipo }}">{{ nomeTipo[c.tipo] }}</span>
                  <span class="pequeno suave">{{ c.ativos | plural: 'ativo' : 'ativos' }}</span>
                  <span class="num">{{ c.mercado | brl }}</span>
                </button>
                <div class="barra"><span [style.width.%]="(c.peso ?? 0) * 100" [style.background]="'var(--classe-' + c.tipo + ')'"></span></div>
                <div class="pequeno linha-dupla"><span class="suave">{{ c.peso | pct }} da carteira</span>
                  <span [class]="cls(c.resultado)">{{ c.resultado | brl: true }} · {{ c.rent === null ? '—' : (c.rent | pct: true) }}</span></div>
              </li>
            }
          </ul>
          <div class="tabela-wrap so-desktop"><table class="tabela-densa">
            <thead><tr>
              <th>Classe</th><th class="num">Valor de mercado</th><th class="num">Custo</th><th class="num">Resultado</th><th class="num">%</th>
              <th class="num">Realizado</th><th class="num">Proventos</th><th class="num">% cart.</th>
            </tr></thead>
            <tbody>
              @for (c of porClasse(); track c.tipo) {
                <tr>
                  <td><button class="btn-link" type="button" (click)="filtrarClasse(c.tipo)"><span class="badge t-{{ c.tipo }}">{{ nomeTipo[c.tipo] }}</span></button> <span class="pequeno suave">{{ c.ativos | plural: 'ativo' : 'ativos' }}</span></td>
                  <td class="num forte">{{ c.mercado | brl }}</td><td class="num">{{ c.custo | brl }}</td>
                  <td class="num" [class]="cls(c.resultado)">{{ c.resultado | brl: true }}</td>
                  <td class="num"><span class="variacao-pilula" [class]="cls(c.rent)">{{ c.rent === null ? '—' : (c.rent | pct: true) }}</span></td>
                  <td class="num" [class]="cls(c.realizado)">{{ c.realizado | brl: true }}</td>
                  <td class="num">{{ c.proventos | brl }}</td>
                  <td class="num"><span class="peso"><span>{{ c.peso | pct }}</span><i><b [style.width.%]="(c.peso ?? 0) * 100"></b></i></span></td>
                </tr>
              }
            </tbody>
            @if (resumo(); as s) {
              <tfoot class="total-escuro"><tr>
                <td>Total</td><td class="num">{{ s.mercado | brl }}</td><td class="num">{{ s.custo | brl }}</td>
                <td class="num" [class]="cls(s.resultado)">{{ s.resultado | brl: true }}</td>
                <td class="num" [class]="cls(s.rent)">{{ s.rent === null ? '—' : (s.rent | pct: true) }}</td>
                <td class="num" [class]="cls(s.realizado)">{{ s.realizado | brl: true }}</td>
                <td class="num">{{ s.proventos | brl }}</td><td class="num">100%</td>
              </tr></tfoot>
            }
          </table></div>
        </section>
      }
      @if (aba() === 'classes' && !porClasse().length) {
        <section class="card sem-nada">{{ tipo() !== 'TODOS' ? 'Uma classe está selecionada.' : 'Nenhuma classe disponível.' }}<br />@if (tipo() !== 'TODOS') { <button class="btn" type="button" (click)="limparFiltro()">Ver todas as classes</button> }</section>
      }

      @if (aba() === 'rentabilidade') {
      <app-painel-recolhivel chave="carteira-meta-anual" [titulo]="'Meta operacional · ' + anoAtual" padrao="recolhido"><ng-template><section class="meta-anual">
        <div class="meta-cabecalho"><span class="meta-alvo">Meta líquida: 24%</span></div>
        <p class="suave pequeno">Resultado de preço de ações, FIIs, ETFs e BDRs. Proventos e rendimento de CDI ficam fora.</p>
        <div class="campo meta-base"><label for="base-meta">Capital de referência no início do ano (R$)</label><input id="base-meta" type="number" min="0" step="0.01" inputmode="decimal" [value]="baseMeta() ?? ''" #baseAnual (change)="salvarBaseMeta(baseAnual.value)" placeholder="Informe o capital inicial" /></div>
        <p class="pequeno suave">Informe o capital total usado como referência, inclusive o caixa. Aportes e retiradas não são ajustados automaticamente; revise a base e interprete a porcentagem com cautela se houver movimentações.</p>
        <app-estado [carregando]="(anoRes.isLoading() && !anoRes.value()) || (irAnual.isLoading() && !irAnual.value())" [erro]="anoRes.error() || irAnual.error()" />
        @if (metaAnual(); as m) {
          @if (m.faltantes.length) {
            <p class="meta-alerta">Meta indisponível: faltam cotações confiáveis para {{ m.faltantes.join(', ') }}. Atualize o histórico e as cotações.</p>
          } @else {
            <div class="meta-numeros">
              <div><span>Resultado bruto</span><strong [class]="cls(m.bruto)">{{ m.bruto | brl: true }}</strong></div>
              <div><span>Líquido estimado</span><strong [class]="cls(m.liquido)">{{ m.liquido | brl: true }}</strong></div>
              <div><span>Progresso líquido</span><strong>@if (baseMeta(); as base) { {{ m.liquido / base | pct: true }} } @else { — }</strong></div>
              <div><span>Objetivo líquido</span><strong>@if (baseMeta(); as base) { {{ base * 0.24 | brl }} } @else { — }</strong></div>
            </div>
            <details class="leitura-financeira"><summary>Entenda o cálculo e o imposto estimado</summary>
              <p>Realizado no ano: {{ m.realizado | brl: true }}. Variação do resultado das posições no ano: {{ m.variacao | brl: true }}. As taxas registradas já entram no custo de compra e no valor de venda.</p>
              <p>IR estimado das vendas: {{ m.impostoRealizado | brl }}. IR hipotético das posições abertas: {{ m.impostoHipotetico | brl }}. O imposto das vendas inclui a parcela retida na fonte, sem descontá-la duas vezes.</p>
              <p>O IR hipotético aplica a alíquota de cada ativo ao lucro positivo acumulado desde a compra, inclusive antes deste ano. Não simula isenção, compensação de prejuízos nem custos de venda futuros. Não é imposto já pago e pode diferir do imposto efetivo. Confira a apuração fiscal.</p>
            </details>
          }
        }
      </section></ng-template></app-painel-recolhivel>
      }

      @if (folha() === 'filtro') {
        <app-folha titulo="Organizar a lista" (fechar)="folha.set(null)">
          <div class="campo"><label>Ordenar por</label><div class="chips">
            @for (c of ordensMovel; track c.k) { <button class="chip" type="button" [class.ativo]="ordem().col === c.k" (click)="ordem.set({ col: c.k, dir: c.k === 'ticker' ? 1 : -1 })">{{ c.t }}</button> }
          </div></div>
          <label class="check" style="margin-top: 14px"><input type="checkbox" [checked]="agrupar()" (change)="alternarAgrupar()" /> Agrupar por classe</label>
          <label class="check"><input type="checkbox" [checked]="encerradas()" (change)="alternarEncerradas(!encerradas())" /> Mostrar posições encerradas</label>
          <div rodape class="acoes"><button class="btn" type="button" (click)="limparFiltro()">Limpar</button><button class="btn btn-primario" type="button" (click)="folha.set(null); trocarAba('ativos')">Ver {{ linhas().length | plural: 'ativo' : 'ativos' }}</button></div>
        </app-folha>
      }
      @if (folha() === 'removidos') {
        <app-folha titulo="Ativos removidos" (fechar)="folha.set(null)">
          <p class="pequeno suave">Fora das posições e do IR. As movimentações continuam guardadas, e importar de novo não traz o ativo de volta.</p>
          <ul class="lista">
            @for (a of removidos(); track a.ticker) {
              <li><div class="item"><span class="t">{{ a.ticker }}</span><button class="btn" style="grid-row: span 2" type="button" (click)="restaurar(a.ticker)">Restaurar</button><span class="s">{{ a.nome }}</span></div></li>
            } @empty { <li class="sem-nada">Nenhum ativo removido.</li> }
          </ul>
        </app-folha>
      }
      @if (folha() === 'avisos') {
        <app-folha titulo="Avisos do histórico" (fechar)="folha.set(null)">
          <ul class="lista">@for (a of r.avisos; track $index) { <li style="padding: 12px 0">{{ a }}</li> }</ul>
        </app-folha>
      }
      @if (folha() === 'numeros') {
        <app-folha titulo="Como ler os números" (fechar)="folha.set(null)">
          <p><strong>{{ r.periodo.rotulo }}</strong>@if (r.periodo.inicio) { vai de {{ r.periodo.inicio | dataBr }} a {{ r.periodo.fim ? (r.periodo.fim | dataBr) : 'hoje' }} }.</p>
          <p>O resultado é quanto as posições variaram no período. A porcentagem soma o que você realizou em vendas e divide pelo valor no início mais as compras.</p>
          <p>Proventos aparecem à parte e não entram no resultado.</p>
          <p>A renda fixa da B3 vale pelo último preço unitário conhecido.</p>
        </app-folha>
      }
    }
  `,
  styles: `
    .barra-carteira { position: sticky; top: var(--topo); z-index: 21; background: var(--cor-superficie-solida); }
    .barra-carteira .abas-linha { flex: 1; }
    .barra-carteira button:focus-visible { outline: 2px solid var(--cor-acao-forte); outline-offset: -3px; }
    .meta-anual { border-top: 3px solid var(--cor-acao); }
    .meta-cabecalho { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; align-items: center; }
    .meta-cabecalho h2 { margin: 3px 0 0; font-size: 19px; }
    .meta-alvo { font-size: 13px; font-weight: 600; }
    .meta-base { max-width: 320px; margin: 12px 0 4px; }
    .meta-base input { width: 100%; min-height: 44px; }
    .meta-numeros { display: grid; grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); gap: 12px; margin-top: 16px; }
    .meta-numeros span, .meta-numeros strong { display: block; }
    .meta-numeros span { font-size: 12px; color: var(--cor-texto-suave); }
    .meta-numeros strong { font-size: 18px; margin-top: 3px; }
    .meta-alerta { color: var(--cor-alerta); font-size: 13px; }
    .leitura-financeira { margin-top: 12px; font-size: 13px; line-height: 1.5; color: var(--cor-texto-medio); }
    .leitura-financeira summary { cursor: pointer; color: var(--cor-acao-forte); font-weight: 600; padding: 6px 0; }
    .leitura-financeira p { margin: 6px 0; }
    .filtros-movel { margin-bottom: 8px; }
    .busca-movel { display: flex; gap: 8px; margin-bottom: 8px; }
    .busca-movel .busca-tabela { flex: 1; height: 44px; border-radius: var(--raio-controle); }
    .busca-movel input { width: 100%; font-size: 16px; }
    .busca-movel .btn { width: 44px; height: 44px; border-radius: var(--raio-controle); }
    .busca-movel .marcado { border-color: var(--cor-acao); color: var(--cor-acao-forte); }
    .filtros-movel .chips { margin: 0 -14px; padding: 0 14px 2px; }
    .filtros-movel .chip { min-height: 36px; padding: 5px 13px; font-size: 13px; }
    .rotulos-lista { align-items: center; margin-top: 6px; color: var(--cor-texto-suave); font-size: 12px; }
    .rotulos-lista select { min-height: 36px; padding: 4px 24px 4px 2px; border: 0; background-color: transparent; background-position: right 6px center; color: var(--cor-texto); font-size: 13px; font-weight: 600; }
    .grupo-classe { padding-top: 4px !important; padding-bottom: 4px !important; }
    .grupo-topo { display: grid; grid-template-columns: 4px minmax(0, 1fr) auto 18px; align-items: center; gap: 10px; width: 100%; min-height: 52px; padding: 6px 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; font-variant-numeric: tabular-nums; cursor: pointer; }
    .grupo-topo i { width: 4px; height: 30px; border-radius: 4px; }
    .grupo-topo b { display: block; font-size: 14px; } .grupo-topo small { font-size: 11px; color: var(--cor-texto-suave); }
    .grupo-topo small.pos { color: var(--cor-positivo); } .grupo-topo small.neg { color: var(--cor-negativo); }
    .grupo-topo .dir { text-align: right; }
    .grupo-topo svg { width: 18px; height: 18px; fill: none; stroke: var(--cor-texto-suave); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .grupo-topo + ul { border-top: 1px solid var(--cor-borda); }
    .posicoes .tabela-densa th, .posicoes .tabela-densa td { padding-left: 6px; padding-right: 6px; }
    .posicoes input.cot { width: 72px; padding: 4px 4px; }
    .aviso-historico { color: var(--cor-alerta); line-height: 1.4; }
    .ordenar-coluna { display: inline-flex; align-items: center; gap: 4px; border: 0; padding: 4px 0; background: transparent; color: inherit; font: inherit; cursor: pointer; }
    .ordenar-coluna:focus-visible, .leitura-financeira summary:focus-visible { outline: 2px solid var(--cor-acao-forte); outline-offset: 3px; }
    .desempenho { margin: 0; }
    .desempenho-topo { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
    .desempenho-topo h2 { margin: 3px 0 0; font-size: 17px; font-weight: 600; }
    .resultado { display: flex; flex-direction: column; gap: 2px; }
    .resultado b { font-size: 22px; font-weight: 650; font-variant-numeric: tabular-nums; }
    .rotulo-suave { font-size: 12px; font-weight: 500; color: var(--cor-texto-suave); }
    .faixa-clara { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--cor-borda); }
    .graficos { margin-top: 12px; }
    .graficos summary { cursor: pointer; font-size: 13px; font-weight: 600; color: var(--cor-acao-forte); padding: 4px 0; }
    .graficos[open] summary { margin-bottom: 8px; }
    .classes app-alocacao { display: block; margin-bottom: 16px; }
    .meta-anual { margin-top: 24px; }
    @media (max-width: 860px) {
      .desempenho-topo app-segmentos { width: 100%; }
      .barra-carteira { top: calc(56px + env(safe-area-inset-top)); margin: -12px -14px 12px; padding: 0 14px; }
      .barra-carteira .abas-linha { width: 100%; }
      .barra-carteira .abas-linha button { flex: 1; min-width: 0; min-height: 44px; padding: 8px 4px; font-size: 12px; }
      .so-desktop-bloco { display: none; }
      .desempenho-topo { flex-direction: column; align-items: stretch; }
      .meta-anual { margin-top: 20px; }
    }
  `,
})
export class CarteiraPage {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  protected readonly res = recurso<CarteiraResp>(() => `${API}/carteira?periodo=${this.periodo()}`);
  protected readonly anoAtual = Number(hojeISO().slice(0, 4));
  protected readonly anoRes = recurso<CarteiraResp>(() => `${API}/carteira?periodo=ano`);
  protected readonly irAnual = recurso<RelatorioIR>(() => `${API}/ir?ano=${this.anoAtual}`);
  protected readonly baseMeta = signal<number | null>(this.lerBaseMeta());
  protected readonly metaAnual = computed(() => {
    const ano = this.anoRes.value(); const ir = this.irAnual.value();
    return ano && ir ? calcularMetaAnual(ano, ir) : null;
  });
  private lerBaseMeta(): number | null {
    const n = Number(localStorage.getItem(`meta-operacional-base-${this.anoAtual}`));
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  protected salvarBaseMeta(valor: string) {
    const n = Number(valor);
    const base = Number.isFinite(n) && n > 0 ? n : null;
    this.baseMeta.set(base);
    if (base === null) localStorage.removeItem(`meta-operacional-base-${this.anoAtual}`);
    else localStorage.setItem(`meta-operacional-base-${this.anoAtual}`, String(base));
  }
  private readonly cotacoesRes = recurso<Cotacao[]>(() => `${API}/cotacoes`);
  /** Hora de cada cotação ('14:30', ou '17/12 18:10' se não é de hoje) e de onde veio. */
  protected readonly cotacoes = computed(() => {
    const hoje = hojeISO();
    return new Map((this.cotacoesRes.value() ?? []).map((c) => {
      const [dia, hora = ''] = String(c.atualizado_em).split(/[ T]/);
      const hm = hora.slice(0, 5);
      return [c.ticker, { hora: dia === hoje ? hm : `${dia.slice(8, 10)}/${dia.slice(5, 7)} ${hm}`, em: `${dia} ${hm}`, fonte: c.fonte }];
    }));
  });
  /** A cotação mais antiga entre os ativos de renda variável em carteira: os preços da tela são "pelo menos" dessa hora. */
  protected readonly precosDe = computed(() => {
    const abertas = (this.res.value()?.posicoes ?? []).filter((p) => p.quantidade > 0 && !this.ehRendaFixa(p));
    const qs = abertas.map((p) => this.cotacoes().get(p.ticker)).filter((q) => !!q).sort((a, b) => a!.em.localeCompare(b!.em));
    return qs[0]?.hora ?? null;
  });
  protected readonly nomeTipo = NOME_TIPO;
  protected readonly cls = sinalClasse;

  protected readonly tipo = signal<TipoAtivo | 'TODOS'>(TIPOS_ATIVO.find(t => t === new URLSearchParams(location.search).get('tipo')) ?? 'TODOS');
  /** Celular: posições agrupadas por classe, com subtotal; a escolha fica guardada neste navegador. */
  protected readonly agrupar = signal(localStorage.getItem('carteira-agrupar') !== '0');
  protected alternarAgrupar() { const v = !this.agrupar(); this.agrupar.set(v); localStorage.setItem('carteira-agrupar', v ? '1' : '0'); }
  protected readonly recolhidos = signal<ReadonlySet<TipoAtivo>>(new Set());
  protected alternarGrupo(t: TipoAtivo) { this.recolhidos.update((s) => { const n = new Set(s); if (!n.delete(t)) n.add(t); return n; }); }
  protected readonly grupos = computed(() => {
    const l = this.linhas();
    if (!l.length) return [];
    if (!this.agrupar()) return [{ tipo: 'TODOS' as const, linhas: l, ...this.agregar(l) }];
    return TIPOS_ATIVO.map((tipo) => ({ tipo, linhas: l.filter((p) => p.tipo === tipo) })).filter((g) => g.linhas.length)
      .map((g) => ({ ...g, ...this.agregar(g.linhas) })).sort((a, b) => b.mercado - a.mercado);
  });
  protected readonly periodosLista: Opcao<PeriodoId>[] = [
    { id: 'total', rotulo: 'desde a compra' }, { id: 'mes', rotulo: 'no mês' }, { id: 'mes_anterior', rotulo: 'no mês anterior' }, { id: '3m', rotulo: 'em 3 meses' }, { id: '6m', rotulo: 'em 6 meses' }, { id: '12m', rotulo: 'em 12 meses' }, { id: 'ano', rotulo: 'no ano' },
  ];
  /** Aba da Carteira: vem da URL (/carteira?aba=rentabilidade) ou da última escolha. */
  protected readonly abas: Opcao<AbaCarteira>[] = [{ id: 'ativos', rotulo: 'Posições' }, { id: 'classes', rotulo: 'Alocação' }, { id: 'rentabilidade', rotulo: 'Rentabilidade' }];
  protected readonly aba = signal<AbaCarteira>(abaInicial());
  protected trocarAba(a: AbaCarteira) {
    this.aba.set(a);
    void this.router.navigate([], { queryParams: { aba: a === 'ativos' ? null : a, tipo: this.tipo() === 'TODOS' ? null : this.tipo() }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  /** Período do card Desempenho: vem da URL (/carteira?periodo=3m) ou da última escolha. */
  protected readonly periodo = signal<PeriodoId>(periodoInicial());
  protected trocarPeriodo(p: PeriodoId) {
    this.periodo.set(p);
    localStorage.setItem(CHAVE_PERIODO, p);
    void this.router.navigate([], { queryParams: { periodo: p === 'total' ? null : p }, queryParamsHandling: 'merge', replaceUrl: true });
  }
  /** "no mês", "em 3 meses"… para os rótulos do que depende do período. */
  protected readonly legendaPeriodo = computed(() => LEGENDA_PERIODO[this.periodo()]);
  /** Foto de hoje (Patrimônio, custo, pesos, alocação): igual em qualquer período. */
  protected readonly foto = computed(() => {
    const r = this.res.value();
    return r ? fotoDaCarteira(r) : null;
  });
  protected readonly metricas = computed(() => {
    const r = this.res.value();
    return r && r.periodo.id === this.periodo() ? metricasDoPeriodo(r) : null;
  });
  /** Gráficos recolhidos de saída: a primeira dobra fica com os números. */
  protected readonly graficosAbertos = signal(false);
  protected readonly periodosCurtos: Opcao<PeriodoId>[] = [
    { id: 'mes', rotulo: 'Mês' }, { id: 'mes_anterior', rotulo: 'Ant.' }, { id: '3m', rotulo: '3M' }, { id: '6m', rotulo: '6M' }, { id: '12m', rotulo: '12M' }, { id: 'ano', rotulo: 'Ano' }, { id: 'total', rotulo: 'Tudo' },
  ];
  /** Menu suspenso aberto: 'topo' ou o código do ativo da linha. */
  protected readonly popAberto = signal<string | null>(null);
  protected readonly folha = signal<'filtro' | 'removidos' | 'avisos' | 'numeros' | null>(null);
  private readonly tela = inject(TelaService);
  protected readonly filtrando = computed(() => this.tipo() !== 'TODOS' || !!this.filtro().trim() || this.encerradas());
  protected readonly resumoFiltro = computed(() =>
    [this.tipo() === 'TODOS' ? '' : NOME_TIPO[this.tipo() as TipoAtivo], this.filtro().trim() && `"${this.filtro().trim()}"`, this.encerradas() && 'com encerradas'].filter(Boolean).join(' · '),
  );
  protected limparFiltro() {
    this.selecionarTipo('TODOS');
    this.filtro.set('');
    this.encerradas.set(false);
  }
  protected buscarAtivo(texto: string) { this.filtro.set(texto); }
  protected selecionarTipo(tipo: TipoAtivo | 'TODOS') { this.tipo.set(tipo); void this.router.navigate([], { queryParams: { tipo: tipo === 'TODOS' ? null : tipo }, queryParamsHandling: 'merge', replaceUrl: true }); }
  protected alternarEncerradas(valor: boolean) { this.encerradas.set(valor); }
  private readonly ativosRes = recurso<Ativo[]>(() => `${API}/ativos`);
  protected readonly removidos = computed(() => (this.ativosRes.value() ?? []).filter((a) => a.ignorado));
  protected readonly filtro = signal('');
  protected readonly encerradas = signal(false);
  protected readonly ordem = signal<{ col: Coluna; dir: 1 | -1 }>({ col: 'valorMercado', dir: -1 });
  protected readonly atualizando = signal(false);

  protected readonly ordensMovel: { k: Coluna; t: string }[] = [
    { k: 'valorMercado', t: 'Valor' },
    { k: 'resultadoPeriodo', t: 'Lucro em R$' },
    { k: 'rentabilidadePeriodo', t: 'Lucro em %' },
    { k: 'variacaoDia', t: 'Variação do dia' },
    { k: 'proventosPeriodo', t: 'Proventos' },
    { k: 'ticker', t: 'Código' },
  ];

  protected readonly colunas: { k: Coluna; t: string; num: boolean }[] = [
    { k: 'ticker', t: 'Ativo', num: false },
    { k: 'quantidade', t: 'Qtd', num: true },
    { k: 'precoMedio', t: 'P. médio', num: true },
    { k: 'cotacao', t: 'Cotação', num: true },
    { k: 'variacaoDia', t: 'Dia', num: true },
    { k: 'valorMercado', t: 'Valor hoje', num: true },
    { k: 'resultadoPeriodo', t: 'Resultado', num: true },
    { k: 'rentabilidadePeriodo', t: '%', num: true },
    { k: 'realizadoPeriodo', t: 'Vendas', num: true },
    { k: 'proventosPeriodo', t: 'Proventos', num: true },
    { k: 'participacao', t: '% cart.', num: true },
  ];

  protected ehRendaFixa(p: PosicaoPeriodo) {
    return p.tipo === 'RENDA_FIXA' || p.tipo === 'TESOURO';
  }

  /** Posições de hoje (quantidade atual > 0); "Encerradas" acrescenta as zeradas que tiveram movimento no período. */
  private readonly todas = computed(() => {
    const r = this.res.value();
    if (!r) return [];
    const l = [...r.posicoes, ...r.encerradas];
    return l.filter((p) => p.quantidade > 0 || (this.encerradas() && noPeriodo(p, this.periodo() === 'total')));
  });

  protected readonly tiposPresentes = computed(() => TIPOS_ATIVO.filter((t) => this.todas().some((p) => p.tipo === t)));

  protected readonly linhas = computed(() => {
    const t = this.tipo();
    const q = this.filtro().trim().toLowerCase();
    const { col, dir } = this.ordem();
    return this.todas()
      .filter((p) => (t === 'TODOS' || p.tipo === t) && (!q || p.ticker.toLowerCase().includes(q) || p.nome.toLowerCase().includes(q)))
      .sort((a, b) => {
        const x = a[col];
        const y = b[col];
        if (x === y) return 0;
        if (x === null || x === undefined) return 1; // sem valor (ex.: sem cotação) sempre no fim
        if (y === null || y === undefined) return -1;
        return (x > y ? 1 : -1) * dir;
      });
  });

  /**
   * Soma um conjunto de posições. Valor/custo só das abertas; resultado e base sem os ativos sem histórico no período;
   * % = Resultado ÷ custo (total) ou (Resultado + Realizado) ÷ (valor no início + compras) (período) — a mesma
   * regra da coluna "%", agregada.
   */
  private agregar(l: PosicaoPeriodo[]) {
    const soma = (lista: PosicaoPeriodo[], f: (p: PosicaoPeriodo) => number) => lista.reduce((s, p) => s + (f(p) || 0), 0);
    const abertas = l.filter((p) => p.quantidade > 0);
    const comResultado = l.filter((p) => !p.resultadoIndisponivel);
    const resultado = soma(comResultado, (p) => p.resultadoPeriodo);
    const realizado = soma(l, (p) => p.realizadoPeriodo);
    const base = soma(comResultado, (p) => p.basePeriodo);
    const total = this.periodo() === 'total';
    return {
      custo: soma(abertas, (p) => p.custo),
      mercado: soma(abertas, (p) => p.valorMercado),
      resultado,
      realizado,
      proventos: soma(l, (p) => p.proventosPeriodo),
      rent: base > 0 ? (resultado + (total ? 0 : soma(comResultado, (p) => p.realizadoPeriodo))) / base : null,
      peso: soma(abertas, (p) => p.participacao),
    };
  }

  /** Rodapé: as linhas mostradas (respeita classe, busca e "encerradas"). */
  protected readonly totais = computed(() => this.agregar(this.linhas()));

  /** Base do resumo e dos totais por classe: abertas + encerradas do período, na classe escolhida (sem a busca). */
  private readonly baseResumo = computed(() => {
    const r = this.res.value();
    if (!r) return [];
    const t = this.tipo();
    return [...r.posicoes, ...r.encerradas].filter((p) => (p.quantidade > 0 || noPeriodo(p, this.periodo() === 'total')) && (t === 'TODOS' || p.tipo === t));
  });

  /** Rosca de alocação: sempre a carteira inteira (o filtro de classe só a destaca). */
  protected readonly alocacao = computed<FatiaAlocacao[]>(() =>
    (this.foto()?.allocation ?? []).map((a) => ({ tipo: a.assetClass, valor: a.value, ativos: a.count })),
  );
  protected readonly classeMarcada = computed(() => { const t = this.tipo(); return t === 'TODOS' ? null : t; });
  /** Maior peso da tabela = barra cheia. */
  private readonly maiorPeso = computed(() => Math.max(0.0001, ...this.linhas().map((p) => (p.quantidade > 0 ? p.participacao : 0))));
  protected pesoRelativo(v: number | undefined) {
    return ((v ?? 0) / this.maiorPeso()) * 100;
  }
  /** Clicar numa classe (rosca ou tabela): filtra e mostra as posições dela; clicar de novo desfaz. */
  protected filtrarClasse(t: TipoAtivo) {
    this.tipo.set(this.tipo() === t ? 'TODOS' : t);
    this.trocarAba('ativos');
  }


  protected readonly resumo = computed(() => (this.baseResumo().length ? this.agregar(this.baseResumo()) : null));

  protected readonly porClasse = computed(() => {
    if (this.tipo() !== 'TODOS') return [];
    const l = this.baseResumo();
    const totalMercado = l.filter((p) => p.quantidade > 0).reduce((s, p) => s + p.valorMercado, 0);
    return TIPOS_ATIVO.map((tipo) => {
      const doTipo = l.filter((p) => p.tipo === tipo);
      if (!doTipo.length) return null;
      const a = this.agregar(doTipo);
      return { tipo, ativos: doTipo.filter((p) => p.quantidade > 0).length, ...a, peso: totalMercado > 0 ? a.mercado / totalMercado : 0 };
    })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => b.mercado - a.mercado);
  });

  protected async remover(ticker: string) {
    if (!(await this.tela.confirmar(`Remover ${ticker}?`, 'Posição, vendas e proventos dele deixam de entrar nos totais e no IR. As movimentações não são apagadas e você pode restaurar depois.', 'Remover'))) return;
    await this.alterarIgnorado(ticker, true);
  }

  protected async restaurar(ticker: string) {
    await this.alterarIgnorado(ticker, false);
  }

  private async alterarIgnorado(ticker: string, ignorado: boolean) {
    try {
      await this.api.salvarAtivo(ticker, { ignorado });
      this.tela.avisar(ignorado ? `${ticker} removido da carteira.` : `${ticker} restaurado na carteira.`, 'aviso-ok');
    } catch (e) {
      this.tela.avisar(msgErro(e), 'aviso-erro');
    }
  }


  protected ordenar(col: Coluna) {
    const o = this.ordem();
    this.ordem.set({ col, dir: o.col === col ? (o.dir === 1 ? -1 : 1) : col === 'ticker' ? 1 : -1 });
  }

  protected async salvarCotacao(ticker: string, valor: string) {
    const preco = Number(valor.replace(',', '.'));
    if (!(preco > 0)) return;
    try {
      await this.api.salvarCotacao(ticker, preco);
    } catch (e) {
      this.tela.avisar(msgErro(e), 'aviso-erro');
    }
  }

  protected async atualizarCotacoes() {
    this.atualizando.set(true);
    let msg: { tipo: string; texto: string };
    try {
      msg = resumoCotacoes(await this.api.atualizarCotacoes());
      this.tela.avisar(msg.texto, msg.tipo);
    } catch (e) {
      this.tela.avisar(msgErro(e), 'aviso-erro');
      return;
    } finally {
      this.atualizando.set(false); // o botão volta assim que os preços chegam; o histórico segue em segundo plano
    }
    if (this.periodo() === 'total' || msg.tipo === 'aviso-erro') return;
    // Evolução do período precisa dos fechamentos diários; pode levar um pouco (limite da brapi: ~20 chamadas/min)
    this.api.buscarHistorico(this.periodo()).then((h) => {
      const partes: string[] = [];
      if (h.interrompidoPor) partes.push(`Histórico interrompido: ${h.interrompidoPor}`);
      if (h.limitadoPeloPlano) partes.push('Seu plano da brapi cobre só os últimos meses de histórico (3 no gratuito); antes disso o app usa o último preço de negociação (≈).');
      if (h.falhas.length) partes.push(`Sem histórico: ${h.falhas.map((f) => f.ticker).join(', ')}.`);
      if (partes.length) this.tela.avisar(partes.join(' '), 'aviso-alerta');
    }, () => undefined);
  }

  private readonly historicoTentado = new Set<string>();

  constructor() {
    this.tela.usar({
      atualizar: () => this.atualizarCotacoes(),
      atalhos: () => [
        { rotulo: 'Buscar e filtrar', icone: 'buscar', fn: () => this.folha.set('filtro') },
        { rotulo: 'Atualizar cotações', icone: 'atualizar', fn: () => this.atualizarCotacoes(), desabilitada: this.atualizando() },
      ],
      menu: () => [
        { rotulo: 'Como ler os números', fn: () => this.folha.set('numeros') },
        ...(this.removidos().length ? [{ rotulo: 'Ativos removidos', detalhe: `${this.removidos().length} fora da carteira`, fn: () => this.folha.set('removidos') }] : []),
        ...(this.res.value()?.avisos.length ? [{ rotulo: 'Avisos do histórico', detalhe: `${this.res.value()!.avisos.length} sobre movimentações incompletas`, fn: () => this.folha.set('avisos') }] : []),
      ],
    });
    // Período sem cotações do início: busca o histórico na brapi sozinho (uma tentativa por período)
    effect(() => {
      const r = this.res.value();
      const id = this.periodo();
      if (!r || id === 'total' || r.periodo.id !== id || !r.semHistorico.length || this.historicoTentado.has(id)) return;
      this.historicoTentado.add(id);
      void this.buscarHistoricoAuto(id);
    });
  }

  private async buscarHistoricoAuto(id: PeriodoId) {
    this.atualizando.set(true);
    try {
      const h = await this.api.buscarHistorico(id);
      const partes = [h.interrompidoPor ? `Histórico interrompido: ${h.interrompidoPor}` : `Histórico de preços buscado para ${h.atualizados.length} ativo(s).`];
      if (h.limitadoPeloPlano) partes.push('Seu plano da brapi cobre só os últimos meses de histórico (3 no gratuito).');
      if (h.falhas.length) partes.push(`Sem histórico: ${h.falhas.map((f) => `${f.ticker} (${f.erro})`).join(', ')}.`);
      if (h.interrompidoPor || h.falhas.length) this.tela.avisar(partes.join(' '), 'aviso-alerta');
    } catch (e) {
      this.tela.avisar(`Não consegui buscar o histórico: ${msgErro(e)}`, 'aviso-erro');
    } finally {
      this.atualizando.set(false);
    }
  }
}
