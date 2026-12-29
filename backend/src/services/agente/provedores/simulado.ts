/** Provedor de mentira para testes automáticos: responde o roteiro que o teste montou, sem rede e sem custo. */
import { PedidoModelo, Provedor, RespostaModelo } from './contrato';

type Passo = Partial<RespostaModelo> | ((p: PedidoModelo) => Partial<RespostaModelo> | Promise<Partial<RespostaModelo>>);
let roteiro: Passo[] = [];
export const pedidosSimulados: PedidoModelo[] = [];
export function roteirizar(passos: Passo[]) {
  roteiro = [...passos];
  pedidosSimulados.length = 0;
}

export const simulado: Provedor = {
  id: 'simulado',
  nome: 'Simulado',
  ondeCriar: '',
  async responder(_chave, p, sinal) {
    sinal.throwIfAborted();
    pedidosSimulados.push(structuredClone(p));
    const passo = roteiro.shift() ?? { texto: 'Resposta simulada.' };
    const r = typeof passo === 'function' ? await passo(p) : passo;
    const chamadas = r.chamadas ?? [];
    return { texto: '', uso: { entrada: 1000, cache: 0, gravadosCache: 0, saida: 200 }, original: null, fim: chamadas.length ? 'FERRAMENTAS' : 'PRONTA', ...r, chamadas };
  },
  listarModelos: async () => ['simulado'],
};
