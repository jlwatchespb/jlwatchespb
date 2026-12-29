-- Pedido de compra com mercadorias já cadastradas.
--   * items.purchase_item_id passa a ser preenchido ao salvar o pedido: é a mercadoria daquela linha (antes, só na entrada);
--   * na entrada, a própria mercadoria recebe o custo do pedido, em vez de nascer outra;
--   * linha sem mercadoria vinculada (pedidos antigos) continua como era: a mercadoria nasce na entrada.

-- Mercadoria sem tipo também pode ser comprada; nas linhas sem vínculo o tipo continua obrigatório (save_purchase)
ALTER TABLE public.purchase_items ALTER COLUMN item_type DROP NOT NULL;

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
            -- Vendida só continua se já era deste pedido; uma mercadoria nunca fica em dois pedidos (nem duas vezes no mesmo)
            IF NOT FOUND OR v_item.purchase_item_id IS NOT NULL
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

-- ------------------------------------------------------------------ entrada no estoque
CREATE OR REPLACE FUNCTION public.stock_purchase(p_purchase_id UUID) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_user UUID := auth.uid();
    v_purchase public.purchases;
    v_line public.purchase_items;
    v_item UUID;
    v_product public.items;
    v_goods NUMERIC;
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
        v_goods := round(v_line.unit_value * v_purchase.exchange_rate, 2);
        SELECT * INTO v_product FROM public.items WHERE purchase_item_id = v_line.id ORDER BY id LIMIT 1 FOR UPDATE;
        FOR i IN 1..v_line.quantity LOOP
            IF v_product.id IS NOT NULL AND i = 1 THEN
                -- A própria mercadoria vinculada recebe o custo do pedido. Se já foi vendida, o lucro é refeito pelos gatilhos
                UPDATE public.items SET acquisition_cost = v_goods, cost_pending = false, acquired_at = v_purchase.received_on,
                    target_sale_price = COALESCE(v_line.target_sale_price, target_sale_price),
                    status = CASE WHEN status = 'em_preparacao' THEN 'disponivel' ELSE status END
                WHERE id = v_product.id;
                v_item := v_product.id;
                INSERT INTO public.audit_log (user_id, entity_name, entity_id, action_type, source, payload_before, payload_after)
                VALUES (v_user, 'items', v_item, 'STOCK_PURCHASE', 'MANUAL_WEB',
                        jsonb_build_object('acquisition_cost', v_product.acquisition_cost, 'target_sale_price', v_product.target_sale_price, 'status', v_product.status),
                        jsonb_build_object('acquisition_cost', v_goods, 'purchase_id', p_purchase_id));
            ELSIF v_product.id IS NOT NULL THEN
                -- Outras unidades iguais: mesmos dados, sem a identificação e as imagens, que são de cada peça
                INSERT INTO public.items (user_id, name, category, brand, model, attributes, description, acquisition_cost, target_sale_price, status, acquired_at, purchase_item_id)
                VALUES (v_user, v_product.name, v_product.category, v_product.brand, v_product.model, v_product.attributes, v_product.description,
                        v_goods, COALESCE(v_line.target_sale_price, v_product.target_sale_price), 'disponivel', v_purchase.received_on, v_line.id)
                RETURNING id INTO v_item;
            ELSE
                INSERT INTO public.items (user_id, name, category, brand, model, identifier, acquisition_cost, target_sale_price, status, acquired_at, purchase_item_id)
                VALUES (v_user, concat_ws(' ', v_line.brand, v_line.model), v_line.item_type, v_line.brand, v_line.model, v_line.color,
                        v_goods, v_line.target_sale_price, 'disponivel', v_purchase.received_on, v_line.id)
                RETURNING id INTO v_item;
            END IF;
            INSERT INTO public.item_costs (user_id, item_id, category, description, amount, cost_date)
            SELECT v_user, v_item, c.category, c.description, c.amount, v_purchase.received_on
            FROM (VALUES
                ('Serviço', 'Taxa de serviço', round(v_line.service_value * v_purchase.exchange_rate, 2)),
                ('Frete', 'Frete', round(v_line.freight_value * v_purchase.exchange_rate, 2)),
                (CASE WHEN v_purchase.currency = 'BRL' THEN 'Outro' ELSE 'Importação' END,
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
