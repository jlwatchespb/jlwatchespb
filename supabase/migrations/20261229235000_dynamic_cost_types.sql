-- Tipos de custo definidos pela loja em cada tipo de mercadoria, em vez da lista fixa.
--   * item_types.cost_types: nomes oferecidos ao adicionar um custo, na ordem da tela;
--   * item_costs.category guarda o próprio nome: tirar ou renomear um tipo de custo não mexe no que já foi lançado.

ALTER TABLE public.item_types ADD COLUMN cost_types JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.item_types ADD CONSTRAINT item_types_cost_types_check CHECK (
    jsonb_typeof(cost_types) = 'array' AND jsonb_array_length(cost_types) <= 60
    AND jsonb_array_length(jsonb_path_query_array(cost_types, '$[*] ? (@ like_regex "^[^ ](.{0,38}[^ ])?$")')) = jsonb_array_length(cost_types)
);
GRANT INSERT (cost_types), UPDATE (cost_types) ON public.item_types TO authenticated;

-- Os tipos que já existem continuam com as opções que a tela oferecia
UPDATE public.item_types SET cost_types = '["Conserto", "Frete", "Peça", "Documentação", "Serviço", "Importação", "Estética", "Outro"]';

ALTER TABLE public.item_costs DROP CONSTRAINT item_costs_category_check;
-- Só o nome muda, então o lucro dos negócios não precisa ser recalculado
ALTER TABLE public.item_costs DISABLE TRIGGER refresh_profit_item_cost;
UPDATE public.item_costs c SET category = n.name
FROM (VALUES ('reparo', 'Conserto'), ('transporte', 'Frete'), ('pecas', 'Peça'), ('documentacao', 'Documentação'),
             ('servico', 'Serviço'), ('importacao', 'Importação'), ('estetica', 'Estética'), ('outros', 'Outro')) AS n(code, name)
WHERE c.category = n.code;
ALTER TABLE public.item_costs ENABLE TRIGGER refresh_profit_item_cost;
ALTER TABLE public.item_costs ADD CONSTRAINT item_costs_category_check
    CHECK (category = trim(category) AND char_length(category) BETWEEN 1 AND 40);

-- ------------------------------------------------------------------ entrada no estoque: custos do pedido pelo nome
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
