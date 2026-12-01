BEGIN;

CREATE TABLE IF NOT EXISTS public.auth_token_revocations (
    token_hash TEXT PRIMARY KEY,
    revocation_type TEXT NOT NULL CHECK (revocation_type IN ('token', 'session')),
    expires_at BIGINT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CHECK ((revocation_type = 'token' AND expires_at IS NOT NULL)
        OR (revocation_type = 'session' AND expires_at IS NULL))
);

CREATE INDEX IF NOT EXISTS idx_auth_token_revocations_expiry
    ON public.auth_token_revocations (expires_at) WHERE expires_at IS NOT NULL;

ALTER TABLE public.auth_token_revocations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.auth_token_revocations FROM anon, authenticated, PUBLIC;
REVOKE ALL ON TABLE public.auth_token_revocations FROM service_role;
GRANT SELECT, INSERT ON TABLE public.auth_token_revocations TO service_role;

COMMIT;
