BEGIN;

ALTER TABLE public.clinic_users
    ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS totp_secret_encrypted TEXT;

CREATE TABLE IF NOT EXISTS public.tenant_roles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id TEXT NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    role_key TEXT NOT NULL,
    name TEXT NOT NULL,
    permissions TEXT[] NOT NULL DEFAULT '{}',
    is_system BOOLEAN NOT NULL DEFAULT false,
    created_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT tenant_roles_key_unique UNIQUE (hospital_id, role_key),
    CONSTRAINT tenant_roles_id_hospital_unique UNIQUE (id, hospital_id)
);

CREATE TABLE IF NOT EXISTS public.tenant_memberships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id TEXT NOT NULL REFERENCES public.clinic_users(id) ON DELETE CASCADE,
    hospital_id TEXT NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    role_id UUID NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
    invited_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT tenant_memberships_user_hospital_unique UNIQUE (user_id, hospital_id),
    CONSTRAINT tenant_memberships_role_tenant_fk
        FOREIGN KEY (role_id, hospital_id)
        REFERENCES public.tenant_roles(id, hospital_id)
        ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS public.tenant_invitations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL,
    name TEXT NOT NULL,
    phone TEXT,
    hospital_id TEXT NOT NULL REFERENCES public.hospitals(id) ON DELETE CASCADE,
    role_id UUID NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    expires_at TIMESTAMPTZ NOT NULL,
    accepted_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    CONSTRAINT tenant_invitations_role_tenant_fk
        FOREIGN KEY (role_id, hospital_id)
        REFERENCES public.tenant_roles(id, hospital_id)
        ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_tenant_memberships_hospital_status
    ON public.tenant_memberships (hospital_id, status);
CREATE INDEX IF NOT EXISTS idx_tenant_memberships_user_status
    ON public.tenant_memberships (user_id, status);
CREATE INDEX IF NOT EXISTS idx_tenant_invitations_hospital_email
    ON public.tenant_invitations (hospital_id, lower(email), expires_at DESC)
    WHERE accepted_at IS NULL AND revoked_at IS NULL;

ALTER TABLE public.tenant_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_invitations ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.tenant_roles, public.tenant_memberships, public.tenant_invitations
    FROM anon, authenticated, PUBLIC;
GRANT ALL ON public.tenant_roles, public.tenant_memberships, public.tenant_invitations
    TO service_role;

CREATE OR REPLACE FUNCTION public.claim_tenant_invitation(
    p_token_hash TEXT,
    p_password_hash TEXT,
    p_password_salt TEXT,
    p_user_id TEXT,
    p_totp_secret_encrypted TEXT
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    invitation public.tenant_invitations%ROWTYPE;
    account public.clinic_users%ROWTYPE;
    assigned_role public.tenant_roles%ROWTYPE;
BEGIN
    SELECT * INTO invitation
    FROM public.tenant_invitations
    WHERE token_hash = p_token_hash
      AND accepted_at IS NULL
      AND revoked_at IS NULL
      AND expires_at > clock_timestamp()
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid, expired, or already claimed invitation.';
    END IF;

    SELECT * INTO assigned_role
    FROM public.tenant_roles
    WHERE id = invitation.role_id
      AND hospital_id = invitation.hospital_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invitation role is unavailable.';
    END IF;

    SELECT * INTO account
    FROM public.clinic_users
    WHERE lower(email) = lower(invitation.email)
    FOR UPDATE;

    IF FOUND THEN
        RAISE EXCEPTION 'An account with this email already exists. Contact the partner administrator for account linking.';
    END IF;

    INSERT INTO public.clinic_users (
        id, email, name, phone, password_hash, password_salt, role, is_active,
        email_verified_at, mfa_enabled, totp_secret_encrypted
    ) VALUES (
        p_user_id, invitation.email, invitation.name, invitation.phone,
        p_password_hash, p_password_salt, 'staff', true, clock_timestamp(),
        false, p_totp_secret_encrypted
    )
    RETURNING * INTO account;

    INSERT INTO public.tenant_memberships (user_id, hospital_id, role_id, invited_by)
    VALUES (account.id, invitation.hospital_id, invitation.role_id, invitation.created_by)
    ON CONFLICT (user_id, hospital_id) DO UPDATE
    SET role_id = EXCLUDED.role_id,
        status = 'active',
        updated_at = clock_timestamp();

    UPDATE public.tenant_invitations
    SET accepted_at = clock_timestamp()
    WHERE id = invitation.id;

    RETURN jsonb_build_object(
        'user_id', account.id,
        'email', account.email,
        'name', account.name,
        'phone', account.phone,
        'account_role', account.role,
        'hospital_id', invitation.hospital_id,
        'role_id', assigned_role.id,
        'role_key', assigned_role.role_key,
        'role_name', assigned_role.name,
        'permissions', assigned_role.permissions
    );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_tenant_invitation(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_tenant_invitation(TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;

COMMIT;
