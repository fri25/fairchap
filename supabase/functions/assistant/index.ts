// ══════════════════════════════════════
// EDGE FUNCTION « assistant »
// Trois usages, appelés depuis le tableau de bord :
//   • question : l'admin pose une question sur l'activité
//   • rapport  : l'admin demande un rapport rédigé sur une période
//   • notes    : un membre colle des notes (WhatsApp…) → courses
//                prêtes pour l'aperçu d'import
//   • transcrire : un vocal (enregistré ou fichier WhatsApp) → texte,
//                envoyé en multipart/form-data (champ « audio »)
// Les clés des IA restent ici (secrets Supabase), jamais dans le site.
// Les données passent par les droits de l'utilisateur connecté (RLS).
// ══════════════════════════════════════

import { createClient } from 'npm:@supabase/supabase-js@2';
import { demanderIA, ToutesIndisponibles, type Message } from './routeur.ts';
import { Pseudonymes } from './pseudo.ts';
import { promptQuestion, promptRapport, promptNotes, lireJsonNotes } from './prompts.ts';
import { transcrire, nomFichierAudio, TAILLE_MAX } from './transcription.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const env = (k: string) => Deno.env.get(k);

function repondre(corps: unknown, statut = 200) {
  return new Response(JSON.stringify(corps), {
    status: statut,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}
const erreur = (message: string, statut: number, extra: Record<string, unknown> = {}) =>
  repondre({ erreur: message, ...extra }, statut);

const estDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return erreur('Méthode non autorisée', 405);

  // ── Utilisateur connecté et actif ──
  const auth = req.headers.get('Authorization') ?? '';
  const sb = createClient(env('SUPABASE_URL')!, env('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  });
  const { data: { user } } = await sb.auth.getUser(auth.replace(/^Bearer\s+/i, ''));
  if (!user) return erreur('Non connecté', 401);
  const { data: profil } = await sb.from('profils').select('role, actif').eq('id', user.id).maybeSingle();
  if (!profil?.actif) return erreur('Compte non activé', 403);
  const admin = profil.role === 'admin';

  // ════════ VOCAL → TEXTE (tout membre actif) ════════
  if ((req.headers.get('content-type') || '').includes('multipart/form-data')) {
    try {
      const form = await req.formData();
      const audio = form.get('audio');
      if (!(audio instanceof File) || !audio.size) return erreur('Aucun vocal reçu', 400);
      if (audio.size > TAILLE_MAX) return erreur('Vocal trop long (20 Mo maximum, environ 20 minutes) : découpez-le', 413);

      // Noms propres connus, pour aider la transcription à bien les écrire
      const [{ data: services }, { data: livreurs }] = await Promise.all([
        sb.from('services').select('nom_service').eq('actif', true),
        sb.from('livreurs').select('nom, prenom').eq('actif', true),
      ]);
      const vocabulaire = 'Débrief de courses de livraison à moto, montants en FCFA, payé, non payé, espèces, mobile money, MoMo Pay. '
        + [...(livreurs || []).map((l) => [l.prenom, l.nom].filter(Boolean).join(' ')),
           ...(services || []).map((s) => s.nom_service)].join(', ');

      const r = await transcrire(audio, nomFichierAudio(audio.name || '', audio.type || ''), env, vocabulaire);
      return repondre({ texte: r.texte, fournisseur: r.fournisseur });
    } catch (e) {
      if (e instanceof ToutesIndisponibles) {
        if (e.essais.length && e.essais.every((x) => x.statut === 'rien entendu')) {
          return erreur('Aucune parole détectée dans le vocal', 422);
        }
        return erreur(e.essais.length
          ? 'La transcription des vocaux est indisponible pour le moment (quotas gratuits atteints ou panne). Réessayez dans quelques minutes, ou tapez le texte.'
          : 'Transcription non configurée : ajoutez GROQ_API_KEY (ou MISTRAL_API_KEY) dans les secrets Supabase.',
          503, { essais: e.essais });
      }
      console.error('[assistant/vocal]', e);
      return erreur('Vocal illisible', 400);
    }
  }

  let corps: Record<string, unknown>;
  try { corps = await req.json(); } catch { return erreur('Requête illisible', 400); }
  const mode = corps.mode;

  try {
    // ════════ NOTES → COURSES (tout membre actif) ════════
    if (mode === 'notes') {
      const notes = String(corps.notes ?? '').trim();
      if (!notes) return erreur('Collez d\'abord vos notes', 400);
      if (notes.length > 15000) return erreur('Notes trop longues (15 000 caractères maximum) : découpez-les', 400);

      const [{ data: services }, { data: livreurs }, { data: params }] = await Promise.all([
        sb.from('services').select('id, nom_service').eq('actif', true),
        sb.from('livreurs').select('nom, prenom').eq('actif', true),
        sb.from('parametres').select('service_defaut_id').eq('id', 1).maybeSingle(),
      ]);
      const defaut = services?.find((s) => s.id === params?.service_defaut_id)?.nom_service ?? '';
      const messages: Message[] = [
        { role: 'system', content: promptNotes({
            aujourdhui: new Date().toISOString().slice(0, 10),
            services: (services || []).map((s) => s.nom_service),
            serviceDefaut: defaut,
            livreurs: (livreurs || []).map((l) => [l.nom, l.prenom].filter(Boolean).join(' ')),
          }) },
        { role: 'user', content: notes },
      ];
      const r = await demanderIA(messages, env, {
        temperature: 0, maxTokens: 6000, valider: (t) => lireJsonNotes(t) !== null,
      });
      const res = lireJsonNotes(r.texte)!;
      return repondre({ courses: res.courses, remarques: res.remarques, fournisseur: r.fournisseur });
    }

    // ════════ QUESTION / RAPPORT (administrateur) ════════
    if (mode === 'question' || mode === 'rapport') {
      if (!admin) return erreur('Réservé à l\'administrateur', 403);
      const annee = new Date().getFullYear();
      const du = estDate(corps.du) ? corps.du : `${annee}-01-01`;
      const au = estDate(corps.au) ? corps.au : `${annee}-12-31`;

      const { data: ctx, error } = await sb.rpc('contexte_ia', { p_from: du, p_to: au });
      if (error) return erreur('Lecture des chiffres impossible : ' + error.message, 500);

      const pseudo = new Pseudonymes();
      const contexte = JSON.stringify(pseudo.masquerContexte(ctx));

      let messages: Message[];
      if (mode === 'question') {
        const historique = Array.isArray(corps.messages) ? corps.messages.slice(-12) : [];
        const propres = historique
          .filter((m): m is Message =>
            !!m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
          .map((m) => ({ role: m.role, content: pseudo.masquerTexte(m.content.slice(0, 4000)) }));
        if (!propres.length || propres[propres.length - 1].role !== 'user') {
          return erreur('Posez une question', 400);
        }
        messages = [{ role: 'system', content: promptQuestion(contexte) }, ...propres];
      } else {
        const type = ['mensuel', 'annuel'].includes(String(corps.type)) ? String(corps.type) : 'periode';
        messages = [
          { role: 'system', content: promptRapport(contexte) },
          { role: 'user', content: `Rédige le rapport ${type === 'periode' ? 'de la période' : type} du ${du} au ${au}.` },
        ];
      }

      const r = await demanderIA(messages, env, { temperature: 0.2, maxTokens: mode === 'rapport' ? 3500 : 1500 });
      return repondre({ reponse: pseudo.restaurer(r.texte), fournisseur: r.fournisseur, du, au });
    }

    return erreur('Mode inconnu', 400);
  } catch (e) {
    if (e instanceof ToutesIndisponibles) {
      const configure = e.essais.length > 0;
      return erreur(
        configure
          ? 'Toutes les IA sont indisponibles pour le moment (quotas gratuits atteints ou panne). Réessayez dans quelques minutes.'
          : 'Aucune IA configurée : ajoutez au moins une clé (ex. GEMINI_API_KEY) dans les secrets Supabase.',
        503, { essais: e.essais });
    }
    console.error('[assistant]', e);
    return erreur('Erreur interne de l\'assistant', 500);
  }
});
