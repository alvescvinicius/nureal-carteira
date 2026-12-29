/** O ciclo da pesquisa: pergunta ao modelo, executa o que ele pede dentro das regras e guarda o ponto de retomada. */
import { pool } from '../../db/pool';
import { LimiteAtingido, OPERACAO } from '../../domain/agente/politicas';
import { SimuladorPesquisa } from '../../domain/agente/simulacao';
import { exigirAgente, lerJson } from './config';
import { chamarModelo } from './consumo';
import { ExecucaoPesquisa } from './execucao';
import { ContextoFerramenta, executarFerramenta, ferramentasDe, paraModelo } from './ferramentas';
import './ferramentasPesquisa';
import { enunciado, instrucaoPesquisa, VERSAO_INSTRUCAO } from './instrucao';
import { buscarPesquisa, listarExperimentos } from './pesquisas';
import { proporCenario } from './propostas';
import { ErroProvedor, Mensagem } from './provedores/contrato';
import { capturar, lerSnapshot, rotuloPartida } from './snapshot';

interface PontoRetomada { mensagens: Mensagem[]; cobrancas: number }

const COBRAR_SELECAO = 'Há experimentos na situação CANDIDATA e a seleção não foi congelada. Se algum merece o teste final, chame congelar_selecao agora. Se não, explique o motivo no relatório final.';
const CORTADA = 'Sua resposta passou do tamanho máximo e nada dela foi executado. Continue com respostas mais curtas e menos chamadas por vez.';

export async function conduzirPesquisa(id: number, sinal: AbortSignal, aoAvancar: () => Promise<void>): Promise<void> {
  const p = await buscarPesquisa(id);
  const { lerCarteira } = await exigirAgente(p.usuarioId);

  let dados: Awaited<ReturnType<typeof lerSnapshot>>;
  if (p.snapshotId) dados = await lerSnapshot(p.snapshotId);
  else {
    await pool.query("UPDATE agente_pesquisas SET etapa = 'Conferindo e congelando as cotações' WHERE id = ?", [id]);
    const s = await capturar(p.plano);
    p.snapshotId = s.id;
    p.avisos = [...new Set([...p.avisos, ...s.avisos])];
    await pool.query('UPDATE agente_pesquisas SET snapshot_id = ?, avisos = ?, versao_instrucao = ? WHERE id = ?', [s.id, JSON.stringify(p.avisos), VERSAO_INSTRUCAO, id]);
    dados = await lerSnapshot(s.id);
  }

  const x = new ExecucaoPesquisa(p, new SimuladorPesquisa(dados.dados, p.plano.politicas), dados.hash, sinal);
  const ctx: ContextoFerramenta = { usuarioId: p.usuarioId, lerCarteira, pesquisa: x };
  try {
    x.conferir();
    if (!p.referencias) await x.etapa('Medindo as referências');
    await x.calcularReferencias();
    await x.testeFinal(); // só trabalha se o servidor caiu no meio do teste

    const [[r]] = await pool.query<import('mysql2').RowDataPacket[]>('SELECT ponto_retomada FROM agente_pesquisas WHERE id = ?', [id]);
    const ponto: PontoRetomada = lerJson<PontoRetomada>(r.ponto_retomada) ?? {
      cobrancas: 0, mensagens: [{ papel: 'pessoa', texto: enunciado({ ...p, dadosAte: p.plano.fim, partida: rotuloPartida(p.plano.partida, dados.dados.composicao) }) }],
    };
    const guardar = async () => {
      await pool.query('UPDATE agente_pesquisas SET ponto_retomada = ? WHERE id = ?', [JSON.stringify(ponto), id]);
      await x.gravarContadores();
      await aoAvancar();
    };

    for (;;) {
      x.conferir();
      const ultima = ponto.mensagens.at(-1)!;
      if (ultima.papel === 'modelo' && ultima.chamadas.length) {
        const resultados = [];
        for (const [i, c] of ultima.chamadas.entries()) {
          x.conferir();
          resultados.push(i < OPERACAO.chamadasPorResposta ? await executarFerramenta(c, ctx) : { id: c.id, nome: c.nome, erro: true, conteudo: `Máximo de ${OPERACAO.chamadasPorResposta} ferramentas por resposta. Peça de novo.` });
        }
        ponto.mensagens.push({ papel: 'ferramentas', resultados });
        await guardar();
        continue;
      }
      if (ultima.papel === 'modelo') {
        const candidatas = p.fase === 'EXPLORACAO' && (await listarExperimentos(id)).some((e) => e.situacao === 'CANDIDATA');
        if (candidatas && ponto.cobrancas < 1) {
          ponto.cobrancas++;
          ponto.mensagens.push({ papel: 'pessoa', texto: COBRAR_SELECAO });
          continue;
        }
        await concluir(id, ultima.texto);
        return;
      }

      if (p.chamadas >= p.plano.limites.chamadas) throw new LimiteAtingido(`A pesquisa usou as ${p.plano.limites.chamadas} chamadas ao modelo do plano.`);
      if (!p.etapa?.startsWith('Teste final')) await x.etapa('Analisando os resultados');
      const { conexao } = await exigirAgente(p.usuarioId); // relê: a pessoa pode ter desligado, trocado o modelo ou mudado o limite
      p.chamadas++;
      const { resposta, custo } = await chamarModelo(conexao, { sistema: instrucaoPesquisa, mensagens: ponto.mensagens, ferramentas: paraModelo(ferramentasDe(ctx)) }, {
        sinal, pesquisaId: id, restanteUsd: p.plano.limites.custoUsd - p.custoUsd,
      }).catch(async (e) => {
        if (e instanceof LimiteAtingido) p.chamadas--;
        throw e;
      });
      p.custoUsd += custo;
      if (conexao.provedor !== p.provedor || conexao.modelo !== p.modelo) {
        [p.provedor, p.modelo] = [conexao.provedor, conexao.modelo];
        await pool.query('UPDATE agente_pesquisas SET provedor = ?, modelo = ? WHERE id = ?', [p.provedor, p.modelo, id]);
      }
      if (resposta.fim === 'RECUSADA') {
        await x.gravarContadores();
        throw new ErroProvedor('pedido', 'o modelo recusou continuar; tente outro modelo ou reescreva o objetivo');
      }
      if (resposta.fim === 'CORTADA') {
        ponto.mensagens.push({ papel: 'modelo', texto: resposta.texto.slice(0, 2000) || '(resposta cortada)', chamadas: [] }, { papel: 'pessoa', texto: CORTADA });
      } else {
        ponto.mensagens.push({ papel: 'modelo', texto: resposta.texto, chamadas: resposta.chamadas, original: { provedor: conexao.provedor, modelo: conexao.modelo, conteudo: resposta.original } });
      }
      await guardar();
    }
  } finally {
    await x.gravarContadores();
  }
}

/** Propostas dos experimentos validados que o modelo não propôs. */
export async function proporValidados(id: number) {
  const p = await buscarPesquisa(id);
  for (const e of await listarExperimentos(id)) {
    if (e.situacao === 'VALIDADA_HISTORICAMENTE') await proporCenario(p, e, `Cumpriu os critérios do plano em treino, validação e teste final. Hipótese: ${e.candidato.hipotese}`);
  }
}

async function concluir(id: number, relatorio: string) {
  await proporValidados(id);
  await pool.query("UPDATE agente_pesquisas SET estado = 'CONCLUIDA', relatorio = ?, etapa = NULL, erro = NULL, cancelar = 0, ponto_retomada = NULL, concluido_em = NOW() WHERE id = ?", [relatorio || 'O modelo terminou sem escrever o relatório. Os experimentos abaixo estão completos.', id]);
}
