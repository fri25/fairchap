# Backend Supabase — FaiChap

`database/schema.sql` est le schéma **v1** (point de départ).
`migrations/20261102010145_remote_schema.sql` est la photo du schéma réel de production
(`db pull` du 2 novembre 2026). Les évolutions suivent dans `migrations/`, à appliquer **dans l'ordre** :

| Fichier | Contenu |
|---|---|
| `…020000_alignement_schema.sql` | colonnes `objectif_ca`, `solde_reporte`, `solde_cloture` ; contrainte des % de service corrigée ; prix ≥ 0 ; `updated_at` automatique |
| `…020001_securite_roles_rls.sql` | `est_actif()` / `est_admin()`, profil créé à l'inscription, RLS par rôle |
| `…020002_triggers_metier.sql` | répartition (SECURITY DEFINER, somme exacte, suppression si annulée), historique des %, `cree_par` forcé |
| `…020003_rpc.sql` | `creer_commande`, `modifier_commande`, `stats_periode`, `serie_periode`, `clients_stats` |
| `…020004_acces_operateurs.sql` | cloisonnement : chaque opérateur ne voit que ses courses et dépenses ; `suggestions_saisie` (autocomplétion) |
| `…020005_ca_livreur_partage.sql` | CA d'une course à plusieurs livreurs divisé entre eux (somme des CA livreurs = CA réel) |
| `20261211000000_paiements.sql` | statut payé / non payé, mode et date d'encaissement ; caisse sur l'encaissé ; `marquer_paye` |
| `20261214000000_saisie_import.sql` | service par défaut (`parametres.service_defaut_id`), `tarif_habituel` (montant habituel d'un trajet), `doublons_import` et `importer_commandes` (import CSV groupé, tout ou rien) |
| `20261215000000_contexte_ia.sql` | `contexte_ia(du, au)` : résumé chiffré pour l'assistant IA (admin uniquement, aucun téléphone) |

Les migrations sont idempotentes : elles peuvent être rejouées sans erreur.

> ⚠️ **Ordre de déploiement** : le front actuel appelle ces fonctions (`creer_commande`,
> `stats_periode`, `suggestions_saisie`…). Appliquer **toutes les migrations avant** de mettre
> le nouveau front en ligne, sinon le dashboard affichera des erreurs serveur.

## Qui peut faire quoi

| | Admin | Opérateur actif | Compte inactif / sans profil | Non connecté |
|---|---|---|---|---|
| Courses, dépenses | toutes | **les siennes uniquement** (`cree_par`) | ✘ | ✘ |
| Livreurs, services, paramètres | lecture + écriture | lecture (formulaires) | ✘ | ✘ |
| Charges, statistiques, historique, équipe | ✔ | ✘ | ✘ | ✘ |
| Suggestions de saisie (noms, téléphones, lieux) | ✔ | ✔ (tous clients, sans montants) | ✘ | ✘ |
| Répartition, historique | calculés par la base uniquement | | | |

Les statistiques (`stats_periode`, `serie_periode`, `clients_stats`) s'exécutent avec les droits
de l'appelant : un opérateur n'obtient que les chiffres de ses propres courses.

**Solde** : `solde_cloture = solde_reporte + CA − dépenses` de la période ; le solde de clôture
d'un mois est le solde reporté du mois suivant (cumul depuis le début = caisse théorique).
Il est recalculé à chaque appel : aucune clôture à lancer, une correction passée se répercute partout.

## Appliquer en production

1. **Sauvegarder** : Dashboard Supabase → *Database → Backups*, ou un export SQL.
   Offre gratuite : coller `sauvegarde/1_copie_avant_paiements.sql` dans le SQL Editor (copie
   des tables dans un schéma `sauvegarde`, invisible depuis l'API). En cas de problème après la
   migration paiements : `sauvegarde/2_annuler_paiements.sql`.
   Migration saisie / import (ajouts seulement) : `sauvegarde/3_annuler_saisie_import.sql`.
2. `npx supabase@2 db push --linked` (vérifier avant avec `--dry-run`).
3. Vérifier qu'au moins un admin existe et l'activer si besoin :
   ```sql
   update public.profils set role = 'admin', actif = true
   where id = (select id from auth.users where email = 'ton-email@exemple.com');
   ```
4. Les comptes **qui existaient sans profil** ont été créés **inactifs**. Les lister et activer les légitimes :
   ```sql
   select u.email, p.nom, p.role, p.actif
   from public.profils p join auth.users u on u.id = p.id
   order by p.actif, u.email;

   update public.profils set actif = true
   where id = (select id from auth.users where email = 'operateur@exemple.com');
   ```
5. *Authentication → Sign In / Providers* : **désactiver les inscriptions publiques** (accès sur invitation).
   Un nouvel utilisateur invité reçoit automatiquement un profil `operateur` actif.

6. Mettre en ligne le nouveau front (`dashboard.html`, `assets/`).

## Supabase CLI

`supabase init` et `link` sont faits (`--project-ref upbeyozsglyjryqpgray`).

```bash
npx supabase@2 migration list --linked     # état local / production
npx supabase@2 db push --linked --dry-run  # ce qui serait appliqué
npx supabase@2 db push --linked            # appliquer
```

Toute nouvelle évolution : `npx supabase@2 migration new <nom>`, jamais de modification directe
dans le SQL Editor (sinon refaire un `db pull`).

## Assistant IA (Edge Function `assistant`)

Code : `functions/assistant/` (`index.ts` point d'entrée, `routeur.ts` bascule entre IA gratuites,
`pseudo.ts` remplacement des noms de clients par des codes, `prompts.ts` consignes,
`transcription.ts` vocaux → texte).

| Usage | Qui | Ce qui part vers l'IA |
|---|---|---|
| Questions et rapports | admin | les chiffres de `contexte_ia` ; noms de clients remplacés par `Client#N`, aucun téléphone |
| Notes → courses (import) | tout membre actif | le texte collé tel quel + noms des services et livreurs |
| Vocaux (débrief dicté, vocal WhatsApp, question au micro) | tout membre actif | l'audio, transcrit par Groq Whisper (sinon Mistral Voxtral) ; le texte suit ensuite le circuit ci-dessus |

Mise en place :

1. Appliquer la migration `20261215000000_contexte_ia.sql` (`db push`, comme les autres).
2. Ajouter les secrets (*Dashboard → Edge Functions → Secrets*, ou en ligne de commande) :
   ```bash
   npx supabase@2 secrets set GEMINI_API_KEY=... GROQ_API_KEY=... MISTRAL_API_KEY=...
   # facultatif : modèles et ordre de bascule
   npx supabase@2 secrets set GEMINI_MODEL=... GROQ_MODEL=... IA_ORDRE=gemini,groq,mistral,cerebras,openrouter
   ```
   Fournisseurs reconnus : `gemini`, `groq`, `mistral`, `cerebras`, `openrouter`
   (secrets `XXX_API_KEY` et, facultatif, `XXX_MODEL`). Un fournisseur sans clé est ignoré.
3. Déployer la fonction : `npx supabase@2 functions deploy assistant`
4. Tester : menu *Assistant IA* (admin) → « Combien on a encaissé ce mois-ci ? ».
   Les journaux (*Edge Functions → assistant → Logs*) indiquent quelle IA a répondu ou refusé
   (`[ia] Gemini 429 …` = quota atteint, la suivante a pris le relais).

Si une IA retire le modèle par défaut (erreur 400/404 dans les journaux), mettre un modèle
actuel de sa console dans le secret `XXX_MODEL` : pas besoin de redéployer.

**Vocaux** : utilisent les mêmes clés `GROQ_API_KEY` (Whisper, prioritaire) et `MISTRAL_API_KEY`
(Voxtral, secours). Facultatif : `GROQ_AUDIO_MODEL`, `MISTRAL_AUDIO_MODEL`,
`TRANSCRIPTION_ORDRE=groq,mistral`. Limite : 20 Mo par vocal (enregistrement coupé à 10 min).
L'enregistrement au micro demande une page en HTTPS (Netlify) ou `localhost`.
La lecture à voix haute des réponses (« Écouter ») utilise la voix du navigateur : rien n'est envoyé.
