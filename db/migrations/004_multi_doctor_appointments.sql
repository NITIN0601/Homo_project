BEGIN;

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS source_id TEXT,
    ADD COLUMN IF NOT EXISTS hospital_id TEXT,
    ADD COLUMN IF NOT EXISTS doctor_id TEXT,
    ADD COLUMN IF NOT EXISTS appointment_data JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.appointments ALTER COLUMN doctor_title DROP DEFAULT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_appointments_source_id
    ON public.appointments (source_id) WHERE source_id IS NOT NULL;

DROP INDEX IF EXISTS public.idx_appointments_slot_unique;
CREATE UNIQUE INDEX idx_appointments_slot_unique
    ON public.appointments (hospital_id, doctor_id, start_time)
    WHERE doctor_id IS NOT NULL AND status NOT IN ('cancelled', 'no-show');

CREATE INDEX IF NOT EXISTS idx_appointments_hospital_start
    ON public.appointments (hospital_id, start_time);

COMMIT;
