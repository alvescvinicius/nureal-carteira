import { HttpClient } from '@angular/common/http';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { firstValueFrom, map } from 'rxjs';
import { API, msgErro } from '../core/api.service';
import { recurso } from '../core/atualizacao';
import { StrategyRule } from '../core/contratos';
import { historicoDeOrdens } from '../core/contratos.adaptadores';
import { FORMATOS, sinalClasse } from '../core/formatos';
import { OrdemExecutada } from '../core/models';
import { diaCurto, explicarCausa, resumoExecucao, totaisDoDia } from '../core/ordens-dia';
import { Opcao } from '../core/periodo';
import { Decisao, SinaisService, SinalEstrategia } from '../core/sinais';
import { TelaService } from '../core/tela.service';
import { LabAbasComponent } from '../shared/lab-abas.component';
import { FolhaComponent } from '../ui/folha.component';
import { PainelRecolhivelComponent } from '../ui/painel-recolhivel.component';
import { SegmentosComponent } from '../ui/segmentos.component';

export type AbaOrdens = 'hoje' | 'executadas' | 'regras';
type Janela = '7' | '30' | '90' | '365';

const ABAS: Opcao<AbaOrdens>[] = [{ id: 'hoje', rotulo: 'Do dia' }, { id: 'executadas', rotulo: 'Histórico' }, { id: 'regras', rotulo: 'Regras' }];
const NOME_STATUS: Record<StrategyRule['status'], string> = { active: 'Ativa', paused_by_strategy: 'Pausada', paused_by_user: 'Desligada' };
const JANELAS: Opcao<Janela>[] = [{ id: '7', rotulo: '7 dias' }, { id: '30', rotulo: '30 dias' }, { id: '90', rotulo: '90 dias' }, { id: '365', rotulo: '1 ano' }];
const NOME_LADO = { COMPRA: 'Compra', VENDA: 'Venda', APORTE: 'Aporte', buy: 'Compra', sell: 'Venda', contribution: 'Aporte' };
const LIMITE = 500;
const LOTE = 30;

const diasAtras = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/**
 * Ordens das estratégias, a ponte entre o Laboratório e a carteira real. "Do dia": o que as regras mandam fazer no
 * pregão, com a decisão da pessoa em cada ordem, o que ficou de fora e por quê, e se cada cenário rodou.
 */
@Component({
  selector: 'app-ordens',
  imports: [LabAbasComponent, PainelRecolhivelComponent, RouterLink, SegmentosComponent, FolhaComponent, ...FORMATOS],
  template: `
    <header class="page-header so-desktop">
      <div><h1>Ordens do dia</h1><p class="suave">O que as estratégias decidiram. Você escolhe o que acatar e executa na corretora.</p></div>
      <div class="acoes"><button class="btn" type="button" (click)="sinais.conferir()">Conferir agora</button></div>
    </header>
    <app-lab-abas atual="ordens" />
    <app-segmentos rotulo="Ordens" [opcoes]="abas" [valor]="aba()" (valorChange)="trocarAba($event)" />

    @switch (aba()) {
      @case ('hoje') {
        @if (sinais.dados(); as d) {
          <section class="card resumo-dia">
            <div class="linha-dupla"><h2>Pregão de {{ dia(d.pregao) }}</h2>@if (conferidoAs(); as h) { <span class="pequeno suave">conferido às {{ h }}</span> }</div>
            <div class="numeros">
              <div><span>Compras</span><b>{{ totais().compras | brl }}</b><small>{{ totais().nCompras | plural: 'ordem' : 'ordens' }}</small></div>
              <div><span>Vendas</span><b>{{ totais().vendas | brl }}</b><small>{{ totais().nVendas | plural: 'ordem' : 'ordens' }}</small></div>
              <div><span>Lucro das vendas</span><b [class]="cls(totais().lucroVendas)">{{ totais().lucroVendas | brl: true }}</b><small>após IR estimado</small></div>
            </div>
            @if (execucao(); as e) { <p class="execucao" [class.ok]="e.ok"><i></i>{{ e.texto }}</p> }
          </section>

          @if (d.confirmados.length) {
            <div class="titulo-lista"><h2>Para decidir</h2><span class="pequeno suave">{{ totais().semDecisao ? totais().semDecisao + ' sem decisão' : 'tudo decidido' }}</span></div>
            <ul class="ordens">
              @for (s of d.confirmados; track chave(s)) {
                <li class="card ordem" [class]="'lado-' + s.tipo" [class.ignorada]="s.decisao === 'IGNORADA'">
                  <button class="corpo" type="button" (click)="detalhe.set(s)" [attr.aria-label]="'Detalhes: ' + nomeLado[s.tipo] + ' ' + (s.ticker ?? '')">
                    <span class="cima"><span><span class="badge" [class]="'t-' + s.tipo">{{ nomeLado[s.tipo] }}</span> <b>{{ s.ticker }}</b></span><b>{{ (s.tipo === 'APORTE' ? s.valor : s.valorEstimado) | brl }}</b></span>
                    @if (s.tipo !== 'APORTE') {
                      <span class="baixo"><span>{{ s.quantidade | qtd }} × {{ s.precoReferencia | num2 }}@if (s.precoMedioAtual) { · PM {{ s.precoMedioAtual | num2 }} }</span>
                        @if (s.estimativaVenda; as v) { <strong [class]="cls(v.lucroLiquido)">{{ v.lucroLiquido | brl: true }} · {{ v.rentabilidadeLiquida | pct: true }}</strong> }
                        @else if (s.percentualCarteira != null) { <span>{{ s.percentualCarteira | pct }} da carteira</span> }</span>
                    }
                    <span class="motivo">{{ s.motivo }}</span>
                    <span class="origem">{{ s.cenario }} · {{ s.estrategia }}</span>
                  </button>
                  @if (s.decisao) {
                    <div class="decidida"><span [class.pos]="s.decisao === 'ACATADA'">{{ s.decisao === 'ACATADA' ? '✓ Acatada. Execute na corretora.' : 'Ignorada' }}</span><button class="btn-link pequeno" type="button" [disabled]="salvando()" (click)="decidir(s, null)">Desfazer</button></div>
                  } @else {
                    <div class="decisao"><button class="btn" type="button" [disabled]="salvando()" (click)="decidir(s, 'IGNORADA')">Ignorar</button><button class="btn btn-primario" type="button" [disabled]="salvando()" (click)="decidir(s, 'ACATADA')">Acatar</button></div>
                  }
                </li>
              }
            </ul>
          } @else {
            <section class="card sem-nada">
              @if (d.temCenarioPromovido === false) { Nenhum cenário envia ordens para cá.<br /><span class="pequeno suave">Abra um cenário e use "Promover para a carteira".</span><br /><a class="btn btn-primario" routerLink="/laboratorio">Ver cenários</a> }
              @else if (execucao()?.ok) { Nenhuma ordem para decidir.<br /><span class="pequeno suave">As regras rodaram e {{ d.foraDaFila?.length ? 'o que geraram ficou fora da fila (veja abaixo)' : 'nenhuma mandou comprar ou vender' }}.</span> }
              @else { As ordens aparecem quando chegar o fechamento.<br /><span class="pequeno suave">O servidor confere sozinho a cada 15 minutos.</span> }
            </section>
          }

          @if (d.previa.length) {
            <section class="card">
              <div class="titulo-lista"><h2>Prévia para o próximo pregão</h2>@if (previaHora(); as h) { <span class="pequeno suave">cotações das {{ h }}</span> }</div>
              <p class="pequeno suave">Se o pregão fechasse agora. Só vira ordem com o fechamento, às 19h.</p>
              <ul class="lista">
                @for (s of d.previa; track chave(s)) {
                  <li><button class="item" type="button" (click)="detalhe.set(s)">
                    <span class="t"><span class="badge" [class]="'t-' + s.tipo">{{ nomeLado[s.tipo] }}</span> {{ s.ticker }}</span><span class="v">{{ (s.tipo === 'APORTE' ? s.valor : s.valorEstimado) | brl }}</span>
                    <span class="s">{{ s.cenario }} · {{ s.estrategia }}</span><span class="x">@if (s.tipo !== 'APORTE') { {{ s.quantidade | qtd }} × {{ s.precoReferencia | num2 }} }</span>
                  </button></li>
                }
              </ul>
            </section>
          }

          @if (d.foraDaFila?.length) {
            <section class="card">
              <div class="titulo-lista"><h2>Geradas, mas fora da fila</h2><span class="pequeno suave">{{ d.foraDaFila!.length }}</span></div>
              <ul class="lista">
                @for (s of d.foraDaFila; track $index) {
                  <li><button class="item" type="button" (click)="detalhe.set(s)">
                    <span class="t"><span class="badge">{{ nomeLado[s.tipo] }}</span> {{ s.ticker }}</span><span class="v">{{ s.valorEstimado | brl }}</span>
                    <span class="s">{{ s.cenario }}{{ s.previa ? ' · prévia' : '' }}</span><span class="x">{{ s.quantidade | qtd }} × {{ s.precoReferencia | num2 }}</span>
                    <span class="linha-toda causa">{{ causa(s) }}</span>
                  </button></li>
                }
              </ul>
            </section>
          }

          @if (d.cenarios?.length) {
            <section class="card">
              <div class="titulo-lista"><h2>Cenários automáticos</h2></div>
              <ul class="lista">
                @for (c of d.cenarios; track c.id) {
                  <li><a class="item" [routerLink]="['/laboratorio', c.id]">
                    <span class="t">{{ c.nome }}</span><span class="v"><span class="badge" [class.badge-ok]="c.enviaOrdens">{{ c.enviaOrdens ? 'Envia ordens' : 'Só simula' }}</span></span>
                    <span class="s situacao" [class.pos]="c.situacao === 'em_dia'" [class.atencao]="c.situacao === 'atrasado'">{{ situacao(c.situacao, c.processadoAte) }}</span>
                    <span class="x">{{ c.situacao === 'em_dia' ? (c.ordensGeradas | plural: 'ordem gerada' : 'ordens geradas') : '' }}</span>
                  </a></li>
                }
              </ul>
              <p class="pequeno suave nota">Só os que enviam ordens entram na fila acima. Para mudar, abra o cenário e use "Promover para a carteira".</p>
            </section>
          }
          <app-painel-recolhivel chave="ordens-informacoes" titulo="Como funciona" padrao="recolhido"><ng-template>
            <p class="pequeno suave">As regras decidem com o fechamento, depois das 19h, e a ordem vale para o pregão seguinte. Os valores usam a última cotação; o preço real é o da sua corretora.</p>
            <p class="pequeno suave">Acatar ou ignorar só registra a sua escolha. Nada é enviado à corretora, e sua carteira muda só quando você importa o extrato da B3 ou lança a operação. O cenário simula a ordem de qualquer forma. Se ele for copiado da sua carteira, a ordem acatada que chegar pelo extrato conta uma vez só.</p>
            <p class="pequeno suave">O IR é indicativo, sem isenções nem compensação de prejuízos.</p>
          </ng-template></app-painel-recolhivel>
        } @else { <section class="card sem-nada">Conferindo as ordens…</section> }
      }

      @case ('executadas') {
        <app-segmentos rotulo="Período" [opcoes]="janelas" [valor]="janela()" (valorChange)="janela.set($event); limite.set(lote)" />
        <input class="busca" type="search" aria-label="Buscar no histórico" placeholder="Ativo, cenário ou estratégia" [value]="busca()" (input)="busca.set($any($event.target).value); limite.set(lote)" />
        <section class="card">
          @if (executadas.isLoading() && !executadas.value()) { <p class="pequeno suave">Carregando o histórico…</p> }
          @else if (executadas.error()) { <p class="pequeno suave">Não deu para carregar o histórico agora.</p> }
          @else {
            <ul class="lista">
              @for (o of visiveis(); track o.id; let i = $index) {
                @if (i === 0 || visiveis()[i - 1].date !== o.date) { <li class="grupo">{{ o.date | dataBr }}</li> }
                <li [class.inativa]="o.status === 'cancelled'"><a class="item" [routerLink]="['/laboratorio', o.scenarioId]">
                  <span class="t"><span class="badge" [class]="'t-' + o.side">{{ nomeLado[o.side] }}</span> {{ o.ticker }}</span><span class="v">{{ o.amount | brl }}</span>
                  <span class="s">{{ o.scenarioName }} · {{ o.strategyLabel }}</span><span class="x">@if (o.quantity !== null) { {{ o.quantity | qtd }}@if (o.price !== null) { × {{ o.price | num2 }} } }</span>
                  @if (o.status === 'cancelled') { <span class="linha-toda">Cancelada · {{ o.reason }}</span> }
                  @else { <span class="linha-toda">@if (o.decision) { <b [class.pos]="o.decision === 'ACATADA'">{{ o.decision === 'ACATADA' ? '✓ Você acatou' : 'Você ignorou' }}</b> · }{{ o.reason }}</span> }
                </a></li>
              } @empty { <li class="sem-nada">{{ busca() ? 'Nada encontrado.' : 'Nenhuma ordem neste período.' }}</li> }
            </ul>
            @if (historico().length > limite()) { <button class="btn mais" type="button" (click)="limite.set(limite() + lote)">Ver mais ({{ historico().length - limite() }})</button> }
          }
        </section>
        <p class="pequeno suave nota">Operações simuladas nos cenários que enviam ordens. Não são compras e vendas da sua carteira.</p>
      }

      @case ('regras') {
        <section class="card">
          @if (regras.isLoading() && !regras.value()) { <p class="pequeno suave">Carregando…</p> }
          @else if (regras.error()) { <p class="pequeno suave">Não deu para carregar as regras agora.</p> }
          @else {
            <ul class="lista quebra">
              @for (g of regras.value() ?? []; track g.id) {
                <li [class.inativa]="g.status !== 'active'"><a class="item" [routerLink]="['/laboratorio', g.scenarioId, 'estrategias']">
                  <span class="t">{{ g.name }}</span><span class="v"><span class="badge" [class.badge-ok]="g.status === 'active'" [class.badge-aviso]="g.status !== 'active'">{{ nomeStatus[g.status] }}</span></span>
                  <span class="s">{{ g.scenarioName }}@if (g.slice; as f) { · {{ f.type === 'pct' ? f.value + '% do patrimônio' : (f.value | brl) }} }</span><span class="x">desde {{ g.since | dataBr }}</span>
                </a></li>
              } @empty { <li class="sem-nada">Nenhuma regra envia ordens.<br /><a class="btn btn-primario" routerLink="/laboratorio">Ver cenários</a></li> }
            </ul>
          }
        </section>
      }
    }

    @if (detalhe(); as s) {
      <app-folha [titulo]="nomeLado[s.tipo] + ' ' + (s.ticker ?? '')" (fechar)="detalhe.set(null)">
        <p class="suave">{{ s.motivo }}</p>
        <dl class="pares">
          @if (s.tipo === 'APORTE') { <div><dt>Valor</dt><dd>{{ s.valor | brl }}</dd></div> }
          @else {
            <div><dt>Quantidade</dt><dd>{{ s.quantidade | qtd }}</dd></div>
            <div><dt>Última cotação</dt><dd>{{ s.precoReferencia | brl }}</dd></div>
            <div><dt>Valor bruto</dt><dd>{{ s.valorEstimado | brl }}</dd></div>
            <div><dt>Taxas estimadas</dt><dd>{{ s.taxasEstimadas | brl }}</dd></div>
            @if (s.quantidadeAtual) {
              <div><dt>Posição real</dt><dd>{{ s.quantidadeAtual | qtd }} · {{ s.valorPosicaoAtual | brl }}</dd></div>
              <div><dt>Preço médio</dt><dd>{{ s.precoMedioAtual | brl }}</dd></div>
              <div><dt>Ordem sobre a posição</dt><dd>{{ s.percentualPosicao | pct }}</dd></div>
            } @else { <div><dt>Posição real</dt><dd>Você não tem este ativo</dd></div> }
            @if (s.estimativaVenda; as v) {
              <div><dt>Lucro antes do IR</dt><dd [class]="cls(v.lucro)">{{ v.lucro | brl: true }} · {{ v.rentabilidade | pct: true }}</dd></div>
              <div><dt>IR estimado ({{ v.aliquota | pct }})</dt><dd>{{ v.ir | brl }}</dd></div>
              <div><dt>Lucro líquido</dt><dd [class]="cls(v.lucroLiquido)">{{ v.lucroLiquido | brl: true }} · {{ v.rentabilidadeLiquida | pct: true }}</dd></div>
              <div><dt>Recebe na conta</dt><dd>{{ v.liquido | brl }}</dd></div>
            }
          }
          <div><dt>Estratégia</dt><dd>{{ s.estrategia }}</dd></div>
        </dl>
        <div rodape class="acoes"><a class="btn" [routerLink]="['/laboratorio', s.cenarioId]" (click)="detalhe.set(null)">Abrir {{ s.cenario }}</a></div>
      </app-folha>
    }
  `,
  styles: `
    :host { display: block; }
    h2 { margin: 0; font-size: 15px; }
    .numeros { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin: 12px 0 10px; font-variant-numeric: tabular-nums; }
    .numeros span, .numeros small { display: block; color: var(--cor-texto-suave); font-size: 11px; white-space: nowrap; }
    .numeros b { display: block; font-size: 15px; letter-spacing: -.02em; white-space: nowrap; }
    .execucao { display: flex; align-items: center; gap: 7px; margin: 0; padding-top: 10px; border-top: 1px solid var(--cor-borda); color: var(--cor-alerta); font-size: 12px; }
    .execucao.ok { color: var(--cor-positivo-texto); }
    .execucao i { width: 7px; height: 7px; border-radius: 50%; background: currentColor; flex: none; }
    .ordens { list-style: none; margin: 0 0 12px; padding: 0; display: grid; gap: 10px; }
    .card.ordem { margin: 0; padding: 12px 14px; border-left: 3px solid var(--cor-borda-forte); }
    .card.ordem.lado-COMPRA { border-left-color: var(--cor-positivo); } .card.ordem.lado-VENDA { border-left-color: var(--cor-negativo); }
    .ordem.ignorada .corpo { opacity: .5; }
    .corpo { display: grid; gap: 4px; width: 100%; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; font-variant-numeric: tabular-nums; }
    .corpo:focus-visible { outline: 2px solid var(--cor-acao-forte); outline-offset: 4px; border-radius: 6px; }
    .cima, .baixo { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
    .cima b { font-size: 16px; } .baixo { font-size: 13px; color: var(--cor-texto-medio); white-space: nowrap; }
    .motivo { font-size: 13px; line-height: 1.4; } .origem { font-size: 12px; color: var(--cor-texto-suave); }
    .decisao { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 12px; } .decisao .btn { min-height: 44px; }
    .decidida { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 8px; padding-top: 4px; border-top: 1px solid var(--cor-borda); color: var(--cor-texto-suave); font-size: 13px; font-weight: 600; }
    .decidida button { min-height: 40px; }
    .cima .badge { margin-right: 6px; }
    .item .badge { margin-right: 4px; vertical-align: 1px; }
    .t-buy, .t-COMPRA { background: var(--cor-positivo-suave); color: var(--cor-positivo-texto); }
    .t-sell, .t-VENDA { background: var(--cor-negativo-suave); color: var(--cor-negativo-texto); }
    .causa, .situacao.atencao { color: var(--cor-alerta) !important; } .situacao.pos { color: var(--cor-positivo-texto); }
    .pos { color: var(--cor-positivo); } .neg { color: var(--cor-negativo); }
    .busca { width: 100%; margin-bottom: 10px; } .mais { width: 100%; margin-top: 8px; } .nota { margin: 10px 0 0; }
    @media (min-width: 900px) { .ordens { grid-template-columns: repeat(2, minmax(0, 1fr)); } .numeros b { font-size: 20px; } }
  `,
})
export class OrdensPage {
  protected readonly sinais = inject(SinaisService);
  private readonly http = inject(HttpClient);
  private readonly tela = inject(TelaService);
  private readonly router = inject(Router);
  private readonly rota = inject(ActivatedRoute);
  protected readonly abas = ABAS;
  protected readonly janelas = JANELAS;
  protected readonly nomeLado = NOME_LADO;
  protected readonly nomeStatus = NOME_STATUS;
  protected readonly lote = LOTE;
  protected readonly cls = sinalClasse;
  protected readonly causa = explicarCausa;
  protected dia(iso?: string) { return iso ? diaCurto(iso) : 'hoje'; }

  /** A aba fica na URL (/ordens?aba=executadas), para o voltar e os links de outras telas. */
  protected readonly aba = toSignal(this.rota.queryParamMap.pipe(map((q): AbaOrdens => { const a = q.get('aba'); return a === 'executadas' || a === 'regras' ? a : 'hoje'; })), { initialValue: 'hoje' as AbaOrdens });
  protected readonly detalhe = signal<SinalEstrategia | null>(null);
  protected readonly salvando = signal(false);
  protected readonly janela = signal<Janela>('30');
  protected readonly busca = signal('');
  protected readonly limite = signal(LOTE);

  protected readonly totais = computed(() => totaisDoDia(this.sinais.dados()?.confirmados ?? []));
  protected readonly execucao = computed(() => { const d = this.sinais.dados(); return d?.cenarios && d.ultimoPregao ? resumoExecucao(d.cenarios, d.ultimoPregao) : null; });
  protected readonly previaHora = computed(() => this.sinais.dados()?.cotacoesDe?.slice(11, 16) ?? null);
  protected readonly conferidoAs = computed(() => {
    const t = this.sinais.conferidoEm();
    return t ? new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : null;
  });

  /** Só busca histórico e regras quando a aba é aberta. */
  protected readonly regras = recurso<StrategyRule[]>(() => (this.aba() === 'regras' ? `${API}/laboratorio/regras-ativas` : undefined));
  protected readonly executadas = recurso<OrdemExecutada[]>(() =>
    this.aba() === 'executadas' ? `${API}/laboratorio/ordens-executadas?desde=${diasAtras(+this.janela())}&limite=${LIMITE}` : undefined,
  );
  protected readonly historico = computed(() => {
    const q = this.busca().trim().toLocaleLowerCase('pt-BR');
    return historicoDeOrdens(this.executadas.value() ?? []).filter((o) => !q || `${o.ticker ?? ''} ${o.scenarioName} ${o.strategyLabel}`.toLocaleLowerCase('pt-BR').includes(q));
  });
  protected readonly visiveis = computed(() => this.historico().slice(0, this.limite()));

  constructor() {
    this.tela.usar({ titulo: () => 'Laboratório', atualizar: () => this.sinais.conferir() });
    this.sinais.conferir(60_000);
    // Abrir a fila conta como "ver": some a faixa de aviso (o selo fica até decidir)
    effect(() => {
      if (this.aba() === 'hoje' && this.sinais.dados()) untracked(() => this.sinais.ciente());
    });
  }

  protected chave(s: SinalEstrategia) { return `${s.cenarioId}:${s.estrategiaId}:${s.tipo}:${s.ticker}:${s.quantidade}`; }
  protected situacao(s: string, ate: string | null) {
    if (s === 'em_dia') return `Em dia até ${ate!.slice(8, 10)}/${ate!.slice(5, 7)}`;
    return s === 'aguardando' ? 'Começa no próximo fechamento' : `Atrasado${ate ? `, parou em ${ate.slice(8, 10)}/${ate.slice(5, 7)}` : ''}`;
  }

  protected async decidir(s: SinalEstrategia, decisao: Decisao | null) {
    this.salvando.set(true);
    try {
      await firstValueFrom(this.http.put(`${API}/laboratorio/ordens/decisao`, { cenarioId: s.cenarioId, estrategiaId: s.estrategiaId, tipo: s.tipo, ticker: s.ticker, quantidade: s.quantidade, decisao }));
      this.sinais.marcarDecisao(s, decisao);
    } catch (e) {
      this.tela.avisar(msgErro(e), 'aviso-erro');
      this.sinais.conferir();
    } finally {
      this.salvando.set(false);
    }
  }

  protected trocarAba(a: AbaOrdens) {
    void this.router.navigate([], { queryParams: { aba: a === 'hoje' ? null : a }, replaceUrl: true });
  }
}
