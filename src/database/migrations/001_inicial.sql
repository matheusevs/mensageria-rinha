CREATE TABLE rinha.contatos (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    chave_contato text COLLATE "C" NOT NULL UNIQUE
);

CREATE TABLE rinha.protocolos (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    contato_id bigint NOT NULL REFERENCES rinha.contatos (id),
    status text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto', 'fechado'))
);

CREATE UNIQUE INDEX protocolos_um_aberto
    ON rinha.protocolos (contato_id) INCLUDE (id)
    WHERE status = 'aberto';

CREATE TABLE rinha.eventos_processados (
    trace_id text COLLATE "C" PRIMARY KEY
);

CREATE TABLE rinha.mensagens (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    trace_id text COLLATE "C" NOT NULL UNIQUE REFERENCES rinha.eventos_processados (trace_id),
    protocolo_id bigint NOT NULL REFERENCES rinha.protocolos (id),
    texto text NOT NULL
);

CREATE FUNCTION rinha.processar_evento(
    p_tipo text,
    p_trace_id text,
    p_chave_contato text,
    p_texto text
)
RETURNS void
LANGUAGE plpgsql VOLATILE
AS $$
DECLARE
    v_trava bigint;
    v_contato_id bigint;
    v_protocolo_id bigint;
BEGIN
    INSERT INTO rinha.eventos_processados (trace_id)
    VALUES (p_trace_id)
    ON CONFLICT (trace_id) DO NOTHING;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    v_trava := hashtextextended(p_chave_contato COLLATE "C", 0);

    IF p_tipo = 'encerramento' THEN
        PERFORM pg_advisory_xact_lock(v_trava);

        UPDATE rinha.protocolos AS p
        SET status = 'fechado'
        FROM rinha.contatos AS c
        WHERE p.contato_id = c.id
          AND c.chave_contato = p_chave_contato
          AND p.status = 'aberto';
        RETURN;
    END IF;

    -- Mensagens têm acesso compartilhado ao protocolo até terminar o commit.
    PERFORM pg_advisory_xact_lock_shared(v_trava);

    SELECT p.id INTO v_protocolo_id
    FROM rinha.contatos AS c
    JOIN rinha.protocolos AS p ON p.contato_id = c.id
    WHERE c.chave_contato = p_chave_contato AND p.status = 'aberto';

    IF v_protocolo_id IS NULL THEN
        -- A chave de dois inteiros usa um espaço independente da trava de encerramento.
        PERFORM pg_advisory_xact_lock(871249, hashtext(p_chave_contato COLLATE "C"));

        SELECT c.id, p.id INTO v_contato_id, v_protocolo_id
        FROM rinha.contatos AS c
        LEFT JOIN rinha.protocolos AS p ON p.contato_id = c.id AND p.status = 'aberto'
        WHERE c.chave_contato = p_chave_contato;

        IF v_contato_id IS NULL THEN
            INSERT INTO rinha.contatos (chave_contato)
            VALUES (p_chave_contato) RETURNING id INTO v_contato_id;
        END IF;

        IF v_protocolo_id IS NULL THEN
            INSERT INTO rinha.protocolos (contato_id)
            VALUES (v_contato_id) RETURNING id INTO v_protocolo_id;
        END IF;
    END IF;

    INSERT INTO rinha.mensagens (trace_id, protocolo_id, texto)
    VALUES (p_trace_id, v_protocolo_id, p_texto);
END;
$$;
