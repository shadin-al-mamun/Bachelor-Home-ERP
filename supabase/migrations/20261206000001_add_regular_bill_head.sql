-- ==============================================================================
-- Migration: 20261206000001_add_regular_bill_head.sql
-- Description:
--   Adds the 'REGULAR_BILL' ("নিয়মিত বিল আদায়") billing head at display_order 0
--   so it appears first in Unified Bill Collection.
-- ==============================================================================

INSERT INTO public.billing_heads (code, name_bn, name_en, category, description, is_active, display_order)
VALUES (
    'REGULAR_BILL',
    'নিয়মিত বিল আদায়',
    'Regular Bill Collection',
    'REGULAR',
    'মাসিক নিয়মিত সিট, মিল ও অন্যান্য বিল আদায়',
    true,
    0
)
ON CONFLICT (code) DO UPDATE SET
    name_bn = EXCLUDED.name_bn,
    name_en = EXCLUDED.name_en,
    category = EXCLUDED.category,
    description = EXCLUDED.description,
    is_active = true,
    display_order = EXCLUDED.display_order;
