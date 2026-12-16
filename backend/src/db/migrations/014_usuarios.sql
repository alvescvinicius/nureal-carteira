-- Usuários para o login (necessário quando a aplicação é publicada na internet).
CREATE TABLE IF NOT EXISTS usuarios (
  id INT AUTO_INCREMENT PRIMARY KEY,
  usuario VARCHAR(60) NOT NULL,
  -- scrypt$N$sal$hash (base64); a senha nunca é guardada
  senha_hash VARCHAR(255) NOT NULL,
  -- Muda a cada troca de senha: invalida as sessões abertas
  versao_sessao INT NOT NULL DEFAULT 1,
  criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ultimo_login TIMESTAMP NULL,
  UNIQUE KEY uk_usuarios_usuario (usuario)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
