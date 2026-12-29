-- Status do pedido de compra cadastráveis em Configurações, com cor própria.
--   * purchases.status passa a guardar o código de purchase_statuses; os cinco status fixos viram as primeiras linhas;
--   * o nome é livre, então o efeito no pedido vem de `stage`: aberto (em andamento), recebido (libera a entrada no estoque) ou cancelado (trava);
--   * mercadoria de pedido cancelado volta a poder entrar em outro pedido.

CREATE TABLE public.purchase_statuses (
    code TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    name TEXT NOT NULL CHECK (name = trim(name) AND char_length(name) BETWEEN 1 AND 40),
    color TEXT NOT NULL CHECK (color ~ '^#[0-9a-f]{6}$'),
    stage TEXT NOT NULL DEFAULT 'aberto' CHECK (stage IN ('aberto', 'recebido', 'cancelado')),
    position INT GENERATED ALWAYS AS IDENTITY,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX purchase_statuses_name_key ON public.purchase_statuses (lower(name));
CREATE TRIGGER set_purchase_statuses_updated_at BEFORE UPDATE ON public.purchase_statuses
    FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

INSERT INTO public.purchase_statuses (code, name, color, stage) VALUES
    ('pedido', 'Pedido feito', '#94a3b8', 'aberto'),
    ('enviado', 'Enviado', '#f59e0b', 'aberto'),
    ('alfandega', 'Na alfândega', '#f59e0b', 'aberto'),
    ('concluida', 'Concluído', '#10b981', 'recebido'),
    ('cancelada', 'Cancelado', '#f43f5e', 'cancelado');

-- Sempre resta um status ativo de cada efeito, e o efeito não muda debaixo de um pedido que já usa o status
CREATE FUNCTION public.guard_purchase_status() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('purchase_statuses'));
    IF NEW.stage <> OLD.stage AND EXISTS (SELECT 1 FROM public.purchases WHERE status = OLD.code) THEN
        RAISE EXCEPTION 'Status em uso.' USING ERRCODE = '55000', HINT = 'STATUS_IN_USE';
    END IF;
    IF OLD.is_active AND (NOT NEW.is_active OR NEW.stage <> OLD.stage)
       AND NOT EXISTS (SELECT 1 FROM public.purchase_statuses WHERE stage = OLD.stage AND is_active AND code <> OLD.code) THEN
        RAISE EXCEPTION 'Último status ativo deste efeito.' USING ERRCODE = '55000', HINT = 'STATUS_LAST';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_purchase_status() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER guard_purchase_status BEFORE UPDATE ON public.purchase_statuses
    FOR EACH ROW EXECUTE FUNCTION public.guard_purchase_status();

-- Sem DELETE: status que saiu de uso é desativado e continua valendo para os pedidos que o têm
ALTER TABLE public.purchase_statuses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.purchase_statuses FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT (name, color, stage), UPDATE (name, color, stage, is_active) ON public.purchase_statuses TO authenticated;
CREATE POLICY store_select ON public.purchase_statuses FOR SELECT TO authenticated USING ((SELECT public.is_active_member()));
CREATE POLICY store_insert ON public.purchase_statuses FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_active_member()));
CREATE POLICY store_update ON public.purchase_statuses FOR UPDATE TO authenticated
    USING ((SELECT public.is_active_member())) WITH CHECK ((SELECT public.is_active_member()));

-- As conferências que citavam os status fixos saem; quem garante a entrada só de pedido recebido é stock_purchase (o app não escreve direto)
DO $$
DECLARE
    v_name TEXT;
BEGIN
    FOR v_name IN SELECT conname FROM pg_constraint
                  WHERE conrelid = 'public.purchases'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%concluida%' LOOP
        EXECUTE format('ALTER TABLE public.purchases DROP CONSTRAINT %I', v_name);
    END LOOP;
END;
$$;
ALTER TABLE public.purchases
    ALTER COLUMN status DROP DEFAULT,
    ADD CONSTRAINT purchases_status_fkey FOREIGN KEY (status) REFERENCES public.purchase_statuses(code) ON DELETE RESTRICT;
CREATE INDEX idx_purchases_status ON public.purchases(status);

-- ------------------------------------------------------------------ mudar o status
CREATE OR REPLACE FUNCTION public.set_purchase_status(p_purchase_id UUID, p_status TEXT) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_user UUID := auth.uid();
    v_before public.purchases;
    v_status public.purchase_statuses;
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
    SELECT * INTO v_status FROM public.purchase_statuses WHERE code = p_status AND is_active FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Status indisponível.' USING ERRCODE = '22023', HINT = 'STATUS_UNAVAILABLE'; END IF;
    -- Trocar entre dois status de recebido mantém a data em que chegou
    UPDATE public.purchases SET status = p_status,
        received_on = CASE WHEN v_status.stage = 'recebido' THEN COALESCE(received_on, (now() AT TIME ZONE 'America/Sao_Paulo')::date) END
    WHERE id = p_purchase_id;
    INSERT INTO public.audit_log (user_id, entity_name, entity_id, action_type, source, payload_before, payload_after)
    VALUES (v_user, 'purchases', p_purchase_id, 'UPDATE_PURCHASE_STATUS', 'MANUAL_WEB',
            jsonb_build_object('status', v_before.status), jsonb_build_object('status', p_status));
END;
$$;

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
        -- Pedido novo começa no primeiro status em andamento
        SELECT code INTO STRICT v_status FROM public.purchase_statuses WHERE stage = 'aberto' AND is_active ORDER BY position LIMIT 1 FOR SHARE;
        INSERT INTO public.purchases (user_id, number, status, ordered_on, expected_on, origin_country, origin, shipping_method, currency, exchange_rate, notes)
        VALUES (v_user, v_number, v_status, (p_payload->>'ordered_on')::date, (p_payload->>'expected_on')::date, trim(p_payload->>'origin_country'),
                LEFT(NULLIF(trim(p_payload->>'origin'), ''), 120), LEFT(NULLIF(trim(p_payload->>'shipping_method'), ''), 80),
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
    IF NOT EXISTS (SELECT 1 FROM public.purchase_statuses WHERE code = v_purchase.status AND stage = 'recebido') THEN
        RAISE EXCEPTION 'Só pedido recebido dá entrada no estoque.' USING ERRCODE = '55000', HINT = 'PURCHASE_NOT_FINISHED';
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

NOTIFY pgrst, 'reload schema';
