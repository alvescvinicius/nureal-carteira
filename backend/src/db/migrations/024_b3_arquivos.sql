-- Arquivos COTAHIST baixados sozinhos do site da B3 (série histórica oficial). Chave = nome do arquivo sem extensão:
-- A2024 (ano), M112026 (mês), D18122026 (dia). Um dia sem arquivo (feriado) fica com pontos = 0 e não é pedido de novo.
CREATE TABLE IF NOT EXISTS b3_arquivos (
  chave VARCHAR(20) NOT NULL PRIMARY KEY,
  pontos INT NOT NULL DEFAULT 0,
  ate DATE NULL,
  importado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
