-- Fontes de cotações configuráveis na tela (Configurações): a ordem define quem é tentado primeiro; se uma falha,
-- a próxima é chamada. Token vazio na brapi = usa o BRAPI_TOKEN do servidor.
CREATE TABLE IF NOT EXISTS fontes_cotacoes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  tipo VARCHAR(20) NOT NULL,
  nome VARCHAR(80) NOT NULL,
  token VARCHAR(300) NULL,
  ativa TINYINT(1) NOT NULL DEFAULT 1,
  ordem INT NOT NULL DEFAULT 0,
  usar_cotacao TINYINT(1) NOT NULL DEFAULT 1,
  usar_historico TINYINT(1) NOT NULL DEFAULT 1,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO fontes_cotacoes (tipo, nome, token, ativa, ordem)
SELECT 'brapi', 'brapi', NULL, 1, 10 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM fontes_cotacoes);
INSERT INTO fontes_cotacoes (tipo, nome, token, ativa, ordem)
SELECT 'yahoo', 'Yahoo Finance', NULL, 1, 20 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM fontes_cotacoes WHERE tipo = 'yahoo');

-- Até onde, para trás, o histórico de cada ativo já foi pedido e respondido por inteiro (antes disso a fonte não tem
-- dados: ativo listado depois). Evita pedir de novo o começo que não existe.
CREATE TABLE IF NOT EXISTS historico_cobertura (
  ticker VARCHAR(80) NOT NULL PRIMARY KEY,
  desde DATE NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
