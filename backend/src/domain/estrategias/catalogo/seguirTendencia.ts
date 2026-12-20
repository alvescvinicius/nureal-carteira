import { listaAtivos, n, reais } from '../textos';
import { DefinicaoEstrategia, Ordem } from '../tipos';
import { AJUDA_TODOS, listaDeAtivos, numero, parametros, ParamsDe } from '../parametros';

/* ---------- Seguir a tendência: sai na queda do pico, volta na subida do fundo ---------- */

const PARAMS = parametros(
  {
    ativos: listaDeAtivos({ rotulo: 'Ativos', ajuda: AJUDA_TODOS, padrao: [] }),
    quedaDoPico: numero({
      rotulo: 'Vender quando cair do pico', sufixo: '%', acimaDe: 0, max: 90, padrao: 8,
      efeito: 'Menor = sai antes (mais vendas em quedas curtas); maior = aguenta mais oscilação.',
      sugestoes: [3, 5, 8, 10, 12, 15, 20],
    }),
    subidaDoFundo: numero({
      rotulo: 'Recomprar quando subir do fundo', sufixo: '%', acimaDe: 0, max: 200, padrao: 5,
      efeito: 'Menor = volta antes (mais idas e vindas); maior = espera a alta se confirmar.',
      sugestoes: [2, 3, 5, 8, 10, 15],
    }),
    confirmacao: numero({
      rotulo: 'Confirmar por', sufixo: 'fechamentos', inteiro: true, min: 1, max: 20, padrao: 1, seAusente: 1,
      efeito: '1 = age no primeiro fechamento que cruzar; 2 ou 3 ignora sinais de um dia só.',
      sugestoes: [1, 2, 3, 5],
    }),
    valorEntrada: numero({
      rotulo: 'Entrada em ativo que não tenho', sufixo: 'R$', min: 0, padrao: 0, seAusente: 0, otimizar: false,
      ajuda: 'Só para ativos da lista fora da carteira: compra esse valor quando subir do fundo. 0 = não entra.',
    }),
  },
);
type ParamsTendencia = ParamsDe<typeof PARAMS>;

interface EstadoTendencia {
  modo: 'COMPRADO' | 'FORA';
  /** Maior fechamento desde a compra (COMPRADO). */
  pico?: number;
  /** Menor fechamento desde a venda (FORA). */
  fundo?: number;
  /** Quanto recomprar (o que a venda rendeu, ou o valor de entrada). */
  valor?: number;
  /** Fechamentos seguidos que já confirmaram o sinal. */
  seguidos?: number;
}

export const seguirTendencia: DefinicaoEstrategia<ParamsTendencia> = {
  tipo: 'SEGUIR_TENDENCIA',
  nome: 'Sair na queda do pico, voltar na subida do fundo',
  descricao:
    'Para cada ativo: enquanto está comprado, acompanha o maior fechamento (pico); quando o preço cai X% abaixo do pico, ' +
    'vende tudo — não pega o topo, mas não espera o fundo. Fora do ativo, acompanha o menor fechamento (fundo); quando o ' +
    'preço sobe Y% acima do fundo, recompra com o valor da venda — só entra quando a subida começou. Enquanto está fora, o ' +
    'dinheiro rende o % do CDI do caixa.',
  ...PARAMS,
  vendeForaDaLista: true,
  otimizacao: { rotulo: 'Sair na queda do pico / voltar na subida', marcada: true },
  evidencia: {
    nivel: 'MODERADA',
    resumo: 'Saídas por queda a partir do pico ajudam quando os retornos seguem tendência e atrapalham em mercado de lado.',
    fontes: ['Kaminski e Lo (2014), "When Do Stop-Loss Rules Stop Losses?"'],
  },
  tickers: (p) => p.ativos,
  explicar(p) {
    const pico = 100;
    const fundo = 80;
    const confirma = p.confirmacao > 1 ? ` por ${p.confirmacao} fechamentos seguidos` : '';
    return {
      regras: [
        `Para ${listaAtivos(p.ativos)}, enquanto comprado: guarda o maior fechamento (pico); se o preço ficar ${n(p.quedaDoPico)}% abaixo do pico${confirma}, vende tudo.`,
        `Fora do ativo: guarda o menor fechamento (fundo); quando subir ${n(p.subidaDoFundo)}% acima do fundo${confirma}, recompra com o valor da venda.`,
        ...(p.valorEntrada > 0 ? [`Ativos da lista que não estão na carteira entram com ${reais(p.valorEntrada)} na primeira subida do fundo.`] : []),
        'Enquanto está fora, o dinheiro rende o CDI no caixa.',
      ],
      exemplo: [
        `Pico ${reais(pico)} → vende ao fechar a ${reais(pico * (1 - p.quedaDoPico / 100))} ou menos.`,
        `Depois, fundo ${reais(fundo)} → volta a comprar a ${reais(fundo * (1 + p.subidaDoFundo / 100))} ou mais.`,
      ],
      atencao: [
        `Em mercado de lado, cada saída e volta custa perto de ${n(p.quedaDoPico + p.subidaDoFundo)}% do valor (vende ${n(p.quedaDoPico)}% abaixo do pico e recompra ${n(p.subidaDoFundo)}% acima do fundo).`,
      ],
    };
  },
  decidir(ctx, p, mem) {
    const estados = ((mem.ativos ??= {}) as Record<string, EstadoTendencia>);
    const ordens: Ordem[] = [];
    // Com ativos definidos, só eles (e o que foi acompanhado de outros ativos antes de a lista mudar é esquecido).
    // Com a lista vazia, os da carteira e os que ela vendeu e espera para recomprar.
    if (p.ativos.length) for (const t of Object.keys(estados)) if (!p.ativos.includes(t)) delete estados[t];
    const lista = new Set(p.ativos.length ? p.ativos : [...ctx.tickersEmCarteira(), ...Object.keys(estados)]);
    const pct = (x: number) => `${(x * 100).toFixed(1).replace('.', ',')}%`;
    const brl = (x: number) => x.toFixed(2).replace('.', ',');
    for (const t of lista) {
      const preco = ctx.preco(t);
      if (!preco || !ctx.temPregao(t)) continue;
      const q = ctx.quantidade(t);
      let e = estados[t];
      // Começo, ou a carteira mudou por fora (operação manual): alinha o estado com a posição
      if (!e || (e.modo === 'COMPRADO' && !(q > 0))) {
        if (q > 0) e = { modo: 'COMPRADO', pico: preco };
        else if (p.ativos.includes(t) && p.valorEntrada > 0) e = { modo: 'FORA', fundo: preco, valor: e?.valor ?? p.valorEntrada };
        else if (e) e = { modo: 'FORA', fundo: preco, valor: 0 };
        else continue;
      } else if (e.modo === 'FORA' && q > 0) {
        e = { modo: 'COMPRADO', pico: preco };
      }
      estados[t] = e;

      if (e.modo === 'COMPRADO') {
        e.pico = Math.max(e.pico ?? preco, preco);
        const queda = 1 - preco / e.pico;
        e.seguidos = queda >= p.quedaDoPico / 100 ? (e.seguidos ?? 0) + 1 : 0;
        if (e.seguidos >= p.confirmacao) {
          ordens.push({ tipo: 'VENDA', ticker: t, quantidade: q, motivo: `${t} caiu ${pct(queda)} do pico (R$ ${brl(e.pico)} → R$ ${brl(preco)}): sai e espera a volta` });
          estados[t] = { modo: 'FORA', fundo: preco, valor: q * preco };
        }
      } else {
        e.fundo = Math.min(e.fundo ?? preco, preco);
        const alta = preco / e.fundo - 1;
        e.seguidos = alta >= p.subidaDoFundo / 100 ? (e.seguidos ?? 0) + 1 : 0;
        if (e.seguidos >= p.confirmacao && (e.valor ?? 0) > 0) {
          const valor = Math.min(e.valor!, ctx.caixa);
          const quantidade = Math.floor(valor / preco);
          if (quantidade >= 1) {
            ordens.push({ tipo: 'COMPRA', ticker: t, quantidade, motivo: `${t} subiu ${pct(alta)} do fundo (R$ ${brl(e.fundo)} → R$ ${brl(preco)}): volta a comprar` });
            estados[t] = { modo: 'COMPRADO', pico: preco };
          }
        }
      }
    }
    return ordens;
  },
};
