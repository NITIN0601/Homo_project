BEGIN;

CREATE TABLE IF NOT EXISTS public.partner_inventory (
    hospital_id TEXT NOT NULL REFERENCES public.hospitals(id) ON DELETE RESTRICT,
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    potency TEXT NOT NULL,
    formulation TEXT NOT NULL,
    price_inr NUMERIC(10,2) NOT NULL CHECK (price_inr >= 0),
    category TEXT NOT NULL,
    stock_qty INTEGER NOT NULL CHECK (stock_qty >= 0),
    reorder_qty INTEGER NOT NULL CHECK (reorder_qty >= 0),
    supplier TEXT NOT NULL,
    last_restocked DATE,
    expiry_date DATE,
    batch_number TEXT NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (hospital_id, id)
);

ALTER TABLE public.partner_inventory ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.partner_inventory FROM anon, authenticated, PUBLIC;
GRANT ALL ON TABLE public.partner_inventory TO service_role;

COMMIT;
