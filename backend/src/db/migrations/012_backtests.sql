-- Simulações de backtest salvas (só a configuração; o resultado é recalculado a cada execução com as cotações do dia).
CREATE TABLE IF NOT EXISTS backtests (
  id INT AUTO_INCREMENT PRIMARY KEY,
  nome VARCHAR(120) NOT NULL,
  descricao VARCHAR(500) NULL,
  config JSON NOT NULL,
  -- Resumo da última execução (para a lista): rentabilidades, CDI e quando rodou
  ultimo_resultado JSON NULL,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_backtests_nome (nome)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
