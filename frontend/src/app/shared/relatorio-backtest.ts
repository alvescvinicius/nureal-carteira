/**
 * Relatório do backtest: um arquivo HTML único (abre em qualquer navegador, sem internet, e imprime em PDF) com tudo que
 * é preciso para conferir a execução: configuração, resultado, verificações automáticas dos números, todas as operações,
 * série dia a dia, preços usados, alertas de dados e o que fica fora do cálculo. No fim vai o resultado bruto em JSON.
 */
import type { ConfigBacktest, PartidaBacktest, ResultadoBacktest, TipoEstrategia } from '../core/laboratorio';

/** Mesmo texto de NOME_PARTIDA (aqui sem importar valores, para o módulo rodar fora do Angular). */
const NOME_PARTIDA: Record<PartidaBacktest, string> = {
  ALOCACAO: 'carteira montada', CAPITAL: 'capital em caixa', REAL: 'carteira real na data', CENARIO: 'posições de um cenário',
};

export interface ContextoRelatorio {
  /** Nome do cenário (ou da simulação). */
  titulo?: string;
  /** Configuração enviada ao servidor que gerou este resultado. */
  config?: ConfigBacktest | null;
  /** Dados do cenário que entram no cálculo. */
  cenario?: { nome: string; caixaPctCdi: number; custoOperacaoPct: number; carenciaVendaDias?: number; valorMinimoOperacao?: number } | null;
  /** Tipos de estratégia (para dar nome aos parâmetros). */
  tipos?: TipoEstrategia[];
  /** Data e hora da simulação. */
  geradoEm?: Date;
}

type R = ResultadoBacktest;
type Op = R['operacoes'][number];

const fBrl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const fNum = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 8 });
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const brl = (v: number | null | undefined, sinal = false) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : (sinal && v > 0 ? '+' : '') + fBrl.format(v));
const pct = (v: number | null | undefined, sinal = false, casas = 2) =>
  v === null || v === undefined || !Number.isFinite(v) ? '—' : `${sinal && v > 0 ? '+' : ''}${(v * 100).toFixed(casas).replace('.', ',')}%`;
const num = (v: number | null | undefined) => (v === null || v === undefined ? '—' : fNum.format(v));
const data = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');
const pp = (v: number) => `${v > 0 ? '+' : ''}${(v * 100).toFixed(2).replace('.', ',')} p.p.`;
const cls = (v: number | null | undefined) => (!v ? '' : v > 0 ? 'pos' : 'neg');
const NOME_OP: Record<string, string> = { COMPRA: 'Compra', VENDA: 'Venda', APORTE: 'Aporte', RETIRADA: 'Retirada', PROVENTO: 'Provento' };

interface Verificacao {
  item: string;
  como: string;
  esperado: string;
  encontrado: string;
  ok: boolean | null;
}

/** Ordem cronológica (como as operações aconteceram). */
const cronologica = (ops: Op[]) => [...ops].sort((a, b) => a.data.localeCompare(b.data) || (a.id ?? 0) - (b.id ?? 0));

/** Retorno de uma série de cotas (cota final ÷ inicial − 1). */
const retornoCotas = (pts: { cota: number }[]) => (pts.length >= 2 && pts[0].cota ? pts.at(-1)!.cota / pts[0].cota - 1 : null);

function formatarParametro(tipos: TipoEstrategia[] | undefined, tipo: string, chave: string, v: unknown): [string, string] {
  const campo = tipos?.find((t) => t.tipo === tipo)?.campos.find((c) => c.chave === chave);
  const rotulo = campo?.rotulo ?? chave;
  let txt: string;
  if (v === null || v === undefined || v === '') txt = '—';
  else if (Array.isArray(v))
    txt = v.length
      ? v.map((x) => (x && typeof x === 'object' && 'ticker' in x ? `${(x as { ticker: string }).ticker} ${(x as { percentual?: number }).percentual ?? ''}%` : String(x))).join(', ')
      : campo?.tipo === 'ativos' ? 'todos os ativos' : '—';
  else if (campo?.tipo === 'opcao') txt = campo.opcoes?.find((o) => o.valor === v)?.rotulo ?? String(v);
  else if (typeof v === 'number') {
    const n = fNum.format(v);
    txt = campo?.sufixo === 'R$' ? `R$ ${n}` : campo?.sufixo?.startsWith('%') ? `${n}%` : campo?.sufixo ? `${n} ${campo.sufixo}` : n;
  } else if (typeof v === 'boolean') txt = v ? 'sim' : 'não';
  else txt = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return [rotulo, txt];
}

/** Confere os números do resultado entre si (o que dá para conferir sem buscar nada de novo). */
export function verificarBacktest(r: R, ctx: ContextoRelatorio = {}): Verificacao[] {
  const v: Verificacao[] = [];
  const tol = (x: number, y: number, t = 0.05) => Math.abs(x - y) <= t;
  const ops = r.operacoes;

  // 1. Prova dos números do servidor
  const c = r.precisao?.conferencia;
  if (c)
    v.push({
      item: 'Patrimônio final: série × recálculo',
      como: 'Patrimônio do último dia da série comparado ao recalculado operação por operação (compras, vendas, custos, rendimento do caixa e preço final de cada ativo).',
      esperado: brl(c.patrimonioSerie), encontrado: brl(c.patrimonioRecalculado),
      ok: c.diferenca === null ? null : Math.abs(c.diferenca) < 1,
    });

  // 2. Carteira final = posições + caixa
  const somaPos = r.posicoesFinais.reduce((s, p) => s + p.valor, 0) + r.caixaFinal;
  v.push({
    item: 'Carteira final soma o patrimônio',
    como: 'Soma do valor de cada posição final + caixa final.',
    esperado: brl(r.patrimonioFinal), encontrado: brl(somaPos), ok: tol(somaPos, r.patrimonioFinal, 1),
  });

  // 3. Pesos somam 100% com o caixa
  if (r.patrimonioFinal > 0) {
    const pesos = r.posicoesFinais.reduce((s, p) => s + p.peso, 0) + r.caixaFinal / r.patrimonioFinal;
    v.push({ item: 'Pesos da carteira final', como: 'Soma dos pesos das posições + peso do caixa.', esperado: '100,00%', encontrado: pct(pesos), ok: tol(pesos, 1, 0.001) });
  }

  // 4. Rentabilidade = cota final / cota inicial
  for (const [nome, s] of [['com estratégias', r.comEstrategias], ['sem estratégias', r.semEstrategias]] as const) {
    if (!s.metricas || s.pontos.length < 2) continue;
    const calc = retornoCotas(s.pontos);
    v.push({
      item: `Rentabilidade ${nome}`,
      como: 'Cota do último dia ÷ cota do primeiro dia − 1 (aportes e retiradas não contam como ganho).',
      esperado: pct(s.metricas.rentabilidade), encontrado: pct(calc), ok: calc === null ? null : tol(calc, s.metricas.rentabilidade, 0.0001),
    });
  }

  // 5. CDI do período
  const m = r.comEstrategias.metricas ?? r.semEstrategias.metricas;
  const cdiCalc = retornoCotas(r.cdi);
  if (m && cdiCalc !== null)
    v.push({ item: 'CDI no período', como: 'Índice do CDI no último dia ÷ no primeiro − 1.', esperado: pct(m.cdiPeriodo), encontrado: pct(cdiCalc), ok: tol(cdiCalc, m.cdiPeriodo, 0.0005) });

  // 6. Quantidade × preço = valor
  const negociacoes = ops.filter((o) => (o.tipo === 'COMPRA' || o.tipo === 'VENDA') && o.preco);
  const contaErrada = negociacoes.filter((o) => !tol(o.quantidade * (o.preco ?? 0), o.valor, Math.max(0.05, o.valor * 0.0005)));
  v.push({
    item: 'Quantidade × preço = valor',
    como: `Conferido em cada uma das ${negociacoes.length} compras e vendas.`,
    esperado: 'todas batem',
    encontrado: contaErrada.length ? `${contaErrada.length} não batem: ${contaErrada.slice(0, 5).map((o) => `${o.ticker} ${data(o.data)}`).join(', ')}` : 'todas batem',
    ok: !contaErrada.length,
  });

  // 7. Custos = valor × custo configurado
  const custoPct = ctx.cenario?.custoOperacaoPct ?? r.precisao?.foraDoCalculo.custoConfigurado;
  if (custoPct !== undefined && negociacoes.length) {
    const custoErrado = negociacoes.filter((o) => !tol(o.taxas ?? 0, (o.valor * custoPct) / 100, 0.02));
    const total = negociacoes.reduce((s, o) => s + (o.taxas ?? 0), 0);
    v.push({
      item: `Custos = ${fNum.format(custoPct)}% de cada operação`,
      como: `Custo de cada compra/venda comparado a valor × ${fNum.format(custoPct)}%. Total pago: ${brl(total)}.`,
      esperado: 'todas batem',
      encontrado: custoErrado.length ? `${custoErrado.length} diferentes (ex.: ${custoErrado.slice(0, 3).map((o) => `${o.ticker} ${data(o.data)} ${brl(o.taxas)}`).join(', ')})` : 'todas batem',
      ok: !custoErrado.length,
    });
  }

  // 8. Operações dentro do período e sem venda a descoberto
  const fora = ops.filter((o) => o.data < r.inicio || (r.fim && o.data > r.fim));
  v.push({ item: 'Operações dentro do período', como: `Todas as datas entre ${data(r.inicio)} e ${data(r.fim)}.`, esperado: '0 fora', encontrado: `${fora.length} fora`, ok: !fora.length });

  let descoberto: string | null = null;
  // Sem a posição de partida não dá para saber o saldo: confere só o que as estratégias venderam além do que compraram e da partida
  const finais = new Map((r.precisao?.porAtivo ?? []).map((p) => [p.ticker, p.quantidadeFinalCom]));
  const saldoOps = new Map<string, number>();
  for (const o of cronologica(ops)) {
    if (!o.ticker || (o.tipo !== 'COMPRA' && o.tipo !== 'VENDA')) continue;
    saldoOps.set(o.ticker, (saldoOps.get(o.ticker) ?? 0) + (o.tipo === 'COMPRA' ? o.quantidade : -o.quantidade));
  }
  // quantidade inicial implícita = final − saldo das operações; não pode ser negativa
  for (const [t, s] of saldoOps) {
    const ini = (finais.get(t) ?? r.posicoesFinais.find((p) => p.ticker === t)?.quantidade ?? 0) - s;
    if (ini < -1e-6) descoberto = `${t}: vendeu ${num(-ini)} a mais do que tinha`;
  }
  // e o saldo nunca fica negativo ao longo do tempo
  if (!descoberto) {
    const ini = new Map([...saldoOps].map(([t, s]) => [t, (finais.get(t) ?? r.posicoesFinais.find((p) => p.ticker === t)?.quantidade ?? 0) - s]));
    for (const o of cronologica(ops)) {
      if (!o.ticker || (o.tipo !== 'COMPRA' && o.tipo !== 'VENDA')) continue;
      const q = (ini.get(o.ticker) ?? 0) + (o.tipo === 'COMPRA' ? o.quantidade : -o.quantidade);
      ini.set(o.ticker, q);
      if (q < -1e-6) { descoberto = `${o.ticker} em ${data(o.data)}`; break; }
    }
  }
  v.push({
    item: 'Nenhuma venda sem ter o ativo',
    como: 'Saldo de cada ativo reconstruído da posição final para trás, operação por operação.',
    esperado: 'nunca negativo', encontrado: descoberto ?? 'nunca negativo', ok: !descoberto,
  });

  // 9. Operações e lucro por estratégia batem com a lista
  for (const e of r.estrategias) {
    const nome = e.codigo ? `${e.codigo} ${e.nome}` : e.nome;
    const minhas = ops.filter((o) => o.estrategia === nome);
    if (!minhas.length && !e.operacoes) continue;
    const lucro = minhas.reduce((s, o) => s + (o.lucro ?? 0), 0);
    const okQtd = minhas.length === e.operacoes;
    v.push({
      item: `Estratégia ${e.nome}: operações e lucro`,
      como: 'Contagem e soma do lucro realizado das operações listadas comparadas ao resumo da estratégia.',
      esperado: `${e.operacoes} op. · ${brl(e.lucroRealizado, true)}`,
      encontrado: `${minhas.length} op. · ${brl(lucro, true)}`,
      ok: okQtd && tol(lucro, e.lucroRealizado, 1),
    });
  }

  // 10. Diferença total = soma das diferenças por ativo + caixa
  if (r.precisao && r.estrategias.length) {
    const soma = r.precisao.porAtivo.reduce((s, a) => s + a.diferenca, 0) + r.precisao.caixa.diferenca;
    v.push({
      item: 'Diferença das estratégias por ativo',
      como: 'Soma das diferenças de cada ativo + diferença do caixa.',
      esperado: brl(r.precisao.diferencaTotal, true), encontrado: brl(soma, true), ok: tol(soma, r.precisao.diferencaTotal, 1),
    });
  }

  // 11. Qualidade das cotações
  const alertas = r.auditoria.saltos.length + r.auditoria.lacunas.length;
  v.push({
    item: 'Cotações sem saltos nem lacunas',
    como: 'Nenhum ativo variou mais de 12% num dia nem ficou 3 pregões ou mais sem cotação.',
    esperado: '0 alertas', encontrado: `${alertas} alerta(s)`, ok: alertas ? false : true,
  });

  return v;
}

/** Gráfico de linhas em SVG (rentabilidade acumulada), sem depender de biblioteca. */
function graficoSvg(series: { nome: string; cor: string; tracejado?: string; pontos: { data: string; cota: number }[] }[]): string {
  const validas = series.filter((s) => s.pontos.length >= 2);
  if (!validas.length) return '';
  const datas = [...new Set(validas.flatMap((s) => s.pontos.map((p) => p.data)))].sort();
  const W = 860, H = 300, ml = 56, mr = 12, mt = 12, mb = 28;
  const xs = new Map(datas.map((d, i) => [d, ml + (i / Math.max(1, datas.length - 1)) * (W - ml - mr)]));
  const vals = validas.map((s) => s.pontos.map((p) => (p.cota / s.pontos[0].cota - 1) * 100));
  let min = Math.min(0, ...vals.flat()), max = Math.max(0, ...vals.flat());
  if (max - min < 1) { max += 0.5; min -= 0.5; }
  const y = (v: number) => mt + (1 - (v - min) / (max - min)) * (H - mt - mb);
  const passo = (() => { const bruto = (max - min) / 5; const p = 10 ** Math.floor(Math.log10(bruto)); return [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= bruto)!; })();
  const linhasY: string[] = [];
  for (let v = Math.ceil(min / passo) * passo; v <= max + 1e-9; v += passo)
    linhasY.push(`<line x1="${ml}" x2="${W - mr}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="${Math.abs(v) < 1e-9 ? '#999' : '#e3e3e3'}"/><text x="${ml - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${v > 0 ? '+' : ''}${fNum.format(Math.round(v * 10) / 10)}%</text>`);
  const marcas = [0, 0.25, 0.5, 0.75, 1].map((f) => datas[Math.round(f * (datas.length - 1))]);
  const linhasX = [...new Set(marcas)].map((d) => `<text x="${xs.get(d)!.toFixed(1)}" y="${H - 8}" text-anchor="middle">${data(d)}</text>`);
  const paths = validas.map((s, i) =>
    `<path d="${s.pontos.map((p, j) => `${j ? 'L' : 'M'}${xs.get(p.data)!.toFixed(1)},${y(vals[i][j]).toFixed(1)}`).join('')}" fill="none" stroke="${s.cor}" stroke-width="${i === 0 ? 2.5 : 1.6}"${s.tracejado ? ` stroke-dasharray="${s.tracejado}"` : ''}/>`);
  const legenda = validas.map((s, i) => `<span><i style="background:${s.cor}"></i>${esc(s.nome)} ${pct(vals[i].at(-1)! / 100, true)}</span>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="grafico" role="img" aria-label="Rentabilidade acumulada">${linhasY.join('')}${linhasX.join('')}${paths.join('')}</svg><div class="legenda">${legenda}</div>`;
}

const tabela = (cab: string[], linhas: string[][], numCols: number[] = [], extra = '') =>
  `<table${extra}><thead><tr>${cab.map((c, i) => `<th${numCols.includes(i) ? ' class="num"' : ''}>${c}</th>`).join('')}</tr></thead><tbody>${
    linhas.length ? linhas.map((l) => `<tr>${l.map((c, i) => `<td${numCols.includes(i) ? ' class="num"' : ''}>${c}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${cab.length}" class="suave">Nada.</td></tr>`
  }</tbody></table>`;

/** Monta o relatório completo em HTML. */
export function gerarRelatorioBacktest(r: R, ctx: ContextoRelatorio = {}): string {
  const gerado = ctx.geradoEm ?? new Date();
  const com = r.comEstrategias.metricas;
  const sem = r.semEstrategias.metricas;
  const temEstr = r.estrategias.length > 0;
  const verif = verificarBacktest(r, ctx);
  const falhas = verif.filter((x) => x.ok === false).length;
  const ops = cronologica(r.operacoes);
  const titulo = `Relatório do backtest${ctx.titulo ? ` — ${ctx.titulo}` : ''}`;
  const cfg = ctx.config;
  const pr = r.precisao;
  const fc = pr?.foraDoCalculo;

  // ---- Configuração
  const linhasConfig: [string, string][] = [
    ['Período', `${data(r.inicio)} a ${data(r.fim)}${com ? ` (${com.diasUteis} dias úteis)` : ''}`],
    ['Ponto de partida', `${NOME_PARTIDA[r.partida]} — ${brl(r.capitalInicial)}`],
  ];
  if (ctx.cenario) linhasConfig.push(['Cenário', esc(ctx.cenario.nome)]);
  if (ctx.cenario) linhasConfig.push(['Caixa rende', `${fNum.format(ctx.cenario.caixaPctCdi)}% do CDI`]);
  linhasConfig.push(['Custo por operação', `${fNum.format(ctx.cenario?.custoOperacaoPct ?? fc?.custoConfigurado ?? 0)}% do valor`]);
  const minimo = cfg?.valorMinimoOperacao ?? ctx.cenario?.valorMinimoOperacao;
  if (minimo !== undefined) linhasConfig.push(['Valor mínimo por operação', minimo ? brl(minimo) : 'sem mínimo']);
  const carencia = (cfg as { carenciaVendaDias?: number } | null | undefined)?.carenciaVendaDias ?? ctx.cenario?.carenciaVendaDias;
  if (carencia !== undefined) linhasConfig.push(['Carência do dinheiro de vendas', carencia ? `${carencia} dias corridos após D+2` : 'nenhuma']);
  if (cfg?.ativos?.length) linhasConfig.push(['Ativos que as estratégias podem comprar', esc(cfg.ativos.join(', '))]);
  if (cfg?.alocacao?.length) linhasConfig.push(['Carteira montada', esc(cfg.alocacao.map((a) => `${a.ticker} ${a.percentual}%`).join(' · '))]);
  linhasConfig.push(['Execução das ordens', 'Decide no fechamento de um pregão e executa no fechamento do pregão seguinte']);
  linhasConfig.push(['Fontes', `Fechamentos oficiais de cada pregão; CDI do Banco Central${r.cdiDesde ? ` (desde ${data(r.cdiDesde)})` : ''}`]);

  const estrategiasHtml = temEstr
    ? r.estrategias.map((e) => {
        const params = Object.entries(e.parametros ?? {}).map(([k, val]) => formatarParametro(ctx.tipos, e.tipo, k, val));
        return `<div class="estr"><h3>${e.codigo ? `<span class="cod">${esc(e.codigo)}</span>` : ''}${esc(e.nome)} <span class="suave">· ${esc(e.nomeTipo)}</span>${e.ajustada ? ' <span class="tag aviso">parâmetros ajustados só nesta simulação</span>' : ''}</h3>
          ${e.descricaoFatia ? `<p class="suave">Fatia: ${esc(e.descricaoFatia)}</p>` : ''}
          ${tabela(['Parâmetro', 'Valor'], params.map(([a, b]) => [esc(a), esc(b)]))}
          <p>${e.operacoes} operações (${e.compras} compras, ${e.vendas} vendas) · lucro realizado <b class="${cls(e.lucroRealizado)}">${brl(e.lucroRealizado, true)}</b></p>
          ${e.pendentes.length ? `<p class="suave">Ordens que ficariam para o próximo pregão: ${e.pendentes.map((o) => esc(o.tipo === 'APORTE' ? `aportar ${brl(o.valor)}` : `${o.tipo === 'COMPRA' ? 'comprar' : 'vender'} ${num(o.quantidade)} ${o.ticker}`)).join('; ')}</p>` : ''}
        </div>`;
      }).join('')
    : '<p>Nenhuma estratégia: a carteira de partida só é mantida.</p>';

  // ---- Resultado
  // Uma coluna por série, uma linha por indicador (cabe na página impressa)
  const colunasMet = [...(temEstr ? [{ nome: 'Com as estratégias', m: com }] : []), { nome: temEstr ? 'Sem estratégias (manter)' : 'Carteira', m: sem }];
  const indicadores: [string, (m: NonNullable<typeof com>) => string][] = [
    ['Rentabilidade no período', (m) => `<b class="${cls(m.rentabilidade)}">${pct(m.rentabilidade, true)}</b>`],
    ['Rentabilidade ao ano', (m) => pct(m.rentabilidadeAnualizada, true)],
    ['CDI no período', (m) => pct(m.cdiPeriodo, true)],
    ['% do CDI', (m) => pct(m.percentualCdi, false, 0)],
    ['Volatilidade ao ano', (m) => pct(m.volatilidadeAnual)],
    ['Maior queda (do pico ao fundo)', (m) => `<span class="neg">${pct(m.drawdownMaximo)}</span>`],
    ['Retorno/risco (Sharpe sobre o CDI)', (m) => (m.retornoRisco === null ? '—' : (Math.abs(m.retornoRisco) < 0.005 ? 0 : m.retornoRisco).toFixed(2).replace('.', ','))],
    ['Patrimônio inicial', (m) => brl(m.patrimonioInicial)],
    ['Aportes − retiradas', (m) => brl(m.fluxoLiquido, true)],
    ['Patrimônio final', (m) => brl(m.patrimonioFinal)],
    ['Resultado em R$', (m) => `<span class="${cls(m.resultado)}">${brl(m.resultado, true)}</span>`],
    ['Dias úteis', (m) => String(m.diasUteis)],
  ];
  const metricas = tabela(
    ['Indicador', ...colunasMet.map((c) => c.nome)],
    indicadores.map(([rot, f]) => [rot, ...colunasMet.map((c) => (c.m ? f(c.m) : '—'))]),
    colunasMet.map((_, i) => i + 1),
  );
  const grafico = graficoSvg([
    ...(temEstr ? [{ nome: 'Com as estratégias', cor: '#2563eb', pontos: r.comEstrategias.pontos }] : []),
    { nome: temEstr ? 'Sem estratégias' : 'Carteira', cor: temEstr ? '#6b7280' : '#2563eb', tracejado: temEstr ? '6 3' : undefined, pontos: r.semEstrategias.pontos },
    { nome: 'CDI', cor: '#16a34a', tracejado: '2 3', pontos: r.cdi },
  ]);

  // ---- Por ativo
  const porAtivo = pr
    ? tabela(
        temEstr ? ['Ativo', 'Variação do preço', 'Qtd. final com', 'Qtd. final sem', 'Resultado com', 'Resultado sem', 'Diferença', 'Operações'] : ['Ativo', 'Variação do preço', 'Qtd. final', 'Resultado'],
        [
          ...pr.porAtivo.map((a) => temEstr
            ? [`<b>${esc(a.ticker)}</b>`, `<span class="${cls(a.variacaoPreco)}">${pct(a.variacaoPreco, true)}</span>`, num(a.quantidadeFinalCom), num(a.quantidadeFinalSem), brl(a.com, true), brl(a.sem, true), `<b class="${cls(a.diferenca)}">${brl(a.diferenca, true)}</b>`, String(a.operacoes || '—')]
            : [`<b>${esc(a.ticker)}</b>`, `<span class="${cls(a.variacaoPreco)}">${pct(a.variacaoPreco, true)}</span>`, num(a.quantidadeFinalSem), brl(a.sem, true)]),
          temEstr ? ['<b>Caixa rendendo CDI</b>', '', '', '', brl(pr.caixa.com, true), brl(pr.caixa.sem, true), `<b>${brl(pr.caixa.diferenca, true)}</b>`, ''] : ['<b>Caixa rendendo CDI</b>', '', '', brl(pr.caixa.sem, true)],
          ...(temEstr ? [['<b>Total</b>', '', '', '', '', '', `<b class="${cls(pr.diferencaTotal)}">${brl(pr.diferencaTotal, true)}</b>`, '']] : []),
        ],
        temEstr ? [1, 2, 3, 4, 5, 6, 7] : [1, 2, 3],
      )
    : '';
  const posFinais = tabela(
    ['Ativo', 'Quantidade', 'Preço médio', 'Valor', 'Peso'],
    [...r.posicoesFinais.map((p) => [esc(p.ticker), num(p.quantidade), brl(p.precoMedio), brl(p.valor), pct(p.peso)]), ['<b>Caixa</b>', '', '', brl(r.caixaFinal), r.patrimonioFinal ? pct(r.caixaFinal / r.patrimonioFinal) : '—'], ['<b>Total</b>', '', '', `<b>${brl(r.patrimonioFinal)}</b>`, '']],
    [1, 2, 3, 4],
  );

  // ---- Verificações
  const verifHtml = tabela(
    ['', 'Verificação', 'Como foi conferido', 'Esperado', 'Encontrado'],
    verif.map((x) => [x.ok === null ? '<span class="tag">—</span>' : x.ok ? '<span class="tag ok">OK</span>' : '<span class="tag erro">Atenção</span>', `<b>${esc(x.item)}</b>`, `<span class="suave">${esc(x.como)}</span>`, esc(x.esperado), esc(x.encontrado)]),
    [3, 4],
  );

  // ---- Operações
  let acum = 0;
  const opsHtml = tabela(
    ['#', 'Data', 'Operação', 'Ativo', 'Quantidade', 'Preço', 'Valor', 'Custos', 'Lucro', 'Lucro acumulado', 'Estratégia e motivo'],
    ops.map((o, i) => {
      acum += o.lucro ?? 0;
      return [String(i + 1), data(o.data), NOME_OP[o.tipo] ?? o.tipo, esc(o.ticker ?? ''), o.quantidade ? num(o.quantidade) : '', o.preco ? brl(o.preco) : '', brl(o.valor), o.taxas ? brl(o.taxas) : '',
        o.lucro === null ? '' : `<span class="${cls(o.lucro)}">${brl(o.lucro, true)}</span>`, o.lucro === null ? '' : brl(acum, true), `<b>${esc(o.estrategia ?? '')}</b>${o.motivo ? `<br><span class="suave">${esc(o.motivo)}</span>` : ''}`];
    }),
    [0, 4, 5, 6, 7, 8, 9],
    ' class="ops"',
  );
  const giro = ops.filter((o) => o.tipo === 'COMPRA' || o.tipo === 'VENDA').reduce((s, o) => s + o.valor, 0);
  const custos = ops.reduce((s, o) => s + (o.taxas ?? 0), 0);

  // ---- Dados
  const alertas = [
    ...r.auditoria.saltos.map((s) => `<li><b>${esc(s.ticker)}</b> ${pct(s.variacao, true)} de ${data(s.anterior)} (${brl(s.de)}) para ${data(s.data)} (${brl(s.para)}): variação grande para um dia. Pode ser desdobramento/grupamento ou cotação errada.</li>`),
    ...r.auditoria.lacunas.map((l) => `<li><b>${esc(l.ticker)}</b> sem cotação de ${data(l.de)} a ${data(l.ate)} (${l.dias} pregões): o valor fica parado e pula quando a cotação volta.</li>`),
  ];
  const maioresDias = tabela(
    ['Dia', 'Comparado a', 'Carteira', 'Principais responsáveis (fechamento anterior → do dia = efeito na carteira)'],
    r.auditoria.maioresDias.map((d) => [data(d.data), data(d.anterior), `<span class="${cls(d.variacao)}">${pct(d.variacao, true)}</span>`,
      d.contribuicoes.map((c) => `<b>${esc(c.ticker)}</b> ${brl(c.de)} → ${brl(c.para)} (${pct(c.variacaoAtivo, true)}) = ${pct(c.contribuicao, true)}`).join('<br>') || '<span class="suave">rendimento do caixa</span>']),
    [2],
  );
  const ev = r.evolucaoAtivos;
  const comPreco = ev.ativos.filter((a) => a.preco?.some((p) => p !== null));
  const precosInicioFim = tabela(
    ['Ativo', 'Primeiro fechamento usado', 'Último fechamento usado', 'Variação'],
    comPreco.map((a) => {
      const i = a.preco!.findIndex((p) => p !== null);
      const j = a.preco!.length - 1 - [...a.preco!].reverse().findIndex((p) => p !== null);
      const p0 = a.preco![i]!, p1 = a.preco![j]!;
      return [`<b>${esc(a.ticker)}</b>`, `${brl(p0)} em ${data(ev.datas[i])}`, `${brl(p1)} em ${data(ev.datas[j])}`, `<span class="${cls(p1 / p0 - 1)}">${pct(p1 / p0 - 1, true)}</span>`];
    }),
    [3],
  );
  const tabelaPrecos = comPreco.length
    ? tabela(['Data', ...comPreco.map((a) => esc(a.ticker)), 'Caixa'], ev.datas.map((d, i) => [data(d), ...comPreco.map((a) => (a.preco![i] === null || a.preco![i] === undefined ? '—' : brl(a.preco![i]))), brl(ev.caixa[i])]), comPreco.map((_, i) => i + 1).concat(comPreco.length + 1))
    : '';
  const cotas = new Map(r.semEstrategias.pontos.map((p) => [p.data, p]));
  const cdiMap = new Map(r.cdi.map((p) => [p.data, p.cota]));
  const cdi0 = r.cdi[0]?.cota;
  const base = r.comEstrategias.pontos.length ? r.comEstrategias.pontos : r.semEstrategias.pontos;
  const c0 = base[0]?.cota, s0 = r.semEstrategias.pontos[0]?.cota;
  const serie = tabela(
    temEstr ? ['Data', 'Patrimônio com', 'Acumulado com', 'Patrimônio sem', 'Acumulado sem', 'CDI acumulado'] : ['Data', 'Patrimônio', 'Acumulado', 'CDI acumulado'],
    base.map((p) => {
      const s = cotas.get(p.data);
      const cd = cdiMap.get(p.data);
      const cdiTxt = cd !== undefined && cdi0 ? pct(cd / cdi0 - 1, true) : '—';
      return temEstr
        ? [data(p.data), brl(p.valor), pct(p.cota / c0 - 1, true), s ? brl(s.valor) : '—', s ? pct(s.cota / s0 - 1, true) : '—', cdiTxt]
        : [data(p.data), brl(p.valor), pct(p.cota / c0 - 1, true), cdiTxt];
    }),
    temEstr ? [1, 2, 3, 4, 5] : [1, 2, 3],
  );

  const foraHtml = fc
    ? `<ul>
      <li><b>Custos:</b> ${fc.operacoes} operação(ões) das estratégias, giro de ${brl(fc.giro)}, custo configurado ${fNum.format(fc.custoConfigurado)}% (já descontado). A 0,1% seriam ${brl(fc.custo01)} (${pp(-fc.custo01pp)}); a 0,5%, ${brl(fc.custo05)} (${pp(-fc.custo05pp)}).</li>
      <li><b>Imposto de renda:</b> ${brl(fc.impostoEstimado)} estimados já descontados da rentabilidade e do patrimônio final com estratégias, com apuração mensal por classe, isenção de ações e compensação de prejuízos. Lucro realizado pelas estratégias: ${brl(fc.lucroRealizado, true)}. CDI do caixa segue bruto; prejuízos fiscais anteriores começam zerados e posições transferidas para a partida têm custo fiscal aproximado pelo preço de mercado da data do teste.</li>
      <li><b>Proventos:</b> não entram (só preço). Isso favorece estratégias que vendem e ficam em caixa, porque o caixa recebe o CDI inteiro.</li>
      <li><b>Preço de execução:</b> fechamento oficial do pregão seguinte à decisão, sem deslizamento.</li>
      <li><b>Cotações:</b> ${fc.semCotacaoNoInicio.length ? `${fc.semCotacaoNoInicio.length} de ${fc.ativos} ativos sem cotação desde o início (${esc(fc.semCotacaoNoInicio.join(', '))}): só entram onde há dados.` : `todos os ${fc.ativos} ativos têm cotação desde o início.`}</li>
      ${r.partida === 'CENARIO' ? `<li><b>Visão em retrospecto:</b> a partida usa as posições que o cenário tem hoje, compradas a preços de ${data(r.inicio)}.</li>` : ''}
    </ul>`
    : '';

  const bruto = JSON.stringify({ geradoEm: gerado.toISOString(), titulo: ctx.titulo ?? null, config: cfg ?? null, cenario: ctx.cenario ?? null, resultado: r }).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(titulo)}</title>
<style>
  :root { --pos: #15803d; --neg: #b91c1c; --suave: #6b7280; --borda: #e5e7eb; }
  * { box-sizing: border-box; }
  body { font: 14px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #111827; margin: 0 auto; max-width: 1100px; padding: 24px 20px 60px; }
  h1 { font-size: 22px; margin: 0 0 4px; } h2 { font-size: 17px; margin: 32px 0 10px; padding-bottom: 6px; border-bottom: 2px solid #111827; } h3 { font-size: 15px; margin: 16px 0 6px; }
  .suave { color: var(--suave); } .pos { color: var(--pos); } .neg { color: var(--neg); } .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  table { border-collapse: collapse; width: 100%; margin: 6px 0 10px; font-size: 13px; } th, td { padding: 5px 8px; border-bottom: 1px solid var(--borda); text-align: left; vertical-align: top; }
  th { background: #f9fafb; font-weight: 600; } .ops td, .ops th { font-size: 12px; } .ops td:last-child { min-width: 260px; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; margin: 16px 0; }
  .kpi { border: 1px solid var(--borda); border-radius: 10px; padding: 10px 12px; } .kpi .r { font-size: 12px; color: var(--suave); } .kpi .v { font-size: 20px; font-weight: 700; } .kpi .s { font-size: 12px; color: var(--suave); }
  .tag { display: inline-block; padding: 1px 8px; border-radius: 99px; font-size: 11px; font-weight: 700; background: #f3f4f6; } .tag.ok { background: #dcfce7; color: var(--pos); } .tag.erro { background: #fee2e2; color: var(--neg); } .tag.aviso { background: #fef3c7; color: #92400e; }
  .faixa { padding: 10px 14px; border-radius: 10px; margin: 10px 0; } .faixa.ok { background: #f0fdf4; border: 1px solid #bbf7d0; } .faixa.erro { background: #fef2f2; border: 1px solid #fecaca; }
  .grafico { width: 100%; height: auto; font-size: 11px; fill: var(--suave); } .legenda { display: flex; gap: 16px; flex-wrap: wrap; font-size: 12px; } .legenda i { display: inline-block; width: 14px; height: 3px; margin-right: 6px; vertical-align: middle; }
  .estr { border: 1px solid var(--borda); border-radius: 10px; padding: 4px 14px 8px; margin: 10px 0; } .cod { font-family: ui-monospace, monospace; font-size: 12px; background: #f3f4f6; padding: 1px 6px; border-radius: 4px; margin-right: 6px; }
  details { margin: 8px 0; } summary { cursor: pointer; font-weight: 600; } .rolagem { overflow-x: auto; }
  .barra { display: flex; gap: 8px; justify-content: flex-end; margin-bottom: 8px; } .barra button { font: inherit; padding: 6px 12px; border-radius: 8px; border: 1px solid var(--borda); background: #fff; cursor: pointer; }
  pre { white-space: pre-wrap; word-break: break-all; font-size: 11px; background: #f9fafb; padding: 10px; border-radius: 8px; max-height: 400px; overflow: auto; }
  @media print { .barra { display: none; } body { padding: 0; max-width: none; } details { display: block; } details > summary { list-style: none; } h2 { break-after: avoid; } tr { break-inside: avoid; } pre { max-height: none; } }
</style></head><body>
<div class="barra"><button type="button" onclick="document.querySelectorAll('details').forEach(function(d){d.open=true});window.print()">Imprimir / salvar PDF</button></div>
<h1>${esc(titulo)}</h1>
<p class="suave">Simulação de ${data(r.inicio)} a ${data(r.fim)} · gerado em ${gerado.toLocaleString('pt-BR')} · nada foi gravado no cenário.</p>

<div class="faixa ${falhas ? 'erro' : 'ok'}"><b>${falhas ? `${falhas} de ${verif.length} verificações pedem atenção` : `Todas as ${verif.filter((x) => x.ok !== null).length} verificações automáticas bateram`}</b> — detalhes na seção 4.</div>

<div class="kpis">
  <div class="kpi"><div class="r">Partida</div><div class="v">${brl(r.capitalInicial)}</div><div class="s">${esc(NOME_PARTIDA[r.partida])}</div></div>
  ${temEstr ? `<div class="kpi"><div class="r">Com as estratégias</div><div class="v ${cls(com?.rentabilidade)}">${pct(com?.rentabilidade, true)}</div><div class="s">final ${brl(r.patrimonioFinal)} · maior queda ${pct(com?.drawdownMaximo)}</div></div>` : ''}
  <div class="kpi"><div class="r">${temEstr ? 'Sem estratégias (manter)' : 'Rentabilidade'}</div><div class="v ${cls(sem?.rentabilidade)}">${pct(sem?.rentabilidade, true)}</div><div class="s">maior queda ${pct(sem?.drawdownMaximo)}</div></div>
  ${temEstr ? `<div class="kpi"><div class="r">Diferença das estratégias</div><div class="v ${cls(com && sem ? com.rentabilidade - sem.rentabilidade : 0)}">${com && sem ? pp(com.rentabilidade - sem.rentabilidade) : '—'}</div><div class="s">${pr ? `${brl(pr.diferencaTotal, true)} no resultado` : ''}</div></div>` : ''}
  <div class="kpi"><div class="r">CDI no período</div><div class="v">${pct((com ?? sem)?.cdiPeriodo, true)}</div><div class="s">${(com ?? sem)?.percentualCdi !== null && (com ?? sem)?.percentualCdi !== undefined ? `a carteira fez ${pct((com ?? sem)!.percentualCdi, false, 0)} do CDI` : ''}</div></div>
</div>

<h2>1. Configuração da simulação</h2>
${tabela(['Item', 'Valor'], linhasConfig.map(([a, b]) => [`<b>${a}</b>`, b]))}
<h3>Estratégias usadas</h3>
${estrategiasHtml}

<h2>2. Resultado</h2>
${grafico}
<p class="suave">Rentabilidade acumulada desde a partida, pelas cotas: aportes e retiradas não contam como ganho.</p>
<div class="rolagem">${metricas}</div>
${pr?.aportesEstrategias ? `<p class="suave">O patrimônio final inclui ${brl(pr.aportesEstrategias)} de aportes feitos pelas estratégias (dinheiro novo, não é ganho).</p>` : ''}

<h2>3. De onde veio o resultado</h2>
<p class="suave">Resultado de cada ativo = valor final + vendas − compras − custos, desde a partida.</p>
<div class="rolagem">${porAtivo}</div>
<h3>Carteira no fim da simulação</h3>
${posFinais}

<h2>4. Verificações automáticas</h2>
<p class="suave">Conferências feitas com os próprios números deste relatório. "Atenção" não quer dizer que o resultado está errado, mas que vale olhar aquele ponto.</p>
<div class="rolagem">${verifHtml}</div>

<h2>5. Operações (${ops.length})</h2>
<p class="suave">Em ordem cronológica. Giro ${brl(giro)} · custos ${brl(custos)} · lucro realizado ${brl(ops.reduce((s, o) => s + (o.lucro ?? 0), 0), true)}. Para conferir uma operação, compare o preço com o fechamento do ativo na data (B3, Google, TradingView).</p>
<div class="rolagem">${opsHtml}</div>

<h2>6. Qualidade dos dados</h2>
${alertas.length ? `<div class="faixa erro"><ul style="margin:0;padding-left:18px">${alertas.join('')}</ul></div>` : '<div class="faixa ok">Nenhum salto acima de 12% num dia e nenhuma falta de cotação por 3 pregões ou mais.</div>'}
${r.avisos.length ? `<h3>Avisos da simulação</h3><ul>${r.avisos.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}
<h3>Fechamentos usados no início e no fim</h3>
${precosInicioFim}
<h3>Dias em que a carteira mais se moveu</h3>
<p class="suave">Confira esses fechamentos num gráfico de cotações: se baterem, a simulação usou os preços certos.</p>
<div class="rolagem">${maioresDias}</div>

<h2>7. O que a simulação não inclui</h2>
${foraHtml}

<h2>8. Anexos</h2>
<details><summary>Série do patrimônio (${base.length} pontos)</summary><div class="rolagem">${serie}</div></details>
${tabelaPrecos ? `<details><summary>Fechamentos de cada ativo e caixa (${ev.datas.length} pontos${ev.datas.length < base.length ? ', amostrados' : ''})</summary><div class="rolagem">${tabelaPrecos}</div></details>` : ''}
<details><summary>Dados brutos (JSON) para refazer as contas</summary><pre id="dados">${esc(bruto)}</pre></details>
</body></html>`;
}
