-- I23: o painel pode informar o motivo ao rejeitar um pedido (opcional, até 200 caracteres).
-- O cliente vê o motivo na página /p/<código> e na mensagem de WhatsApp que a loja manda.
ALTER TABLE orders ADD COLUMN rejection_reason TEXT;
