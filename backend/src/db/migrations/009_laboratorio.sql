-- Laboratório: estratégias versionadas, carteiras virtuais (cenários) e seus livros de operações.
-- A carteira real (movimentacoes) não é tocada: cenários só compartilham cotações e CDI.

CREATE TABLE IF NOT EXISTS estrategias (
  id INT AUTO_INCREMENT PRIMARY KEY,
  nome VARCHAR(120) NOT NULL,
  tipo VARCHAR(40) NOT NULL,
  descricao VARCHAR(500) NULL,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_estrategia_nome (nome)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Versões imutáveis: mudar um parâmetro cria uma nova versão; cenários antigos continuam na versão deles.
CREATE TABLE IF NOT EXISTS estrategia_versoes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  estrategia_id INT NOT NULL,
  versao INT NOT NULL,
  parametros JSON NOT NULL,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_estrategia_versao (estrategia_id, versao),
  CONSTRAINT fk_versao_estrategia FOREIGN KEY (estrategia_id) REFERENCES estrategias (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS carteiras_virtuais (
  id INT AUTO_INCREMENT PRIMARY KEY,
  nome VARCHAR(120) NOT NULL,
  descricao VARCHAR(500) NULL,
  origem ENUM('ZERADA','CLONE') NOT NULL DEFAULT 'ZERADA',
  data_inicio DATE NOT NULL,
  caixa_pct_cdi DECIMAL(7,3) NOT NULL DEFAULT 100 COMMENT '% do CDI que o caixa rende (0 = parado)',
  custo_operacao_pct DECIMAL(7,4) NOT NULL DEFAULT 0 COMMENT 'custo por compra/venda, % do valor',
  estrategia_versao_id INT NULL,
  estrategia_memoria JSON NULL COMMENT 'estado interno da estratégia + ordens pendentes',
  processado_ate DATE NULL COMMENT 'último pregão já avaliado pela estratégia',
  arquivada TINYINT(1) NOT NULL DEFAULT 0,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_carteira_virtual_nome (nome),
  CONSTRAINT fk_cv_versao FOREIGN KEY (estrategia_versao_id) REFERENCES estrategia_versoes (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Livro de operações. Operações da estratégia e do clone nunca são editadas; as manuais podem ser excluídas
-- (desde que o livro continue válido).
CREATE TABLE IF NOT EXISTS operacoes_virtuais (
  id INT AUTO_INCREMENT PRIMARY KEY,
  carteira_id INT NOT NULL,
  data DATE NOT NULL,
  tipo ENUM('APORTE','RETIRADA','COMPRA','VENDA','PROVENTO') NOT NULL,
  ticker VARCHAR(80) NULL,
  quantidade DECIMAL(20,8) NOT NULL DEFAULT 0,
  preco DECIMAL(20,8) NULL,
  valor DECIMAL(20,2) NOT NULL,
  taxas DECIMAL(20,2) NOT NULL DEFAULT 0,
  origem ENUM('MANUAL','ESTRATEGIA','CLONE') NOT NULL DEFAULT 'MANUAL',
  motivo VARCHAR(255) NULL,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_opv_carteira_data (carteira_id, data),
  CONSTRAINT fk_opv_carteira FOREIGN KEY (carteira_id) REFERENCES carteiras_virtuais (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
