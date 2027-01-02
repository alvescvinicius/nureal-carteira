import { Injectable, inject, signal } from '@angular/core';
import { EstadoBusca, LaboratorioService, ResultadoCombinacao, ResultadoOtimizacao } from './laboratorio';

export interface BuscaCombinacoesEmSegundoPlano {
  id: string;
  tipo: 'combinacoes' | 'parametros';
  chave: string;
  cenarioId: number | null;
  iniciadaEm: number;
  pronta: boolean;
  progresso: EstadoBusca['progresso'];
  resultado: ResultadoCombinacao | null;
  resultadoOtimizacao: ResultadoOtimizacao | null;
  erro: string | null;
}

/** Mantém uma busca no serviço raiz enquanto o usuário troca de tela ou rota. */
@Injectable({ providedIn: 'root' })
export class BuscasLaboratorioService {
  private readonly laboratorio = inject(LaboratorioService);
  readonly buscas = signal<BuscaCombinacoesEmSegundoPlano[]>([]);
  readonly atual = () => this.buscas().filter((b) => !b.pronta).at(-1) ?? this.buscas().filter((b) => b.pronta).at(-1) ?? null;

  encontrar(chave: string, tipo: BuscaCombinacoesEmSegundoPlano['tipo']) {
    return [...this.buscas()].reverse().find((b) => b.chave === chave && b.tipo === tipo) ?? null;
  }

  async iniciar(args: {
    cenarioId: number | null;
    chave: string;
    pedido: Parameters<LaboratorioService['iniciarCombinacao']>[0];
  }) {
    if (this.encontrar(args.chave, 'combinacoes') && !this.encontrar(args.chave, 'combinacoes')?.pronta) return;
    const { id } = await this.laboratorio.iniciarCombinacao(args.pedido);
    this.buscas.update((lista) => [...lista, {
      id,
      tipo: 'combinacoes',
      chave: args.chave,
      cenarioId: args.cenarioId,
      iniciadaEm: Date.now(),
      pronta: false,
      progresso: { fase: 'Preparando busca', feitas: 0, total: 0 },
      resultado: null,
      resultadoOtimizacao: null,
      erro: null,
    }]);
    void this.acompanhar(id);
  }

  async otimizar(args: {
    cenarioId: number | null;
    chave: string;
    pedido: Parameters<LaboratorioService['otimizar']>[0];
  }) {
    if (this.encontrar(args.chave, 'parametros') && !this.encontrar(args.chave, 'parametros')?.pronta) return;
    const id = `parametros-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    this.buscas.update((lista) => [...lista, {
      id,
      tipo: 'parametros',
      chave: args.chave,
      cenarioId: args.cenarioId,
      iniciadaEm: Date.now(),
      pronta: false,
      progresso: { fase: 'Testando parâmetros e regras', feitas: 0, total: 0 },
      resultado: null,
      resultadoOtimizacao: null,
      erro: null,
    }]);
    try {
      const resultadoOtimizacao = await this.laboratorio.otimizar(args.pedido);
      this.buscas.update((lista) => lista.map((b) => b.id === id ? {
        ...b, pronta: true, resultadoOtimizacao,
        progresso: { fase: 'Validação concluída', feitas: resultadoOtimizacao.simulacoes, total: resultadoOtimizacao.simulacoes },
      } : b));
    } catch (erro) {
      this.buscas.update((lista) => lista.map((b) => b.id === id ? {
        ...b, pronta: true, erro: erro instanceof Error ? erro.message : 'Falha ao otimizar',
        progresso: { ...b.progresso, fase: 'Não foi possível concluir a busca' },
      } : b));
    }
  }

  limparConcluida() {
    const id = this.atual()?.id;
    if (id) this.buscas.update((lista) => lista.filter((b) => b.id !== id));
  }

  private async acompanhar(id: string) {
    for (;;) {
      const atual = this.buscas().find((b) => b.id === id);
      if (!atual || atual.pronta) return;
      await new Promise((resolve) => setTimeout(resolve, 1500));
      if (!this.buscas().some((b) => b.id === id && !b.pronta)) return;
      try {
        const estado = await this.laboratorio.estadoCombinacao(id);
        this.buscas.update((lista) => lista.map((b) => b.id === id ? {
          ...b,
          progresso: estado.progresso,
          pronta: estado.pronta,
          resultado: estado.resultado,
          erro: estado.erro,
        } : b));
        if (estado.pronta) return;
      } catch (erro) {
        // Falhas transitórias de rede não encerram a busca: ela continua no servidor.
        this.buscas.update((lista) => lista.map((b) => b.id === id ? {
          ...b,
          progresso: { ...b.progresso, fase: 'Reconectando para acompanhar a busca' },
          erro: erro instanceof Error ? erro.message : 'Falha ao consultar o progresso',
        } : b));
        await new Promise((resolve) => setTimeout(resolve, 5000));
      }
    }
  }
}
