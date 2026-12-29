-- Fornecedores cadastrados em Configurações e escolhidos no pedido de compra.
--   * nenhum campo é obrigatório;
--   * purchases.supplier_id aponta para o cadastro; purchases.origin guarda uma cópia do nome (e os nomes digitados antes desta mudança).

CREATE TABLE public.suppliers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT CHECK (title = trim(title) AND char_length(title) BETWEEN 1 AND 80),
    legal_name TEXT,
    document TEXT,
    state_registration TEXT,
    contact_name TEXT,
    email TEXT,
    phone TEXT,
    website TEXT,
    country TEXT NOT NULL DEFAULT 'BR' CHECK (country ~ '^[A-Z]{2}$'),
    postal_code TEXT,
    street TEXT,
    street_number TEXT,
    complement TEXT,
    district TEXT,
    city TEXT,
    state TEXT,
    notes TEXT,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX suppliers_title_key ON public.suppliers (lower(title));
CREATE TRIGGER set_suppliers_updated_at BEFORE UPDATE ON public.suppliers
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

INSERT INTO public.suppliers (title) VALUES ('RukaEnvia');

-- Sem DELETE: quem saiu de uso é desativado e continua nos pedidos que o citam
ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.suppliers FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT (title, legal_name, document, state_registration, contact_name, email, phone, website, country, postal_code,
    street, street_number, complement, district, city, state, notes), UPDATE (title, legal_name, document, state_registration, contact_name, email, phone, website, country, postal_code,
    street, street_number, complement, district, city, state, notes, is_active) ON public.suppliers TO authenticated;
CREATE POLICY store_select ON public.suppliers FOR SELECT TO authenticated USING ((SELECT public.is_active_member()));
CREATE POLICY store_insert ON public.suppliers FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_active_member()));
CREATE POLICY store_update ON public.suppliers FOR UPDATE TO authenticated
    USING ((SELECT public.is_active_member())) WITH CHECK ((SELECT public.is_active_member()));

ALTER TABLE public.purchases ADD COLUMN supplier_id UUID REFERENCES public.suppliers(id) ON DELETE RESTRICT;
CREATE INDEX idx_purchases_supplier ON public.purchases(supplier_id);
-- Pedidos que já citavam a RukaEnvia, com ou sem espaço
UPDATE public.purchases p SET supplier_id = s.id FROM public.suppliers s
WHERE lower(replace(p.origin, ' ', '')) = lower(s.title);

-- ------------------------------------------------------------------ criar / editar pedido
CREATE OR REPLACE FUNCTION public.save_purchase(p_payload JSONB) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_user UUID := auth.uid();
    v_id UUID := (p_payload->>'id')::uuid;
    v_before public.purchases;
    v_number INT;
    v_line JSONB;
    v_payers JSONB;
    v_position INT := 0;
    v_item public.items;
    v_item_id UUID;
    v_line_id UUID;
    v_linked UUID[] := ARRAY[]::UUID[];
    v_status TEXT;
    v_supplier UUID := (p_payload->>'supplier_id')::uuid;
    v_origin TEXT := LEFT(NULLIF(trim(p_payload->>'origin'), ''), 120);
BEGIN
    IF v_user IS NULL OR NOT public.is_active_member() THEN
        RAISE EXCEPTION 'Acesso não autorizado.' USING ERRCODE = '42501';
    END IF;
    IF jsonb_typeof(p_payload->'items') IS DISTINCT FROM 'array' OR jsonb_array_length(p_payload->'items') NOT BETWEEN 1 AND 100 THEN
        RAISE EXCEPTION 'O pedido precisa ter entre 1 e 100 mercadorias.' USING ERRCODE = '22023';
    END IF;

    -- Com fornecedor cadastrado, origin guarda uma cópia do nome dele
    IF v_supplier IS NOT NULL THEN
        SELECT LEFT(COALESCE(title, legal_name, document), 120) INTO v_origin FROM public.suppliers WHERE id = v_supplier;
        IF NOT FOUND THEN RAISE EXCEPTION 'Fornecedor não encontrado.' USING ERRCODE = '22023'; END IF;
    END IF;

    IF v_id IS NULL THEN
        PERFORM pg_advisory_xact_lock(hashtext('purchases.number'));
        SELECT COALESCE(MAX(number), 0) + 1 INTO v_number FROM public.purchases;
        -- Pedido novo começa no primeiro status em andamento
        SELECT code INTO STRICT v_status FROM public.purchase_statuses WHERE stage = 'aberto' AND is_active ORDER BY position LIMIT 1 FOR SHARE;
        INSERT INTO public.purchases (user_id, number, status, ordered_on, expected_on, origin_country, supplier_id, origin, shipping_method, currency, exchange_rate, notes)
        VALUES (v_user, v_number, v_status, (p_payload->>'ordered_on')::date, (p_payload->>'expected_on')::date, trim(p_payload->>'origin_country'),
                v_supplier, v_origin, LEFT(NULLIF(trim(p_payload->>'shipping_method'), ''), 80),
                p_payload->>'currency', (p_payload->>'exchange_rate')::numeric, LEFT(NULLIF(trim(p_payload->>'notes'), ''), 1000))
        RETURNING id INTO v_id;
    ELSE
        SELECT * INTO v_before FROM public.purchases WHERE id = v_id FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Pedido não encontrado.' USING ERRCODE = 'P0002'; END IF;
        IF v_before.stocked_at IS NOT NULL OR EXISTS (SELECT 1 FROM public.purchase_statuses WHERE code = v_before.status AND stage = 'cancelado') THEN
            RAISE EXCEPTION 'Pedido encerrado não pode ser alterado.' USING ERRCODE = '55000', HINT = 'PURCHASE_LOCKED';
        END IF;
        v_number := v_before.number;
        UPDATE public.purchases SET
            ordered_on = (p_payload->>'ordered_on')::date, expected_on = (p_payload->>'expected_on')::date,
            origin_country = trim(p_payload->>'origin_country'), supplier_id = v_supplier, origin = v_origin,
            shipping_method = LEFT(NULLIF(trim(p_payload->>'shipping_method'), ''), 80), currency = p_payload->>'currency',
            exchange_rate = (p_payload->>'exchange_rate')::numeric, notes = LEFT(NULLIF(trim(p_payload->>'notes'), ''), 1000)
        WHERE id = v_id;
        -- As linhas são refeitas: solta as mercadorias e vincula de novo as que continuam no pedido
        WITH freed AS (
            UPDATE public.items SET purchase_item_id = NULL
            WHERE purchase_item_id IN (SELECT id FROM public.purchase_items WHERE purchase_id = v_id) RETURNING id
        ) SELECT COALESCE(array_agg(id), v_linked) INTO v_linked FROM freed;
        DELETE FROM public.purchase_items WHERE purchase_id = v_id;
    END IF;

    FOR v_line IN SELECT value FROM jsonb_array_elements(p_payload->'items') LOOP
        v_position := v_position + 1;
        v_item_id := (v_line->>'item_id')::uuid;
        IF v_item_id IS NOT NULL THEN
            SELECT * INTO v_item FROM public.items WHERE id = v_item_id FOR UPDATE;
            -- Vendida só continua se já era deste pedido; uma mercadoria nunca fica em dois pedidos (nem duas vezes no mesmo).
            -- A de pedido cancelado está livre: a linha de lá fica só com a cópia
            IF NOT FOUND OR EXISTS (SELECT 1 FROM public.purchase_items l JOIN public.purchases p ON p.id = l.purchase_id JOIN public.purchase_statuses s ON s.code = p.status
                                    WHERE l.id = v_item.purchase_item_id AND s.stage <> 'cancelado')
               OR NOT (v_item.status IN ('disponivel', 'reservado', 'em_preparacao') OR v_item_id = ANY (v_linked)) THEN
                RAISE EXCEPTION 'Mercadoria indisponível para o pedido.' USING ERRCODE = '55000', HINT = 'ITEM_UNAVAILABLE';
            END IF;
            -- A linha guarda uma cópia do que identifica a mercadoria
            v_line := v_line || jsonb_build_object('brand', v_item.brand, 'model', COALESCE(NULLIF(trim(v_item.model), ''), v_item.name), 'color', NULL,
                'item_type', (SELECT t.code FROM public.item_types t WHERE t.code = v_item.category));
        ELSIF v_line->>'item_type' IS NULL THEN
            RAISE EXCEPTION 'Informe o tipo de cada mercadoria.' USING ERRCODE = '22023';
        END IF;
        IF NULLIF(trim(v_line->>'model'), '') IS NULL THEN
            RAISE EXCEPTION 'Informe o modelo ou a descrição de cada mercadoria.' USING ERRCODE = '22023';
        END IF;
        v_payers := COALESCE(NULLIF(v_line->'payers', 'null'::jsonb), '[]'::jsonb);
        -- Ou ninguém foi informado, ou as porcentagens fecham em 100%
        IF jsonb_array_length(v_payers) > 0 AND (
            jsonb_array_length(v_payers) > 10
            OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_payers) p
                       WHERE NULLIF(trim(p->>'name'), '') IS NULL OR length(p->>'name') > 80 OR COALESCE((p->>'percent')::numeric, 0) <= 0)
            OR (SELECT SUM((p->>'percent')::numeric) FROM jsonb_array_elements(v_payers) p) <> 100
        ) THEN
            RAISE EXCEPTION 'As porcentagens de quem pagou precisam somar 100%%.' USING ERRCODE = '22023';
        END IF;
        INSERT INTO public.purchase_items (purchase_id, position, item_type, brand, model, color, quantity, declared_value, unit_value,
            service_percent, service_value, freight_value, import_tax, target_sale_price, payers)
        VALUES (v_id, v_position, v_line->>'item_type', LEFT(NULLIF(trim(v_line->>'brand'), ''), 60), LEFT(trim(v_line->>'model'), 80),
            LEFT(NULLIF(trim(v_line->>'color'), ''), 80), COALESCE((v_line->>'quantity')::int, 1),
            (v_line->>'declared_value')::numeric, (v_line->>'unit_value')::numeric,
            (v_line->>'service_percent')::numeric, COALESCE((v_line->>'service_value')::numeric, 0),
            COALESCE((v_line->>'freight_value')::numeric, 0), COALESCE((v_line->>'import_tax')::numeric, 0),
            (v_line->>'target_sale_price')::numeric, v_payers)
        RETURNING id INTO v_line_id;
        UPDATE public.items SET purchase_item_id = v_line_id WHERE id = v_item_id;
    END LOOP;

    INSERT INTO public.audit_log (user_id, entity_name, entity_id, action_type, source, payload_before, payload_after)
    VALUES (v_user, 'purchases', v_id, CASE WHEN v_before.id IS NULL THEN 'CREATE_PURCHASE' ELSE 'UPDATE_PURCHASE' END, 'MANUAL_WEB',
            CASE WHEN v_before.id IS NULL THEN NULL ELSE to_jsonb(v_before) END, p_payload);
    RETURN jsonb_build_object('purchase_id', v_id, 'number', v_number);
END;
$$;

NOTIFY pgrst, 'reload schema';
