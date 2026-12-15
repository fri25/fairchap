// ══════════════════════════════════════
// IMPORT DE COURSES PAR FICHIER CSV
// 1. « Gabarit » : fichier modèle à remplir dans Excel / Google Sheets
// 2. « Importer » : lecture du fichier dans le navigateur (PapaParse),
//    aperçu modifiable avec les erreurs signalées, doublons repérés
// 3. Validation : insertion groupée par la base (tout ou rien)
// ══════════════════════════════════════

// Colonnes du gabarit, dans l'ordre, et noms acceptés à la lecture
const IMP_COLS = [
  { k: 'date',        titre: 'Date',            alias: ['date', 'jour', 'datecourse'] },
  { k: 'heure',       titre: 'Heure',           alias: ['heure', 'h', 'heuredebut', 'horaire'] },
  { k: 'client',      titre: 'Client',          alias: ['client', 'nom', 'nomclient', 'clients'] },
  { k: 'telephone',   titre: 'Téléphone',       alias: ['telephone', 'tel', 'numero', 'contact', 'telephoneclient', 'phone'] },
  { k: 'depart',      titre: 'Départ',          alias: ['depart', 'lieudepart', 'adressedepart', 'collecte', 'de'] },
  { k: 'arrivee',     titre: 'Arrivée',         alias: ['arrivee', 'lieuarrivee', 'adressearrivee', 'livraison', 'destination', 'a'] },
  { k: 'quartier',    titre: 'Quartier',        alias: ['quartier', 'zone', 'secteur'] },
  { k: 'service',     titre: 'Service',         alias: ['service', 'typeservice', 'prestation'] },
  { k: 'montant',     titre: 'Montant',         alias: ['montant', 'prix', 'tarif', 'prixtotal', 'somme'] },
  { k: 'livreur',     titre: 'Livreur',         alias: ['livreur', 'livreurs', 'coursier'] },
  { k: 'paiement',    titre: 'Payé / Non payé', alias: ['payenonpaye', 'paiement', 'paye', 'statutpaiement', 'regle'] },
  { k: 'mode',        titre: 'Mode de paiement', alias: ['modedepaiement', 'modepaiement', 'mode', 'moyen', 'moyenpaiement'] },
  { k: 'observation', titre: 'Observation',     alias: ['observation', 'observations', 'note', 'notes', 'remarque', 'commentaire'] }
];
const IMP_MAX = 2000;
const IMP_EXEMPLE = /^exemple\b/i; // ligne d'exemple du gabarit : ignorée d'office

let impRows = [];      // [{ raw: {k: texte}, data, errors: {k: msg}, warnings: [], dup, exclu }]
let impFichier = '';
let impDupTimer = null;

// ── Gabarit ──
function telechargerGabarit() {
  const svc = services.find(s => s.id === serviceParDefaut()) || services[0];
  const liv = livreurs[0];
  const exemple = [isoDate(), '12:30', 'EXEMPLE - ligne à supprimer', '0700000000',
    'Restaurant Le Palmier', 'Cocody Angré', 'Cocody', svc?.nom_service || 'Livraison de repas',
    '1500', liv ? livreurLabel(liv) : 'Nom du livreur', 'Payé', 'Espèces', 'Sonner au portail'];
  const csv = [IMP_COLS.map(c => c.titre), exemple]
    .map(r => r.map(csvCell).join(';')).join('\r\n');
  // BOM : Excel reconnaît l'UTF-8 (accents corrects)
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
  a.download = 'gabarit-courses-faichap.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function csvCell(v) {
  const s = String(v ?? '');
  return /[";\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

// ── Ouverture / lecture du fichier ──
function openImport() {
  impRows = [];
  impFichier = '';
  document.getElementById('imp-file').value = '';
  document.getElementById('imp-notes').value = '';
  showImportStep('choix');
  openModal('m-import');
}

function showImportStep(step) {
  document.getElementById('imp-step-choix').hidden  = step !== 'choix';
  document.getElementById('imp-step-apercu').hidden = step !== 'apercu';
  document.getElementById('imp-foot-apercu').hidden = step !== 'apercu';
  document.querySelector('#m-import .modal').classList.toggle('modal-xl', step === 'apercu');
}

function onImportDrop(e) {
  e.preventDefault();
  e.currentTarget.classList.remove('drag');
  const f = e.dataTransfer?.files?.[0];
  if (f) lireFichierImport(f);
}

async function lireFichierImport(file) {
  if (!file) return;
  if (!/\.(csv|txt)$/i.test(file.name)) {
    toast('Choisissez un fichier .csv (dans Excel : Enregistrer sous → CSV)', 'error'); return;
  }
  const buf = await file.arrayBuffer();
  // Excel enregistre souvent en Windows-1252 : on essaie l'UTF-8 d'abord
  let texte;
  try { texte = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch { texte = new TextDecoder('windows-1252').decode(buf); }
  texte = texte.replace(/^\ufeff/, '');

  const res = Papa.parse(texte, { skipEmptyLines: 'greedy', delimitersToGuess: [';', ',', '\t', '|'] });
  const lignes = res.data;
  if (lignes.length < 2) { toast('Fichier vide : remplissez au moins une course sous les titres', 'error'); return; }

  // Associe chaque colonne du fichier à un champ, d'après son titre
  const cleTitre = t => norm(t).replace(/[^a-z0-9]/g, '');
  const map = lignes[0].map(t => IMP_COLS.find(c => c.alias.includes(cleTitre(t)))?.k || null);
  const manquantes = ['depart', 'arrivee', 'montant', 'livreur'].filter(k => !map.includes(k));
  if (manquantes.length) {
    const titres = manquantes.map(k => IMP_COLS.find(c => c.k === k).titre).join(', ');
    toast(`Colonnes introuvables : ${titres}. Partez du gabarit.`, 'error'); return;
  }
  const corps = lignes.slice(1);
  if (corps.length > IMP_MAX) { toast(`Maximum ${IMP_MAX} courses par fichier (${corps.length} trouvées)`, 'error'); return; }

  await chargerLignesImport(corps.map(cells => {
    const raw = {};
    map.forEach((k, i) => { if (k) raw[k] = String(cells[i] ?? ''); });
    return raw;
  }), file.name);
}

// Charge des lignes brutes ({ date, client, montant… }) dans l'aperçu :
// depuis un fichier CSV ou depuis les notes transformées par l'IA
async function chargerLignesImport(lignes, source) {
  impFichier = source;
  impRows = lignes.map(l => {
    const raw = Object.fromEntries(IMP_COLS.map(c => [c.k, String(l[c.k] ?? '').trim()]));
    return { raw, exclu: IMP_EXEMPLE.test(raw.client) };
  });
  impRows.forEach(validerLigneImport);
  marquerDoublonsFichier();
  showImportStep('apercu');
  renderImport();
  await verifierDoublonsBase();
}

// ── Notes (WhatsApp, liste écrite…) → courses, par l'assistant IA ──
async function preparerNotesIA() {
  const zone = document.getElementById('imp-notes');
  const notes = zone.value.trim();
  if (!notes) { toast('Collez d\'abord vos notes', 'error'); zone.focus(); return; }
  const btn = document.getElementById('imp-notes-btn');
  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> L\'IA prépare les courses…';
  try {
    const r = await appelerAssistant({ mode: 'notes', notes });
    if (!r.courses?.length) {
      toast('L\'IA n\'a trouvé aucune course dans ces notes' + (r.remarques ? ' : ' + r.remarques : ''), 'error');
    } else {
      await chargerLignesImport(r.courses, `Notes préparées par l'IA (${r.fournisseur}) — vérifiez chaque ligne`);
      if (r.remarques) toast('IA : ' + r.remarques);
    }
  } catch (err) {
    toast(err.message, 'error');
  }
  btn.disabled = false;
  btn.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> Préparer avec l\'IA';
}

// ══════════════════════════════════════
// LECTURE DES VALEURS
// ══════════════════════════════════════
function lireDate(s) {
  if (!s) return null;
  let j, m, a;
  let r = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (r) [, a, m, j] = r;
  else if ((r = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/))) [, j, m, a] = r;
  else return null;
  a = +a < 100 ? 2000 + +a : +a;
  const d = new Date(a, m - 1, j);
  if (d.getFullYear() !== a || d.getMonth() !== m - 1 || d.getDate() !== +j) return null;
  return isoDate(d);
}
function lireHeure(s) {
  if (!s) return '';
  const r = s.toLowerCase().replace(/\s/g, '').match(/^(\d{1,2})(?:[:h](\d{2})?)?(?::\d{2})?$/);
  if (!r || +r[1] > 23 || +(r[2] || 0) > 59) return null;
  return `${r[1].padStart(2, '0')}:${(r[2] || '00')}`;
}
function lireMontant(s) {
  if (!s) return null;
  const t = s.toLowerCase().replace(/fcfa|cfa|xof|f/g, '').replace(/[\s\u00a0\u202f]/g, '')
    .replace(/[.,](?=\d{3}(?:\D|$))/g, '')  // séparateur de milliers : 1.500 / 1,500
    .replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}
function lirePaiement(s) {
  const t = norm(s).replace(/[^a-z0-9]/g, '');
  if (!t) return '';
  if (['paye', 'payee', 'oui', 'ok', 'x', '1', 'regle', 'encaisse', 'solde'].includes(t)) return 'payé';
  if (['nonpaye', 'nonpayee', 'non', '0', 'impaye', 'credit', 'apayer', 'nonregle', 'du'].includes(t)) return 'non_payé';
  return null;
}
function lireMode(s) {
  const t = norm(s).replace(/[^a-z0-9]/g, '');
  if (!t) return '';
  if (/^(especes?|espece|cash|liquide|main)$/.test(t)) return 'especes';
  if (/momopay|marchand|entreprise|pay$/.test(t)) return 'momo_pay';
  if (/momo|mobile|perso|orange|^om$|wave|moov|mtn|flooz/.test(t)) return 'momo_perso';
  return null;
}
// « Moussa, Ali » / « Moussa + Ali » / « Moussa et Ali » → ids des livreurs
function lireLivreurs(s) {
  const noms = s.split(/\s*(?:[,;/+&]|\set\s)\s*/i).map(x => x.trim()).filter(Boolean);
  const ids = [], inconnus = [];
  noms.forEach(n => {
    const q = norm(n);
    const cands = allLivreurs.filter(l => [livreurLabel(l), l.nom, l.prenom, (l.prenom || '') + ' ' + l.nom]
      .some(v => v && norm(v) === q));
    const l = cands.find(c => c.actif) || cands[0];
    if (l && cands.filter(c => c.actif === l.actif).length === 1) ids.push(l.id); else inconnus.push(n);
  });
  return { ids: [...new Set(ids)], inconnus };
}
function trouverService(s) {
  const q = norm(s);
  return services.find(x => norm(x.nom_service) === q)
      || allServices.find(x => norm(x.nom_service) === q)
      || (q.length >= 3 ? services.filter(x => norm(x.nom_service).startsWith(q)) : []).find((x, i, arr) => arr.length === 1);
}
// Client connu : par téléphone d'abord, sinon par nom (accents et casse ignorés)
function trouverClient(nom, tel) {
  const t = String(tel || '').replace(/\D/g, '');
  if (t.length >= 6) {
    const c = suggestions.clients.find(x => x.tel && x.tel.replace(/\D/g, '').endsWith(t.slice(-8)));
    if (c) return c;
  }
  return nom ? suggestions.clients.find(x => norm(x.nom) === norm(nom)) : null;
}

// ══════════════════════════════════════
// VALIDATION D'UNE LIGNE
// ══════════════════════════════════════
function validerLigneImport(row) {
  const r = row.raw, e = {}, w = [];
  const d = {};

  d.date_course = lireDate(r.date);
  if (!r.date) e.date = 'Date manquante';
  else if (!d.date_course) e.date = 'Date mal écrite (ex. 14/12/2026)';

  d.heure_debut = lireHeure(r.heure);
  if (d.heure_debut === null) e.heure = 'Heure mal écrite (ex. 14:30)';

  d.nom_client = r.client || null;
  d.telephone_client = r.telephone || null;
  const cli = trouverClient(r.client, r.telephone);
  if (cli) {
    if (r.client && norm(r.client) !== norm(cli.nom)) w.push(`Nom remplacé par « ${cli.nom} » (même téléphone)`);
    d.nom_client = cli.nom;                       // orthographe déjà utilisée
    if (!d.telephone_client && cli.tel) d.telephone_client = cli.tel;
  } else if (r.client) {
    w.push('Client inconnu : il sera créé tel quel');
  } else {
    w.push('Sans nom de client');
  }

  d.adresse_depart  = r.depart;
  d.adresse_arrivee = r.arrivee;
  if (!r.depart)  e.depart  = 'Départ manquant';
  if (!r.arrivee) e.arrivee = 'Arrivée manquante';
  d.zone = r.quartier || null;

  const svc = r.service ? trouverService(r.service) : services.find(s => s.id === serviceParDefaut());
  d.service_id = svc?.id || null;
  if (r.service && !svc) e.service = 'Service inconnu';

  d.prix_total = lireMontant(r.montant);
  if (!r.montant) e.montant = 'Montant vide';
  else if (d.prix_total === null) e.montant = 'Montant mal écrit';
  else if (d.prix_total <= 0) e.montant = 'Montant nul';

  const liv = lireLivreurs(r.livreur || '');
  d.livreur_ids = liv.ids;
  if (!r.livreur) e.livreur = 'Livreur manquant';
  else if (liv.inconnus.length) e.livreur = 'Livreur inconnu : ' + liv.inconnus.join(', ');

  const mode = lireMode(r.mode);
  let pay = lirePaiement(r.paiement);
  if (mode === null && pay !== 'non_payé') e.mode = 'Mode inconnu (Espèces, Mobile money perso, MoMo Pay)';
  if (pay === null) e.paiement = 'Écrire « Payé » ou « Non payé »';
  if (pay === '') pay = mode ? 'payé' : 'non_payé';
  if (pay === 'payé' && !mode && mode !== null) e.mode = 'Course payée : mode de paiement requis';
  d.statut_paiement = pay || 'non_payé';
  d.mode_paiement = pay === 'payé' ? (mode || null) : null;
  if (pay === 'non_payé' && mode !== '') w.push('Mode de paiement ignoré : course non payée');

  d.observations = r.observation || null;
  d.statut = 'livré';

  row.data = d;
  row.errors = e;
  row.warnings = w;
}

const impValide   = row => !Object.keys(row.errors).length;
const impAImporter = row => !row.exclu && !row.dup && impValide(row);
const impCleDoublon = d => d.nom_client && d.date_course && d.prix_total
  ? `${norm(d.nom_client)}|${d.date_course}|${d.prix_total}` : null;

// Doublons à l'intérieur du fichier : la 1re occurrence est gardée
function marquerDoublonsFichier() {
  const vus = new Set();
  impRows.forEach(row => {
    row.dupFichier = false;
    if (row.exclu || !impValide(row)) return;
    const k = impCleDoublon(row.data);
    if (!k) return;
    if (vus.has(k)) row.dupFichier = true; else vus.add(k);
  });
  impRows.forEach(row => { row.dup = row.dupFichier || !!row.dupBase; });
}

// Doublons déjà en base (même client, même date, même montant)
async function verifierDoublonsBase() {
  const cibles = impRows.map((row, i) => ({ row, i }))
    .filter(({ row }) => impValide(row) && impCleDoublon(row.data));
  impRows.forEach(row => { row.dupBase = false; });
  if (cibles.length) {
    const { data, error } = await sb.rpc('doublons_import', {
      p_lignes: cibles.map(({ row }) => ({ client: row.data.nom_client, date: row.data.date_course, montant: row.data.prix_total }))
    });
    if (error) { console.error('[doublons_import]', error); toast('Vérification des doublons impossible : ' + error.message, 'error'); }
    (data || []).forEach(k => { cibles[k].row.dupBase = true; });
  }
  marquerDoublonsFichier();
  renderImport();
}

// ══════════════════════════════════════
// APERÇU
// ══════════════════════════════════════
function renderImport() {
  // Garde le curseur dans la cellule en cours de saisie
  const act = document.activeElement;
  const focus = act?.classList?.contains('imp-cell') ? { i: act.dataset.i, k: act.dataset.k } : null;
  const ok = impRows.filter(impAImporter).length;
  const err = impRows.filter(r => !r.exclu && !impValide(r)).length;
  const dup = impRows.filter(r => !r.exclu && impValide(r) && r.dup).length;
  const exclu = impRows.filter(r => r.exclu).length;
  const total = impRows.filter(impAImporter).reduce((s, r) => s + r.data.prix_total, 0);

  document.getElementById('imp-fichier').textContent = impFichier;
  document.getElementById('imp-resume').innerHTML = `
    <span class="imp-pill ok"><i class="fa-solid fa-circle-check"></i> ${ok} prête${ok > 1 ? 's' : ''} · ${fmtFCFA(total)}</span>
    ${err ? `<span class="imp-pill err"><i class="fa-solid fa-circle-exclamation"></i> ${err} à corriger</span>` : ''}
    ${dup ? `<span class="imp-pill dup"><i class="fa-solid fa-clone"></i> ${dup} doublon${dup > 1 ? 's' : ''} ignoré${dup > 1 ? 's' : ''}</span>` : ''}
    ${exclu ? `<span class="imp-pill off"><i class="fa-solid fa-ban"></i> ${exclu} exclue${exclu > 1 ? 's' : ''}</span>` : ''}`;

  const btn = document.getElementById('imp-go');
  btn.disabled = !ok;
  btn.innerHTML = `<i class="fa-solid fa-file-import"></i> Importer ${ok} course${ok > 1 ? 's' : ''}`;

  const head = `<tr><th></th><th>#</th><th>État</th>${IMP_COLS.map(c => `<th>${esc(c.titre)}</th>`).join('')}</tr>`;
  document.getElementById('import-thead').innerHTML = head;
  document.getElementById('import-tbody').innerHTML = impRows.map((row, i) => {
    let etat;
    if (row.exclu)              etat = `<span class="imp-etat off">Exclue</span>`;
    else if (!impValide(row))   etat = `<span class="imp-etat err">${esc(Object.values(row.errors).join(' · '))}</span>`;
    else if (row.dupBase)       etat = `<span class="imp-etat dup">Déjà enregistrée</span>`;
    else if (row.dupFichier)    etat = `<span class="imp-etat dup">En double dans le fichier</span>`;
    else                        etat = `<span class="imp-etat ok">Prête</span>${row.warnings.length ? `<div class="imp-warn">${esc(row.warnings.join(' · '))}</div>` : ''}`;
    const cells = IMP_COLS.map(c => {
      const msg = row.errors[c.k];
      const list = { service: 'imp-dl-services', livreur: 'imp-dl-livreurs', paiement: 'imp-dl-paiement', mode: 'imp-dl-mode' }[c.k];
      return `<td><input class="imp-cell${msg ? ' bad' : ''}" data-i="${i}" data-k="${c.k}" value="${esc(row.raw[c.k])}"
        ${msg ? `title="${esc(msg)}"` : ''} ${list ? `list="${list}"` : ''} ${row.exclu ? 'disabled' : ''}></td>`;
    }).join('');
    const cls = row.exclu ? 'off' : !impValide(row) ? 'err' : row.dup ? 'dup' : '';
    return `<tr class="imp-row ${cls}">
      <td><input type="checkbox" class="imp-inclure" data-i="${i}" ${row.exclu ? '' : 'checked'} title="Inclure cette ligne"></td>
      <td class="td-muted">${i + 2}</td><td class="imp-etat-cell">${etat}</td>${cells}</tr>`;
  }).join('');

  // Listes de choix pour les colonnes à valeurs fixes
  document.getElementById('imp-dl-services').innerHTML = services.map(s => `<option value="${esc(s.nom_service)}">`).join('');
  document.getElementById('imp-dl-livreurs').innerHTML = livreurs.map(l => `<option value="${esc(livreurLabel(l))}">`).join('');
  if (focus) document.querySelector(`.imp-cell[data-i="${focus.i}"][data-k="${focus.k}"]`)?.focus();
}

// Correction d'une cellule dans l'aperçu
function onImportCellChange(e) {
  const el = e.target;
  if (el.classList.contains('imp-inclure')) {
    impRows[+el.dataset.i].exclu = !el.checked;
  } else if (el.classList.contains('imp-cell')) {
    const row = impRows[+el.dataset.i];
    row.raw[el.dataset.k] = el.value.trim();
    validerLigneImport(row);
  } else return;
  marquerDoublonsFichier();
  renderImport();
  clearTimeout(impDupTimer);
  impDupTimer = setTimeout(verifierDoublonsBase, 400);
}

// ── Enregistrement ──
async function lancerImport() {
  // ligne : numéro dans le fichier (titres = ligne 1), cité si la base refuse une course
  const lignes = impRows.map((r, i) => ({ r, ligne: i + 2 })).filter(x => impAImporter(x.r))
    .map(({ r, ligne }) => ({ ...r.data, ligne }));
  if (!lignes.length) return;
  const btn = document.getElementById('imp-go');
  btn.disabled = true;
  btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Import en cours…';
  const res = await rpc('importer_commandes', { p_lignes: lignes });
  if (!res) { renderImport(); return; }
  closeModal('m-import');
  toast(`${res.importees} course${res.importees > 1 ? 's' : ''} importée${res.importees > 1 ? 's' : ''} ✓`
    + (res.ignorees ? ` (${res.ignorees} doublon${res.ignorees > 1 ? 's' : ''} ignoré${res.ignorees > 1 ? 's' : ''})` : ''));
  impRows = [];
  loadSuggestions();
  refreshCurrentView();
}

document.getElementById('import-tbody').addEventListener('change', onImportCellChange);
