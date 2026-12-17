-- Pausas da brapi que precisam sobreviver a uma publicação (ex.: cota mensal esgotada até o próximo ciclo).
CREATE TABLE IF NOT EXISTS brapi_pausas (
  chave VARCHAR(40) NOT NULL PRIMARY KEY,
  ate DATETIME NOT NULL,
  motivo VARCHAR(500) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
