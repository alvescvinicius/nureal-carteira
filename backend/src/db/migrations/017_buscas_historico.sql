-- Quando o histórico de cada ativo foi buscado na brapi (antes só em memória: a cada reinício da API tudo era
-- buscado de novo e as consultas estouravam o limite por minuto).
CREATE TABLE IF NOT EXISTS buscas_historico (
  ticker VARCHAR(80) NOT NULL PRIMARY KEY,
  dia DATE NOT NULL,
  desde DATE NOT NULL,
  ate DATE NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
