-- Corrige os dados da ficha sem regravar itens, pagamentos ou parcelas.
CREATE FUNCTION private.edit_deal_details(p_id uuid, p_version timestamptz, p_date date, p_notes text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    actor uuid := auth.uid();
    previous public.deals;
    notes_value text := nullif(btrim(p_notes), '');
BEGIN
    IF actor IS NULL OR NOT public.is_active_member() THEN
        RAISE EXCEPTION 'Acesso negado.' USING ERRCODE = '42501';
    END IF;
    IF p_date IS NULL OR NOT isfinite(p_date) OR char_length(notes_value) > 2000 THEN
        RAISE EXCEPTION 'Dados inválidos.' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO previous FROM public.deals WHERE id = p_id AND removed_at IS NULL FOR UPDATE;
    IF NOT FOUND OR previous.updated_at IS DISTINCT FROM p_version THEN
        RAISE EXCEPTION 'Registro alterado ou excluído.' USING HINT = 'STALE_DEAL';
    END IF;
    IF p_date IS DISTINCT FROM previous.deal_date AND p_date > (now() AT TIME ZONE 'America/Sao_Paulo')::date THEN
        RAISE EXCEPTION 'Data futura.' USING HINT = 'FUTURE_DATE';
    END IF;

    UPDATE public.deals SET deal_date = p_date, notes = notes_value WHERE id = p_id;
    INSERT INTO public.audit_log (user_id, entity_name, entity_id, action_type, source, payload_before, payload_after)
    VALUES (actor, 'deals', p_id, 'EDIT_DEAL_DETAILS', 'MANUAL_WEB',
        jsonb_build_object('deal_date', previous.deal_date, 'notes', previous.notes),
        jsonb_build_object('deal_date', p_date, 'notes', notes_value));
END;
$$;
REVOKE ALL ON FUNCTION private.edit_deal_details(uuid, timestamptz, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.edit_deal_details(uuid, timestamptz, date, text) TO authenticated;

CREATE FUNCTION public.edit_deal_details(p_id uuid, p_version timestamptz, p_date date, p_notes text)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
    SELECT private.edit_deal_details(p_id, p_version, p_date, p_notes);
$$;
REVOKE ALL ON FUNCTION public.edit_deal_details(uuid, timestamptz, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.edit_deal_details(uuid, timestamptz, date, text) TO authenticated;
