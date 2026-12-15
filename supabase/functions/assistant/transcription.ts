// ══════════════════════════════════════
// VOCAUX → TEXTE
// Même principe que le routeur : on essaie les fournisseurs dans
// l'ordre de TRANSCRIPTION_ORDRE et on passe au suivant si l'un
// est saturé (429), en panne ou trop lent.
//   • Groq    : Whisper large v3 turbo (gratuit, très rapide)
//   • Mistral : Voxtral mini (gratuit en offre « Experiment »)
// Les clés sont les mêmes que pour le texte (GROQ_API_KEY, MISTRAL_API_KEY).
// ══════════════════════════════════════

import type { Essai } from './routeur.ts';
import { ToutesIndisponibles } from './routeur.ts';

type FournisseurAudio = { nom: string; url: string; cle: string; modele: string; modeleDefaut: string; prompt: boolean };

export const FOURNISSEURS_AUDIO: Record<string, FournisseurAudio> = {
  groq: {
    nom: 'Groq Whisper',
    url: 'https://api.groq.com/openai/v1/audio/transcriptions',
    cle: 'GROQ_API_KEY', modele: 'GROQ_AUDIO_MODEL', modeleDefaut: 'whisper-large-v3-turbo',
    prompt: true,
  },
  mistral: {
    nom: 'Mistral Voxtral',
    url: 'https://api.mistral.ai/v1/audio/transcriptions',
    cle: 'MISTRAL_API_KEY', modele: 'MISTRAL_AUDIO_MODEL', modeleDefaut: 'voxtral-mini-latest',
    prompt: false,
  },
};

const ORDRE_DEFAUT = 'groq,mistral';
const DELAI_MS = 90_000;
export const TAILLE_MAX = 20 * 1024 * 1024;   // 20 Mo (Groq gratuit : 25 Mo)

const enPause = new Map<string, number>();

// Les vocaux WhatsApp sont en .opus (Ogg) : Whisper les lit sous le nom .ogg.
export function nomFichierAudio(nom: string, type: string): string {
  const ext = (nom.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
  if (ext === 'opus' || ext === 'oga') return 'vocal.ogg';
  if (['ogg', 'webm', 'mp3', 'mp4', 'm4a', 'wav', 'flac', 'mpeg', 'mpga', 'aac'].includes(ext)) return `vocal.${ext}`;
  if (type.includes('webm')) return 'vocal.webm';
  if (type.includes('ogg') || type.includes('opus')) return 'vocal.ogg';
  if (type.includes('mp4') || type.includes('aac') || type.includes('m4a')) return 'vocal.m4a';
  if (type.includes('mpeg') || type.includes('mp3')) return 'vocal.mp3';
  if (type.includes('wav')) return 'vocal.wav';
  return 'vocal.webm';
}

export async function transcrire(
  audio: Blob,
  nomFichier: string,
  env: (k: string) => string | undefined,
  vocabulaire = '',
  fetchFn: typeof fetch = fetch,
): Promise<{ texte: string; fournisseur: string }> {
  const ordre = (env('TRANSCRIPTION_ORDRE') || ORDRE_DEFAUT)
    .split(',').map((s) => s.trim().toLowerCase()).filter((s) => FOURNISSEURS_AUDIO[s]);
  const essais: Essai[] = [];

  for (const id of ordre) {
    const f = FOURNISSEURS_AUDIO[id];
    const cle = env(f.cle);
    if (!cle) continue;
    if ((enPause.get(id) ?? 0) > Date.now()) { essais.push({ fournisseur: f.nom, statut: 'en pause' }); continue; }

    const form = new FormData();
    form.append('file', audio, nomFichier);
    form.append('model', env(f.modele) || f.modeleDefaut);
    form.append('language', 'fr');
    form.append('temperature', '0');
    // Le « prompt » aide Whisper à bien écrire les noms propres (quartiers, livreurs…)
    if (f.prompt && vocabulaire) form.append('prompt', vocabulaire.slice(0, 800));

    let res: Response;
    try {
      res = await fetchFn(f.url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cle}` },
        body: form,
        signal: AbortSignal.timeout(DELAI_MS),
      });
    } catch (e) {
      essais.push({ fournisseur: f.nom, statut: (e as Error).name === 'TimeoutError' ? 'trop lent' : 'injoignable' });
      enPause.set(id, Date.now() + 30_000);
      continue;
    }
    if (!res.ok) {
      essais.push({ fournisseur: f.nom, statut: res.status });
      console.warn(`[audio] ${f.nom} ${res.status} ${(await res.text().catch(() => '')).slice(0, 300)}`);
      if (res.status === 429) {
        const apres = Number(res.headers.get('retry-after')) || 60;
        enPause.set(id, Date.now() + Math.min(apres, 3600) * 1000);
      } else if (res.status >= 500) enPause.set(id, Date.now() + 30_000);
      else if (res.status === 401 || res.status === 403) enPause.set(id, Date.now() + 10 * 60_000);
      continue;
    }
    const data = await res.json().catch(() => null);
    const texte = String(data?.text ?? '').trim();
    if (!texte) { essais.push({ fournisseur: f.nom, statut: 'rien entendu' }); continue; }
    return { texte, fournisseur: f.nom };
  }
  throw new ToutesIndisponibles(essais);
}

export function _viderPausesAudio() { enPause.clear(); }
