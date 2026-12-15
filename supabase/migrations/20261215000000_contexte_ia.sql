-- ═══════════════════════════════════════════════════════
-- 9. ASSISTANT IA : contexte chiffré
--   contexte_ia(p_from, p_to) rassemble en un seul JSON ce dont
--   l'assistant a besoin pour répondre et rédiger les rapports :
--   totaux de la période (mêmes définitions que stats_periode),
--   24 derniers mois, répartitions, clients et impayés.
--   Les noms de clients sortent d'ici mais ne partent JAMAIS
--   vers l'IA : l'Edge Function « assistant » les remplace par
--   des codes (Client#1…) puis les remet dans la réponse.
--   Aucun numéro de téléphone n'est renvoyé.
--   Réservé à l'administrateur.
-- Annulation : drop function public.contexte_ia(date, date);
-- ═══════════════════════════════════════════════════════

create or replace function public.contexte_ia(p_from date, p_to date)
returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  v_stats jsonb;
  v_debut_series date;
begin
  if not public.est_admin() then
    raise exception 'Réservé à l''administrateur' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'Période invalide' using errcode = '22023';
  end if;

  v_stats := public.stats_periode(p_from, p_to);
  v_debut_series := (date_trunc('month', greatest(p_to, current_date)) - interval '23 months')::date;

  return jsonb_build_object(
    'aujourd_hui', current_date,
    'periode', jsonb_build_object('du', p_from, 'au', p_to),
    'devise', 'FCFA',

    -- Totaux de la période (définitions du tableau de bord)
    'totaux', v_stats - 'par_mode' - 'par_service' - 'par_categorie' - 'par_livreur',
    'encaisse_par_mode', v_stats->'par_mode',
    'depenses_par_categorie', v_stats->'par_categorie',

    'par_service', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'service', coalesce(s.nom_service, 'Sans service'),
               'courses', (x->>'courses')::int, 'revenus', (x->>'revenus')::numeric)
             order by (x->>'revenus')::numeric desc), '[]'::jsonb)
      from jsonb_array_elements(v_stats->'par_service') x
      left join public.services s on s.id = (x->>'service_id')::uuid
    ),

    'par_livreur', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'livreur', trim(l.nom || ' ' || coalesce(l.prenom, '')),
               'courses', (x->>'courses')::int, 'revenus', (x->>'revenus')::numeric,
               'part_livreur', (x->>'part')::numeric)
             order by (x->>'courses')::int desc), '[]'::jsonb)
      from jsonb_array_elements(v_stats->'par_livreur') x
      join public.livreurs l on l.id = (x->>'livreur_id')::uuid
    ),

    -- Série mensuelle : 24 derniers mois (permet « et en mars ? »)
    'par_mois', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'mois', to_char(m.mois, 'YYYY-MM'),
               'courses_livrees', m.courses, 'revenus', m.revenus,
               'encaisse', m.encaisse, 'depenses', m.depenses,
               'benefice', m.revenus - m.depenses)
             order by m.mois), '[]'::jsonb)
      from (
        select g.mois,
          (select count(*) from public.commandes c
            where c.statut = 'livré'
              and c.date_course >= g.mois and c.date_course < g.mois + interval '1 month') as courses,
          (select coalesce(sum(c.prix_total), 0) from public.commandes c
            where c.statut = 'livré'
              and c.date_course >= g.mois and c.date_course < g.mois + interval '1 month') as revenus,
          (select coalesce(sum(c.prix_total), 0) from public.commandes c
            where c.statut_paiement = 'payé' and c.statut <> 'annulé'
              and c.date_encaissement >= g.mois and c.date_encaissement < g.mois + interval '1 month') as encaisse,
          (select coalesce(sum(d.montant), 0) from public.depenses d
            where d.date_depense >= g.mois and d.date_depense < g.mois + interval '1 month') as depenses
        from generate_series(v_debut_series, date_trunc('month', greatest(p_to, current_date))::date,
                             interval '1 month') as g(mois)
      ) m
    ),

    'par_jour_semaine', (
      select coalesce(jsonb_agg(jsonb_build_object('jour', j.jour, 'courses', j.n, 'revenus', j.total)
             order by j.num), '[]'::jsonb)
      from (
        select extract(isodow from c.date_course)::int as num,
               (array['lundi','mardi','mercredi','jeudi','vendredi','samedi','dimanche'])
                 [extract(isodow from c.date_course)::int] as jour,
               count(*) as n, sum(c.prix_total) as total
        from public.commandes c
        where c.statut = 'livré' and c.date_course between p_from and p_to
        group by 1, 2
      ) j
    ),

    'zones_principales', (
      select coalesce(jsonb_agg(jsonb_build_object('zone', z.zone, 'courses', z.n, 'revenus', z.total)
             order by z.n desc), '[]'::jsonb)
      from (
        select (array_agg(trim(c.zone)))[1] as zone, count(*) as n, sum(c.prix_total) as total
        from public.commandes c
        where c.statut = 'livré' and c.date_course between p_from and p_to
          and nullif(trim(c.zone), '') is not null
        group by lower(trim(c.zone))
        order by count(*) desc
        limit 15
      ) z
    ),

    -- Clients de la période (nom = libellé, remplacé par un code avant l'IA)
    'clients_periode', (
      with k as (
        select
          (array_agg(c.nom_client order by c.date_course desc))[1] as nom,
          count(*) filter (where c.date_course between p_from and p_to) as n,
          coalesce(sum(c.prix_total) filter (where c.date_course between p_from and p_to), 0) as total,
          min(c.date_course) as premiere
        from public.commandes c
        where c.statut = 'livré' and nullif(trim(c.nom_client), '') is not null
          and c.nom_client <> 'Client inconnu'
        group by lower(trim(coalesce(c.telephone_client, c.nom_client)))
        having count(*) filter (where c.date_course between p_from and p_to) > 0
      )
      select jsonb_build_object(
        'nb_clients', (select count(*) from k),
        'nouveaux',   (select count(*) from k where k.premiere >= p_from),
        'meilleurs',  coalesce((
          select jsonb_agg(jsonb_build_object('client', t.nom, 'courses', t.n, 'revenus', t.total)
                 order by t.total desc)
          from (select * from k order by k.total desc limit 25) t), '[]'::jsonb)
      )
    ),

    -- Qui nous doit, à ce jour (toutes périodes)
    'impayes_par_client', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'client', i.nom, 'montant_du', i.total, 'courses', i.n, 'plus_ancienne', i.ancienne)
             order by i.total desc), '[]'::jsonb)
      from (
        select coalesce((array_agg(c.nom_client order by c.date_course desc))[1], 'Sans nom') as nom,
               sum(c.prix_total) as total, count(*) as n, min(c.date_course) as ancienne
        from public.commandes c
        where c.statut = 'livré' and c.statut_paiement = 'non_payé'
        group by lower(trim(coalesce(c.telephone_client, c.nom_client, '')))
        order by sum(c.prix_total) desc
        limit 50
      ) i
    ),
    'impayes_total_a_ce_jour', (
      select jsonb_build_object('montant', coalesce(sum(c.prix_total), 0), 'courses', count(*))
      from public.commandes c
      where c.statut = 'livré' and c.statut_paiement = 'non_payé'
    ),

    -- Clients à relancer : plus de 30 jours sans commande
    'clients_a_relancer', (
      with rel as (
        select (array_agg(c.nom_client order by c.date_course desc))[1] as nom,
               max(c.date_course) as derniere, count(*) as n
        from public.commandes c
        where c.statut <> 'annulé' and nullif(trim(c.nom_client), '') is not null
          and c.nom_client <> 'Client inconnu'
        group by lower(trim(coalesce(c.telephone_client, c.nom_client)))
        having max(c.date_course) < current_date - 30
      )
      select jsonb_build_object(
        'nombre', (select count(*) from rel),
        'principaux', coalesce((
          select jsonb_agg(jsonb_build_object('client', r.nom, 'derniere_course', r.derniere,
                                              'courses_total', r.n)
                 order by r.n desc)
          from (select * from rel order by rel.n desc limit 20) r), '[]'::jsonb)
      )
    )
  );
end;
$$;

revoke execute on function public.contexte_ia(date, date) from public, anon;
grant  execute on function public.contexte_ia(date, date) to authenticated;
