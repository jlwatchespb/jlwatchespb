-- Tipos de mercadoria com campos próprios, definidos em Configurações.
--   * item_types.fields deixa de ser uma lista de campos fixos (série, IMEI, placa) e passa a guardar a definição de cada campo:
--     {key, label, kind, decimals?, digits?, unit?, options?};
--   * items.attributes guarda os valores por key; "marca" e "modelo" ficam nas colunas brand/model, que compras e buscas usam;
--   * só o tipo Relógio permanece; os outros são criados pela loja.

ALTER TABLE public.items
    ADD COLUMN attributes JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(attributes) = 'object');

-- Série, IMEI, placa e ano deixam de ter campo próprio: o que já foi digitado passa a aparecer em Identificação
UPDATE public.items SET identifier = concat_ws(' · ', NULLIF(trim(identifier), ''), 'Série ' || NULLIF(trim(serial_number), ''),
        'IMEI ' || NULLIF(trim(imei), ''), 'Placa ' || NULLIF(trim(plate), ''), 'Ano ' || model_year)
WHERE num_nonnulls(NULLIF(trim(serial_number), ''), NULLIF(trim(imei), ''), NULLIF(trim(plate), ''), model_year) > 0;

-- ------------------------------------------------------------------ só Relógio
-- Mercadoria de tipo removido continua no estoque, sem tipo. Tipo citado em compra não pode sumir: fica desativado.
UPDATE public.items i SET category = NULL FROM public.item_types t
WHERE i.category = t.code AND t.code <> 'relogio' AND NOT EXISTS (SELECT 1 FROM public.purchase_items p WHERE p.item_type = t.code);
DELETE FROM public.item_types t
WHERE t.code <> 'relogio' AND NOT EXISTS (SELECT 1 FROM public.purchase_items p WHERE p.item_type = t.code);
UPDATE public.item_types SET is_active = false WHERE code <> 'relogio';

-- ------------------------------------------------------------------ definição dos campos
ALTER TABLE public.item_types DROP CONSTRAINT item_types_fields_check;
ALTER TABLE public.item_types ALTER COLUMN fields DROP DEFAULT;
ALTER TABLE public.item_types ALTER COLUMN fields TYPE JSONB USING '[]'::jsonb;
ALTER TABLE public.item_types ALTER COLUMN fields SET DEFAULT '[]'::jsonb;
ALTER TABLE public.item_types ADD CONSTRAINT item_types_fields_check CHECK (
    jsonb_typeof(fields) = 'array' AND jsonb_array_length(fields) <= 40
    -- Todos os campos precisam estar bem formados
    AND jsonb_array_length(jsonb_path_query_array(fields, '$[*] ? (
        @.key like_regex "^[a-z0-9_]{1,40}$" && @.label like_regex "[^ ]"
        && @.kind like_regex "^(texto|numero|booleano|cor|medida|lista)$"
        && (@.kind != "lista" || @.options[0].type() == "string"))')) = jsonb_array_length(fields)
);

INSERT INTO public.item_types (code, name, fields) VALUES ('relogio', 'Relógio', '[
    {"key": "marca", "label": "Marca", "kind": "texto"},
    {"key": "modelo", "label": "Modelo", "kind": "texto"},
    {"key": "complicacao", "label": "Complicação", "kind": "lista", "options": ["Nenhuma", "Data", "Day-date", "Cronógrafo", "GMT", "Fases da lua", "Reserva de marcha", "Calendário anual", "Calendário perpétuo", "Alarme"]},
    {"key": "ano_de_fabricacao", "label": "Ano de fabricação", "kind": "numero", "decimals": 0, "digits": 4},
    {"key": "mecanismo", "label": "Mecanismo", "kind": "lista", "options": ["Automático", "Automático + Corda", "Quartzo"]},
    {"key": "modelo_do_mecanismo", "label": "Modelo do mecanismo", "kind": "texto"},
    {"key": "cor_do_fundo", "label": "Cor do fundo", "kind": "cor"},
    {"key": "bezel", "label": "Bezel", "kind": "booleano"},
    {"key": "cor_do_bezel", "label": "Cor do bezel", "kind": "cor"},
    {"key": "tipo_de_pulseira", "label": "Tipo de pulseira", "kind": "texto"},
    {"key": "modelo_da_pulseira", "label": "Modelo da pulseira", "kind": "texto"},
    {"key": "cor_da_pulseira", "label": "Cor da pulseira", "kind": "cor"},
    {"key": "vidro", "label": "Vidro", "kind": "texto"},
    {"key": "caseback", "label": "Caseback", "kind": "texto"},
    {"key": "resistencia_a_agua", "label": "Resistência à água", "kind": "medida", "unit": "atm", "decimals": 0, "digits": 3, "options": ["3", "5", "10", "20", "30"]}
]')
ON CONFLICT (code) DO UPDATE SET fields = EXCLUDED.fields, is_active = true;
