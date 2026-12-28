-- Compras (importação de relógios): um pedido com vários relógios, status único e entrada no estoque.
--   * valores do relógio, taxa de serviço, frete e declarado em iene, POR UNIDADE; imposto e venda em reais;
--   * custo em reais = cada parcela em iene × cotação do pedido, arredondada em centavos, + imposto;
--   * só pedido concluído dá entrada no estoque, uma única vez; depois disso o pedido fica travado.
-- As tabelas são somente leitura para o app: toda escrita passa pelas funções abaixo, que conferem o usuário ativo.

CREATE TABLE public.purchases (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    number INT NOT NULL UNIQUE CHECK (number > 0),
    status TEXT NOT NULL DEFAULT 'pedido' CHECK (status IN ('pedido', 'enviado', 'alfandega', 'concluida', 'cancelada')),
    ordered_on DATE NOT NULL,
    expected_on DATE CHECK (expected_on >= ordered_on),
    received_on DATE,
    origin TEXT,
    shipping_method TEXT,
    exchange_rate NUMERIC(12, 6) NOT NULL CHECK (exchange_rate > 0),
    notes TEXT,
    stocked_at TIMESTAMPTZ,
    stocked_by UUID REFERENCES public.profiles(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (stocked_at IS NULL OR status = 'concluida')
);
CREATE INDEX idx_purchases_user ON public.purchases(user_id);
CREATE INDEX idx_purchases_stocked_by ON public.purchases(stocked_by);
CREATE TRIGGER set_purchases_updated_at BEFORE UPDATE ON public.purchases
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TABLE public.purchase_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    purchase_id UUID NOT NULL REFERENCES public.purchases(id) ON DELETE CASCADE,
    position INT NOT NULL,
    brand TEXT NOT NULL,
    model TEXT NOT NULL,
    color TEXT,
    quantity INT NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 100),
    declared_yen NUMERIC(12, 2) CHECK (declared_yen >= 0),
    watch_yen NUMERIC(12, 2) NOT NULL CHECK (watch_yen > 0),
    service_percent NUMERIC(6, 2) CHECK (service_percent BETWEEN 0 AND 100),
    service_yen NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (service_yen >= 0),
    freight_yen NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (freight_yen >= 0),
    import_tax NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (import_tax >= 0),
    target_sale_price NUMERIC(12, 2) CHECK (target_sale_price >= 0),
    payers JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(payers) = 'array'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (purchase_id, position)
);

ALTER TABLE public.items ADD COLUMN purchase_item_id UUID REFERENCES public.purchase_items(id) ON DELETE RESTRICT;
CREATE INDEX idx_items_purchase_item ON public.items(purchase_item_id);

ALTER TABLE public.item_costs DROP CONSTRAINT item_costs_category_check;
ALTER TABLE public.item_costs ADD CONSTRAINT item_costs_category_check
    CHECK (category IN ('pecas', 'reparo', 'estetica', 'transporte', 'documentacao', 'servico', 'importacao', 'outros'));

ALTER TABLE public.purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.purchases, public.purchase_items FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.purchases, public.purchase_items TO authenticated;
CREATE POLICY store_select ON public.purchases FOR SELECT TO authenticated USING ((SELECT public.is_active_member()));
CREATE POLICY store_select ON public.purchase_items FOR SELECT TO authenticated USING ((SELECT public.is_active_member()));

-- ------------------------------------------------------------------ criar / editar pedido
CREATE FUNCTION public.save_purchase(p_payload JSONB) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_user UUID := auth.uid();
    v_id UUID := (p_payload->>'id')::uuid;
    v_before public.purchases;
    v_number INT;
    v_line JSONB;
    v_payers JSONB;
    v_position INT := 0;
BEGIN
    IF v_user IS NULL OR NOT public.is_active_member() THEN
        RAISE EXCEPTION 'Acesso não autorizado.' USING ERRCODE = '42501';
    END IF;
    IF jsonb_typeof(p_payload->'items') IS DISTINCT FROM 'array' OR jsonb_array_length(p_payload->'items') NOT BETWEEN 1 AND 100 THEN
        RAISE EXCEPTION 'O pedido precisa ter entre 1 e 100 relógios.' USING ERRCODE = '22023';
    END IF;

    IF v_id IS NULL THEN
        PERFORM pg_advisory_xact_lock(hashtext('purchases.number'));
        SELECT COALESCE(MAX(number), 0) + 1 INTO v_number FROM public.purchases;
        INSERT INTO public.purchases (user_id, number, ordered_on, expected_on, origin, shipping_method, exchange_rate, notes)
        VALUES (v_user, v_number, (p_payload->>'ordered_on')::date, (p_payload->>'expected_on')::date,
                LEFT(NULLIF(trim(p_payload->>'origin'), ''), 120), LEFT(NULLIF(trim(p_payload->>'shipping_method'), ''), 80),
                (p_payload->>'exchange_rate')::numeric, LEFT(NULLIF(trim(p_payload->>'notes'), ''), 1000))
        RETURNING id INTO v_id;
    ELSE
        SELECT * INTO v_before FROM public.purchases WHERE id = v_id FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Pedido não encontrado.' USING ERRCODE = 'P0002'; END IF;
        IF v_before.stocked_at IS NOT NULL OR v_before.status = 'cancelada' THEN
            RAISE EXCEPTION 'Pedido encerrado não pode ser alterado.' USING ERRCODE = '55000', HINT = 'PURCHASE_LOCKED';
        END IF;
        v_number := v_before.number;
        UPDATE public.purchases SET
            ordered_on = (p_payload->>'ordered_on')::date, expected_on = (p_payload->>'expected_on')::date,
            origin = LEFT(NULLIF(trim(p_payload->>'origin'), ''), 120), shipping_method = LEFT(NULLIF(trim(p_payload->>'shipping_method'), ''), 80),
            exchange_rate = (p_payload->>'exchange_rate')::numeric, notes = LEFT(NULLIF(trim(p_payload->>'notes'), ''), 1000)
        WHERE id = v_id;
        DELETE FROM public.purchase_items WHERE purchase_id = v_id;
    END IF;

    FOR v_line IN SELECT value FROM jsonb_array_elements(p_payload->'items') LOOP
        v_position := v_position + 1;
        IF NULLIF(trim(v_line->>'brand'), '') IS NULL OR NULLIF(trim(v_line->>'model'), '') IS NULL THEN
            RAISE EXCEPTION 'Informe marca e modelo de cada relógio.' USING ERRCODE = '22023';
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
        INSERT INTO public.purchase_items (purchase_id, position, brand, model, color, quantity, declared_yen, watch_yen,
            service_percent, service_yen, freight_yen, import_tax, target_sale_price, payers)
        VALUES (v_id, v_position, LEFT(trim(v_line->>'brand'), 60), LEFT(trim(v_line->>'model'), 80), LEFT(NULLIF(trim(v_line->>'color'), ''), 80),
            COALESCE((v_line->>'quantity')::int, 1), (v_line->>'declared_yen')::numeric, (v_line->>'watch_yen')::numeric,
            (v_line->>'service_percent')::numeric, COALESCE((v_line->>'service_yen')::numeric, 0),
            COALESCE((v_line->>'freight_yen')::numeric, 0), COALESCE((v_line->>'import_tax')::numeric, 0),
            (v_line->>'target_sale_price')::numeric, v_payers);
    END LOOP;

    INSERT INTO public.audit_log (user_id, entity_name, entity_id, action_type, source, payload_before, payload_after)
    VALUES (v_user, 'purchases', v_id, CASE WHEN v_before.id IS NULL THEN 'CREATE_PURCHASE' ELSE 'UPDATE_PURCHASE' END, 'MANUAL_WEB',
            CASE WHEN v_before.id IS NULL THEN NULL ELSE to_jsonb(v_before) END, p_payload);
    RETURN jsonb_build_object('purchase_id', v_id, 'number', v_number);
END;
$$;

-- ------------------------------------------------------------------ status
CREATE FUNCTION public.set_purchase_status(p_purchase_id UUID, p_status TEXT) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_user UUID := auth.uid();
    v_before public.purchases;
BEGIN
    IF v_user IS NULL OR NOT public.is_active_member() THEN
        RAISE EXCEPTION 'Acesso não autorizado.' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_before FROM public.purchases WHERE id = p_purchase_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Pedido não encontrado.' USING ERRCODE = 'P0002'; END IF;
    IF v_before.stocked_at IS NOT NULL THEN
        RAISE EXCEPTION 'Pedido já deu entrada no estoque.' USING ERRCODE = '55000', HINT = 'PURCHASE_LOCKED';
    END IF;
    IF v_before.status = p_status THEN RETURN; END IF;
    UPDATE public.purchases SET status = p_status,
        received_on = CASE WHEN p_status = 'concluida' THEN (now() AT TIME ZONE 'America/Sao_Paulo')::date END
    WHERE id = p_purchase_id;
    INSERT INTO public.audit_log (user_id, entity_name, entity_id, action_type, source, payload_before, payload_after)
    VALUES (v_user, 'purchases', p_purchase_id, 'UPDATE_PURCHASE_STATUS', 'MANUAL_WEB',
            jsonb_build_object('status', v_before.status), jsonb_build_object('status', p_status));
END;
$$;

-- ------------------------------------------------------------------ entrada no estoque
CREATE FUNCTION public.stock_purchase(p_purchase_id UUID) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_user UUID := auth.uid();
    v_purchase public.purchases;
    v_line public.purchase_items;
    v_item UUID;
    v_ids UUID[] := ARRAY[]::UUID[];
BEGIN
    IF v_user IS NULL OR NOT public.is_active_member() THEN
        RAISE EXCEPTION 'Acesso não autorizado.' USING ERRCODE = '42501';
    END IF;
    -- A trava impede que dois toques (ou dois usuários) dupliquem o estoque
    SELECT * INTO v_purchase FROM public.purchases WHERE id = p_purchase_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Pedido não encontrado.' USING ERRCODE = 'P0002'; END IF;
    IF v_purchase.stocked_at IS NOT NULL THEN
        RAISE EXCEPTION 'Pedido já deu entrada no estoque.' USING ERRCODE = '55000', HINT = 'PURCHASE_LOCKED';
    END IF;
    IF v_purchase.status <> 'concluida' THEN
        RAISE EXCEPTION 'Só pedido concluído dá entrada no estoque.' USING ERRCODE = '55000', HINT = 'PURCHASE_NOT_FINISHED';
    END IF;

    FOR v_line IN SELECT * FROM public.purchase_items WHERE purchase_id = p_purchase_id ORDER BY position LOOP
        FOR i IN 1..v_line.quantity LOOP
            INSERT INTO public.items (user_id, name, category, brand, model, identifier, acquisition_cost, target_sale_price, status, acquired_at, purchase_item_id)
            VALUES (v_user, v_line.brand || ' ' || v_line.model, 'relogio', v_line.brand, v_line.model, v_line.color,
                    round(v_line.watch_yen * v_purchase.exchange_rate, 2), v_line.target_sale_price, 'disponivel', v_purchase.received_on, v_line.id)
            RETURNING id INTO v_item;
            INSERT INTO public.item_costs (user_id, item_id, category, description, amount, cost_date)
            SELECT v_user, v_item, c.category, c.description, c.amount, v_purchase.received_on
            FROM (VALUES
                ('servico', 'Taxa de serviço', round(v_line.service_yen * v_purchase.exchange_rate, 2)),
                ('transporte', 'Frete', round(v_line.freight_yen * v_purchase.exchange_rate, 2)),
                ('importacao', 'Taxa de importação', v_line.import_tax)
            ) AS c(category, description, amount)
            WHERE c.amount > 0;
            v_ids := v_ids || v_item;
        END LOOP;
    END LOOP;

    UPDATE public.purchases SET stocked_at = now(), stocked_by = v_user WHERE id = p_purchase_id;
    INSERT INTO public.audit_log (user_id, entity_name, entity_id, action_type, source, payload_after)
    VALUES (v_user, 'purchases', p_purchase_id, 'STOCK_PURCHASE', 'MANUAL_WEB', jsonb_build_object('item_ids', to_jsonb(v_ids)));
    RETURN jsonb_build_object('item_ids', to_jsonb(v_ids));
END;
$$;

REVOKE ALL ON FUNCTION public.save_purchase(JSONB), public.set_purchase_status(UUID, TEXT), public.stock_purchase(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_purchase(JSONB), public.set_purchase_status(UUID, TEXT), public.stock_purchase(UUID) TO authenticated;
