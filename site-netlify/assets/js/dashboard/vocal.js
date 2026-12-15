// ══════════════════════════════════════
// VOCAUX
// Enregistrer un vocal (micro) ou envoyer un fichier audio
// (vocal WhatsApp .opus, .m4a, .mp3…) → texte, via l'Edge Function
// « assistant » (mode transcrire). Deux usages :
//   • notes    : débrief des courses dans l'import
//   • question : question posée à l'assistant
// ══════════════════════════════════════

const VOCAL_DUREE_MAX = 10 * 60;         // secondes
const VOCAL_TAILLE_MAX = 20 * 1024 * 1024;
let vocal = null;                        // enregistrement en cours

const VOCAL_CIBLES = {
  notes(texte) {
    const zone = document.getElementById('imp-notes');
    zone.value = (zone.value.trim() ? zone.value.trim() + '\n' : '') + texte;
    zone.scrollTop = zone.scrollHeight;
    toast('Vocal transcrit ✓ Vérifiez le texte puis « Préparer avec l\'IA »');
    document.getElementById('imp-notes-btn')?.focus();
  },
  question(texte) {
    const input = document.getElementById('ia-input');
    input.value = texte;
    autoTailleIA(input);
    if (!iaEnCours) envoyerQuestionIA();   // sinon le texte attend dans la zone
  }
};

function vocalDisponible() {
  return !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
}

function formatAudio() {
  const types = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'];
  return types.find(t => MediaRecorder.isTypeSupported?.(t)) || '';
}

// Clic sur le bouton micro : démarre, ou arrête et envoie
async function basculerVocal(btn, cible) {
  if (vocal) {
    if (vocal.btn === btn) arreterVocal(true);
    return;
  }
  if (!vocalDisponible()) {
    toast('Ce navigateur ne permet pas d\'enregistrer. Utilisez « Fichier audio » ou Chrome.', 'error');
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (e) {
    toast(e.name === 'NotAllowedError'
      ? 'Micro refusé : autorisez le micro pour ce site (icône à gauche de l\'adresse)'
      : 'Micro introuvable', 'error');
    return;
  }
  const type = formatAudio();
  const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
  const morceaux = [];
  rec.ondataavailable = e => { if (e.data.size) morceaux.push(e.data); };
  vocal = { rec, stream, btn, cible, morceaux, debut: Date.now(), envoyer: false, html: btn.innerHTML };
  rec.onstop = () => finVocal();
  rec.start(1000);
  btn.classList.add('vocal-rec');
  btn.title = 'Arrêter et transcrire';
  majMinuteurVocal();
  vocal.minuteur = setInterval(majMinuteurVocal, 500);
}

function majMinuteurVocal() {
  if (!vocal) return;
  const s = Math.floor((Date.now() - vocal.debut) / 1000);
  // Bouton caché (fenêtre fermée, autre page) : on abandonne
  if (!vocal.btn.isConnected || !vocal.btn.offsetParent) { arreterVocal(false); return; }
  if (s >= VOCAL_DUREE_MAX) { toast('Durée maximale atteinte (10 min) : envoi du vocal'); arreterVocal(true); return; }
  vocal.btn.innerHTML = `<i class="fa-solid fa-stop"></i> ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function arreterVocal(envoyer) {
  if (!vocal) return;
  vocal.envoyer = envoyer;
  clearInterval(vocal.minuteur);
  if (vocal.rec.state !== 'inactive') vocal.rec.stop(); else finVocal();
}

async function finVocal() {
  const v = vocal;
  if (!v) return;
  vocal = null;
  v.stream.getTracks().forEach(t => t.stop());
  v.btn.classList.remove('vocal-rec');
  v.btn.title = '';
  v.btn.innerHTML = v.html;
  if (!v.envoyer) return;
  if ((Date.now() - v.debut) < 1000 || !v.morceaux.length) { toast('Vocal trop court', 'error'); return; }
  const type = v.rec.mimeType || v.morceaux[0].type || 'audio/webm';
  const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
  await envoyerVocal(new Blob(v.morceaux, { type }), `vocal.${ext}`, v.btn, v.cible);
}

// Fichier audio choisi (vocal WhatsApp enregistré, etc.)
async function importerVocal(input, cible) {
  const f = input.files?.[0];
  input.value = '';
  if (!f) return;
  if (!/^audio\//.test(f.type) && !/\.(opus|ogg|oga|m4a|mp3|mp4|aac|wav|webm|flac)$/i.test(f.name)) {
    toast('Choisissez un fichier audio (vocal WhatsApp, .m4a, .mp3…)', 'error');
    return;
  }
  const btn = input.closest('label') || input;
  await envoyerVocal(f, f.name, btn, cible);
}

async function envoyerVocal(blob, nom, btn, cible) {
  if (blob.size > VOCAL_TAILLE_MAX) { toast('Vocal trop long (20 Mo maximum) : découpez-le', 'error'); return; }
  const html = btn.innerHTML;
  btn.classList.add('vocal-envoi');
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Transcription…';
  try {
    const fd = new FormData();
    fd.append('audio', blob, nom);
    const r = await appelerAssistant(fd);
    VOCAL_CIBLES[cible](r.texte);
  } catch (err) {
    toast(err.message, 'error');
  }
  btn.classList.remove('vocal-envoi');
  btn.innerHTML = html;
}

// Raccourci depuis la page Courses : ouvre l'import et lance le micro
function debriefVocal() {
  openImport();
  const btn = document.getElementById('imp-vocal-btn');
  if (vocalDisponible()) basculerVocal(btn, 'notes');
  else document.getElementById('imp-notes').focus();
}
