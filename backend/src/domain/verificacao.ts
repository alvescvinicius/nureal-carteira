/**
 * Conta independente de uma simulação, sem o Livro nem o motor: refaz caixa (rendendo o % do CDI), posições, patrimônio
 * de cada dia útil e a cota (TWR) pela definição, e aponta o que não fecha (caixa negativo, venda sem posição, preço
 * diferente do fechamento do dia, taxa diferente do custo configurado). Usada nos testes e na conferência do servidor.
 */
import { ObsCdi } from './cdi';
import { diasUteis, OperacaoVirtual, TabelaPrecos } from './laboratorio';

const ORDEM: Record<string, number> = { APORTE: 0, PROVENTO: 0, COMPRA: 1, VENDA: 1, RETIRADA: 2 };

/** Conta própria, sem o Livro: devolve o patrimônio de cada dia útil e os problemas encontrados. */
export function conferirIndependente(ops: OperacaoVirtual[], cdi: ObsCdi[], pctCdi: number, precos: TabelaPrecos, fim: string, custoPct: number) {
  const problemas: string[] = [];
  const ord = [...ops].sort((a, b) => a.data.localeCompare(b.data) || ORDEM[a.tipo] - ORDEM[b.tipo] || (a.id ?? 1e15) - (b.id ?? 1e15));
  const pos = new Map<string, number>();
  let caixa = 0;
  let ultimo = '';
  const obs = [...cdi].sort((a, b) => a.data.localeCompare(b.data));
  let k = 0;
  const render = (ate: string) => {
    if (!ultimo) {
      ultimo = ate;
      while (k < obs.length && obs[k].data <= ate) k++;
      return;
    }
    while (k < obs.length && obs[k].data <= ate) {
      if (obs[k].data > ultimo && caixa > 0) caixa *= 1 + (obs[k].valor / 100) * (pctCdi / 100);
      k++;
    }
    if (ate > ultimo) ultimo = ate;
  };
  const serie: { data: string; valor: number; fluxo: number }[] = [];
  let i = 0;
  for (const d of diasUteis(ord[0].data, fim)) {
    let fluxo = 0;
    while (i < ord.length && ord[i].data <= d) {
      const o = ord[i++];
      render(o.data);
      const t = o.ticker ?? '';
      if (o.tipo === 'APORTE' || o.tipo === 'PROVENTO') {
        caixa += o.valor;
        fluxo += o.valor;
      } else if (o.tipo === 'RETIRADA') {
        if (o.valor > caixa + 0.01) problemas.push(`${o.data} retirada ${o.valor} > caixa ${caixa.toFixed(2)}`);
        caixa -= o.valor;
        fluxo -= o.valor;
      } else {
        if (o.origem === 'ESTRATEGIA') {
          const fech = precos.exato(t, o.data);
          if (fech === null || Math.abs(fech - (o.preco ?? -1)) > 1e-9) problemas.push(`${o.data} ${o.tipo} ${t}: preço ${o.preco} ≠ fechamento ${fech}`);
          if (Math.abs(o.valor - Math.round(o.quantidade * (o.preco ?? 0) * 100) / 100) > 0.011) problemas.push(`${o.data} ${t}: valor ${o.valor} ≠ qtd × preço`);
          if (Math.abs(o.taxas - Math.round(o.valor * custoPct) / 100) > 0.011) problemas.push(`${o.data} ${t}: taxa ${o.taxas} ≠ ${custoPct}% de ${o.valor}`);
          if (o.tipo === 'COMPRA' && Math.abs(o.quantidade - Math.round(o.quantidade)) > 1e-9) problemas.push(`${o.data} ${t}: compra fracionada ${o.quantidade}`);
        }
        if (!(o.quantidade > 0)) problemas.push(`${o.data} ${t}: quantidade ${o.quantidade}`);
        if (o.tipo === 'COMPRA') {
          caixa -= o.valor + o.taxas;
          if (caixa < -0.011) problemas.push(`${o.data} compra ${t} deixou o caixa em ${caixa.toFixed(2)}`);
          pos.set(t, (pos.get(t) ?? 0) + o.quantidade);
        } else {
          const tem = pos.get(t) ?? 0;
          if (o.quantidade > tem + 1e-6) problemas.push(`${o.data} venda de ${o.quantidade} ${t} com ${tem} em carteira`);
          pos.set(t, tem - o.quantidade);
          caixa += o.valor - o.taxas;
        }
      }
    }
    render(d);
    let valor = caixa;
    for (const [t, q] of pos) if (q > 1e-9) valor += q * (precos.em(t, d) ?? 0);
    serie.push({ data: d, valor, fluxo });
  }
  // cota (TWR) pela definição
  let cota = 100;
  let ant: number | null = null;
  const cotas: number[] = [];
  for (const p of serie) {
    if (ant !== null && ant > 1e-7) cota *= (p.valor - p.fluxo) / ant;
    ant = p.valor;
    cotas.push(cota);
  }
  return { problemas, serie, cotas, caixa, pos };
}

