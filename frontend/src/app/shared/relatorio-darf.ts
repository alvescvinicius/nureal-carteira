/** Relatório para preencher os DARFs: um HTML único, que imprime ou salva em PDF, com a memória de cálculo e as vendas. */
import type { DarfIR, RelatorioIR } from '../core/models';

const fBrl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const brl = (v: number) => fBrl.format(v);
const data = (iso: string) => iso.split('-').reverse().join('/');
const mesBr = (mes: string) => mes.split('-').reverse().join('/');

export const SICALC = 'https://sicalc.receita.fazenda.gov.br/sicalc/principal';

export const SITUACAO_DARF: Record<DarfIR['situacao'], string> = {
  EM_APURACAO: 'Mês em aberto: o valor ainda pode mudar',
  A_VENCER: 'A vencer',
  PRAZO_ENCERRADO: 'Prazo encerrado: confira se já foi pago',
};

/** Linhas da conta que leva ao valor do DARF (só as que existem). */
export function composicaoDarf(d: DarfIR): { rotulo: string; valor: number }[] {
  return [
    { rotulo: 'Ações, ETF e BDR (15%)', valor: d.impostoComum },
    { rotulo: 'FII (20%)', valor: d.impostoFII },
    { rotulo: 'Day trade (20%)', valor: d.impostoDayTrade },
    { rotulo: 'Retido na fonte (IRRF estimado)', valor: -d.irrfUtilizado },
    { rotulo: 'Meses anteriores abaixo de R$ 10', valor: d.saldoAnterior },
  ].filter((x) => x.valor !== 0);
}

export function gerarRelatorioDarf(r: RelatorioIR, geradoEm = new Date()): string {
  const blocos = r.darfs.map((d) => {
    const vendas = r.vendas.filter((v) => v.mes === d.mes);
    const m = r.meses.find((x) => x.mes === d.mes);
    return `<section>
<h2>${mesBr(d.mes)} · ${brl(d.valor)}</h2>
<p class="sit">${esc(SITUACAO_DARF[d.situacao])}</p>
<table class="campos"><tr><th>Código da receita</th><td>${esc(d.codigo)}</td></tr>
<tr><th>Período de apuração</th><td>${data(d.periodoApuracao)}</td></tr>
<tr><th>Vencimento</th><td>${data(d.vencimento)}</td></tr>
<tr><th>Valor do principal</th><td><b>${brl(d.valor)}</b></td></tr></table>
<h3>Como chegou ao valor</h3>
<table>${composicaoDarf(d).map((x) => `<tr><td>${esc(x.rotulo)}</td><td class="n">${brl(x.valor)}</td></tr>`).join('')}
${m?.prejuizoCompensado ? `<tr><td>Prejuízo já descontado da base</td><td class="n">${brl(m.prejuizoCompensado)}</td></tr>` : ''}</table>
<h3>Vendas do mês</h3>
<div class="rolar"><table><thead><tr><th>Data</th><th>Ativo</th><th class="n">Qtd.</th><th class="n">Venda</th><th class="n">Custo</th><th class="n">Resultado</th></tr></thead><tbody>
${vendas.map((v) => `<tr><td>${data(v.data)}</td><td>${esc(v.ticker)}${v.dayTrade ? ' (day trade)' : ''}</td><td class="n">${v.quantidade.toLocaleString('pt-BR', { maximumFractionDigits: 8 })}</td><td class="n">${brl(v.valorBruto)}</td><td class="n">${brl(v.custo)}</td><td class="n">${brl(v.lucro)}</td></tr>`).join('\n') || '<tr><td colspan="6">Sem vendas neste mês.</td></tr>'}
</tbody></table></div>
</section>`;
  }).join('\n');
  const avisos = r.avisos.length
    ? `<section class="avisos"><h2>Confira antes de pagar</h2><ul>${r.avisos.map((a) => `<li><b>${esc(a.ticker)}</b> (${mesBr(a.mes)}): ${esc(a.texto)}</li>`).join('')}</ul></section>`
    : '';
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DARFs ${r.ano}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;color:#1c211d;background:#fff;max-width:820px;margin:0 auto;padding:20px}h1{font-size:23px;margin:0}h2{font-size:18px;margin:0}h3{font-size:14px;margin:16px 0 4px}
section{border:1px solid #d9ded8;border-radius:10px;padding:16px;margin:16px 0}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}th,td{padding:6px 8px 6px 0;border-bottom:1px solid #e8ebe7;text-align:left}
.n{text-align:right;white-space:nowrap}.campos th{width:50%;font-weight:400;color:#59615a}.sit{margin:2px 0 10px;color:#59615a}.avisos{border-color:#c98a1b}.rolar{overflow-x:auto}button{font:inherit;padding:10px 16px;border-radius:8px;border:1px solid #1c211d;background:#1c211d;color:#fff}
@media print{button{display:none}section{break-inside:avoid}body{padding:0}}</style></head><body>
<h1>DARFs de ${r.ano}</h1><p>Renda variável, pessoa física. Gerado em ${geradoEm.toLocaleString('pt-BR')}.</p>
<button id="imprimir" type="button">Imprimir ou salvar em PDF</button>
<section><h2>Como emitir</h2><ol><li>Abra o <a href="${SICALC}">Sicalc</a>, da Receita Federal, e informe seu CPF.</li><li>Use o código 6015 e copie o período de apuração e o valor do principal do mês.</li><li>Confira o vencimento e gere o DARF. Se o prazo já passou, o Sicalc soma multa e juros.</li></ol></section>
${avisos}
${blocos || '<section><p>Nenhum DARF neste ano.</p></section>'}
<p>Estimativa feita com os extratos importados. O IRRF é calculado pela regra geral: confira o valor retido nas notas de corretagem. Este relatório não é o DARF e não comprova pagamento.</p>
</body></html>`;
}
