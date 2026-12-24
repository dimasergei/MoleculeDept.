-- Apply with the US lab-account storefront release. Solutions are sold only as
-- their own order line. Past gifts and their claim records are kept.
drop trigger if exists commerce_first_paid_order_bac on public.commerce_invoices;
