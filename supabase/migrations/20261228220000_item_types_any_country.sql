-- Tipos de mercadoria cadastráveis e compras de qualquer país, moeda e produto.
--   * item_types substitui a lista fixa de categorias; items.category guarda o código do tipo;
--   * o pedido passa a ter país e moeda; os valores dos itens ficam na moeda do pedido, por unidade;
--   * exchange_rate = quanto vale 1 unidade da moeda em reais (compra em real usa 1).

-- ------------------------------------------------------------------ tipos de mercadoria
CREATE TABLE public.item_types (
    code TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    name TEXT NOT NULL CHECK (name = trim(name) AND char_length(name) BETWEEN 1 AND 40),
    -- Campos de identificação que o cadastro da mercadoria mostra para este tipo
    fields TEXT[] NOT NULL DEFAULT '{}' CHECK (fields <@ ARRAY['serie', 'imei', 'placa']),
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX item_types_name_key ON public.item_types (lower(name));
CREATE TRIGGER set_item_types_updated_at BEFORE UPDATE ON public.item_types
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

INSERT INTO public.item_types (code, name, fields) VALUES
    ('relogio', 'Relógio', '{serie}'),
    ('celular', 'Celular', '{serie,imei}'),
    ('eletronico', 'Eletrônico', '{serie}'),
    ('peca', 'Peça', '{serie}'),
    ('maquina', 'Máquina / ferramenta', '{serie}'),
    ('moto', 'Moto', '{placa}'),
    ('carro', 'Carro', '{placa}'),
    ('outro', 'Outro', '{serie,imei,placa}');

-- Sem DELETE: tipo que saiu de uso é desativado e continua valendo para o que já foi cadastrado
ALTER TABLE public.item_types ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.item_types FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT (name, fields), UPDATE (name, fields, is_active) ON public.item_types TO authenticated;
CREATE POLICY store_select ON public.item_types FOR SELECT TO authenticated USING ((SELECT public.is_active_member()));
CREATE POLICY store_insert ON public.item_types FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_active_member()));
CREATE POLICY store_update ON public.item_types FOR UPDATE TO authenticated
    USING ((SELECT public.is_active_member())) WITH CHECK ((SELECT public.is_active_member()));

-- ------------------------------------------------------------------ compras: país, moeda e tipo
-- Os DEFAULTs só preenchem pedidos que já existam (eram todos relógios do Japão)
ALTER TABLE public.purchases
    ADD COLUMN origin_country TEXT NOT NULL DEFAULT 'Japão' CHECK (char_length(trim(origin_country)) BETWEEN 1 AND 60),
    ADD COLUMN currency TEXT NOT NULL DEFAULT 'JPY' CHECK (currency ~ '^[A-Z]{3}$'),
    ALTER COLUMN exchange_rate TYPE NUMERIC(14, 8),
    ADD CONSTRAINT purchases_real_rate_check CHECK (currency <> 'BRL' OR exchange_rate = 1);
ALTER TABLE public.purchases ALTER COLUMN origin_country DROP DEFAULT, ALTER COLUMN currency DROP DEFAULT;

ALTER TABLE public.purchase_items RENAME COLUMN declared_yen TO declared_value;
ALTER TABLE public.purchase_items RENAME COLUMN watch_yen TO unit_value;
ALTER TABLE public.purchase_items RENAME COLUMN service_yen TO service_value;
ALTER TABLE public.purchase_items RENAME COLUMN freight_yen TO freight_value;
ALTER TABLE public.purchase_items
    ALTER COLUMN brand DROP NOT NULL,
    ADD COLUMN item_type TEXT NOT NULL DEFAULT 'relogio' REFERENCES public.item_types(code) ON DELETE RESTRICT;
ALTER TABLE public.purchase_items ALTER COLUMN item_type DROP DEFAULT;
CREATE INDEX idx_purchase_items_type ON public.purchase_items(item_type);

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
BEGIN
    IF v_user IS NULL OR NOT public.is_active_member() THEN
        RAISE EXCEPTION 'Acesso não autorizado.' USING ERRCODE = '42501';
    END IF;
    IF jsonb_typeof(p_payload->'items') IS DISTINCT FROM 'array' OR jsonb_array_length(p_payload->'items') NOT BETWEEN 1 AND 100 THEN
        RAISE EXCEPTION 'O pedido precisa ter entre 1 e 100 mercadorias.' USING ERRCODE = '22023';
    END IF;

    IF v_id IS NULL THEN
        PERFORM pg_advisory_xact_lock(hashtext('purchases.number'));
        SELECT COALESCE(MAX(number), 0) + 1 INTO v_number FROM public.purchases;
        INSERT INTO public.purchases (user_id, number, ordered_on, expected_on, origin_country, origin, shipping_method, currency, exchange_rate, notes)
        VALUES (v_user, v_number, (p_payload->>'ordered_on')::date, (p_payload->>'expected_on')::date, trim(p_payload->>'origin_country'),
                LEFT(NULLIF(trim(p_payload->>'origin'), ''), 120), LEFT(NULLIF(trim(p_payload->>'shipping_method'), ''), 80),
                p_payload->>'currency', (p_payload->>'exchange_rate')::numeric, LEFT(NULLIF(trim(p_payload->>'notes'), ''), 1000))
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
            origin_country = trim(p_payload->>'origin_country'), origin = LEFT(NULLIF(trim(p_payload->>'origin'), ''), 120),
            shipping_method = LEFT(NULLIF(trim(p_payload->>'shipping_method'), ''), 80), currency = p_payload->>'currency',
            exchange_rate = (p_payload->>'exchange_rate')::numeric, notes = LEFT(NULLIF(trim(p_payload->>'notes'), ''), 1000)
        WHERE id = v_id;
        DELETE FROM public.purchase_items WHERE purchase_id = v_id;
    END IF;

    FOR v_line IN SELECT value FROM jsonb_array_elements(p_payload->'items') LOOP
        v_position := v_position + 1;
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
            (v_line->>'target_sale_price')::numeric, v_payers);
    END LOOP;

    INSERT INTO public.audit_log (user_id, entity_name, entity_id, action_type, source, payload_before, payload_after)
    VALUES (v_user, 'purchases', v_id, CASE WHEN v_before.id IS NULL THEN 'CREATE_PURCHASE' ELSE 'UPDATE_PURCHASE' END, 'MANUAL_WEB',
            CASE WHEN v_before.id IS NULL THEN NULL ELSE to_jsonb(v_before) END, p_payload);
    RETURN jsonb_build_object('purchase_id', v_id, 'number', v_number);
END;
$$;

-- ------------------------------------------------------------------ entrada no estoque
CREATE OR REPLACE FUNCTION public.stock_purchase(p_purchase_id UUID) RETURNS JSONB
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
            VALUES (v_user, concat_ws(' ', v_line.brand, v_line.model), v_line.item_type, v_line.brand, v_line.model, v_line.color,
                    round(v_line.unit_value * v_purchase.exchange_rate, 2), v_line.target_sale_price, 'disponivel', v_purchase.received_on, v_line.id)
            RETURNING id INTO v_item;
            INSERT INTO public.item_costs (user_id, item_id, category, description, amount, cost_date)
            SELECT v_user, v_item, c.category, c.description, c.amount, v_purchase.received_on
            FROM (VALUES
                ('servico', 'Taxa de serviço', round(v_line.service_value * v_purchase.exchange_rate, 2)),
                ('transporte', 'Frete', round(v_line.freight_value * v_purchase.exchange_rate, 2)),
                (CASE WHEN v_purchase.currency = 'BRL' THEN 'outros' ELSE 'importacao' END,
                 CASE WHEN v_purchase.currency = 'BRL' THEN 'Impostos' ELSE 'Taxa de importação' END, v_line.import_tax)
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
