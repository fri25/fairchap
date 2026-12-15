// ══════════════════════════════════════
// ASSISTANT IA (admin)
// Questions sur l'activité et rapports rédigés. Tout passe par
// l'Edge Function « assistant » : les clés des IA n'arrivent
// jamais dans le navigateur, et les noms des clients sont remplacés
// par des codes avant d'être envoyés à l'IA.
// ══════════════════════════════════════

let iaHistorique = [];   // [{ role: 'user'|'assistant', content }]
let iaEnCours = false;

const IA_SUGGESTIONS = [
  'Combien on a encaissé ce mois-ci ?',
  'Qui nous doit de l\'argent ?',
  'Quel est notre meilleur mois cette année ?',
  'Quels clients faut-il relancer ?',
  'Quel livreur a fait le plus de courses ?',
  'Où part notre argent (dépenses) ?'
];

// Appel de l'Edge Function avec un message d'erreur lisible
async function appelerAssistant(body) {
  const { data, error } = await sb.functions.invoke('assistant', { body });
  if (!error) return data;
  let msg = error.message;
  const statut = error.context?.status;
  try { const j = await error.context.json(); if (j?.erreur) msg = j.erreur; } catch { /* corps non JSON */ }
  if (statut === 404 || error.name === 'FunctionsFetchError') {
    msg = 'L\'assistant n\'est pas encore installé sur le serveur (Edge Function « assistant »).';
  }
  throw new Error(msg);
}

// Période étudiée (select de la vue)
function periodeIA() {
  const v = document.getElementById('ia-periode')?.value || 'annee';
  const t = new Date();
  const y = t.getFullYear(), m = t.getMonth();
  const r = (a, b) => ({ du: isoDate(a), au: isoDate(b) });
  switch (v) {
    case 'mois':       return { ...r(new Date(y, m, 1), new Date(y, m + 1, 0)), type: 'mensuel' };
    case 'mois_prec':  return { ...r(new Date(y, m - 1, 1), new Date(y, m, 0)), type: 'mensuel' };
    case 'annee_prec': return { ...r(new Date(y - 1, 0, 1), new Date(y - 1, 11, 31)), type: 'annuel' };
    case '12mois':     return { ...r(new Date(y, m - 11, 1), new Date(y, m + 1, 0)), type: 'periode' };
    default:           return { ...r(new Date(y, 0, 1), new Date(y, 11, 31)), type: 'annuel' };
  }
}
function libellePeriodeIA() {
  const sel = document.getElementById('ia-periode');
  return sel?.options[sel.selectedIndex]?.text || '';
}

function initAssistant() {
  if (!iaHistorique.length) renderAccueilIA();
  setTimeout(() => document.getElementById('ia-input')?.focus(), 50);
}

function renderAccueilIA() {
  document.getElementById('ia-messages').innerHTML = `
    <div class="ia-accueil">
      <div class="ia-accueil-icone"><i class="fa-solid fa-wand-magic-sparkles"></i></div>
      <p><strong>Posez une question sur l'activité</strong> ou demandez un rapport.</p>
      <p class="td-muted">Tapez ou dictez avec le micro <i class="fa-solid fa-microphone"></i>. Les chiffres viennent de votre base. Les noms des clients ne sont jamais envoyés à l'IA.</p>
      <div class="ia-chips">
        ${IA_SUGGESTIONS.map(q => `<button type="button" class="ia-chip" onclick="poserQuestionIA(this.textContent)">${esc(q)}</button>`).join('')}
      </div>
    </div>`;
}

function nouvelleConversationIA() {
  if (iaEnCours) return;
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  iaHistorique = [];
  renderAccueilIA();
  document.getElementById('ia-input').focus();
}

// ── Affichage des messages ──
function ajouterBulleIA(role, html, meta = '') {
  const box = document.getElementById('ia-messages');
  box.querySelector('.ia-accueil')?.remove();
  const el = document.createElement('div');
  el.className = `ia-msg ${role}`;
  el.innerHTML = `<div class="ia-bulle">${html}</div>${meta}`;
  box.appendChild(el);
  el.scrollIntoView({ block: 'end', behavior: 'smooth' });
  return el;
}
function bulleAttenteIA(texte) {
  return ajouterBulleIA('assistant attente',
    `<span class="ia-points"><i></i><i></i><i></i></span> ${esc(texte)}`);
}
function metaReponseIA(fournisseur, imprimable) {
  return `<div class="ia-meta">
    <span>Répondu par ${esc(fournisseur)}</span>
    ${'speechSynthesis' in window ? `<button type="button" class="link-btn" onclick="ecouterReponseIA(this)"><i class="fa-solid fa-volume-high"></i> Écouter</button>` : ''}
    <button type="button" class="link-btn" onclick="copierReponseIA(this)"><i class="fa-regular fa-copy"></i> Copier</button>
    ${imprimable ? `<button type="button" class="link-btn" onclick="imprimerReponseIA(this)"><i class="fa-solid fa-print"></i> Imprimer / PDF</button>` : ''}
  </div>`;
}

// ── Questions ──
function envoyerQuestionIA(e) {
  e?.preventDefault();
  const input = document.getElementById('ia-input');
  const q = input.value.trim();
  if (!q) return;
  input.value = '';
  autoTailleIA(input);
  poserQuestionIA(q);
}

async function poserQuestionIA(question) {
  if (iaEnCours) return;
  iaEnCours = true;
  majBoutonsIA();
  ajouterBulleIA('user', esc(question));
  iaHistorique.push({ role: 'user', content: question });
  const attente = bulleAttenteIA('Je regarde les chiffres…');
  const p = periodeIA();
  try {
    const r = await appelerAssistant({ mode: 'question', du: p.du, au: p.au, messages: iaHistorique });
    attente.remove();
    iaHistorique.push({ role: 'assistant', content: r.reponse });
    const el = ajouterBulleIA('assistant', mdVersHtml(r.reponse), metaReponseIA(r.fournisseur, false));
    el.dataset.texte = r.reponse;
  } catch (err) {
    attente.remove();
    iaHistorique.pop(); // la question sans réponse ne reste pas dans l'historique
    ajouterBulleIA('assistant erreur', `<i class="fa-solid fa-triangle-exclamation"></i> ${esc(err.message)}`);
  }
  iaEnCours = false;
  majBoutonsIA();
}

// ── Rapports ──
async function genererRapportIA() {
  if (iaEnCours) return;
  iaEnCours = true;
  majBoutonsIA();
  const p = periodeIA();
  const titre = `Rapport — ${libellePeriodeIA()} (du ${fmtDate(p.du)} au ${fmtDate(p.au)})`;
  ajouterBulleIA('user', esc(`Rédige le rapport : ${libellePeriodeIA().toLowerCase()}`));
  const attente = bulleAttenteIA('Rédaction du rapport… (jusqu\'à une minute)');
  try {
    const r = await appelerAssistant({ mode: 'rapport', du: p.du, au: p.au, type: p.type });
    attente.remove();
    const el = ajouterBulleIA('assistant rapport',
      `<div class="ia-rapport-titre">${esc(titre)}</div>${mdVersHtml(r.reponse)}`,
      metaReponseIA(r.fournisseur, true));
    el.dataset.texte = r.reponse;
    el.dataset.titre = titre;
  } catch (err) {
    attente.remove();
    ajouterBulleIA('assistant erreur', `<i class="fa-solid fa-triangle-exclamation"></i> ${esc(err.message)}`);
  }
  iaEnCours = false;
  majBoutonsIA();
}

function majBoutonsIA() {
  document.querySelectorAll('#view-assistant .ia-bloque').forEach(b => { b.disabled = iaEnCours; });
}

// Lecture à voix haute (voix du navigateur, gratuite, rien n'est envoyé)
let iaLecture = null;
function ecouterReponseIA(btn) {
  const enCours = iaLecture === btn;
  speechSynthesis.cancel();
  document.querySelectorAll('.ia-ecoute').forEach(b => {
    b.classList.remove('ia-ecoute');
    b.innerHTML = '<i class="fa-solid fa-volume-high"></i> Écouter';
  });
  iaLecture = null;
  if (enCours) return;                       // second clic : stop
  const texte = (btn.closest('.ia-msg').dataset.texte || '')
    .replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, '')   // lignes de séparation des tableaux
    .replace(/[|#*`_>]/g, ' ')
    .replace(/(\d)\s(?=\d{3}\b)/g, '$1')       // « 12 500 » lu comme un seul nombre
    .replace(/\s+/g, ' ').trim();
  if (!texte) return;
  const u = new SpeechSynthesisUtterance(texte);
  u.lang = 'fr-FR';
  const voix = speechSynthesis.getVoices().find(v => v.lang?.toLowerCase().startsWith('fr'));
  if (voix) u.voice = voix;
  u.onend = u.onerror = () => {
    if (iaLecture === btn) { iaLecture = null; btn.classList.remove('ia-ecoute'); btn.innerHTML = '<i class="fa-solid fa-volume-high"></i> Écouter'; }
  };
  iaLecture = btn;
  btn.classList.add('ia-ecoute');
  btn.innerHTML = '<i class="fa-solid fa-stop"></i> Arrêter';
  speechSynthesis.speak(u);
}

function copierReponseIA(btn) {
  const texte = btn.closest('.ia-msg').dataset.texte || '';
  navigator.clipboard.writeText(texte).then(() => toast('Copié ✓'), () => toast('Copie impossible', 'error'));
}

function imprimerReponseIA(btn) {
  const msg = btn.closest('.ia-msg');
  const w = window.open('', '_blank');
  if (!w) { toast('Autorisez les fenêtres pop-up pour imprimer', 'error'); return; }
  w.document.write(`<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8">
    <title>${esc(msg.dataset.titre || 'Rapport FaiChap')}</title>
    <style>
      body{font-family:'IBM Plex Sans',Arial,sans-serif;color:#15151c;max-width:760px;margin:32px auto;padding:0 24px;line-height:1.55;font-size:14px}
      h1{font-size:20px;margin:0 0 4px} .sous{color:#6b6b78;font-size:12px;margin-bottom:24px}
      h2{font-size:16px;margin:24px 0 8px;color:#2021a0} h3{font-size:14px;margin:16px 0 6px}
      table{border-collapse:collapse;width:100%;margin:8px 0} th,td{border:1px solid #ddd;padding:6px 10px;text-align:left} th{background:#f4f4f8}
      ul,ol{padding-left:22px} @media print{body{margin:0}}
    </style></head><body>
    <h1>${esc(msg.dataset.titre || 'Rapport FaiChap')}</h1>
    <div class="sous">FaiChap · généré le ${new Date().toLocaleDateString('fr-FR')} par l'assistant IA — à vérifier avant diffusion</div>
    ${mdVersHtml(msg.dataset.texte || '')}
    </body></html>`);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 300);
}

// Zone de saisie : Entrée envoie, Maj+Entrée va à la ligne
function onToucheIA(e) {
  if (e.key === 'Enter' && !e.shiftKey) envoyerQuestionIA(e);
}
function autoTailleIA(el) {
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 160) + 'px';
}

// ══════════════════════════════════════
// MARKDOWN → HTML (sous-ensemble : titres, listes, tableaux, gras)
// Le texte est échappé d'abord : l'IA ne peut pas injecter de HTML.
// ══════════════════════════════════════
function mdVersHtml(md) {
  const inline = s => esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*?)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
  const lignes = String(md).replace(/\r/g, '').split('\n');
  const out = [];
  let liste = null, para = [];
  const finPara = () => { if (para.length) { out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; } };
  const finListe = () => { if (liste) { out.push(`</${liste}>`); liste = null; } };

  for (let i = 0; i < lignes.length; i++) {
    const l = lignes[i];
    const t = l.trim();
    let m;
    if (!t) { finPara(); finListe(); continue; }
    if ((m = t.match(/^(#{1,4})\s+(.*)$/))) {
      finPara(); finListe();
      const n = Math.min(m[1].length + 1, 4);
      out.push(`<h${n}>${inline(m[2])}</h${n}>`);
      continue;
    }
    if (t.startsWith('|')) {
      finPara(); finListe();
      const rows = [];
      while (i < lignes.length && lignes[i].trim().startsWith('|')) rows.push(lignes[i++].trim());
      i--;
      const cells = r => r.replace(/^\||\|$/g, '').split('|').map(c => c.trim());
      const corps = rows.filter(r => !/^\|[\s:|-]+\|?$/.test(r));
      const [tete, ...reste] = corps;
      out.push(`<div class="table-wrap"><table class="ia-table"><thead><tr>${cells(tete || '').map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${
        reste.map(r => `<tr>${cells(r).map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    if ((m = t.match(/^([-*•]|\d+[.)])\s+(.*)$/))) {
      finPara();
      const type = /\d/.test(m[1]) ? 'ol' : 'ul';
      if (liste !== type) { finListe(); out.push(`<${type}>`); liste = type; }
      out.push(`<li>${inline(m[2])}</li>`);
      continue;
    }
    if (/^(-{3,}|\*{3,})$/.test(t)) { finPara(); finListe(); out.push('<hr>'); continue; }
    finListe();
    para.push(t);
  }
  finPara(); finListe();
  return out.join('');
}
