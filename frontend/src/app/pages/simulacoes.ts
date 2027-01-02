import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { msgErro } from '../core/api.service';
import { recurso } from '../core/atualizacao';
import { LAB, LaboratorioService, SimulacaoResumo } from '../core/laboratorio';
import { TelaService } from '../core/tela.service';
import { LabAbasComponent } from '../shared/lab-abas.component';
import { FolhaSimulacaoComponent, LinhaSimulacaoComponent } from '../shared/simulacao.component';
import { EstadoComponent } from '../ui/estado.component';
import { FolhaComponent } from '../ui/folha.component';

/** Simulador: os grupos de estratégias já testados e salvos, e a porta para uma simulação nova. */
@Component({
  selector: 'app-simulacoes',
  imports: [RouterLink, LabAbasComponent, EstadoComponent, FolhaComponent, LinhaSimulacaoComponent, FolhaSimulacaoComponent],
  template: `
    <header class="page-header so-desktop">
      <div><h1>Simulador</h1><p class="suave">Teste grupos de estratégias no passado e salve os que valem a pena.</p></div>
      <div class="acoes"><a class="btn btn-primario" routerLink="/laboratorio/simulador/nova">Nova simulação</a></div>
    </header>
    <app-lab-abas atual="simulador" />
    <app-estado [carregando]="lista.isLoading() && !lista.value()" [erro]="lista.error()" />
    @if (lista.value(); as l) {
      @if (l.length) {
        <section class="card lista-sim" aria-label="Simulações salvas">
          @for (s of l; track s.id) { <app-linha-simulacao [s]="s" (detalhes)="aberta.set(s.id)" /> }
        </section>
      } @else {
        <section class="card sem-nada">Teste um grupo de estratégias e salve com um nome.<br />Depois, é só escolher ele ao criar um cenário.<br />
          <a class="btn btn-primario" routerLink="/laboratorio/simulador/nova">Nova simulação</a></section>
      }
    }
    @if (atual(); as s) {
      <app-folha-simulacao [id]="s.id" (fechar)="aberta.set(null)">
        <button class="btn" type="button" (click)="opcoes.set(true)">Opções</button>
        <button class="btn btn-primario" type="button" (click)="criarCenario(s)" [disabled]="!!s.desativadas.length">Criar cenário</button>
      </app-folha-simulacao>
      @if (opcoes()) {
        <app-folha [titulo]="s.nome" (fechar)="opcoes.set(false)">
          <ul class="menu-acoes">
            <li><button type="button" (click)="abrir(s)">Abrir no Simulador<small>Mudar parâmetros, período ou estratégias</small></button></li>
            <li><button type="button" (click)="recalcular(s)" [disabled]="ocupado()">{{ ocupado() ? 'Atualizando…' : 'Atualizar números' }}<small>Refaz o teste com as cotações de hoje</small></button></li>
            <li><button type="button" (click)="nome.set(s.nome)">Renomear</button></li>
            <li><button type="button" class="perigo" (click)="excluir(s)">Excluir<small>Os cenários criados com ela continuam</small></button></li>
          </ul>
        </app-folha>
      }
      @if (nome() !== null) {
        <app-folha titulo="Renomear" (fechar)="nome.set(null)">
          <div class="campo"><label for="sim-nome">Nome</label><input id="sim-nome" type="text" maxlength="120" [value]="nome()" #n (input)="nome.set(n.value)" /></div>
          <div rodape class="acoes"><button class="btn btn-primario" type="button" (click)="renomear(s)" [disabled]="ocupado() || !nome()!.trim()">Salvar</button></div>
        </app-folha>
      }
    }
  `,
  styles: `
    :host { display:block; min-width:0; }
    .card.lista-sim { padding:0; overflow:hidden; }
    .sem-nada .btn { margin-top:12px; }
  `,
})
export class SimulacoesPage {
  private readonly lab = inject(LaboratorioService);
  private readonly tela = inject(TelaService);
  private readonly router = inject(Router);
  protected readonly lista = recurso<SimulacaoResumo[]>(() => `${LAB}/simulacoes`);
  protected readonly aberta = signal<number | null>(null);
  protected readonly atual = computed(() => this.lista.value()?.find((s) => s.id === this.aberta()) ?? null);
  protected readonly opcoes = signal(false);
  protected readonly nome = signal<string | null>(null);
  protected readonly ocupado = signal(false);

  constructor() {
    this.tela.usar({ principal: () => ({ rotulo: 'Simulação', fn: () => this.router.navigate(['/laboratorio/simulador/nova']) }) });
  }
  protected criarCenario(s: SimulacaoResumo) {
    return this.router.navigate(['/laboratorio'], { queryParams: { simulacao: s.id } });
  }
  protected abrir(s: SimulacaoResumo) {
    return this.router.navigate(['/laboratorio/simulador/nova'], { queryParams: { de: s.id } });
  }
  protected recalcular(s: SimulacaoResumo) {
    return this.gravar(() => this.lab.atualizarSimulacao(s.id, { recalcular: true }), 'Números atualizados com as cotações de hoje.');
  }
  protected renomear(s: SimulacaoResumo) {
    return this.gravar(() => this.lab.atualizarSimulacao(s.id, { nome: this.nome()!.trim() }), 'Nome alterado.');
  }
  protected async excluir(s: SimulacaoResumo) {
    if (!(await this.tela.confirmar(`Excluir "${s.nome}"?`, 'A simulação e o resultado salvo saem da lista. Não dá para desfazer.', 'Excluir'))) return;
    await this.gravar(() => this.lab.excluirSimulacao(s.id), 'Simulação excluída.');
    this.aberta.set(null);
  }
  private async gravar(fn: () => Promise<unknown>, texto: string) {
    this.ocupado.set(true);
    try {
      await fn();
      this.opcoes.set(false);
      this.nome.set(null);
      this.tela.avisar(texto);
    } catch (e) {
      this.tela.avisar(msgErro(e), 'aviso-erro');
    } finally {
      this.ocupado.set(false);
    }
  }
}
