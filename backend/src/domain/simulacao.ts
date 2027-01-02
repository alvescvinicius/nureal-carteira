/** Uma simulação salva: a configuração congelada e o resumo que aparece na lista. Sem banco. */
import type { ConfigBacktest } from './backtest';
import type { ConfigFatia } from './fatias';

interface Ponto { data: string; cota: number; valor: number }
interface Lado<M> { metricas: M; pontos: Ponto[] }
export interface ResultadoParaSalvar<M> {
  inicio: string;
  fim: string | null;
  capitalInicial: number;
  patrimonioFinal: number;
  comEstrategias: Lado<M>;
  semEstrategias: Lado<M>;
  estrategias: { versaoId: number; codigo: string | null; nome: string; nomeTipo: string; parametros: unknown; fatia: ConfigFatia | null; compras: number; vendas: number }[];
  precisao: { foraDoCalculo: { custoConfigurado: number; custo01pp: number } };
}

/**
 * Começo, meio e fim da série com estratégias e as mesmas datas sem elas: o bastante para os sinais do teste ("ganha nas
 * duas metades"). Séries curtas (menos de 5 pontos) ficam sem pontos, como na tela do resultado.
 */
function pontosDosSinais(com: Ponto[], sem: Ponto[]): [Ponto[], Ponto[]] {
  if (com.length < 5) return [[], []];
  const c = [com[0], com[Math.floor((com.length - 1) / 2)], com[com.length - 1]];
  const porData = new Map(sem.map((p) => [p.data, p]));
  const s = c.flatMap((p) => porData.get(p.data) ?? []);
  return s.length === c.length ? [c, s] : [[], []];
}

/** O que a linha minimizada mostra, sem precisar do resultado completo. */
export function resumirSimulacao<M>(r: ResultadoParaSalvar<M>) {
  const [com, sem] = pontosDosSinais(r.comEstrategias.pontos, r.semEstrategias.pontos);
  return {
    inicio: r.inicio, fim: r.fim, capitalInicial: r.capitalInicial, patrimonioFinal: r.patrimonioFinal,
    comEstrategias: { metricas: r.comEstrategias.metricas, pontos: com },
    semEstrategias: { metricas: r.semEstrategias.metricas, pontos: sem },
    precisao: { foraDoCalculo: { custoConfigurado: r.precisao.foraDoCalculo.custoConfigurado, custo01pp: r.precisao.foraDoCalculo.custo01pp } },
    estrategias: r.estrategias.map((e) => ({ versaoId: e.versaoId, codigo: e.codigo, nome: e.nome, nomeTipo: e.nomeTipo })),
    compras: r.estrategias.reduce((s, e) => s + e.compras, 0),
    vendas: r.estrategias.reduce((s, e) => s + e.vendas, 0),
  };
}

/** A configuração com as estratégias, parâmetros e fatias que de fato rodaram (nada depende do que está salvo nelas hoje). */
export function congelarConfig(config: ConfigBacktest, estrategias: ResultadoParaSalvar<unknown>['estrategias']): ConfigBacktest {
  return {
    ...config,
    ativos: undefined, // já está nos parâmetros de cada uma
    versaoIds: estrategias.map((e) => e.versaoId),
    parametros: Object.fromEntries(estrategias.map((e) => [String(e.versaoId), e.parametros])),
    fatias: Object.fromEntries(estrategias.flatMap((e) => (e.fatia ? [[String(e.versaoId), e.fatia]] : []))),
  };
}
