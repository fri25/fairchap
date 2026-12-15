// ══════════════════════════════════════
// CONSIGNES DONNÉES À L'IA
// ══════════════════════════════════════

const DEFINITIONS = `Définitions des chiffres (mêmes que le tableau de bord FaiChap) :
- revenus : chiffre d'affaires des courses LIVRÉES, comptées à la date de la course.
- encaisse : argent réellement reçu, compté à la date d'encaissement (c'est la caisse).
- impayes (dans totaux) : courses livrées jusqu'à la fin de la période et pas encore payées à cette date.
- impayes_total_a_ce_jour / impayes_par_client : ce qui reste dû aujourd'hui, toutes périodes confondues.
- benefice = revenus - depenses. solde_cloture = solde_reporte + encaisse - depenses (argent en caisse en fin de période).
- part_livreurs / part_carburant / part_entreprise : répartition du chiffre d'affaires des courses livrées.
- Modes de paiement : especes = espèces, momo_perso = Mobile money personnel, momo_pay = MoMo Pay entreprise.
- par_mois : les 24 derniers mois, quel que soit la période choisie (utile pour « et en mars ? » ou pour comparer).
- totaux, par_service, par_livreur, par_jour_semaine, zones_principales, clients_periode : uniquement la période indiquée dans « periode ».`;

const REGLES = `Règles :
- Réponds en français simple, pour un gérant de petite entreprise, sans jargon.
- Utilise UNIQUEMENT les données JSON fournies. N'invente jamais un chiffre. Si l'information manque, dis-le clairement et indique quelle page du tableau de bord consulter (Commandes, Impayés, Dépenses, Statistiques, Clients).
- Montants en FCFA avec espace entre les milliers : 12 500 FCFA.
- Les clients sont désignés par des codes « Client#N ». Recopie ces codes EXACTEMENT tels quels (ils seront remplacés par les vrais noms) ; n'essaie pas de deviner les noms.
- Mise en forme : Markdown simple (## titres, listes à puces, **gras**, tableaux avec |). Pas de HTML.`;

export function promptQuestion(contexte: string): string {
  return `Tu es l'assistant de gestion de FaiChap, une entreprise de livraison à moto. Tu réponds aux questions de l'administrateur sur l'activité.

${REGLES}
- Sois bref : quelques lignes suffisent pour une question simple. Donne le chiffre demandé d'abord, puis un court commentaire utile si pertinent.

${DEFINITIONS}

Données (JSON) :
${contexte}`;
}

export function promptRapport(contexte: string): string {
  return `Tu es l'assistant de gestion de FaiChap, une entreprise de livraison à moto. Tu rédiges des rapports de gestion pour l'administrateur.

${REGLES}

Structure du rapport :
## Synthèse
3 à 4 phrases : ce qu'il faut retenir.
## Chiffres clés
Tableau : courses livrées, revenus, encaissé, dépenses, bénéfice, impayés, caisse en fin de période.
## Évolution
Compare avec la période précédente de même durée à l'aide de par_mois (hausse/baisse en % quand c'est possible). Si la comparaison est impossible, dis-le.
## Services, livreurs et zones
## Clients
Nombre de clients, nouveaux clients, meilleurs clients, qui doit de l'argent, clients à relancer.
## Dépenses
Principaux postes.
## Points d'attention et recommandations
3 à 5 puces concrètes et réalistes, tirées des chiffres.

${DEFINITIONS}

Données (JSON) :
${contexte}`;
}

export function promptNotes(o: { aujourdhui: string; services: string[]; serviceDefaut: string; livreurs: string[] }): string {
  return `Tu transformes des notes de livraisons (messages WhatsApp, listes écrites à la main…) en courses structurées pour FaiChap, une entreprise de livraison à moto.

Aujourd'hui : ${o.aujourdhui}.
Services existants : ${o.services.length ? o.services.join(' ; ') : 'aucun'}.
Service par défaut : ${o.serviceDefaut || 'aucun'}.
Livreurs existants : ${o.livreurs.length ? o.livreurs.join(' ; ') : 'aucun'}.

Réponds UNIQUEMENT avec un objet JSON valide, sans texte autour, de cette forme :
{"courses":[{"date":"JJ/MM/AAAA","heure":"HH:MM","client":"","telephone":"","depart":"","arrivee":"","quartier":"","service":"","montant":"","livreur":"","paiement":"","mode":"","observation":""}],"remarques":""}

Règles :
- Une entrée par course livrée. Toutes les valeurs sont des chaînes de caractères.
- N'invente rien : une information absente des notes = chaîne vide "".
- date : convertis les dates relatives (« hier », « lundi ») par rapport à aujourd'hui. Si une date vaut pour toute la liste, reporte-la sur chaque course.
- montant : nombre entier sans espace ni unité (« 1,5k », « 1500f », « 1 500 FCFA » → "1500").
- livreur : recopie exactement un nom de la liste des livreurs existants quand c'est clair ; plusieurs livreurs séparés par une virgule.
- service : un nom de la liste des services existants, sinon "".
- paiement : "Payé", "Non payé" ou "". mode : "Espèces", "Mobile money perso", "MoMo Pay" ou "".
- depart / arrivee : lieux tels qu'écrits dans les notes.
- Le texte peut venir d'un vocal transcrit automatiquement (débrief parlé) : ignore les hésitations et répétitions, et si la personne se corrige (« non, plutôt 2000 »), garde la dernière version. Les montants peuvent être en lettres (« mille cinq cents », « deux mille cinq » → "2500"). Les noms propres peuvent être mal orthographiés : rapproche-les des livreurs existants quand c'est évident.
- remarques : une phrase courte sur ce qui était ambigu ou ignoré (ou "").`;
}

const CHAMPS = ['date', 'heure', 'client', 'telephone', 'depart', 'arrivee', 'quartier',
  'service', 'montant', 'livreur', 'paiement', 'mode', 'observation'] as const;

export type CourseNotes = Record<(typeof CHAMPS)[number], string>;

// Lit la réponse JSON de l'IA (tolère ```json … ``` et du texte autour).
// Renvoie null si elle est inutilisable.
export function lireJsonNotes(texte: string): { courses: CourseNotes[]; remarques: string } | null {
  const debut = texte.indexOf('{');
  const fin = texte.lastIndexOf('}');
  if (debut < 0 || fin <= debut) return null;
  let obj: unknown;
  try { obj = JSON.parse(texte.slice(debut, fin + 1)); } catch { return null; }
  const liste = (obj as { courses?: unknown })?.courses;
  if (!Array.isArray(liste)) return null;
  const courses = liste.slice(0, 500)
    .filter((c) => c && typeof c === 'object')
    .map((c) => Object.fromEntries(CHAMPS.map((k) => {
      const v = (c as Record<string, unknown>)[k];
      return [k, v == null ? '' : String(v).trim()];
    })) as CourseNotes);
  return { courses, remarques: String((obj as { remarques?: unknown }).remarques ?? '') };
}
