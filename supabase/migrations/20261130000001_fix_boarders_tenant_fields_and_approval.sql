-- Migration: Add missing tenant form columns to public.boarders and reload schema cache
-- File: supabase/migrations/20261130000001_fix_boarders_tenant_fields_and_approval.sql
-- Date: 2026-11-30

DO $$
BEGIN
    ALTER TABLE public.boarders 
    ADD COLUMN IF NOT EXISTS father_name VARCHAR(150),
    ADD COLUMN IF NOT EXISTS date_of_birth DATE,
    ADD COLUMN IF NOT EXISTS marital_status VARCHAR(50) DEFAULT 'অবিবাহিত',
    ADD COLUMN IF NOT EXISTS religion VARCHAR(50) DEFAULT 'ইসলাম',
    ADD COLUMN IF NOT EXISTS educational_qualification VARCHAR(150),
    ADD COLUMN IF NOT EXISTS occupation VARCHAR(150),
    ADD COLUMN IF NOT EXISTS workplace_address TEXT,
    ADD COLUMN IF NOT EXISTS passport_number VARCHAR(50),
    ADD COLUMN IF NOT EXISTS emergency_contact_name VARCHAR(150),
    ADD COLUMN IF NOT EXISTS emergency_contact_relation VARCHAR(50),
    ADD COLUMN IF NOT EXISTS emergency_contact_address TEXT,
    ADD COLUMN IF NOT EXISTS emergency_contact_phone VARCHAR(20);
EXCEPTION WHEN OTHERS THEN
    -- Ignore if already present
    NULL;
END $$;

-- Reload Supabase PostgREST schema cache
NOTIFY pgrst, 'reload schema';
