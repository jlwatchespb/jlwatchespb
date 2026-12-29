-- Várias imagens por mercadoria: photo_url continua sendo a principal (lista do estoque) e extra_photos guarda as demais, em ordem.
ALTER TABLE public.items
    ADD COLUMN extra_photos TEXT[] NOT NULL DEFAULT '{}'
        CHECK (cardinality(extra_photos) <= 11 AND array_position(extra_photos, NULL) IS NULL);
