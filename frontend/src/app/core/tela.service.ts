import { DestroyRef, inject, Injectable, signal } from '@angular/core';
import { NomeIcone } from '../ui/icone.component';

/** Ícones que uma tela pode pôr na barra do topo. */
export type Icone = Extract<NomeIcone, 'atualizar' | 'mais' | 'buscar' | 'filtro' | 'ajustes' | 'editar' | 'comparar' | 'laboratorio'>;
export interface AcaoTela {
  rotulo: string;
  fn: () => unknown;
  icone?: Icone;
  detalhe?: string;
  perigo?: boolean;
  desabilitada?: boolean;
}
/** O que a tela aberta coloca na moldura do celular (barra do topo, menu "⋯", botão flutuante). Funções: reagem aos signals. */
export interface ConfigTela {
  titulo?: () => string | undefined;
  /** Contexto de navegação do botão voltar na moldura do aplicativo. */
  voltar?: () => AcaoTela | null;
  /** Estado curto que cabe ao lado do título na moldura. */
  estado?: () => { texto: string; salvo?: boolean } | null;
  atalhos?: () => AcaoTela[];
  menu?: () => AcaoTela[];
  principal?: () => AcaoTela | null;
  /** Atualização manual disponível nas ações globais do topo. */
  atualizar?: () => unknown;
}
export interface Confirmacao { titulo: string; texto?: string; acao: string; nao: string; perigo: boolean; responder: (ok: boolean) => void; }

@Injectable({ providedIn: 'root' })
export class TelaService {
  readonly config = signal<ConfigTela>({});
  readonly aviso = signal<{ tipo: string; texto: string; id: number } | null>(null);
  readonly confirmacao = signal<Confirmacao | null>(null);
  private relogio?: ReturnType<typeof setTimeout>;

  /** Chamar no construtor da página; sai sozinho quando ela fecha. */
  usar(c: ConfigTela) {
    this.config.set(c);
    inject(DestroyRef).onDestroy(() => this.config.update((x) => (x === c ? {} : x)));
  }

  /** Mensagem rápida que some sozinha (erros ficam mais tempo). */
  avisar(texto: string, tipo = 'aviso-ok') {
    clearTimeout(this.relogio);
    this.aviso.set({ tipo, texto, id: Date.now() });
    this.relogio = setTimeout(() => this.aviso.set(null), tipo === 'aviso-ok' ? 3500 + texto.length * 25 : 7000 + texto.length * 40);
  }
  fecharAviso() {
    clearTimeout(this.relogio);
    this.aviso.set(null);
  }

  confirmar(titulo: string, texto = '', acao = 'Confirmar', perigo = true, nao = 'Cancelar'): Promise<boolean> {
    this.confirmacao()?.responder(false);
    return new Promise((r) =>
      this.confirmacao.set({ titulo, texto, acao, nao, perigo, responder: (ok) => { this.confirmacao.set(null); r(ok); } }),
    );
  }
}
