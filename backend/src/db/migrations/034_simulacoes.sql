-- Simulações salvas no Simulador: um grupo de estratégias com os parâmetros testados e o resultado do teste.
-- `config` guarda os parâmetros completos de cada estratégia: editar a estratégia depois não muda a simulação.
CREATE TABLE IF NOT EXISTS simulacoes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  nome VARCHAR(120) NOT NULL,
  config JSON NOT NULL,
  resumo JSON NOT NULL COMMENT 'números da linha minimizada',
  resultado JSON NOT NULL COMMENT 'resultado completo do teste, como apareceu no Simulador',
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  calculado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_simulacao_nome (nome)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
