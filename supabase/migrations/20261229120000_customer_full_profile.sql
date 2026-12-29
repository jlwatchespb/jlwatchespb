-- Cadastro completo de cliente: pessoa física/jurídica, situação, contatos, endereço separado e dados fiscais.
--   * address continua sendo o endereço em uma linha (é ele que vai no contrato de empréstimo);
--     o app o monta a partir dos campos separados;
--   * photo_path aponta para o bucket privado que já guarda as fotos das mercadorias (pasta clientes/).

ALTER TABLE public.customers
    ADD COLUMN person_type TEXT NOT NULL DEFAULT 'fisica' CHECK (person_type IN ('fisica', 'juridica')),
    ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT true,
    -- Apelido (pessoa física) ou nome fantasia (pessoa jurídica)
    ADD COLUMN trade_name TEXT,
    ADD COLUMN email TEXT,
    -- [{ "phone": "...", "contact": "quem atende" | null }]
    ADD COLUMN extra_phones JSONB NOT NULL DEFAULT '[]'
        CHECK (CASE WHEN jsonb_typeof(extra_phones) = 'array' THEN jsonb_array_length(extra_phones) <= 10 ELSE false END),
    ADD COLUMN country TEXT NOT NULL DEFAULT 'BR' CHECK (country ~ '^[A-Z]{2}$'),
    ADD COLUMN postal_code TEXT,
    ADD COLUMN street TEXT,
    ADD COLUMN street_number TEXT,
    ADD COLUMN complement TEXT,
    ADD COLUMN district TEXT,
    ADD COLUMN city TEXT,
    ADD COLUMN state TEXT,
    ADD COLUMN photo_path TEXT CHECK (photo_path LIKE 'clientes/%'),
    -- Códigos da NF-e: 1 contribuinte do ICMS, 2 contribuinte isento, 9 não contribuinte; NULL = não classificado
    ADD COLUMN state_registration_indicator TEXT CHECK (state_registration_indicator IN ('1', '2', '9')),
    ADD COLUMN state_registration TEXT,
    ADD COLUMN municipal_registration TEXT,
    -- Código do município no IBGE
    ADD COLUMN city_code TEXT CHECK (city_code ~ '^[0-9]{7}$');

-- Quem já estava cadastrado com CNPJ é pessoa jurídica
UPDATE public.customers SET person_type = 'juridica' WHERE length(regexp_replace(document, '\D', '', 'g')) = 14;
