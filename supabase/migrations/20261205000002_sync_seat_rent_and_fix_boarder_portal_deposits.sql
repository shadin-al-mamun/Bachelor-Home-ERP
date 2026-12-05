-- ==============================================================================
-- Migration: 20261205000002_sync_seat_rent_and_fix_boarder_portal_deposits.sql
-- Description:
--   1. Syncs all existing ACTIVE allocations where seat.default_rent was updated
--      after allocation so every boarder sees the exact current seat rent.
--      (Preserves intentional 0.00 / staff-free accommodations.)
--   2. Adds an AFTER UPDATE trigger on public.seats so future default_rent edits
--      automatically propagate to active non-staff allocations on that seat.
--   3. Normalizes existing [OPENING_DEPOSIT] / [OFFLINE_DEPOSIT] migration receipts
--      whose payment_method was recorded as 'CASH' to 'ADJUSTMENT' so they are
--      never mislabeled as new cash payments.
-- ==============================================================================

BEGIN;

-- 1. One-time sync for all active non-staff allocations mismatched with seat.default_rent
UPDATE public.allocations a
SET monthly_rent = s.default_rent,
    updated_at = timezone('Asia/Dhaka', now())
FROM public.seats s
JOIN public.boarders b ON true
WHERE a.seat_id = s.id
  AND b.id = a.boarder_id
  AND a.status = 'ACTIVE'
  AND s.default_rent > 0
  AND a.monthly_rent > 0
  AND a.monthly_rent <> s.default_rent
  AND COALESCE(a.remarks, '') NOT LIKE '%কর্মচারী%'
  AND COALESCE(a.remarks, '') NOT LIKE '%স্টাফ%'
  AND COALESCE(LOWER(a.remarks), '') NOT LIKE '%staff%'
  AND COALESCE(b.boarder_code, '') NOT LIKE 'STF-%';

-- 2. Trigger to keep active allocation rent synchronized when a seat's default_rent changes
CREATE OR REPLACE FUNCTION public.fn_sync_allocation_rent_on_seat_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW.default_rent IS DISTINCT FROM OLD.default_rent AND NEW.default_rent > 0 THEN
        UPDATE public.allocations a
        SET monthly_rent = NEW.default_rent,
            updated_at = timezone('Asia/Dhaka', now())
        FROM public.boarders b
        WHERE a.seat_id = NEW.id
          AND b.id = a.boarder_id
          AND a.status = 'ACTIVE'
          AND a.monthly_rent > 0
          AND COALESCE(a.remarks, '') NOT LIKE '%কর্মচারী%'
          AND COALESCE(a.remarks, '') NOT LIKE '%স্টাফ%'
          AND COALESCE(LOWER(a.remarks), '') NOT LIKE '%staff%'
          AND COALESCE(b.boarder_code, '') NOT LIKE 'STF-%';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_allocation_rent_on_seat_update ON public.seats;
CREATE TRIGGER trg_sync_allocation_rent_on_seat_update
    AFTER UPDATE OF default_rent ON public.seats
    FOR EACH ROW
    EXECUTE FUNCTION public.fn_sync_allocation_rent_on_seat_update();

-- 3. Mark historical offline/opening deposit migration receipts clearly as ADJUSTMENT
UPDATE public.receipts
SET payment_method = 'ADJUSTMENT'
WHERE payment_method = 'CASH'
  AND (
      COALESCE(remarks, '') LIKE '%[OPENING_DEPOSIT]%'
      OR COALESCE(transaction_reference, '') LIKE '%[OPENING_DEPOSIT]%'
      OR COALESCE(remarks, '') LIKE '%[OFFLINE_DEPOSIT]%'
      OR COALESCE(transaction_reference, '') LIKE '%[OFFLINE_DEPOSIT]%'
  );

COMMIT;
