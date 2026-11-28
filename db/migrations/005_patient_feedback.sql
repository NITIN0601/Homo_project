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

ALTER TABLE public.patient_feedback ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.patient_feedback FROM anon, authenticated, PUBLIC;
GRANT ALL ON TABLE public.patient_feedback TO service_role;
