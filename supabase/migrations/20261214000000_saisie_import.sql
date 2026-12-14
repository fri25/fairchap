-- ═══════════════════════════════════════════════════════
-- 8. SAISIE RAPIDE ET IMPORT CSV
--   • parametres.service_defaut_id : service proposé d'office
--     dans « Nouvelle course » et à l'import
--   • tarif_habituel()     : montant le plus fréquent d'un trajet
--   • doublons_import()    : lignes déjà présentes en base
--                            (même client, même date, même montant)
--   • importer_commandes() : insertion groupée, tout ou rien
-- Ajouts uniquement : aucune donnée existante n'est modifiée.
-- Annulation : sauvegarde/3_annuler_saisie_import.sql
-- ═══════════════════════════════════════════════════════

-- ─────────────────────────────────────────
-- Service par défaut (lisible par tous, modifiable par l'admin
-- via le RLS existant de parametres)
-- ─────────────────────────────────────────
alter table public.parametres
  add column if not exists service_defaut_id uuid
  references public.services(id) on delete set null;

-- ─────────────────────────────────────────
-- Montant habituel d'un trajet
-- Prix le plus fréquent des courses non annulées ayant le même
-- départ et la même arrivée (casse et espaces ignorés), toutes
-- courses confondues : c'est un tarif, pas une donnée client.
-- Renvoie null si le trajet n'a jamais été fait.
-- ─────────────────────────────────────────
create or replace function public.tarif_habituel(p_depart text, p_arrivee text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_res jsonb;
begin
  if not public.est_actif() then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  if nullif(trim(p_depart), '') is null or nullif(trim(p_arrivee), '') is null then
    return null;
  end if;

  select jsonb_build_object('prix', t.prix_total, 'n', t.n, 'total', sum(t.n) over ())
    into v_res
  from (
    select c.prix_total, count(*) as n, max(c.date_course) as derniere
    from public.commandes c
    where lower(trim(c.adresse_depart))  = lower(trim(p_depart))
      and lower(trim(c.adresse_arrivee)) = lower(trim(p_arrivee))
      and c.statut <> 'annulé'
      and c.prix_total > 0
    group by c.prix_total
  ) t
  order by t.n desc, t.derniere desc
  limit 1;

  return v_res;
end;
$$;

-- ─────────────────────────────────────────
-- Doublons d'import
-- p_lignes : [{ "client": "...", "date": "AAAA-MM-JJ", "montant": 1500 }, …]
-- Renvoie les index (0…) des lignes qui existent déjà en base.
-- SECURITY DEFINER : un opérateur doit voir les doublons créés par
-- un collègue ; il n'apprend que « existe / n'existe pas ».
-- ─────────────────────────────────────────
create or replace function public.doublons_import(p_lignes jsonb)
returns int[]
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.est_actif() then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;

  return coalesce((
    select array_agg(l.idx - 1 order by l.idx)
    from jsonb_array_elements(coalesce(p_lignes, '[]'::jsonb)) with ordinality as l(v, idx)
    where exists (
      select 1 from public.commandes c
      where lower(trim(c.nom_client)) = lower(trim(l.v->>'client'))
        and c.date_course = (l.v->>'date')::date
        and c.prix_total  = (l.v->>'montant')::numeric
    )
  ), '{}');
end;
$$;

-- ─────────────────────────────────────────
-- Import groupé
-- p_lignes : tableau d'objets aux clés des paramètres de
-- creer_commande sans le préfixe p_ (adresse_depart, prix_total,
-- livreur_ids, …). Tout ou rien : une ligne en erreur annule tout.
-- Les doublons (en base ou dans le fichier) sont ignorés.
-- SECURITY INVOKER : le RLS et cree_par s'appliquent comme pour
-- une saisie normale.
-- ─────────────────────────────────────────
create or replace function public.importer_commandes(p_lignes jsonb)
returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_doublons int[];
  v_vus      text[] := '{}';
  v_cle      text;
  v_ligne    jsonb;
  v_idx      int := 0;
  v_ok       int := 0;
  v_ignores  int := 0;
begin
  if jsonb_typeof(p_lignes) is distinct from 'array' then
    raise exception 'Format d''import invalide' using errcode = '22023';
  end if;
  if jsonb_array_length(p_lignes) > 2000 then
    raise exception 'Import limité à 2000 courses à la fois' using errcode = '22023';
  end if;

  v_doublons := public.doublons_import(
    (select coalesce(jsonb_agg(jsonb_build_object(
       'client', e->>'nom_client', 'date', e->>'date_course', 'montant', e->>'prix_total')), '[]'::jsonb)
     from jsonb_array_elements(p_lignes) e));

  for v_ligne in select * from jsonb_array_elements(p_lignes) loop
    v_cle := lower(trim(coalesce(v_ligne->>'nom_client', ''))) || '|' ||
             coalesce(v_ligne->>'date_course', '') || '|' ||
             coalesce((v_ligne->>'prix_total')::numeric::text, '');

    if v_idx = any(v_doublons)
       or (nullif(trim(v_ligne->>'nom_client'), '') is not null and v_cle = any(v_vus)) then
      v_ignores := v_ignores + 1;
    else
      begin
        perform public.creer_commande(
          p_adresse_depart   => v_ligne->>'adresse_depart',
          p_adresse_arrivee  => v_ligne->>'adresse_arrivee',
          p_prix_total       => (v_ligne->>'prix_total')::numeric,
          p_livreur_ids      => array(select jsonb_array_elements_text(v_ligne->'livreur_ids'))::uuid[],
          p_date_course      => (v_ligne->>'date_course')::date,
          p_heure_debut      => nullif(v_ligne->>'heure_debut', '')::time,
          p_service_id       => nullif(v_ligne->>'service_id', '')::uuid,
          p_nom_client       => nullif(trim(v_ligne->>'nom_client'), ''),
          p_telephone_client => nullif(trim(v_ligne->>'telephone_client'), ''),
          p_zone             => nullif(trim(v_ligne->>'zone'), ''),
          p_observations     => nullif(trim(v_ligne->>'observations'), ''),
          p_statut           => coalesce(nullif(v_ligne->>'statut', ''), 'livré'),
          p_statut_paiement  => coalesce(nullif(v_ligne->>'statut_paiement', ''), 'non_payé'),
          p_mode_paiement    => nullif(v_ligne->>'mode_paiement', '')
        );
      exception when others then
        raise exception 'Ligne % : %', coalesce(v_ligne->>'ligne', (v_idx + 1)::text), sqlerrm
          using errcode = sqlstate;
      end;
      v_ok := v_ok + 1;
      v_vus := v_vus || v_cle;
    end if;
    v_idx := v_idx + 1;
  end loop;

  return jsonb_build_object('importees', v_ok, 'ignorees', v_ignores);
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.tarif_habituel(text, text)',
    'public.doublons_import(jsonb)',
    'public.importer_commandes(jsonb)'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
