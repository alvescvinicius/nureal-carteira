-- Agente de pesquisa (Nureal Intelligence): configuração, conversas, pesquisas, experimentos e propostas.
-- Nada aqui altera a carteira real nem os cenários existentes.

-- Cotas de cada ativo que as estratégias do cenário nunca vendem (0 = sem, o comportamento de sempre)
ALTER TABLE carteiras_virtuais ADD COLUMN cota_residual INT NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS agente_config (
  usuario_id INT PRIMARY KEY,
  ativo TINYINT(1) NOT NULL DEFAULT 0,
  provedor VARCHAR(20) NOT NULL DEFAULT 'gemini',
  modelos JSON NOT NULL COMMENT 'modelo escolhido em cada provedor',
  limites JSON NOT NULL,
  ler_carteira TINYINT(1) NOT NULL DEFAULT 1 COMMENT 'o agente pode consultar a carteira real (só leitura)',
  atualizado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_ac_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS agente_credenciais (
  usuario_id INT NOT NULL,
  provedor VARCHAR(20) NOT NULL,
  segredo_cifrado VARBINARY(1024) NOT NULL COMMENT 'AES-256-GCM; a chave não fica no banco',
  final CHAR(4) NOT NULL,
  capacidades JSON NULL COMMENT 'resultado do último teste de conexão',
  testado_em DATETIME NULL,
  atualizado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (usuario_id, provedor),
  CONSTRAINT fk_acr_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS agente_snapshots (
  id INT AUTO_INCREMENT PRIMARY KEY,
  hash CHAR(64) NOT NULL,
  manifesto JSON NOT NULL COMMENT 'ativos, datas e cobertura',
  dados LONGBLOB NOT NULL COMMENT 'cotações, CDI e partida usados na pesquisa (JSON gzip)',
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_as_hash (hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS agente_pesquisas (
  id INT AUTO_INCREMENT PRIMARY KEY,
  usuario_id INT NOT NULL,
  origem_id INT NULL COMMENT 'pesquisa que deu origem a esta (nova rodada)',
  nome VARCHAR(120) NOT NULL,
  objetivo TEXT NOT NULL,
  plano JSON NOT NULL,
  estado ENUM('RASCUNHO','ENFILEIRADA','EXECUTANDO','CONCLUIDA','FALHOU','CANCELADA','LIMITE_ATINGIDO','AGUARDANDO_DADOS') NOT NULL DEFAULT 'RASCUNHO',
  fase ENUM('EXPLORACAO','CONGELADA') NOT NULL DEFAULT 'EXPLORACAO',
  etapa VARCHAR(200) NULL COMMENT 'o que está sendo feito agora',
  provedor VARCHAR(20) NULL,
  modelo VARCHAR(100) NULL,
  versao_instrucao VARCHAR(20) NULL,
  snapshot_id INT NULL,
  referencias JSON NULL COMMENT 'manter, CDI e estratégia atual em cada janela',
  chamadas INT NOT NULL DEFAULT 0,
  simulacoes INT NOT NULL DEFAULT 0,
  custo_usd DECIMAL(12,6) NOT NULL DEFAULT 0,
  segundos INT NOT NULL DEFAULT 0,
  usos_validacao INT NOT NULL DEFAULT 0 COMMENT 'quantas vezes a janela de validação foi consultada',
  selecao JSON NULL COMMENT 'candidatos congelados antes do teste final',
  teste_aberto_em DATETIME NULL,
  relatorio MEDIUMTEXT NULL,
  avisos JSON NULL,
  erro VARCHAR(500) NULL,
  ponto_retomada LONGTEXT NULL COMMENT 'mensagens trocadas com o provedor enquanto a pesquisa não termina',
  cancelar TINYINT(1) NOT NULL DEFAULT 0,
  tentativas INT NOT NULL DEFAULT 0,
  trabalhador CHAR(36) NULL,
  prazo_ate DATETIME NULL,
  proxima_tentativa_em DATETIME NULL,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  iniciado_em DATETIME NULL,
  concluido_em DATETIME NULL,
  KEY ix_ap_usuario (usuario_id, id),
  KEY ix_ap_estado (estado, prazo_ate),
  CONSTRAINT fk_ap_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON DELETE CASCADE,
  CONSTRAINT fk_ap_origem FOREIGN KEY (origem_id) REFERENCES agente_pesquisas (id) ON DELETE SET NULL,
  CONSTRAINT fk_ap_snapshot FOREIGN KEY (snapshot_id) REFERENCES agente_snapshots (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS agente_experimentos (
  id INT AUTO_INCREMENT PRIMARY KEY,
  pesquisa_id INT NOT NULL,
  numero INT NOT NULL,
  assinatura CHAR(64) NOT NULL,
  nome VARCHAR(120) NOT NULL,
  hipotese VARCHAR(1000) NOT NULL,
  candidato JSON NOT NULL,
  situacao ENUM('RASCUNHO','TESTADA','CANDIDATA','VALIDADA_HISTORICAMENTE','EM_ACOMPANHAMENTO','DESCARTADA','INCONCLUSIVA') NOT NULL DEFAULT 'RASCUNHO',
  resultados JSON NOT NULL COMMENT 'métricas por janela, estabilidade, sensibilidade e auditoria',
  motivos JSON NOT NULL COMMENT 'por que passou, foi descartado ou ficou inconclusivo',
  versao_motor VARCHAR(20) NOT NULL,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  atualizado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ae_assinatura (pesquisa_id, assinatura),
  UNIQUE KEY uq_ae_numero (pesquisa_id, numero),
  CONSTRAINT fk_ae_pesquisa FOREIGN KEY (pesquisa_id) REFERENCES agente_pesquisas (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Buscas em lote (parâmetros e combinações): guarda todos os pontos testados, inclusive os ruins
CREATE TABLE IF NOT EXISTS agente_buscas (
  id INT AUTO_INCREMENT PRIMARY KEY,
  pesquisa_id INT NOT NULL,
  tipo ENUM('PARAMETROS','COMBINACAO') NOT NULL,
  assinatura CHAR(64) NOT NULL,
  pedido JSON NOT NULL,
  resultados JSON NOT NULL,
  simulacoes INT NOT NULL,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ab_assinatura (pesquisa_id, assinatura),
  CONSTRAINT fk_ab_pesquisa FOREIGN KEY (pesquisa_id) REFERENCES agente_pesquisas (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS agente_propostas (
  id INT AUTO_INCREMENT PRIMARY KEY,
  pesquisa_id INT NOT NULL,
  experimento_id INT NOT NULL,
  nome VARCHAR(120) NOT NULL,
  justificativa VARCHAR(2000) NOT NULL,
  configuracao JSON NOT NULL COMMENT 'o que será criado, imutável',
  impressao CHAR(64) NOT NULL COMMENT 'hash da configuração que a pessoa viu ao aprovar',
  estado ENUM('PENDENTE','APROVADA','REJEITADA','EXPIRADA') NOT NULL DEFAULT 'PENDENTE',
  expira_em DATETIME NOT NULL,
  decidido_por INT NULL,
  decidido_em DATETIME NULL,
  carteira_id INT NULL COMMENT 'cenário criado na aprovação',
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_apr_experimento (experimento_id),
  KEY ix_apr_pesquisa (pesquisa_id),
  CONSTRAINT fk_apr_pesquisa FOREIGN KEY (pesquisa_id) REFERENCES agente_pesquisas (id) ON DELETE CASCADE,
  CONSTRAINT fk_apr_experimento FOREIGN KEY (experimento_id) REFERENCES agente_experimentos (id) ON DELETE CASCADE,
  CONSTRAINT fk_apr_carteira FOREIGN KEY (carteira_id) REFERENCES carteiras_virtuais (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS agente_conversas (
  id INT AUTO_INCREMENT PRIMARY KEY,
  usuario_id INT NOT NULL,
  pesquisa_id INT NULL,
  titulo VARCHAR(120) NOT NULL,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  atualizado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_acv_usuario (usuario_id, atualizado_em),
  CONSTRAINT fk_acv_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON DELETE CASCADE,
  CONSTRAINT fk_acv_pesquisa FOREIGN KEY (pesquisa_id) REFERENCES agente_pesquisas (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS agente_mensagens (
  id INT AUTO_INCREMENT PRIMARY KEY,
  conversa_id INT NOT NULL,
  autor ENUM('PESSOA','AGENTE') NOT NULL,
  situacao ENUM('PRONTA','RESPONDENDO','FALHOU') NOT NULL DEFAULT 'PRONTA',
  texto MEDIUMTEXT NOT NULL,
  consultas JSON NULL COMMENT 'ferramentas usadas na resposta',
  provedor VARCHAR(20) NULL,
  modelo VARCHAR(100) NULL,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_am_conversa (conversa_id, id),
  CONSTRAINT fk_am_conversa FOREIGN KEY (conversa_id) REFERENCES agente_conversas (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Trilha de auditoria e consumo: uma linha por chamada ao provedor, ferramenta ou decisão
CREATE TABLE IF NOT EXISTS agente_eventos (
  id INT AUTO_INCREMENT PRIMARY KEY,
  usuario_id INT NOT NULL,
  pesquisa_id INT NULL,
  conversa_id INT NULL,
  tipo ENUM('MODELO','FERRAMENTA','ESTADO','DECISAO') NOT NULL,
  nome VARCHAR(100) NOT NULL,
  situacao ENUM('OK','ERRO','NEGADA') NOT NULL DEFAULT 'OK',
  resumo VARCHAR(500) NULL,
  provedor VARCHAR(20) NULL,
  modelo VARCHAR(100) NULL,
  tokens_entrada INT NOT NULL DEFAULT 0,
  tokens_cache INT NOT NULL DEFAULT 0,
  tokens_saida INT NOT NULL DEFAULT 0,
  custo_usd DECIMAL(12,6) NOT NULL DEFAULT 0,
  duracao_ms INT NOT NULL DEFAULT 0,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_aev_mes (usuario_id, criado_em),
  KEY ix_aev_pesquisa (pesquisa_id, id),
  CONSTRAINT fk_aev_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON DELETE CASCADE,
  CONSTRAINT fk_aev_pesquisa FOREIGN KEY (pesquisa_id) REFERENCES agente_pesquisas (id) ON DELETE CASCADE,
  CONSTRAINT fk_aev_conversa FOREIGN KEY (conversa_id) REFERENCES agente_conversas (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
