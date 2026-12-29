import { Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { msgErro } from '../core/api.service';
import { AuthService } from '../core/auth';
import { escolherTema, tema, TEMAS } from '../core/aparencia';
import { alternarValoresOcultos, valoresOcultos } from '../core/privacidade';
import { IconeComponent } from '../ui/icone.component';
import { SegmentosComponent } from '../ui/segmentos.component';
import { AgenteAjustesComponent } from '../shared/agente-ajustes.component';
import { FontesCotacoesComponent } from '../shared/fontes-cotacoes.component';

@Component({
  selector: 'app-conta',
  imports: [AgenteAjustesComponent, FontesCotacoesComponent, IconeComponent, RouterLink, SegmentosComponent],
  template: `
    <header class="page-header"><div><h1>Ajustes</h1></div></header>
    <div class="ajustes">
      <section class="card">
        <h2>Aparência</h2>
        <app-segmentos rotulo="Tema" [opcoes]="temas" [valor]="tema()" (valorChange)="escolherTema($event)" />
        <p class="pequeno suave">Automático acompanha o claro e escuro do aparelho.</p>
        <label class="linha-ajuste"><span>Esconder valores<small>Mostra só os percentuais. É o mesmo que o botão do olho.</small></span><input type="checkbox" [checked]="ocultos()" (change)="alternarValores()" /></label>
      </section>

      <section class="card">
        <h2>Dados</h2>
        <a class="linha-ajuste" routerLink="/importar"><span>Importar da B3<small>Extratos e histórico de cotações</small></span><svg appIcone="avancar"></svg></a>
        <a class="linha-ajuste" routerLink="/movimentacoes"><span>Lançamentos<small>Conferir ou lançar uma operação à mão</small></span><svg appIcone="avancar"></svg></a>
      </section>
      <app-fontes-cotacoes />
      <app-agente-ajustes />

      <details class="card recolhivel">
        <summary><h2>Trocar senha</h2></summary>
        <form (submit)="$event.preventDefault(); trocar()">
          <div class="campo"><label for="ct-atual">Senha atual</label>
            <input id="ct-atual" type="password" autocomplete="current-password" [value]="atual()" #a (input)="atual.set(a.value)" /></div>
          <div class="campo"><label for="ct-nova">Senha nova (mínimo 10 caracteres)</label>
            <input id="ct-nova" type="password" autocomplete="new-password" [value]="nova()" #n (input)="nova.set(n.value)" /></div>
          <div class="campo"><label for="ct-conf">Repita a senha nova</label>
            <input id="ct-conf" type="password" autocomplete="new-password" [value]="conf()" #c (input)="conf.set(c.value)" /></div>
          @if (msg(); as m) { <div class="aviso" [class]="m.tipo">{{ m.texto }}</div> }
          <button class="btn btn-primario" type="submit" [disabled]="!atual() || nova().length < 10 || nova() !== conf() || salvando()">Trocar senha</button>
          <p class="pequeno suave">Trocar a senha encerra as sessões abertas em outros aparelhos.</p>
        </form>
      </details>
      @if (auth.estado()?.usuario; as u) {
        <section class="card"><div class="linha-ajuste"><span>{{ u }}<small>Conta conectada</small></span><button class="btn" type="button" (click)="sair()">Sair</button></div></section>
      }
    </div>
  `,
  styles: `
    .ajustes { max-width: 760px; }
    .campo input { width: 100%; }
    form { display: grid; gap: 12px; } form p { margin: 0; }
    app-segmentos { margin-bottom: 6px; }
    .linha-ajuste { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 52px; padding: 6px 0; border-top: 1px solid var(--cor-borda); color: inherit; font-size: 15px; font-weight: 500; text-decoration: none; cursor: pointer; }
    h2 + .linha-ajuste, div.linha-ajuste { border-top: 0; }
    .linha-ajuste small { display: block; color: var(--cor-texto-suave); font-size: 12px; font-weight: 400; }
    .linha-ajuste input { flex: none; width: 22px; height: 22px; }
    .linha-ajuste svg { flex: none; width: 18px; height: 18px; fill: none; stroke: var(--cor-texto-suave); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  `,
})
export class ContaPage {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  protected readonly tema = tema;
  protected readonly temas = TEMAS;
  protected readonly escolherTema = escolherTema;
  protected readonly ocultos = valoresOcultos;
  protected readonly alternarValores = alternarValoresOcultos;
  protected async sair() {
    await this.auth.sair();
    await this.router.navigate(['/login']);
  }
  protected readonly atual = signal('');
  protected readonly nova = signal('');
  protected readonly conf = signal('');
  protected readonly salvando = signal(false);
  protected readonly msg = signal<{ tipo: string; texto: string } | null>(null);

  protected async trocar() {
    this.salvando.set(true);
    this.msg.set(null);
    try {
      await this.auth.trocarSenha(this.atual(), this.nova());
      this.atual.set('');
      this.nova.set('');
      this.conf.set('');
      this.msg.set({ tipo: 'aviso-ok', texto: 'Senha trocada. As outras sessões foram encerradas.' });
    } catch (e) {
      this.msg.set({ tipo: 'aviso-erro', texto: msgErro(e) });
    } finally {
      this.salvando.set(false);
    }
  }
}
