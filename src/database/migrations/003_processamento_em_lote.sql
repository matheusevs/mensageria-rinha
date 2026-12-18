CREATE OR REPLACE FUNCTION rinha.processar_mensagens_lote(
    p_trace_ids text[],
    p_chaves_contato text[],
    p_textos text[]
)
RETURNS void
LANGUAGE plpgsql VOLATILE
AS $$
DECLARE
    v_posicoes integer[];
    v_chaves text[];
    v_trava bigint;
    v_trava_criacao integer;
    v_gravadas integer;
BEGIN
    -- Adquirir as chaves de idempotência em ordem estável e preservar o primeiro evento do lote.
    WITH novos AS (
        INSERT INTO rinha.eventos_processados (trace_id)
        SELECT trace_id
        FROM unnest(p_trace_ids) AS eventos(trace_id)
        ORDER BY trace_id COLLATE "C"
        ON CONFLICT (trace_id) DO NOTHING
        RETURNING trace_id
    )
    SELECT array_agg(array_position(p_trace_ids, trace_id COLLATE "C")) INTO v_posicoes
    FROM novos;

    IF v_posicoes IS NULL THEN
        RETURN;
    END IF;

    SELECT array_agg(DISTINCT p_chaves_contato[i] COLLATE "C") INTO v_chaves
    FROM unnest(v_posicoes) AS posicoes(i);

    -- Usar as mesmas travas do processamento individual, inclusive para os encerramentos.
    FOR v_trava IN
        SELECT DISTINCT hashtextextended(chave COLLATE "C", 0)
        FROM unnest(v_chaves) AS chaves(chave)
        ORDER BY 1
    LOOP
        PERFORM pg_advisory_xact_lock_shared(v_trava);
    END LOOP;

    FOR v_trava_criacao IN
        SELECT DISTINCT hashtext(chave COLLATE "C")
        FROM unnest(v_chaves) AS chaves(chave)
        WHERE NOT EXISTS (
            SELECT 1
            FROM rinha.contatos AS c
            JOIN rinha.protocolos AS p ON p.contato_id = c.id
            WHERE c.chave_contato = chave AND p.status = 'aberto'
        )
        ORDER BY 1
    LOOP
        PERFORM pg_advisory_xact_lock(871249, v_trava_criacao);
    END LOOP;

    -- Reconsultar após as travas de criação para considerar os commits de outros workers.
    INSERT INTO rinha.contatos (chave_contato)
    SELECT chave
    FROM unnest(v_chaves) AS chaves(chave)
    WHERE NOT EXISTS (SELECT 1 FROM rinha.contatos AS c WHERE c.chave_contato = chave);

    INSERT INTO rinha.protocolos (contato_id)
    SELECT c.id
    FROM unnest(v_chaves) AS chaves(chave)
    JOIN rinha.contatos AS c ON c.chave_contato = chave
    WHERE NOT EXISTS (
        SELECT 1 FROM rinha.protocolos AS p WHERE p.contato_id = c.id AND p.status = 'aberto'
    );

    INSERT INTO rinha.mensagens (trace_id, protocolo_id, texto)
    SELECT p_trace_ids[i], p.id, p_textos[i]
    FROM unnest(v_posicoes) AS posicoes(i)
    JOIN rinha.contatos AS c ON c.chave_contato = p_chaves_contato[i]
    JOIN rinha.protocolos AS p ON p.contato_id = c.id AND p.status = 'aberto'
    ORDER BY i;

    GET DIAGNOSTICS v_gravadas = ROW_COUNT;
    IF v_gravadas <> cardinality(v_posicoes) THEN
        RAISE EXCEPTION 'Nem todas as mensagens do lote foram gravadas';
    END IF;
END;
$$;
