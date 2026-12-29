import { env } from './config/env';
import { migrate } from './db/migrate';
import { criarApp } from './app';
import { agendarExecucaoAutomatica, carregarBuscasHistorico, preencherCustoDosClones } from './services/laboratorio.service';
import { garantirPrimeiroUsuario } from './services/auth.service';
import { agendarCotacoesAutomaticas } from './routes/cadastros.routes';
import { carregarPausasBrapi } from './services/cotacoes.service';
import { carregarFontes } from './services/fontes.service';
import { agendarPesquisas } from './services/agente/fila';
import { agendarHistoricoB3 } from './services/b3Automatico.service';

async function main() {
  await migrate(); // garante o schema na subida
  if (env.auth.obrigatorio && (!env.auth.segredo || env.auth.segredo.length < 32)) {
    throw new Error('LOGIN_OBRIGATORIO=true exige SESSAO_SEGREDO com 32+ caracteres aleatórios.');
  }
  const aviso = await garantirPrimeiroUsuario();
  if (aviso) console.log(aviso);
  const clones = await preencherCustoDosClones().catch((e) => {
    console.error('Não consegui ajustar o custo dos clones:', e);
    return 0;
  });
  if (clones) console.log(`Preço médio real aplicado a ${clones} posição(ões) de cenários clonados.`);
  const fontes = await carregarFontes();
  console.log(`Fontes de cotações: ${fontes.filter((f) => f.ativa).map((f) => f.nome).join(' → ') || 'nenhuma ativa'}.`);
  await carregarPausasBrapi();
  const buscas = await carregarBuscasHistorico();
  if (buscas) console.log(`Buscas de histórico de ${buscas} ativo(s) recuperadas: a brapi só recebe pedidos do trecho que falta.`);
  criarApp().listen(env.port, () => console.log(`API da carteira em http://localhost:${env.port}/api`));
  agendarExecucaoAutomatica(); // estratégias dos cenários rodam sozinhas a cada pregão fechado
  agendarCotacoesAutomaticas(); // cotações em dia (1 h no pregão) mesmo com o app fechado
  agendarHistoricoB3(); // série histórica oficial da B3 (COTAHIST) baixada sozinha toda noite
  agendarPesquisas(); // pesquisas do agente, uma por vez
}

main().catch((e) => {
  console.error('Falha ao iniciar:', e);
  process.exit(1);
});
