import { Component, inject, signal } from '@angular/core';
import { msgErro } from '../core/api.service';
import { AuthService } from '../core/auth';
import { FontesCotacoesComponent } from '../shared/fontes-cotacoes.component';

@Component({
  selector: 'app-conta',
  imports: [FontesCotacoesComponent],
  template: `
    <header class="page-header"><div><h1>Configurações</h1>@if (auth.estado()?.usuario; as u) { <p class="suave">Entrou como <strong>{{ u }}</strong>.</p> }</div></header>
    <section class="card" style="max-width: 460px">
      <h2>Trocar senha</h2>
      <form (submit)="$event.preventDefault(); trocar()">
        <div class="campo"><label for="ct-atual">Senha atual</label>
          <input id="ct-atual" type="password" autocomplete="current-password" [value]="atual()" #a (input)="atual.set(a.value)" /></div>
        <div class="campo" style="margin-top: 10px"><label for="ct-nova">Senha nova (mínimo 10 caracteres)</label>
          <input id="ct-nova" type="password" autocomplete="new-password" [value]="nova()" #n (input)="nova.set(n.value)" /></div>
        <div class="campo" style="margin-top: 10px"><label for="ct-conf">Repita a senha nova</label>
          <input id="ct-conf" type="password" autocomplete="new-password" [value]="conf()" #c (input)="conf.set(c.value)" /></div>
        @if (msg(); as m) { <div class="aviso" [class]="m.tipo" style="margin-top: 12px">{{ m.texto }}</div> }
        <button class="btn btn-primario" type="submit" style="margin-top: 14px"
          [disabled]="!atual() || nova().length < 10 || nova() !== conf() || salvando()">Trocar senha</button>
        <p class="pequeno suave" style="margin-top: 8px">Trocar a senha encerra as sessões abertas em outros aparelhos.</p>
      </form>
    </section>
    <app-fontes-cotacoes />
  `,
  styles: `.campo input { width: 100%; }`,
})
export class ContaPage {
  protected readonly auth = inject(AuthService);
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
