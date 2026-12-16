import { Component, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { msgErro } from '../core/api.service';
import { AtualizacaoService } from '../core/atualizacao';
import { AuthService } from '../core/auth';

@Component({
  selector: 'app-login',
  template: `
    <div class="tela-login">
      <form class="card caixa" (submit)="$event.preventDefault(); entrar()">
        <div class="marca"><span class="wordmark"><b>Nureal</b><span class="quadrados"><i></i><i></i></span></span><span class="produto">Carteira<br />B3</span></div>
        <p class="suave" style="margin: 6px 0 16px">Tecnologia, dados e resultados. Entre para ver sua carteira.</p>
        <div class="campo"><label for="lg-usuario">Usuário</label>
          <input id="lg-usuario" type="text" autocomplete="username" autocapitalize="none" [value]="usuario()" #u (input)="usuario.set(u.value)" required /></div>
        <div class="campo" style="margin-top: 10px"><label for="lg-senha">Senha</label>
          <input id="lg-senha" type="password" autocomplete="current-password" [value]="senha()" #s (input)="senha.set(s.value)" required /></div>
        @if (erro(); as e) { <div class="aviso aviso-erro" style="margin-top: 12px">{{ e }}</div> }
        <button class="btn btn-primario" type="submit" style="width: 100%; margin-top: 16px" [disabled]="entrando() || !usuario() || !senha()">
          {{ entrando() ? 'Entrando…' : 'Entrar' }}</button>
      </form>
    </div>
  `,
  styles: `
    .tela-login { min-height: 100vh; min-height: 100dvh; display: grid; place-items: center; padding: 20px;
      background: radial-gradient(120% 60% at 0% 0%, var(--cor-login-brilho-verde), transparent 60%), radial-gradient(90% 50% at 100% 100%, var(--cor-login-brilho-amarelo), transparent 60%), var(--cor-fundo); }
    .caixa { width: 100%; max-width: 380px; padding: 32px 28px; border-radius: 22px; box-shadow: var(--sombra-alta); }
    .caixa .marca { margin-bottom: 18px; }
    .campo input { width: 100%; }
  `,
})
export class LoginPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly atualizacao = inject(AtualizacaoService);
  /** Para onde voltar depois de entrar (?voltar=). */
  readonly voltar = input<string>('');
  protected readonly usuario = signal('');
  protected readonly senha = signal('');
  protected readonly erro = signal<string | null>(null);
  protected readonly entrando = signal(false);

  protected async entrar() {
    this.entrando.set(true);
    this.erro.set(null);
    try {
      await this.auth.entrar(this.usuario().trim(), this.senha());
      const destino = this.voltar() && this.voltar().startsWith('/') && !this.voltar().startsWith('/login') ? this.voltar() : '/carteira';
      await this.router.navigateByUrl(destino);
      this.atualizacao.atualizarCotacoes();
    } catch (e) {
      this.erro.set(msgErro(e));
      this.senha.set('');
    } finally {
      this.entrando.set(false);
    }
  }
}
