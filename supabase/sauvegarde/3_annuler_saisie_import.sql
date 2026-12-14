-- Annule la migration 20261214000000_saisie_import.sql
-- (à coller dans le SQL Editor de Supabase). Les courses déjà
-- importées restent : ce sont des courses normales.
drop function if exists public.importer_commandes(jsonb);
drop function if exists public.doublons_import(jsonb);
drop function if exists public.tarif_habituel(text, text);
alter table public.parametres drop column if exists service_defaut_id;
