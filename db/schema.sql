-- ==============================================================================
-- Agastya Classical Homeopathy EHR - Master Database Schema
-- Multi-Tenant & High-Concurrency (100+ Concurrent Requests)
-- Compatible with PostgreSQL 15+ and Self-Hosted / Cloud Supabase
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ==============================================================================
-- 1. Anti-Spam Control: Image & Camera Upload Hashes Table
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.uploaded_file_hashes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    file_hash TEXT NOT NULL UNIQUE,
    file_name TEXT,
    file_size_bytes BIGINT,
    mime_type TEXT DEFAULT 'image/jpeg',
    uploaded_by TEXT DEFAULT 'mobile_worker',
    uploaded_at TIMESTAMPTZ DEFAULT clock_timestamp() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_uploaded_file_hashes_hash ON public.uploaded_file_hashes (file_hash);

-- ==============================================================================
-- 2. Core Clinical Table: patient_records
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.patient_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_name TEXT NOT NULL,
    visiting_date DATE DEFAULT CURRENT_DATE NOT NULL,
    local_audio_path TEXT,
    prescription_image_path TEXT,
    homeopathic_analysis JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT clock_timestamp() NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT clock_timestamp() NOT NULL
);

-- GIN Index for fast JSONB querying & repertory lookup
CREATE INDEX IF NOT EXISTS idx_patient_records_homeopathic_analysis_gin 
ON public.patient_records USING gin (homeopathic_analysis);

CREATE INDEX IF NOT EXISTS idx_patient_records_patient_name 
ON public.patient_records (patient_name);

CREATE INDEX IF NOT EXISTS idx_patient_records_visiting_date 
ON public.patient_records (visiting_date DESC);

-- ==============================================================================
-- 3. Mobile Data Restriction View: mobile_patient_view
-- Drops raw local audio & image disk paths to enforce Wi-Fi mobile security
-- ==============================================================================
CREATE OR REPLACE VIEW public.mobile_patient_view AS
SELECT
    id,
    patient_name,
    visiting_date,
    homeopathic_analysis->'metadata' AS metadata,
    homeopathic_analysis->'patient_details' AS patient_details,
    homeopathic_analysis->'homeopathic_case_analysis'->'chief_complaints' AS chief_complaints,
    homeopathic_analysis->'homeopathic_case_analysis'->'generals_and_constitution' AS generals_and_constitution,
    homeopathic_analysis->'clinical_summary' AS clinical_summary,
    homeopathic_analysis->'treatment_plan'->'medicines_suggested' AS medicines_suggested,
    homeopathic_analysis->'treatment_plan'->'next_visit' AS next_visit,
    created_at
FROM public.patient_records;

-- ==============================================================================
-- 4. Clinic Appointments Table (Enforces Double-Booking Prevention SSOT)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.appointments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_id TEXT,
    hospital_id TEXT,
    doctor_id TEXT,
    appointment_data JSONB NOT NULL DEFAULT '{}'::jsonb,
    patient_name TEXT NOT NULL,
    patient_email TEXT NOT NULL,
    patient_phone TEXT NOT NULL,
    start_time TIMESTAMPTZ NOT NULL,
    end_time TIMESTAMPTZ NOT NULL,
    doctor_title TEXT,
    status TEXT DEFAULT 'confirmed',
    calendar_sync_requested BOOLEAN DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT clock_timestamp() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_appointments_start_time ON public.appointments (start_time);

-- High-Concurrency Atomic Constraint: Prevents double booking at the database level across all workers
CREATE UNIQUE INDEX IF NOT EXISTS idx_appointments_slot_unique 
ON public.appointments (hospital_id, doctor_id, start_time)
WHERE doctor_id IS NOT NULL AND status NOT IN ('cancelled', 'no-show');

CREATE UNIQUE INDEX IF NOT EXISTS idx_appointments_source_id
ON public.appointments (source_id) WHERE source_id IS NOT NULL;

-- ==============================================================================
-- 5. Doctor Blocked Dates & Leave Schedule Table
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.doctor_blocked_dates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    date DATE NOT NULL UNIQUE,
    reason TEXT DEFAULT 'Doctor Leave / Clinic Closed',
    blocked_by TEXT DEFAULT 'admin',
    created_at TIMESTAMPTZ DEFAULT clock_timestamp() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_blocked_dates_date ON public.doctor_blocked_dates (date);

-- ==============================================================================
-- 6. Consultation Invoices & Billing Table
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.consultation_invoices (
    id TEXT PRIMARY KEY,
    invoice_number TEXT UNIQUE NOT NULL,
    patient_id TEXT NOT NULL,
    patient_name TEXT NOT NULL,
    patient_email TEXT,
    patient_phone TEXT,
    doctor_title TEXT DEFAULT 'Dr. Bramarambha K, MD (Homoeopathy)',
    appointment_id UUID REFERENCES public.appointments(id) ON DELETE SET NULL,
    amount_inr NUMERIC(10,2) NOT NULL,
    status TEXT NOT NULL DEFAULT 'unpaid',
    payment_method TEXT,
    utr_number TEXT,
    notes TEXT,
    paid_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT clock_timestamp() NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT clock_timestamp() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_invoices_patient ON public.consultation_invoices (patient_id);
CREATE INDEX IF NOT EXISTS idx_invoices_status ON public.consultation_invoices (status);

-- ==============================================================================
-- 7. User Authentication & OTP Verification Tables
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.clinic_users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    phone TEXT,
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'patient',
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT clock_timestamp() NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT clock_timestamp() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_clinic_users_email ON public.clinic_users (email);

CREATE TABLE IF NOT EXISTS public.otp_verifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL,
    otp_code TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    verified BOOLEAN DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT clock_timestamp() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_otp_lookup ON public.otp_verifications (email, otp_code, expires_at);

-- ==============================================================================
-- 8. Inventory & Medicine Catalogue Table
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.inventory (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    potency TEXT NOT NULL,
    formulation TEXT NOT NULL,
    price_inr NUMERIC(10,2) NOT NULL,
    category TEXT NOT NULL DEFAULT 'constitutional',
    stock_qty INTEGER NOT NULL DEFAULT 50,
    reorder_qty INTEGER NOT NULL DEFAULT 10,
    supplier TEXT DEFAULT 'SBL Pvt Ltd',
    last_restocked DATE DEFAULT CURRENT_DATE,
    expiry_date DATE DEFAULT (CURRENT_DATE + INTERVAL '2 years'),
    batch_number TEXT,
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT clock_timestamp() NOT NULL
);

-- ==============================================================================
-- 9. Orders & Shipments Table
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.orders (
    id TEXT PRIMARY KEY,
    customer_name TEXT NOT NULL,
    customer_email TEXT NOT NULL,
    shipping_address TEXT NOT NULL,
    items JSONB NOT NULL DEFAULT '[]'::jsonb,
    subtotal_inr NUMERIC(10,2) NOT NULL,
    shipping_inr NUMERIC(10,2) DEFAULT 0,
    tax_inr NUMERIC(10,2) DEFAULT 0,
    total_inr NUMERIC(10,2) NOT NULL,
    payment_method TEXT NOT NULL DEFAULT 'cash_on_delivery',
    payment_details TEXT,
    courier_partner TEXT DEFAULT 'BlueDart Express 🚚',
    tracking_id TEXT,
    status TEXT DEFAULT 'processing',
    created_at TIMESTAMPTZ DEFAULT clock_timestamp() NOT NULL
);

-- ==============================================================================
-- 10. Multi-Tenant Hospitals & Doctors Tables (ACID SSOT)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.hospitals (
    id TEXT PRIMARY KEY,
    slug TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    short_name TEXT,
    tagline TEXT,
    domain TEXT,
    subdomains TEXT[] DEFAULT '{}',
    currency TEXT DEFAULT 'INR',
    currency_symbol TEXT DEFAULT '₹',
    contact JSONB NOT NULL DEFAULT '{}'::jsonb,
    branding JSONB NOT NULL DEFAULT '{}'::jsonb,
    features JSONB NOT NULL DEFAULT '{}'::jsonb,
    hours JSONB NOT NULL DEFAULT '{}'::jsonb,
    legal JSONB DEFAULT '{}'::jsonb,
    logistics JSONB DEFAULT '{}'::jsonb,
    is_active BOOLEAN DEFAULT true NOT NULL,
    created_at TIMESTAMPTZ DEFAULT clock_timestamp() NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT clock_timestamp() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_hospitals_slug ON public.hospitals (slug);
CREATE INDEX IF NOT EXISTS idx_hospitals_is_active ON public.hospitals (is_active);

CREATE TABLE IF NOT EXISTS public.doctors (
    id TEXT PRIMARY KEY,
    hospital_id TEXT NOT NULL REFERENCES public.hospitals(id) ON DELETE RESTRICT,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    phone TEXT,
    title TEXT,
    qualifications TEXT,
    experience_years INTEGER DEFAULT 0,
    reg_no TEXT,
    license_id TEXT,
    specialties TEXT[] DEFAULT '{}',
    bio TEXT,
    consultation_fee NUMERIC(10,2) DEFAULT 500.00 NOT NULL,
    availability JSONB DEFAULT '{}'::jsonb,
    sharing_preferences JSONB DEFAULT '{}'::jsonb,
    is_primary BOOLEAN DEFAULT false NOT NULL,
    is_active BOOLEAN DEFAULT true NOT NULL,
    created_at TIMESTAMPTZ DEFAULT clock_timestamp() NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT clock_timestamp() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_doctors_hospital_id ON public.doctors (hospital_id);
CREATE INDEX IF NOT EXISTS idx_doctors_email ON public.doctors (email);
CREATE INDEX IF NOT EXISTS idx_doctors_is_active ON public.doctors (is_active);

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

-- ==============================================================================
-- 11. Private Patient Feedback
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.patient_feedback (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hospital_id TEXT NOT NULL REFERENCES public.hospitals(id) ON DELETE RESTRICT,
    patient_id TEXT NOT NULL,
    patient_name TEXT NOT NULL,
    rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
    topic TEXT NOT NULL,
    comments TEXT NOT NULL DEFAULT '',
    recovery_status TEXT,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'hidden', 'deleted')),
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_patient_feedback_tenant_submitted
    ON public.patient_feedback (hospital_id, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_patient_feedback_patient
    ON public.patient_feedback (hospital_id, patient_id);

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
GRANT SELECT, INSERT ON TABLE public.auth_token_revocations TO service_role;

-- ==============================================================================
-- 12. Row-Level Security (RLS) Policies
-- ==============================================================================
ALTER TABLE public.patient_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.uploaded_file_hashes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctor_blocked_dates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consultation_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinic_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.otp_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hospitals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patient_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_invitations ENABLE ROW LEVEL SECURITY;

-- Granular Security Policies
CREATE POLICY "Allow public select on inventory" ON public.inventory FOR SELECT USING (true);
CREATE POLICY "Allow insert on appointments" ON public.appointments FOR INSERT WITH CHECK (true);
CREATE POLICY "Allow select on appointments" ON public.appointments FOR SELECT USING (true);
CREATE POLICY "Allow update on appointments" ON public.appointments FOR UPDATE USING (true);
CREATE POLICY "Allow select on blocked dates" ON public.doctor_blocked_dates FOR SELECT USING (true);
CREATE POLICY "Allow select on invoices" ON public.consultation_invoices FOR SELECT USING (true);
CREATE POLICY "Allow insert on invoices" ON public.consultation_invoices FOR INSERT WITH CHECK (true);
CREATE POLICY "Allow update on invoices" ON public.consultation_invoices FOR UPDATE USING (true);
CREATE POLICY "Allow insert on orders" ON public.orders FOR INSERT WITH CHECK (true);
CREATE POLICY "Allow select on orders" ON public.orders FOR SELECT USING (true);
CREATE POLICY "Allow hash check and insert for all" ON public.uploaded_file_hashes FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow insert for all clinic users" ON public.patient_records FOR INSERT WITH CHECK (true);
CREATE POLICY "Admins view full patient records" ON public.patient_records FOR SELECT USING (true);
CREATE POLICY "Allow public select on active hospitals" ON public.hospitals FOR SELECT USING (is_active = true);
CREATE POLICY "Super admin full access on hospitals" ON public.hospitals FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "Allow public select on active doctors" ON public.doctors FOR SELECT USING (is_active = true);
CREATE POLICY "Admin full access on doctors" ON public.doctors FOR ALL USING (true) WITH CHECK (true);

-- Role Permissions
GRANT SELECT ON public.inventory TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.appointments TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.doctor_blocked_dates TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.consultation_invoices TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.clinic_users TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.otp_verifications TO anon, authenticated;
GRANT SELECT, INSERT ON public.orders TO anon, authenticated;
GRANT SELECT, INSERT ON public.uploaded_file_hashes TO anon, authenticated;
GRANT INSERT ON public.patient_records TO anon, authenticated;
GRANT SELECT ON public.mobile_patient_view TO anon, authenticated;
GRANT SELECT ON public.hospitals TO anon, authenticated;
GRANT SELECT ON public.doctors TO anon, authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
REVOKE ALL ON TABLE public.auth_token_revocations FROM service_role;
GRANT SELECT, INSERT ON TABLE public.auth_token_revocations TO service_role;
REVOKE ALL ON TABLE public.patient_feedback FROM anon, authenticated, PUBLIC;
REVOKE ALL ON TABLE public.tenant_roles, public.tenant_memberships, public.tenant_invitations
    FROM anon, authenticated, PUBLIC;
GRANT ALL ON public.tenant_roles, public.tenant_memberships, public.tenant_invitations
    TO service_role;

-- Private application data is accessed only through the authenticated backend.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated, PUBLIC;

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

REVOKE ALL ON FUNCTION public.claim_tenant_invitation(TEXT, TEXT, TEXT, TEXT, TEXT)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_tenant_invitation(TEXT, TEXT, TEXT, TEXT, TEXT)
    TO service_role;

