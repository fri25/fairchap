-- ═══════════════════════════════════════════════════════
-- 7. PAIEMENTS
-- Une course est « payé » ou « non_payé ». Payée : on sait comment
-- (espèces, Mobile money perso, MoMo Pay entreprise) et quand
-- (date_encaissement).
--
-- La CAISSE ne compte plus que l'argent réellement reçu, à sa date
-- d'encaissement. Le chiffre d'affaires (revenus) reste, lui, la
-- valeur des courses livrées : c'est ce qu'on a gagné, pas ce qu'on
-- a en main. La différence = les impayés.
--
-- Reprise de l'existant : les courses déjà livrées sont considérées
-- payées le jour de la course, mode non précisé (NULL). La caisse
-- historique reste donc identique ; les impayés réels se corrigent
-- ensuite à la main (Modifier la course → Non payé).
-- ═══════════════════════════════════════════════════════

-- ─────────────────────────────────────────
-- Colonnes + reprise (une seule fois : seulement si la colonne
-- n'existait pas, pour qu'une 2e exécution n'écrase rien)
-- ─────────────────────────────────────────
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'commandes' and column_name = 'statut_paiement'
  ) then
    alter table public.commandes
      add column statut_paiement   text not null default 'non_payé',
      add column mode_paiement     text,
      add column date_encaissement date;

    -- Les triggers de répartition ne réagissent pas à ces colonnes
    update public.commandes
       set statut_paiement   = 'payé',
           date_encaissement = date_course
     where statut = 'livré';
  end if;
end $$;

alter table public.commandes drop constraint if exists commandes_statut_paiement_check;
alter table public.commandes add constraint commandes_statut_paiement_check
  check (statut_paiement in ('payé', 'non_payé'));

alter table public.commandes drop constraint if exists commandes_mode_paiement_check;
alter table public.commandes add constraint commandes_mode_paiement_check
  check (mode_paiement is null or mode_paiement in ('especes', 'momo_perso', 'momo_pay'));

-- Non payé → ni mode ni date ; payé → date obligatoire
-- (mode NULL toléré : courses reprises de l'historique)
alter table public.commandes drop constraint if exists commandes_paiement_coherent;
alter table public.commandes add constraint commandes_paiement_coherent
  check (
    (statut_paiement = 'non_payé' and mode_paiement is null and date_encaissement is null)
    or (statut_paiement = 'payé' and date_encaissement is not null)
  );

create index if not exists commandes_date_encaissement_idx
  on public.commandes (date_encaissement) where statut_paiement = 'payé';
create index if not exists commandes_impayes_idx
  on public.commandes (date_course) where statut_paiement = 'non_payé';

-- ─────────────────────────────────────────
-- Normalisation : la base garantit la cohérence, quel que soit
-- le chemin d'écriture (RPC, update direct, import futur)
-- • non payé → mode et date effacés
-- • payé sans date → date de la course à la création (saisie
--   après coup d'une course payée sur place), aujourd'hui ensuite
-- ─────────────────────────────────────────
create or replace function public.normaliser_paiement()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.statut_paiement = 'payé' then
    if new.date_encaissement is null then
      new.date_encaissement := case
        when tg_op = 'INSERT' then least(new.date_course, current_date)
        else current_date
      end;
    end if;
  else
    new.mode_paiement     := null;
    new.date_encaissement := null;
  end if;
  return new;
end;
$$;

drop trigger if exists before_commande_paiement on public.commandes;
create trigger before_commande_paiement
before insert or update of statut_paiement, mode_paiement, date_encaissement
on public.commandes
for each row execute function public.normaliser_paiement();

revoke execute on function public.normaliser_paiement() from public, anon, authenticated;

-- ─────────────────────────────────────────
-- creer_commande / modifier_commande : + paiement
-- (nouvelle signature → on supprime l'ancienne pour éviter deux
-- surcharges ambiguës côté PostgREST)
-- ─────────────────────────────────────────
drop function if exists public.creer_commande(
  text, text, numeric, uuid[], date, time, uuid, text, text, text, text, text);

create function public.creer_commande(
  p_adresse_depart    text,
  p_adresse_arrivee   text,
  p_prix_total        numeric,
  p_livreur_ids       uuid[],
  p_date_course       date    default null,
  p_heure_debut       time    default null,
  p_service_id        uuid    default null,
  p_nom_client        text    default null,
  p_telephone_client  text    default null,
  p_zone              text    default null,
  p_observations      text    default null,
  p_statut            text    default 'en_cours',
  p_statut_paiement   text    default 'non_payé',
  p_mode_paiement     text    default null
)
returns public.commandes
language plpgsql security invoker set search_path = '' as $$
declare
  v_cmd public.commandes;
begin
  if coalesce(cardinality(p_livreur_ids), 0) = 0 then
    raise exception 'Au moins un livreur est requis' using errcode = '22023';
  end if;
  if p_statut_paiement = 'payé' and p_mode_paiement is null then
    raise exception 'Mode de paiement requis pour une course payée' using errcode = '22023';
  end if;

  insert into public.commandes (
    adresse_depart, adresse_arrivee, prix_total, date_course, heure_debut,
    service_id, nom_client, telephone_client, zone, observations, statut,
    statut_paiement, mode_paiement
  ) values (
    p_adresse_depart, p_adresse_arrivee, p_prix_total,
    coalesce(p_date_course, current_date), p_heure_debut,
    p_service_id, p_nom_client, p_telephone_client, p_zone, p_observations,
    coalesce(p_statut, 'en_cours'),
    coalesce(p_statut_paiement, 'non_payé'), p_mode_paiement
  )
  returning * into v_cmd;

  insert into public.commandes_livreurs (commande_id, livreur_id)
  select distinct v_cmd.id, l from unnest(p_livreur_ids) as l;

  return v_cmd;
end;
$$;

drop function if exists public.modifier_commande(
  uuid, text, text, numeric, uuid[], text, date, time, uuid, text, text, text, text);

-- p_statut_paiement NULL = paiement inchangé.
-- Passer de « non payé » à « payé » exige un mode ; une course déjà
-- payée sans mode (historique) peut être modifiée sans en choisir un.
create function public.modifier_commande(
  p_id                uuid,
  p_adresse_depart    text,
  p_adresse_arrivee   text,
  p_prix_total        numeric,
  p_livreur_ids       uuid[],
  p_statut            text,
  p_date_course       date    default null,
  p_heure_debut       time    default null,
  p_service_id        uuid    default null,
  p_nom_client        text    default null,
  p_telephone_client  text    default null,
  p_zone              text    default null,
  p_observations      text    default null,
  p_statut_paiement   text    default null,
  p_mode_paiement     text    default null
)
returns public.commandes
language plpgsql security invoker set search_path = '' as $$
declare
  v_cmd    public.commandes;
  v_avant  text;
begin
  if coalesce(cardinality(p_livreur_ids), 0) = 0 then
    raise exception 'Au moins un livreur est requis' using errcode = '22023';
  end if;

  select statut_paiement into v_avant from public.commandes where id = p_id;
  if p_statut_paiement = 'payé' and v_avant = 'non_payé' and p_mode_paiement is null then
    raise exception 'Mode de paiement requis pour une course payée' using errcode = '22023';
  end if;

  update public.commandes set
    adresse_depart   = p_adresse_depart,
    adresse_arrivee  = p_adresse_arrivee,
    prix_total       = p_prix_total,
    statut           = p_statut,
    date_course      = coalesce(p_date_course, date_course),
    heure_debut      = coalesce(p_heure_debut, heure_debut),
    service_id       = p_service_id,
    nom_client       = p_nom_client,
    telephone_client = p_telephone_client,
    zone             = p_zone,
    observations     = p_observations,
    statut_paiement  = coalesce(p_statut_paiement, statut_paiement),
    mode_paiement    = coalesce(p_mode_paiement, mode_paiement)
  where id = p_id
  returning * into v_cmd;

  if not found then
    raise exception 'Course introuvable' using errcode = 'P0002';
  end if;

  delete from public.commandes_livreurs where commande_id = p_id;
  insert into public.commandes_livreurs (commande_id, livreur_id)
  select distinct p_id, l from unnest(p_livreur_ids) as l;

  return v_cmd;
end;
$$;

-- ─────────────────────────────────────────
-- Encaisser une ou plusieurs courses d'un coup (page Impayés)
-- Renvoie le nombre de courses passées à « payé ».
-- SECURITY INVOKER : un opérateur n'encaisse que ses courses (RLS).
-- ─────────────────────────────────────────
create or replace function public.marquer_paye(
  p_ids   uuid[],
  p_mode  text,
  p_date  date default null
)
returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  v_n integer;
begin
  if p_mode is null or p_mode not in ('especes', 'momo_perso', 'momo_pay') then
    raise exception 'Mode de paiement invalide' using errcode = '22023';
  end if;

  update public.commandes
     set statut_paiement   = 'payé',
         mode_paiement     = p_mode,
         date_encaissement = coalesce(p_date, current_date)
   where id = any (p_ids)
     and statut_paiement = 'non_payé';

  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- ─────────────────────────────────────────
-- stats_periode : caisse = argent reçu
-- Nouveaux champs :
--   encaisse      argent reçu sur la période (par date d'encaissement,
--                 courses annulées exclues)
--   par_mode      encaissé par mode de paiement
--   impayes       ce qui restait dû à la fin de la période : courses
--                 livrées jusqu'à p_to, non payées à cette date
--   nb_impayes    nombre de ces courses
-- Modifiés :
--   solde_reporte = encaissé − dépenses AVANT p_from
--   solde_cloture = solde_reporte + encaisse − dépenses
-- Inchangés : revenus (CA livré), benefice (CA − dépenses), parts, etc.
-- ─────────────────────────────────────────
create or replace function public.stats_periode(p_from date, p_to date)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  with
  cmd as (
    select c.id, c.statut, c.prix_total, c.service_id
    from public.commandes c
    where c.date_course between p_from and p_to
  ),
  liv as (
    select * from cmd where statut = 'livré'
  ),
  enc as (
    select c.prix_total, c.mode_paiement
    from public.commandes c
    where c.statut_paiement = 'payé'
      and c.statut <> 'annulé'
      and c.date_encaissement between p_from and p_to
  ),
  imp as (
    select c.prix_total
    from public.commandes c
    where c.statut = 'livré'
      and c.date_course <= p_to
      and (c.statut_paiement = 'non_payé' or c.date_encaissement > p_to)
  ),
  dep as (
    select d.categorie, d.montant
    from public.depenses d
    where d.date_depense between p_from and p_to
  ),
  rep as (
    select r.*
    from public.repartition_financiere r
    join liv on liv.id = r.commande_id
  ),
  nb_liv as (
    select cl.commande_id, count(*) as n
    from public.commandes_livreurs cl
    join liv on liv.id = cl.commande_id
    group by cl.commande_id
  ),
  tot as (
    select
      (select count(*) from cmd)                                   as courses_total,
      (select count(*) from liv)                                   as courses_livrees,
      (select count(*) from cmd where statut = 'en_cours')         as courses_en_cours,
      (select count(*) from cmd where statut = 'en_attente')       as courses_en_attente,
      (select count(*) from cmd where statut = 'annulé')           as courses_annulees,
      (select coalesce(sum(prix_total), 0) from liv)               as revenus,
      (select coalesce(sum(prix_total), 0) from enc)               as encaisse,
      (select coalesce(sum(prix_total), 0) from imp)               as impayes,
      (select count(*) from imp)                                   as nb_impayes,
      (select count(*) from dep)                                   as nb_depenses,
      (select coalesce(sum(montant), 0) from dep)                  as depenses,
      (select coalesce(sum(part_livreur), 0)    from rep)          as part_livreurs,
      (select coalesce(sum(part_carburant), 0)  from rep)          as part_carburant,
      (select coalesce(sum(part_entreprise), 0) from rep)          as part_entreprise,
      coalesce((select sum(c.prix_total) from public.commandes c
                where c.statut_paiement = 'payé' and c.statut <> 'annulé'
                  and c.date_encaissement < p_from), 0)
      - coalesce((select sum(d.montant) from public.depenses d
                  where d.date_depense < p_from), 0)               as solde_reporte
  )
  select jsonb_build_object(
    'courses_total',      tot.courses_total,
    'courses_livrees',    tot.courses_livrees,
    'courses_en_cours',   tot.courses_en_cours,
    'courses_en_attente', tot.courses_en_attente,
    'courses_annulees',   tot.courses_annulees,
    'revenus',            tot.revenus,
    'encaisse',           tot.encaisse,
    'impayes',            tot.impayes,
    'nb_impayes',         tot.nb_impayes,
    'nb_depenses',        tot.nb_depenses,
    'depenses',           tot.depenses,
    'benefice',           tot.revenus - tot.depenses,
    'part_livreurs',      tot.part_livreurs,
    'part_carburant',     tot.part_carburant,
    'part_entreprise',    tot.part_entreprise,
    'solde_reporte',      tot.solde_reporte,
    'solde_cloture',      tot.solde_reporte + tot.encaisse - tot.depenses,

    'par_mode', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'mode', m.mode_paiement, 'nb', m.n, 'montant', m.total)
             order by m.total desc), '[]'::jsonb)
      from (select mode_paiement, count(*) as n, sum(prix_total) as total
            from enc group by mode_paiement) m
    ),

    'par_service', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'service_id', s.service_id, 'courses', s.n, 'revenus', s.total)
             order by s.total desc), '[]'::jsonb)
      from (select service_id, count(*) as n, sum(prix_total) as total
            from liv group by service_id) s
    ),

    'par_categorie', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'categorie', x.categorie, 'nb', x.n, 'montant', x.total)
             order by x.total desc), '[]'::jsonb)
      from (select categorie, count(*) as n, sum(montant) as total
            from dep group by categorie) x
    ),

    'par_livreur', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'livreur_id', l.livreur_id, 'courses', l.courses,
               'revenus', l.revenus, 'part', l.part)
             order by l.courses desc), '[]'::jsonb)
      from (
        select
          cl.livreur_id,
          count(*)                                          as courses,
          round(sum(liv.prix_total / nb.n))                 as revenus,
          round(sum(coalesce(rep.part_livreur, 0) / nb.n))  as part
        from public.commandes_livreurs cl
        join liv           on liv.id = cl.commande_id
        join nb_liv nb     on nb.commande_id = cl.commande_id
        left join rep      on rep.commande_id = cl.commande_id
        group by cl.livreur_id
      ) l
    )
  )
  from tot;
$$;

-- ─────────────────────────────────────────
-- serie_periode : + colonne encaisse (courbe de caisse)
-- (type de retour modifié → drop obligatoire)
-- ─────────────────────────────────────────
drop function if exists public.serie_periode(date, date, text);

create function public.serie_periode(
  p_from date,
  p_to   date,
  p_pas  text default 'jour'
)
returns table (periode date, revenus numeric, depenses numeric, encaisse numeric)
language sql stable security invoker set search_path = '' as $$
  with
  pas as (
    select
      case when p_pas = 'mois' then date_trunc('month', p_from)::date else p_from end as debut,
      case when p_pas = 'mois' then interval '1 month' else interval '1 day' end      as duree
  ),
  periodes as (
    select g::date as debut, (g + pas.duree)::date as fin
    from pas, generate_series(pas.debut::timestamp, p_to::timestamp, pas.duree) as g
  )
  select
    p.debut,
    coalesce((select sum(c.prix_total) from public.commandes c
              where c.statut = 'livré'
                and c.date_course >= p.debut and c.date_course < p.fin), 0),
    coalesce((select sum(d.montant) from public.depenses d
              where d.date_depense >= p.debut and d.date_depense < p.fin), 0),
    coalesce((select sum(c.prix_total) from public.commandes c
              where c.statut_paiement = 'payé' and c.statut <> 'annulé'
                and c.date_encaissement >= p.debut and c.date_encaissement < p.fin), 0)
  from periodes p
  order by p.debut;
$$;

-- ─────────────────────────────────────────
-- Droits : utilisateurs connectés uniquement (le RLS fait le reste)
-- ─────────────────────────────────────────
do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = any (array[
        'creer_commande', 'modifier_commande', 'marquer_paye',
        'stats_periode', 'serie_periode'
      ])
  loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
