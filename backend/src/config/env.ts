import 'dotenv/config';

function num(v: string | undefined, def: number): number {
  const n = Number(v);
  return Number.isFinite(n) && v !== undefined && v !== '' ? n : def;
}

export const env = {
  port: num(process.env.PORT, 3000),
  db: {
    host: process.env.DB_HOST ?? 'localhost',
    port: num(process.env.DB_PORT, 3306),
    user: process.env.DB_USER ?? 'carteira',
    password: process.env.DB_PASSWORD ?? 'carteira',
    database: process.env.DB_NAME ?? 'carteira',
  },
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:4200',
  /** Quantos proxies na frente (Caddy/nginx): para saber o IP real de quem acessa. */
  confiarProxies: num(process.env.CONFIAR_PROXIES, 1),
  brapiToken: process.env.BRAPI_TOKEN ?? '',
  // Tickers por requisição à brapi. Plano gratuito = 1; planos pagos aceitam vários.
  brapiLote: Math.max(1, num(process.env.BRAPI_LOTE, 1)),
  // Máximo de consultas à brapi por minuto (somando tudo: cotações, histórico, CDI). Gratuito ≈ 20: fica abaixo.
  brapiPorMinuto: Math.max(1, num(process.env.BRAPI_POR_MINUTO, 15)),
  // Usa /api/quote/list (preço de todos os ativos numa consulta só). BRAPI_LISTA=false volta a pedir um ativo por vez.
  brapiLista: process.env.BRAPI_LISTA !== 'false',
  // De quanto em quanto tempo (min) o servidor atualiza sozinho as cotações durante o pregão.
  cotacoesIntervaloMin: Math.max(5, num(process.env.COTACOES_INTERVALO_MIN, 30)),
  /** Série histórica oficial da B3 (COTAHIST) baixada sozinha. */
  b3: {
    /** B3_AUTOMATICO=false desliga o download automático (o envio manual do arquivo continua). */
    automatico: process.env.B3_AUTOMATICO !== 'false',
    /** Onde ficam os arquivos COTAHIST_*.ZIP. Mude aqui se a B3 trocar o endereço. */
    url: process.env.B3_URL || 'https://bvmf.bmfbovespa.com.br/InstDados/SerHist',
    /** Desde quando baixar (AAAA ou AAAA-MM-DD). Vazio: desde o que a carteira e os cenários usam, com 1 ano de folga. */
    desde: ((v) => (/^\d{4}$/.test(v) ? `${v}-01-01` : /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : ''))((process.env.B3_HISTORICO_DESDE ?? '').trim()),
  },
  /** Agente de pesquisa (IA). Cada pessoa ainda precisa ativar em Ajustes e informar a própria chave. */
  agente: {
    /** AGENTE_HABILITADO=false tira o agente do ar por completo. */
    habilitado: process.env.AGENTE_HABILITADO !== 'false',
    /** Provedor de mentira, só para testes. */
    simulado: process.env.AGENTE_SIMULADO === 'true',
  },
  auth: {
    /** Exige login em toda a API (ligue ao publicar na internet). */
    obrigatorio: process.env.LOGIN_OBRIGATORIO === 'true',
    /** Segredo para assinar a sessão (64+ caracteres aleatórios). */
    segredo: process.env.SESSAO_SEGREDO ?? '',
    /** Dias que a sessão vale sem precisar entrar de novo. */
    diasSessao: num(process.env.SESSAO_DIAS, 30),
    /** Cookie só por HTTPS (desligue apenas para testar sem HTTPS). */
    cookieSeguro: process.env.COOKIE_SEGURO !== 'false',
    /** Caminho do cookie: '/' ou, publicado num subcaminho, por exemplo '/carteira'. */
    cookieCaminho: process.env.COOKIE_CAMINHO || '/',
    /** Primeiro usuário, criado na subida se ainda não houver nenhum. */
    adminUsuario: process.env.ADMIN_USUARIO ?? '',
    adminSenha: process.env.ADMIN_SENHA ?? '',
  },
};
