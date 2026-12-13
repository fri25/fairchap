-- ═══════════════════════════════════════════════════════
-- COPIE DE SÉCURITÉ AVANT LA MIGRATION « PAIEMENTS »
-- Pour l'offre gratuite (pas de sauvegarde téléchargeable).
--
-- À coller dans Supabase → SQL Editor → Run, AVANT `db push`.
-- Copie les tables touchées (ou recalculées) par la migration dans
-- un schéma « sauvegarde », invisible depuis le site et l'API.
-- Relançable sans risque : une copie existante n'est pas écrasée.
-- ═══════════════════════════════════════════════════════

create schema if not exists sauvegarde;
revoke all on schema sauvegarde from public, anon, authenticated;

create table if not exists sauvegarde.commandes_20261213              as table public.commandes;
create table if not exists sauvegarde.commandes_livreurs_20261213     as table public.commandes_livreurs;
create table if not exists sauvegarde.repartition_financiere_20261213 as table public.repartition_financiere;
create table if not exists sauvegarde.depenses_20261213               as table public.depenses;

-- Vérification : les deux colonnes doivent être identiques
select 'commandes' as table_, (select count(*) from public.commandes) as en_ligne,
       (select count(*) from sauvegarde.commandes_20261213) as copie
union all
select 'commandes_livreurs', (select count(*) from public.commandes_livreurs),
       (select count(*) from sauvegarde.commandes_livreurs_20261213)
union all
select 'repartition_financiere', (select count(*) from public.repartition_financiere),
       (select count(*) from sauvegarde.repartition_financiere_20261213)
union all
select 'depenses', (select count(*) from public.depenses),
       (select count(*) from sauvegarde.depenses_20261213);

-- Quand tout fonctionne depuis quelques semaines, on peut libérer la place :
--   drop schema sauvegarde cascade;
