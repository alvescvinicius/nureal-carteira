import { recurso } from '../core/atualizacao';
import { Component, computed, inject, signal } from '@angular/core';
import { AnoService } from '../core/ano.service';
import { API, ApiService, msgErro } from '../core/api.service';
import { CarteiraResp, OperacaoSimulada, PlanoMeta, ResultadoSimulacao } from '../core/models';
import { FORMATOS, hojeISO, sinalClasse } from '../shared/formatos';

interface Linha {
  ticker: string;
  tipo: 'COMPRA' | 'VENDA';
  quantidade: number | null;
  preco: number | null;
  data: string;
  taxas: number | null;
}

const nova = (): Linha => ({ ticker: '', tipo: 'VENDA', quantidade: null, preco: null, data: hojeISO(), taxas: null });

@Component({
  selector: 'app-simulador',
  imports: [...FORMATOS],
  template: `
    <header class="page-header">
      <div>
        <h1>Simulador</h1>
        <p class="suave">Teste vendas e compras hipotéticas e veja o efeito no lucro, no IR e na meta de {{ ano() }}. Nada é gravado.</p>
      </div>
    </header>

    <!-- Plano para a meta -->
    @if (plano.value(); as p) {
      @if (p.progresso.meta) {
        <section class="card">
          <h2>Plano para bater a meta</h2>
          @if (p.progresso.atingida) {
            <div class="aviso aviso-ok">Você já atingiu a meta de {{ ano() }} ({{ p.progresso.realizado | brl }}).</div>
          } @else {
            <p>
              Faltam <strong>{{ p.faltante | brl }}</strong>. Este mês você já vendeu {{ p.vendasAcoesMes | brl }} em ações —
              ainda dá para vender <strong>{{ p.margemIsencaoMes | brl }}</strong> sem perder a isenção de R$ 20 mil.
            </p>
            @if (p.planoIsento.length) {
              <h3>Sugestão sem pagar IR (dentro da isenção)</h3>
              <div class="tabela-wrap">
                <table>
                  <thead><tr><th>Ativo</th><th class="num">Vender</th><th class="num">Valor da venda</th><th class="num">Lucro</th></tr></thead>
                  <tbody>
                    @for (i of p.planoIsento; track i.ticker) {
                      <tr><td><strong>{{ i.ticker }}</strong></td><td class="num">{{ i.quantidade | qtd }}</td><td class="num">{{ i.valorVenda | brl }}</td><td class="num pos">{{ i.lucro | brl: true }}</td></tr>
                    }
                  </tbody>
                  <tfoot><tr><td>Total</td><td></td><td class="num">{{ totalPlano(p) | brl }}</td><td class="num pos">{{ p.lucroPlanoIsento | brl: true }}</td></tr></tfoot>
                </table>
              </div>
              <p class="pequeno" style="margin-top: 8px">
                @if (p.faltanteAposPlano > 0) { Mesmo assim ainda faltariam <strong>{{ p.faltanteAposPlano | brl }}</strong> — o restante exigiria vender com IR ou esperar proventos. }
                @else { Esse plano cobre o que falta. }
              </p>
              <button class="btn btn-primario" (click)="aplicarPlano(p)">Simular este plano</button>
            } @else {
              <p class="suave">Sem ações com lucro e cotação cadastrada para vender dentro da isenção. Informe as cotações na Carteira.</p>
            }

            @if (p.sugestoes.length) {
              <details style="margin-top: 14px">
                <summary>Ativos com lucro ({{ p.sugestoes.length }})</summary>
                <div class="tabela-wrap">
                  <table>
                    <thead><tr><th>Ativo</th><th class="num">Em carteira</th><th class="num">PM</th><th class="num">Cotação</th><th class="num">Ganho</th><th class="num">IR</th><th class="num">Vender p/ cobrir a meta</th><th></th></tr></thead>
                    <tbody>
                      @for (s of p.sugestoes; track s.ticker) {
                        <tr>
                          <td><strong>{{ s.ticker }}</strong> <span class="badge t-{{ s.tipo }}">{{ s.tipo }}</span></td>
                          <td class="num">{{ s.quantidadeEmCarteira | qtd }}</td>
                          <td class="num">{{ s.precoMedio | brl }}</td>
                          <td class="num">{{ s.cotacao | brl }}</td>
                          <td class="num pos">{{ s.ganhoPercentual | pct: true }}</td>
                          <td class="num">{{ s.aliquota ? (s.aliquota | pct) : 'isento*' }}</td>
                          <td class="num">{{ s.quantidadeParaMeta ? (s.quantidadeParaMeta | qtd) : '—' }}</td>
                          <td class="num"><button class="btn btn-mini" (click)="adicionar(s.ticker, s.quantidadeParaMeta ?? s.quantidadeMaxIsenta ?? s.quantidadeEmCarteira, s.cotacao)">Adicionar</button></td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>
                <p class="pequeno suave">*Ações são isentas apenas enquanto o total vendido no mês ficar até R$ 20.000.</p>
              </details>
            }
          }
        </section>
      } @else {
        <div class="aviso aviso-info">Defina uma meta em <strong>Metas</strong> para receber um plano de vendas.</div>
      }
    }

    <!-- Formulário -->
    <section class="card">
      <h2>Operações a simular</h2>
      <datalist id="tickers">
        @for (p of carteira.value()?.posicoes ?? []; track p.ticker) { <option [value]="p.ticker"></option> }
      </datalist>
      <div class="tabela-wrap">
        <table>
          <thead><tr><th>Tipo</th><th>Ativo</th><th class="num">Quantidade</th><th class="num">Preço (R$)</th><th>Data</th><th class="num">Taxas</th><th></th></tr></thead>
          <tbody>
            @for (l of linhas(); track $index) {
              <tr>
                <td>
                  <select #t (change)="set($index, 'tipo', t.value)">
                    <option value="VENDA" [selected]="l.tipo === 'VENDA'">Venda</option>
                    <option value="COMPRA" [selected]="l.tipo === 'COMPRA'">Compra</option>
                  </select>
                </td>
                <td><input type="text" list="tickers" style="width: 120px; text-transform: uppercase" [value]="l.ticker" #a (input)="set($index, 'ticker', a.value)" /></td>
                <td class="num"><input type="number" min="0" step="any" style="width: 110px" [value]="l.quantidade ?? ''" #b (input)="set($index, 'quantidade', b.value)" /></td>
                <td class="num"><input type="number" min="0" step="0.01" style="width: 110px" [value]="l.preco ?? ''" [placeholder]="cotacao(l.ticker) ?? 'cotação'" #c (input)="set($index, 'preco', c.value)" /></td>
                <td><input type="date" [value]="l.data" #d (input)="set($index, 'data', d.value)" /></td>
                <td class="num"><input type="number" min="0" step="0.01" style="width: 80px" [value]="l.taxas ?? ''" #e (input)="set($index, 'taxas', e.value)" /></td>
                <td class="num"><button class="btn btn-mini" (click)="remover($index)" [disabled]="linhas().length === 1">✕</button></td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      <p class="pequeno suave" style="margin-top: 8px">Deixe o preço em branco para usar a cotação cadastrada. Use a data de hoje para simular no mês corrente.</p>
      @if (erro(); as e) { <div class="aviso aviso-erro">{{ e }}</div> }
      <div class="acoes" style="margin-top: 8px">
        <button class="btn" (click)="linhas.update(ls => [...ls, nova()])">+ Adicionar operação</button>
        <button class="btn btn-primario" [disabled]="calculando()" (click)="simular()">{{ calculando() ? 'Calculando…' : 'Simular' }}</button>
      </div>
    </section>

    <!-- Resultado -->
    @if (r(); as x) {
      <section class="grid kpis">
        <div class="card kpi"><div class="rotulo">Lucro realizado</div><div class="valor" [class]="cls(x.diferenca.lucroRealizado)">{{ x.diferenca.lucroRealizado | brl: true }}</div></div>
        <div class="card kpi"><div class="rotulo">IR do ano</div><div class="valor" [class]="x.diferenca.irAno > 0 ? 'neg' : ''">{{ x.diferenca.irAno | brl: true }}</div><div class="sub">{{ x.depois.irAno | brl }} no total</div></div>
        <div class="card kpi"><div class="rotulo">Efeito na meta (líquido de IR)</div><div class="valor" [class]="cls(x.diferenca.realizadoMeta)">{{ x.diferenca.realizadoMeta | brl: true }}</div></div>
        <div class="card kpi"><div class="rotulo">Patrimônio de mercado</div><div class="valor">{{ x.diferenca.patrimonio | brl: true }}</div><div class="sub">{{ x.depois.totais.valorMercado | brl }} no total</div></div>
      </section>

      @for (a of x.avisos; track $index) { <div class="aviso aviso-alerta">{{ a }}</div> }

      <section class="card">
        <h2>Antes × depois</h2>
        <div class="tabela-wrap">
          <table>
            <thead><tr><th></th><th class="num">Antes</th><th class="num">Depois</th><th class="num">Diferença</th></tr></thead>
            <tbody>
              @for (l of comparacao(x); track l.rotulo) {
                <tr>
                  <td>{{ l.rotulo }}</td>
                  <td class="num">{{ l.pct ? (l.antes | pct) : (l.antes | brl) }}</td>
                  <td class="num">{{ l.pct ? (l.depois | pct) : (l.depois | brl) }}</td>
                  <td class="num" [class]="l.inverso ? cls(-(l.depois - l.antes)) : cls(l.depois - l.antes)">{{ l.pct ? ((l.depois - l.antes) | pct: true) : ((l.depois - l.antes) | brl: true) }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </section>

      @if (x.vendasSimuladas.length) {
        <section class="card">
          <h2>Vendas simuladas</h2>
          <div class="tabela-wrap">
            <table>
              <thead><tr><th>Data</th><th>Ativo</th><th class="num">Qtd</th><th class="num">Preço</th><th class="num">Preço médio</th><th class="num">Valor</th><th class="num">Lucro</th><th class="num">IR estimado</th><th class="num">Líquido de IR</th></tr></thead>
              <tbody>
                @for (v of x.vendasSimuladas; track $index) {
                  <tr>
                    <td>{{ v.data | dataBr }}@if (v.dayTrade) { <span class="badge badge-aviso" style="margin-left: 4px">DT</span> }</td>
                    <td><strong>{{ v.ticker }}</strong></td>
                    <td class="num">{{ v.quantidade | qtd }}</td>
                    <td class="num">{{ v.precoVenda | brl }}</td>
                    <td class="num">{{ v.precoMedio | brl }}</td>
                    <td class="num">{{ v.valorVenda | brl }}</td>
                    <td class="num" [class]="cls(v.lucro)">{{ v.lucro | brl: true }}</td>
                    <td class="num" [title]="v.observacaoIR">{{ v.irEstimado | brl }} <span class="pequeno suave">({{ v.aliquota | pct }})</span></td>
                    <td class="num" [title]="v.observacaoIR"><strong>{{ v.liquido | brl }}</strong></td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <p class="pequeno suave" style="margin-top: 8px">IR por operação é uma estimativa (passe o mouse para ver a regra): ação 15% com isenção até R$ 20 mil de vendas no mês, ETF/BDR 15%, FII 20%, day trade 20%, renda fixa pela alíquota cadastrada no ativo. O total do mês, com compensação de prejuízo, está em “IR dos meses afetados”.</p>
        </section>
      }

      @if (x.depois.apuracaoMeses.length) {
        <section class="card">
          <h2>IR dos meses afetados</h2>
          <div class="tabela-wrap">
            <table>
              <thead><tr><th>Mês</th><th class="num">Vendas em ações</th><th class="num">Lucro em ações</th><th>Isenção</th><th class="num">IR renda variável</th><th class="num">IR renda fixa</th><th class="num">DARF</th></tr></thead>
              <tbody>
                @for (m of x.depois.apuracaoMeses; track m.mes) {
                  <tr>
                    <td>{{ m.mes | dataBr }}</td>
                    <td class="num">{{ m.vendasAcoes | brl }}</td>
                    <td class="num" [class]="cls(m.lucroAcoes)">{{ m.lucroAcoes | brl: true }}</td>
                    <td>@if (m.vendasAcoes === 0) { — } @else if (m.isentoAcoes) { <span class="badge badge-ok">Dentro do limite · sobra {{ m.margemIsencao | brl }}</span> } @else { <span class="badge badge-neg">Limite de R$ 20 mil ultrapassado</span> }</td>
                    <td class="num">{{ m.impostoDevido | brl }}</td>
                    <td class="num">{{ m.irRendaFixa | brl }}</td>
                    <td class="num">{{ m.darf | brl }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </section>
      }

      <section class="card">
        <h2>Posições afetadas</h2>
        <div class="tabela-wrap">
          <table>
            <thead><tr><th>Ativo</th><th class="num">Qtd antes</th><th class="num">Qtd depois</th><th class="num">PM antes</th><th class="num">PM depois</th><th class="num">Valor depois</th></tr></thead>
            <tbody>
              @for (p of x.depois.posicoes; track p.ticker; let i = $index) {
                <tr>
                  <td><strong>{{ p.ticker }}</strong></td>
                  <td class="num">{{ x.antes.posicoes[i].quantidade | qtd }}</td>
                  <td class="num">{{ p.quantidade | qtd }}</td>
                  <td class="num">{{ x.antes.posicoes[i].precoMedio | brl }}</td>
                  <td class="num">{{ p.precoMedio | brl }}</td>
                  <td class="num">{{ p.valorMercado | brl }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </section>
    }
  `,
})
export class SimuladorPage {
  private readonly api = inject(ApiService);
  protected readonly ano = inject(AnoService).ano;
  protected readonly carteira = recurso<CarteiraResp>(() => `${API}/carteira`);
  protected readonly plano = recurso<PlanoMeta>(() => `${API}/simulacao/plano-meta?ano=${this.ano()}`);
  protected readonly cls = sinalClasse;
  protected readonly nova = nova;

  protected readonly linhas = signal<Linha[]>([nova()]);
  protected readonly r = signal<ResultadoSimulacao | null>(null);
  protected readonly erro = signal<string | null>(null);
  protected readonly calculando = signal(false);

  private readonly cotacoes = computed(() => new Map((this.carteira.value()?.posicoes ?? []).map((p) => [p.ticker, p.cotacao])));
  protected cotacao(ticker: string): string | null {
    const c = this.cotacoes().get(ticker.trim().toUpperCase());
    return c ? String(c) : null;
  }

  protected totalPlano(p: PlanoMeta) {
    return p.planoIsento.reduce((s, i) => s + i.valorVenda, 0);
  }

  protected set(i: number, campo: keyof Linha, v: string) {
    this.linhas.update((ls) =>
      ls.map((l, k) => {
        if (k !== i) return l;
        if (campo === 'quantidade' || campo === 'preco' || campo === 'taxas') return { ...l, [campo]: v === '' ? null : Number(v) };
        return { ...l, [campo]: v };
      }),
    );
  }

  protected remover(i: number) {
    this.linhas.update((ls) => ls.filter((_, k) => k !== i));
  }

  protected adicionar(ticker: string, quantidade: number, preco: number) {
    const vazia = (l: Linha) => !l.ticker && l.quantidade === null;
    this.linhas.update((ls) => [...ls.filter((l) => !vazia(l)), { ticker, tipo: 'VENDA', quantidade, preco, data: hojeISO(), taxas: null }]);
  }

  protected aplicarPlano(p: PlanoMeta) {
    this.linhas.set(p.planoIsento.map((i) => ({ ticker: i.ticker, tipo: 'VENDA' as const, quantidade: i.quantidade, preco: i.valorVenda / i.quantidade, data: hojeISO(), taxas: null })));
    void this.simular();
  }

  protected comparacao(x: ResultadoSimulacao) {
    const a = x.antes;
    const d = x.depois;
    return [
      { rotulo: 'Lucro realizado no ano', antes: a.meta.lucroRealizado, depois: d.meta.lucroRealizado },
      { rotulo: 'Proventos no ano', antes: a.meta.proventos, depois: d.meta.proventos },
      { rotulo: 'IR estimado no ano', antes: a.irAno, depois: d.irAno, inverso: true },
      { rotulo: 'Resultado para a meta', antes: a.meta.realizado, depois: d.meta.realizado },
      { rotulo: 'Falta para a meta', antes: a.meta.faltante, depois: d.meta.faltante, inverso: true },
      { rotulo: 'Meta atingida', antes: a.meta.percentual, depois: d.meta.percentual, pct: true },
      { rotulo: 'Valor de mercado da carteira', antes: a.totais.valorMercado, depois: d.totais.valorMercado },
      { rotulo: 'Resultado não realizado', antes: a.totais.lucroNaoRealizado, depois: d.totais.lucroNaoRealizado },
    ] as { rotulo: string; antes: number; depois: number; inverso?: boolean; pct?: boolean }[];
  }

  protected async simular() {
    this.erro.set(null);
    const ops: OperacaoSimulada[] = [];
    for (const l of this.linhas()) {
      if (!l.ticker.trim() && l.quantidade === null) continue;
      if (!l.ticker.trim() || !l.quantidade || l.quantidade <= 0) {
        this.erro.set('Preencha o ativo e uma quantidade maior que zero em todas as operações.');
        return;
      }
      ops.push({
        ticker: l.ticker.trim().toUpperCase(), tipo: l.tipo, quantidade: l.quantidade, data: l.data || undefined,
        ...(l.preco ? { preco: l.preco } : {}), ...(l.taxas ? { taxas: l.taxas } : {}),
      });
    }
    if (!ops.length) {
      this.erro.set('Adicione ao menos uma operação.');
      return;
    }
    this.calculando.set(true);
    try {
      this.r.set(await this.api.simular(ops, this.ano()));
    } catch (e) {
      this.erro.set(msgErro(e));
      this.r.set(null);
    } finally {
      this.calculando.set(false);
    }
  }
}
