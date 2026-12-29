import { NgTemplateOutlet } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { DetalhePesquisa, descreverCriterios, descreverPartida, emAndamento, ESTADO_PESQUISA, Experimento, fmtNum, fmtUSD, JANELAS, NOME_JANELA, podeRetomar, Proposta, SITUACAO_EXPERIMENTO } from '../core/agente';
import { AGENTE, AgenteService, acompanhar } from '../core/agente.service';
import { msgErro } from '../core/api.service';
import { recurso } from '../core/atualizacao';
import { fmtBRL, FORMATOS, sinalClasse } from '../core/formatos';
import { Opcao } from '../core/periodo';
import { TelaService } from '../core/tela.service';
import { ExperimentoAgenteComponent } from '../shared/experimento-agente.component';
import { TextoAgenteComponent } from '../shared/texto-agente.component';
import { EstadoComponent } from '../ui/estado.component';
import { FolhaComponent } from '../ui/folha.component';
import { IconeComponent } from '../ui/icone.component';
import { SegmentosComponent } from '../ui/segmentos.component';

type Visao = 'resumo' | 'experimentos' | 'plano';

@Component({
  selector: 'app-pesquisa',
  imports: [EstadoComponent, ExperimentoAgenteComponent, FolhaComponent, IconeComponent, NgTemplateOutlet, RouterLink, SegmentosComponent, TextoAgenteComponent, ...FORMATOS],
  template: `
    <app-estado [carregando]="res.isLoading() && !res.value()" [erro]="res.value() ? null : res.error()" />
    @if (semLogin()) { <a class="btn btn-primario" routerLink="/login">Entrar</a> }
    @if (res.value(); as p) {
      <header class="page-header so-desktop">
        <div class="titulo"><a class="btn-voltar" routerLink="/laboratorio/agente" aria-label="Voltar"><svg appIcone="voltar"></svg></a><h1>{{ p.nome }}</h1></div>
        @if (p.estado !== 'RASCUNHO') { <div class="acoes"><button class="btn" type="button" (click)="perguntar()">Perguntar</button><button class="btn" type="button" (click)="novaDaqui()">Nova a partir desta</button></div> }
      </header>

      @if (p.estado === 'RASCUNHO') {
        <section class="card">
          <h2>Confira o plano</h2>
          <p>{{ p.objetivo }}</p>
          <ng-container [ngTemplateOutlet]="plano" />
        </section>
        @for (a of p.avisos; track $index) { <div class="aviso aviso-alerta">{{ a }}</div> }
        <section class="card">
          <p>Ao começar, o servidor trabalha sozinho e para se chegar a <b>{{ usd(p.plano.limites.custoUsd) }}</b> de gasto estimado. Você pode fechar o app e cancelar quando quiser.</p>
          <div class="acoes"><button class="btn btn-primario" type="button" [disabled]="ocupado()" (click)="iniciar(p)">Começar pesquisa</button><button class="btn" type="button" [disabled]="ocupado()" (click)="excluir(p)">Excluir</button></div>
        </section>
      } @else {
        <section class="card">
          <div class="titulo-lista"><h2>{{ andamento(p) }}</h2><span class="badge" [class]="estados[p.estado].selo">{{ p.cancelando ? 'Cancelando' : estados[p.estado].rotulo }}</span></div>
          <p class="suave">{{ p.objetivo }}</p>
          @if (p.erro) { <div class="aviso" [class.aviso-erro]="p.estado === 'FALHOU'" [class.aviso-alerta]="p.estado !== 'FALHOU'">{{ p.erro }}</div> }
          <div class="faixa">
            <div><span>Gasto estimado</span><b>{{ usd(p.custoUsd) }}</b><small class="suave">de {{ usd(p.plano.limites.custoUsd) }}</small></div>
            <div><span>Experimentos</span><b>{{ p.experimentos.length }}</b><small class="suave">de {{ p.plano.limites.experimentos }}</small></div>
            <div><span>Simulações</span><b>{{ p.simulacoes }}</b><small class="suave">de {{ p.plano.limites.simulacoes }}</small></div>
          </div>
          @if (andando(p.estado) && !p.cancelando) { <button class="btn acao" type="button" [disabled]="ocupado()" (click)="cancelar(p)">Cancelar pesquisa</button> }
          @if (retomavel(p.estado)) { <button class="btn btn-primario acao" type="button" [disabled]="ocupado()" (click)="abrirRetomar(p)">Continuar de onde parou</button> }
        </section>

        @for (a of pendentes(); track a.id) {
          <section class="card proposta">
            <h2>O agente propõe um cenário</h2>
            <p class="suave">{{ a.justificativa }}</p>
            @if (a.teste; as t) { <div class="faixa"><div><span>No teste final</span><b [class]="cls(t.rentabilidade)">{{ t.rentabilidade | pct: true }}</b></div><div><span>CDI</span><b>{{ t.cdi | pct: true }}</b></div><div><span>Maior queda</span><b>{{ t.drawdownMaximo | pct }}</b></div></div> }
            <div class="acoes decisao"><button class="btn btn-primario" type="button" (click)="revisar(a)">Revisar</button><button class="btn" type="button" [disabled]="ocupado()" (click)="rejeitar(a)">Rejeitar</button><button class="btn" type="button" (click)="aberto.set(a.experimentoId)">Ver experimento {{ a.experimento }}</button></div>
          </section>
        }
        @for (c of p.acompanhamento ?? []; track c.cenarioId) {
          <section class="card">
            <div class="titulo-lista"><h2>Desde a aprovação</h2><a [routerLink]="['/laboratorio', c.cenarioId]">Abrir cenário</a></div>
            <p class="suave pequeno">{{ c.nome }} · {{ c.pregoes | plural: 'pregão' : 'pregões' }} desde {{ c.desde | dataBr }}</p>
            @if (c.realizado; as r) { <div class="faixa"><div><span>Rendeu</span><b [class]="cls(r.rentabilidade)">{{ r.rentabilidade | pct: true }}</b></div><div><span>CDI</span><b>{{ r.cdi | pct: true }}</b></div><div><span>Maior queda</span><b>{{ r.drawdownMaximo | pct }}</b></div></div> }
            @if (c.esperado; as x) { <p class="pequeno suave">No teste final rendeu {{ x.rentabilidadeAnualizada | pct: true }} ao ano, com queda de {{ x.drawdownMaximo | pct }}.</p> }
            @for (t of c.alertas; track $index) { <div class="aviso aviso-alerta">{{ t }}</div> }
            @if (c.amostraPequena) { <p class="pequeno suave">Ainda são poucos pregões para concluir algo.</p> }
          </section>
        }

        <app-segmentos rotulo="Ver" [opcoes]="visoes" [valor]="visao()" (valorChange)="visao.set($event)" />
        @switch (visao()) {
          @case ('resumo') {
            <section class="card">
              @if (p.relatorio) { <app-texto-agente [texto]="p.relatorio" /> }
              @else { <p class="sem-nada">{{ andando(p.estado) ? 'O relatório aparece aqui quando a pesquisa terminar.' : 'Esta pesquisa ainda não tem relatório.' }}</p> }
            </section>
            @for (a of p.avisos; track $index) { <div class="aviso">{{ a }}</div> }
            <p class="pequeno suave">Simulações com cotações passadas, antes do imposto. Resultado passado não garante o futuro.</p>
          }
          @case ('experimentos') {
            <section class="card">
              @if (p.referencias?.manter?.TESTE; as m) { <p class="pequeno suave">Sem fazer nada, o teste final rendeu {{ m.rentabilidade | pct: true }} com queda de {{ m.drawdownMaximo | pct }}.</p> }
              <ul class="lista quebra">
                @for (e of ordenados(); track e.id) {
                  <li><button class="item" type="button" (click)="aberto.set(e.id)">
                    <span class="t">{{ e.numero }}. {{ e.nome }}</span>
                    @if (ultima(e); as u) { <span class="v" [class]="cls(u.r.rentabilidade)">{{ u.r.rentabilidade | pct: true }}</span> } @else { <span class="v">—</span> }
                    <span><span class="badge" [class]="situacoes[e.situacao].selo">{{ situacoes[e.situacao].rotulo }}</span></span>
                    @if (ultima(e); as u) { <span class="x">{{ u.nome }} · queda {{ u.r.drawdownMaximo | pct }}</span> }
                  </button></li>
                } @empty { <li class="sem-nada">Nenhum experimento ainda.</li> }
              </ul>
            </section>
          }
          @case ('plano') {
            <section class="card"><ng-container [ngTemplateOutlet]="plano" /></section>
            <section class="card">
              <h2>Registro</h2>
              <dl class="pares">
                @if (p.modelo) { <div><dt>Modelo</dt><dd>{{ p.modelo }}</dd></div> }
                <div><dt>Chamadas ao modelo</dt><dd>{{ p.chamadas }} de {{ p.plano.limites.chamadas }}</dd></div>
                <div><dt>Consultas à validação</dt><dd>{{ p.usosValidacao }}</dd></div>
                @if (p.dados; as d) { <div><dt>Cotações congeladas</dt><dd>{{ d.assinatura }}</dd></div> }
              </dl>
              @for (a of p.dados?.avisos ?? []; track $index) { <div class="aviso">{{ a }}</div> }
              <details class="nota"><summary>Últimos passos</summary><ul class="lista">@for (e of p.eventos; track e.id) {
                <li><div class="item"><span class="t">{{ nomeEvento(e.nome) }}</span><span class="v">@if (e.custoUsd) { {{ usd(e.custoUsd) }} }</span><span class="s">{{ e.situacao === 'OK' ? '' : e.resumo }}</span><span class="x">{{ e.criadoEm.slice(11, 16) }}</span></div></li>
              }</ul></details>
            </section>
          }
        }
      }

      <ng-template #plano>
        <dl class="pares">
          <div><dt>Ativos</dt><dd>{{ p.plano.universo.join(', ') }}</dd></div>
          <div><dt>Começa com</dt><dd>{{ partida(p) }}</dd></div>
          @for (j of janelas; track j) { <div><dt>{{ nomeJanela[j] }}</dt><dd>{{ p.plano.janelas[j].inicio | dataBr }} a {{ p.plano.janelas[j].fim | dataBr }}</dd></div> }
          <div><dt>Sucesso</dt><dd>@for (c of criterios(p.plano.criterios); track c) { <span class="linha">{{ c }}</span> }</dd></div>
          <div><dt>Operações</dt><dd><span class="linha">Custo de {{ n(p.plano.politicas.custoOperacaoPct) }}%, mínimo de {{ p.plano.politicas.valorMinimoOperacao | brl }}</span>@if (p.plano.politicas.cotaResidual; as c) { <span class="linha">Mantém ao menos {{ c | plural: 'cota' : 'cotas' }}</span> } @if (p.plano.politicas.carenciaVendaDias; as c) { <span class="linha">Vendas voltam a comprar após {{ c | plural: 'dia' : 'dias' }}</span> }</dd></div>
          <div><dt>Estratégias</dt><dd>{{ tipos(p) }}</dd></div>
          <div><dt>Limites</dt><dd><span class="linha">{{ usd(p.plano.limites.custoUsd) }} e {{ p.plano.limites.minutos }} minutos</span><span class="linha">{{ p.plano.limites.experimentos }} experimentos, {{ p.plano.limites.simulacoes }} simulações</span></dd></div>
        </dl>
      </ng-template>

      @if (aberto(); as id) { <app-experimento-agente [pesquisa]="p.id" [id]="id" (fechar)="aberto.set(null)" /> }
      @if (proposta(); as a) {
        <app-folha titulo="Criar o cenário?" (fechar)="proposta.set(null)">
          <p>Cria um cenário virtual que começa hoje, com estas regras. Ele não envia ordens para a sua carteira.</p>
          <div class="campo"><label for="pr-nome">Nome do cenário</label><input id="pr-nome" maxlength="120" [value]="nome()" #nm (input)="nome.set(nm.value)" /></div>
          <dl class="pares"><div><dt>Começa com</dt><dd>{{ partidaProposta(a) }}</dd></div><div><dt>Custo por operação</dt><dd>{{ n(a.politicas.custoOperacaoPct) }}%</dd></div></dl>
          @for (r of a.regras; track $index) { <h3>{{ r.nome }}</h3><ul class="regras">@for (t of r.regras; track $index) { <li>{{ t }}</li> }</ul> }
          <p class="pequeno suave">A proposta vale até {{ a.expiraEm | dataBr }}.</p>
          @if (erro()) { <div class="aviso aviso-erro">{{ erro() }}</div> }
          <div rodape class="acoes"><button class="btn btn-primario" type="button" [disabled]="ocupado() || !nome().trim()" (click)="aprovar(a)">{{ ocupado() ? 'Criando…' : 'Criar cenário' }}</button><button class="btn" type="button" (click)="proposta.set(null)">Agora não</button></div>
        </app-folha>
      }
      @if (retomando()) {
        <app-folha titulo="Continuar a pesquisa" (fechar)="retomando.set(false)">
          <p>Os experimentos feitos ficam. Se ela parou no limite, aumente aqui, até o teto definido em Ajustes.</p>
          <div class="form-linha">
            <div class="campo"><label for="rt-g">Gasto máximo total (US$)</label><input id="rt-g" #g type="number" inputmode="decimal" step="0.5" [value]="p.plano.limites.custoUsd" /></div>
            <div class="campo"><label for="rt-c">Chamadas ao modelo</label><input id="rt-c" #c type="number" inputmode="numeric" [value]="p.plano.limites.chamadas" /></div>
            <div class="campo"><label for="rt-s">Simulações</label><input id="rt-s" #s type="number" inputmode="numeric" [value]="p.plano.limites.simulacoes" /></div>
            <div class="campo"><label for="rt-e">Experimentos</label><input id="rt-e" #x type="number" inputmode="numeric" [value]="p.plano.limites.experimentos" /></div>
            <div class="campo"><label for="rt-m">Minutos</label><input id="rt-m" #m type="number" inputmode="numeric" [value]="p.plano.limites.minutos" /></div>
          </div>
          @if (erro()) { <div class="aviso aviso-erro" style="margin-top: 12px">{{ erro() }}</div> }
          <div rodape class="acoes"><button class="btn btn-primario" type="button" [disabled]="ocupado()" (click)="retomar(p, { custoUsd: +g.value, chamadas: +c.value, simulacoes: +s.value, experimentos: +x.value, minutos: +m.value })">Continuar</button></div>
        </app-folha>
      }
    }
  `,
  styles: `
    .titulo { display: flex; align-items: center; gap: 6px; } h2 { margin: 0; } .card > p { margin: 8px 0 12px; }
    .faixa { margin: 12px 0; } .faixa small { font-size: 11px; } .acao { margin-top: 4px; } .aviso { margin-bottom: 12px; }
    .proposta { border-color: var(--cor-acao); } .decisao { margin-top: 14px; }
    .pares dt { flex: none; } .linha { display: block; } .pares dd { overflow-wrap: anywhere; }
    h3 { margin: 14px 0 4px; font-size: 14px; letter-spacing: 0; text-transform: none; color: var(--cor-texto); } .regras { margin: 0 0 12px; padding-left: 18px; font-size: 13px; color: var(--cor-texto-medio); }
  `,
})
export class PesquisaPage {
  private readonly agente = inject(AgenteService);
  private readonly router = inject(Router);
  private readonly tela = inject(TelaService);
  private readonly id = toSignal(inject(ActivatedRoute).paramMap.pipe(map((m) => Number(m.get('id')))), { initialValue: 0 });
  protected readonly usd = fmtUSD;
  protected readonly n = fmtNum;
  protected readonly cls = sinalClasse;
  protected readonly estados = ESTADO_PESQUISA;
  protected readonly situacoes = SITUACAO_EXPERIMENTO;
  protected readonly nomeJanela = NOME_JANELA;
  protected readonly janelas = JANELAS;
  protected readonly andando = emAndamento;
  protected readonly retomavel = podeRetomar;
  protected readonly criterios = descreverCriterios;
  protected readonly visoes: Opcao<Visao>[] = [{ id: 'resumo', rotulo: 'Relatório' }, { id: 'experimentos', rotulo: 'Experimentos' }, { id: 'plano', rotulo: 'Plano' }];
  protected readonly visao = signal<Visao>('resumo');
  protected readonly aberto = signal<number | null>(null);
  protected readonly proposta = signal<Proposta | null>(null);
  protected readonly retomando = signal(false);
  protected readonly nome = signal('');
  protected readonly ocupado = signal(false);
  protected readonly erro = signal<string | null>(null);
  protected readonly res = recurso<DetalhePesquisa>(() => (this.id() ? `${AGENTE}/pesquisas/${this.id()}` : undefined));
  protected readonly semLogin = computed(() => (this.res.error() as HttpErrorResponse | undefined)?.status === 401);
  protected readonly pendentes = computed(() => (this.res.value()?.propostas ?? []).filter((p) => p.estado === 'PENDENTE'));
  /** Quem chegou mais longe primeiro; empate, o que rendeu mais na última janela. */
  protected readonly ordenados = computed(() => {
    const passo = (e: Experimento) => JANELAS.filter((j) => e.janelas[j]).length + (e.situacao === 'VALIDADA_HISTORICAMENTE' || e.situacao === 'EM_ACOMPANHAMENTO' ? 10 : 0);
    return [...(this.res.value()?.experimentos ?? [])].sort((a, b) => passo(b) - passo(a) || (this.ultima(b)?.r.rentabilidade ?? -9) - (this.ultima(a)?.r.rentabilidade ?? -9));
  });

  constructor() {
    this.tela.usar({
      titulo: () => this.res.value()?.nome ?? 'Pesquisa',
      voltar: () => ({ rotulo: 'Agente', fn: () => this.router.navigate(['/laboratorio/agente']) }),
      menu: () => (this.res.value() && this.res.value()!.estado !== 'RASCUNHO' ? [{ rotulo: 'Perguntar sobre esta pesquisa', fn: () => this.perguntar() }, { rotulo: 'Nova a partir desta', fn: () => this.novaDaqui() }] : []),
    });
    acompanhar(() => !!this.res.value() && emAndamento(this.res.value()!.estado), () => this.res.reload(), 4000);
  }

  protected andamento(p: DetalhePesquisa) {
    if (p.estado === 'ENFILEIRADA' && p.naFrente) return `${p.naFrente} ${p.naFrente === 1 ? 'pesquisa' : 'pesquisas'} na frente`;
    if (emAndamento(p.estado)) return p.etapa ?? 'Trabalhando';
    const passou = p.experimentos.filter((e) => e.situacao === 'VALIDADA_HISTORICAMENTE' || e.situacao === 'EM_ACOMPANHAMENTO').length;
    if (p.estado !== 'CONCLUIDA') return 'A pesquisa parou';
    return passou ? `${passou} de ${p.experimentos.length} ${passou === 1 ? 'passou' : 'passaram'} no teste final` : 'Nenhuma regra passou no teste final';
  }
  protected ultima(e: Experimento) {
    const j = [...JANELAS].reverse().find((n) => e.janelas[n]);
    return j ? { nome: NOME_JANELA[j], r: e.janelas[j]! } : null;
  }
  protected partida(p: DetalhePesquisa) {
    return descreverPartida(p.plano.partida, p.cenarioPartida, fmtBRL);
  }
  /** Carteira e cenário entram com a composição do dia da aprovação: o servidor explica. */
  protected partidaProposta(a: Proposta) {
    return a.partida.tipo === 'CAPITAL' || a.partida.tipo === 'ALOCACAO' ? descreverPartida(a.partida, null, fmtBRL) : a.descricaoPartida;
  }
  protected tipos(p: DetalhePesquisa) {
    return p.plano.tipos.length ? p.plano.tipos.map((t) => p.nomesTipos[t] ?? t).join(', ') : 'Todas do catálogo';
  }
  protected nomeEvento(n: string) {
    const t = n.replace(/_/g, ' ').toLowerCase();
    return t.charAt(0).toUpperCase() + t.slice(1);
  }

  private async acao(fn: () => Promise<unknown>, naTela = false): Promise<boolean> {
    this.ocupado.set(true);
    this.erro.set(null);
    try {
      await fn();
      this.res.reload();
      return true;
    } catch (e) {
      if (naTela) this.erro.set(msgErro(e));
      else this.tela.avisar(msgErro(e), 'aviso-erro');
      return false;
    } finally {
      this.ocupado.set(false);
    }
  }

  protected iniciar(p: DetalhePesquisa) {
    return this.acao(() => this.agente.iniciar(p.id, p.impressao));
  }
  protected async excluir(p: DetalhePesquisa) {
    if (!(await this.tela.confirmar('Excluir este plano?', p.nome, 'Excluir'))) return;
    try {
      await this.agente.excluir(p.id);
      await this.router.navigate(['/laboratorio/agente']);
    } catch (e) {
      this.tela.avisar(msgErro(e), 'aviso-erro');
    }
  }
  protected async cancelar(p: DetalhePesquisa) {
    if (await this.tela.confirmar('Cancelar a pesquisa?', 'O que já foi testado fica guardado e dá para continuar depois.', 'Cancelar pesquisa', true, 'Voltar')) await this.acao(() => this.agente.cancelar(p.id));
  }
  protected abrirRetomar(_p: DetalhePesquisa) {
    this.erro.set(null);
    this.retomando.set(true);
  }
  protected async retomar(p: DetalhePesquisa, limites: DetalhePesquisa['plano']['limites']) {
    if (await this.acao(() => this.agente.retomar(p.id, limites), true)) this.retomando.set(false);
  }
  protected revisar(a: Proposta) {
    this.nome.set(a.nome);
    this.erro.set(null);
    this.proposta.set(a);
  }
  protected async aprovar(a: Proposta) {
    const ok = await this.acao(() => this.agente.aprovar(a, this.nome().trim()), true);
    if (!ok) return;
    this.proposta.set(null);
    this.tela.avisar('Cenário criado. O acompanhamento aparece aqui e em Cenários.');
  }
  protected async rejeitar(a: Proposta) {
    if (await this.tela.confirmar('Rejeitar a proposta?', 'O experimento continua guardado na pesquisa.', 'Rejeitar')) await this.acao(() => this.agente.rejeitar(a.id));
  }
  protected perguntar() {
    void this.router.navigate(['/laboratorio/agente'], { queryParams: { ver: 'conversa', pesquisa: this.id() } });
  }
  protected novaDaqui() {
    void this.router.navigate(['/laboratorio/agente'], { queryParams: { nova: this.id() } });
  }
}
