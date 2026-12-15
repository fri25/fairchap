// ══════════════════════════════════════
// ROUTEUR D'IA GRATUITES
// Essaie les fournisseurs dans l'ordre de IA_ORDRE. Si l'un répond
// « quota atteint » (429), est en panne (5xx) ou trop lent, on passe
// au suivant et on le met de côté quelques instants.
// Tous parlent le format « compatible OpenAI » : seuls l'adresse,
// la clé et le modèle changent.
// ══════════════════════════════════════

export type Message = { role: 'system' | 'user' | 'assistant'; content: string };

type Fournisseur = {
  nom: string;
  url: string;
  cle: string;        // nom du secret contenant la clé
  modele: string;     // nom du secret contenant le modèle
  modeleDefaut: string;
  entetes?: Record<string, string>;
};

// Modèles par défaut : à remplacer par le secret XXX_MODEL si le
// fournisseur les retire (voir la liste des modèles de sa console).
export const FOURNISSEURS: Record<string, Fournisseur> = {
  gemini: {
    nom: 'Gemini',
    url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    cle: 'GEMINI_API_KEY', modele: 'GEMINI_MODEL', modeleDefaut: 'gemini-2.5-flash',
  },
  groq: {
    nom: 'Groq',
    url: 'https://api.groq.com/openai/v1/chat/completions',
    cle: 'GROQ_API_KEY', modele: 'GROQ_MODEL', modeleDefaut: 'llama-3.3-70b-versatile',
  },
  mistral: {
    nom: 'Mistral',
    url: 'https://api.mistral.ai/v1/chat/completions',
    cle: 'MISTRAL_API_KEY', modele: 'MISTRAL_MODEL', modeleDefaut: 'mistral-small-latest',
  },
  cerebras: {
    nom: 'Cerebras',
    url: 'https://api.cerebras.ai/v1/chat/completions',
    cle: 'CEREBRAS_API_KEY', modele: 'CEREBRAS_MODEL', modeleDefaut: 'llama-3.3-70b',
  },
  openrouter: {
    nom: 'OpenRouter',
    url: 'https://openrouter.ai/api/v1/chat/completions',
    cle: 'OPENROUTER_API_KEY', modele: 'OPENROUTER_MODEL',
    modeleDefaut: 'meta-llama/llama-3.3-70b-instruct:free',
    entetes: { 'X-Title': 'FaiChap' },
  },
};

const ORDRE_DEFAUT = 'gemini,groq,mistral,cerebras,openrouter';
const DELAI_MS = 45_000;

// Fournisseurs mis de côté : nom → heure (ms) à partir de laquelle réessayer.
// Gardé en mémoire tant que la fonction reste « chaude ».
const enPause = new Map<string, number>();

export type Essai = { fournisseur: string; statut: number | string };
export type Reponse = { texte: string; fournisseur: string; modele: string; essais: Essai[] };

export class ToutesIndisponibles extends Error {
  essais: Essai[];
  constructor(essais: Essai[]) {
    super('Aucune IA disponible pour le moment');
    this.essais = essais;
  }
}

type Options = {
  temperature?: number;
  maxTokens?: number;
  // Vérifie la réponse ; renvoie false pour passer au fournisseur suivant
  // (ex. JSON attendu mais illisible).
  valider?: (texte: string) => boolean;
};

export async function demanderIA(
  messages: Message[],
  env: (k: string) => string | undefined,
  opts: Options = {},
  fetchFn: typeof fetch = fetch,
): Promise<Reponse> {
  const ordre = (env('IA_ORDRE') || ORDRE_DEFAUT)
    .split(',').map((s) => s.trim().toLowerCase()).filter((s) => FOURNISSEURS[s]);
  const essais: Essai[] = [];

  for (const id of ordre) {
    const f = FOURNISSEURS[id];
    const cle = env(f.cle);
    if (!cle) continue;                              // fournisseur non configuré
    if ((enPause.get(id) ?? 0) > Date.now()) {
      essais.push({ fournisseur: f.nom, statut: 'en pause' });
      continue;
    }
    const modele = env(f.modele) || f.modeleDefaut;

    let res: Response;
    try {
      res = await fetchFn(f.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cle}`, ...(f.entetes || {}) },
        body: JSON.stringify({
          model: modele,
          messages,
          temperature: opts.temperature ?? 0.2,
          max_tokens: opts.maxTokens ?? 2000,
        }),
        signal: AbortSignal.timeout(DELAI_MS),
      });
    } catch (e) {
      essais.push({ fournisseur: f.nom, statut: (e as Error).name === 'TimeoutError' ? 'trop lent' : 'injoignable' });
      enPause.set(id, Date.now() + 30_000);
      continue;
    }

    if (!res.ok) {
      essais.push({ fournisseur: f.nom, statut: res.status });
      const detail = await res.text().catch(() => '');
      console.warn(`[ia] ${f.nom} ${res.status} ${detail.slice(0, 300)}`);
      if (res.status === 429) {
        // Quota atteint : on respecte Retry-After s'il est donné (max 1 h)
        const apres = Number(res.headers.get('retry-after')) || 60;
        enPause.set(id, Date.now() + Math.min(apres, 3600) * 1000);
      } else if (res.status >= 500) {
        enPause.set(id, Date.now() + 30_000);
      } else if (res.status === 401 || res.status === 403) {
        enPause.set(id, Date.now() + 10 * 60_000);   // clé refusée : inutile d'insister
      }
      continue;                                      // 400/404 (modèle inconnu…) : suivant
    }

    const data = await res.json().catch(() => null);
    const texte: string = data?.choices?.[0]?.message?.content?.trim?.() ?? '';
    if (!texte || (opts.valider && !opts.valider(texte))) {
      essais.push({ fournisseur: f.nom, statut: 'réponse inutilisable' });
      continue;
    }
    essais.push({ fournisseur: f.nom, statut: 200 });
    return { texte, fournisseur: f.nom, modele, essais };
  }

  throw new ToutesIndisponibles(essais);
}

// Pour les tests
export function _viderPauses() { enPause.clear(); }
