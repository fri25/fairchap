// ══════════════════════════════════════
// MODULE RAPPORT PDF (mensuel, annuel, période libre ou par client)
// Chiffres issus de stats_periode / serie_periode : identiques à ceux
// de l'écran Statistiques.
// ══════════════════════════════════════
let rptType = 'mois';   // 'mois' | 'annee' | 'perso' | 'client'
let rptClient = null;   // client choisi (ligne de clients_stats)

let rptSelectorsReady = false;
function initRapportSelectors() {
  if (!rptSelectorsReady) {
    rptSelectorsReady = true;
    const mSel = document.getElementById('rpt-mois');
    const aSel = document.getElementById('rpt-annee');
    fillPeriodSelects(mSel, aSel);
    mSel.onchange = aSel.onchange = updateRapportPreview;
    document.getElementById('rpt-portee').onchange = majChampsRapport;
    // Période libre : du 1er du mois à aujourd'hui par défaut
    const now = new Date();
    fpSet('rpt-du', isoDate(new Date(now.getFullYear(), now.getMonth(), 1)));
    fpSet('rpt-au', isoDate(now));
    document.getElementById('rpt-du').onchange = document.getElementById('rpt-au').onchange = updateRapportPreview;
    const cIn = document.getElementById('rpt-client');
    cIn.oninput = () => {
      const c = trouverClientRapport(cIn.value);
      if (c === rptClient) return;
      rptClient = c;
      updateRapportPreview();
    };
  }
  majChampsRapport();
  if (rptType === 'client') chargerClientsRapport();
}

function toggleRptType(t) {
  rptType = t;
  if (t === 'client') chargerClientsRapport();
  majChampsRapport();
}

// Affiche les champs utiles au type de rapport choisi
function majChampsRapport() {
  const estClient = rptType === 'client';
  const portee = estClient ? document.getElementById('rpt-portee')?.value : rptType;
  document.querySelectorAll('[data-rpt-type]').forEach(b => b.classList.toggle('active', b.dataset.rptType === rptType));
  document.getElementById('rpt-client-wrap').hidden = !estClient;
  document.getElementById('rpt-portee-wrap').hidden = !estClient;
  document.getElementById('rpt-sections').hidden = estClient;
  document.getElementById('rpt-sections-client').hidden = !estClient;
  document.getElementById('rpt-periode-wrap').hidden = portee === 'tout' || portee === 'perso';
  document.getElementById('rpt-dates-wrap').hidden = portee !== 'perso';
  const mWrap = document.getElementById('rpt-mois')?.closest('.fc-select-wrap');
  if (mWrap) mWrap.hidden = portee !== 'mois';
  updateRapportPreview();
}

// ── Choix du client (liste issue de clients_stats) ──
let rptClientsSrc = null, rptClientsParLibelle = new Map();
async function chargerClientsRapport() {
  if (!allClients.length) await loadClients();
  if (rptClientsSrc !== allClients) {
    rptClientsSrc = allClients;
    rptClientsParLibelle = new Map(allClients.map(c => [norm(libelleClient(c)), c]));
    document.getElementById('rpt-dl-clients').innerHTML = [...allClients]
      .sort((a, b) => b.courses - a.courses)
      .map(c => `<option value="${esc(libelleClient(c))}">`).join('');
  }
  const cIn = document.getElementById('rpt-client');
  if (rptClient && !trouverClientRapport(cIn.value)) cIn.value = libelleClient(rptClient);
}

// Libellé exact de la liste, sinon nom ou téléphone qui ne désigne qu'un seul client
function trouverClientRapport(saisie) {
  const q = norm(saisie);
  if (!q) return null;
  if (rptClientsParLibelle.has(q)) return rptClientsParLibelle.get(q);
  const tel = saisie.replace(/\D/g, '');
  const trouves = allClients.filter(c => norm(c.nom) === q ||
    (tel.length >= 6 && (c.telephone || '').replace(/\D/g, '') === tel));
  return trouves.length === 1 ? trouves[0] : null;
}

// Depuis la fiche client : ouvre les rapports avec ce client choisi
function ouvrirRapportClient(c) {
  rptType = 'client';
  rptClient = c;
  document.getElementById('rpt-client').value = libelleClient(c);
  navigate('rapport');
}

function rptPeriode() {
  const mois  = parseInt(document.getElementById('rpt-mois')?.value || new Date().getMonth()+1);
  const annee = parseInt(document.getElementById('rpt-annee')?.value || new Date().getFullYear());
  const portee = rptType === 'client' ? document.getElementById('rpt-portee')?.value : rptType;
  if (portee === 'tout') return { mois, annee, from: null, to: null, libelle: "Tout l'historique" };
  if (portee === 'perso') {
    const from = document.getElementById('rpt-du')?.value, to = document.getElementById('rpt-au')?.value;
    const erreur = !from || !to ? 'Choisissez une date de début et une date de fin'
      : from > to ? 'La date de début doit précéder la date de fin' : null;
    return { mois, annee, from, to, erreur, libelle: from === to ? `Le ${fmtDate(from)}` : `Du ${fmtDate(from)} au ${fmtDate(to)}` };
  }
  const range = portee === 'mois' ? monthRange(annee, mois) : yearRange(annee);
  const libelle = portee === 'mois' ? `${MONTHS_FR[mois - 1]} ${annee}` : `Année ${annee}`;
  return { mois, annee, ...range, libelle };
}

let rptPreviewId = 0;
async function updateRapportPreview() {
  const id = ++rptPreviewId;
  const p = rptPeriode();
  if (p.erreur) {
    document.getElementById('rpt-preview').innerHTML = `<div class="empty"><i class="fa-solid fa-calendar"></i><p>${esc(p.erreur)}</p></div>`;
    return;
  }
  if (rptType === 'client') return updateRapportClientPreview(id, p);
  const s = await rpc('stats_periode', { p_from: p.from, p_to: p.to });
  if (id !== rptPreviewId || !s) return;
  const resultat = s.revenus - s.depenses;
  const tile = (label, value, color) => `
    <div class="rpt-tile"><div class="rpt-tile-l">${label}</div><div class="rpt-tile-v" style="color:${color}">${value}</div></div>`;

  document.getElementById('rpt-preview').innerHTML = `
    <div class="rpt-mini">
      <div class="rpt-mini-head">
        <div>
          <div class="rpt-mini-title">Rapport ${rptTypeLib()}</div>
          <div class="rpt-mini-sub">${esc(p.libelle)} · FaiChap</div>
        </div>
        <span class="icon3d" style="--c:#ffffff33"><i class="fa-solid fa-file-pdf"></i></span>
      </div>
      <div class="rpt-mini-body">
        ${tile('Livraisons', s.courses_livrees, 'var(--blue)')}
        ${tile("Chiffre d'affaires", fmtFCFA(s.revenus), 'var(--success)')}
        ${tile('Dépenses', fmtFCFA(s.depenses), 'var(--red)')}
        ${tile('Résultat', fmtFCFA(resultat), resultat >= 0 ? 'var(--success)' : 'var(--red)')}
        ${tile('Encaissé', fmtFCFA(s.encaisse), 'var(--success)')}
        ${tile('Impayés fin de période', fmtFCFA(s.impayes), 'var(--warning)')}
        ${tile('Solde reporté', fmtFCFA(s.solde_reporte), 'var(--text2)')}
        ${tile('Solde de clôture', fmtFCFA(s.solde_cloture), s.solde_cloture >= 0 ? 'var(--success)' : 'var(--red)')}
      </div>
    </div>
    <p style="font-size:11px;color:var(--text3);margin-top:10px;text-align:center">Cliquez sur « Télécharger » pour le PDF complet</p>`;
}

function rptTypeLib() {
  return { mois: 'mensuel', annee: 'annuel', perso: 'de période', client: 'client' }[rptType];
}
// HTML du rapport général (statistiques de l'entreprise)
// ── Génération : contrôles communs, impression, téléchargement ──
function slugFichier(t) {
  return norm(t).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'rapport';
}

// Période et client valides ? Renvoie la période, sinon null (message affiché)
function verifierRapport() {
  const p = rptPeriode();
  if (p.erreur) { toast(p.erreur, 'error'); return null; }
  if (rptType === 'client' && !rptClient) {
    toast('Choisissez un client dans la liste', 'error');
    document.getElementById('rpt-client')?.focus();
    return null;
  }
  return p;
}

function preparerRapport(p) {
  return rptType === 'client' ? preparerRapportClient(p) : preparerRapportGeneral(p);
}

// Imprimer / aperçu : ouvre le rapport dans un onglet et lance l'impression
async function genererRapportPDF() {
  const p = verifierRapport();
  if (!p) return;
  // Ouvrir la fenêtre tout de suite (sinon le navigateur la bloque après les appels réseau)
  const w = window.open('', '_blank');
  if (!w) { toast('Autorisez les fenêtres pop-up pour générer le rapport', 'error'); return; }
  w.document.write('<p style="font-family:sans-serif;padding:40px;color:#3d3d4a">Génération du rapport…</p>');
  toast('Génération du rapport en cours...');
  const r = await preparerRapport(p);
  if (!r) { w.close(); return; }
  w.document.open();
  w.document.write(r.html);
  w.document.close();
  setTimeout(() => w.print(), 800);
  toast('Rapport ouvert — utilisez « Enregistrer en PDF » dans la boîte d\'impression ✓');
}

// Télécharger : fabrique directement le fichier PDF
async function telechargerRapportPDF() {
  const p = verifierRapport();
  if (!p) return;
  const btn = document.getElementById('rpt-dl-btn');
  btn.disabled = true;
  toast('Préparation du PDF…');
  try {
    const r = await preparerRapport(p);
    if (!r) return;
    const blob = await htmlVersPDF(r.html);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = r.fichier;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    toast('PDF téléchargé ✓');
  } catch (e) {
    console.error('[rapport pdf]', e);
    toast('Échec du téléchargement : ' + (e.message || e), 'error');
  } finally {
    btn.disabled = false;
  }
}

// Rend le HTML du rapport dans un cadre invisible (styles isolés du
// tableau de bord) et le convertit en PDF A4 avec html2pdf.js.
const HTML2PDF_URL = 'https://cdn.jsdelivr.net/npm/html2pdf.js@0.10.2/dist/html2pdf.bundle.min.js';
const PDF_LARGEUR_PX = 718; // A4 (210 mm) moins 2 × 10 mm de marge, en px CSS
async function htmlVersPDF(html) {
  const f = document.createElement('iframe');
  f.setAttribute('aria-hidden', 'true');
  f.style.cssText = `position:fixed;left:-10000px;top:0;width:${PDF_LARGEUR_PX}px;height:1123px;border:0`;
  document.body.appendChild(f);
  try {
    const doc = f.contentDocument;
    doc.open();
    doc.write(html.replace('</head>',
      `<style>body{padding:0 !important}</style><script src="${HTML2PDF_URL}"><\/script></head>`));
    doc.close();
    // Attendre la librairie, les images (logo) et les polices
    const debut = Date.now();
    while (!(f.contentWindow.html2pdf && doc.readyState === 'complete')) {
      if (Date.now() - debut > 60000) throw new Error('la librairie PDF ne se charge pas (connexion ?)');
      await new Promise(r => setTimeout(r, 100));
    }
    await doc.fonts?.ready;
    // Octets copiés ici avant de retirer le cadre : un Blob créé dans un
    // cadre supprimé devient illisible.
    const octets = await f.contentWindow.html2pdf().set({
      margin: 10,
      image: { type: 'jpeg', quality: 0.95 },
      html2canvas: { scale: 2, useCORS: true, windowWidth: PDF_LARGEUR_PX },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
      pagebreak: { mode: ['css'], avoid: ['tr', '.kpi-row', '.client-box', '.section-title'] }
    }).from(doc.body).outputPdf('arraybuffer');
    return new Blob([new Uint8Array(octets)], { type: 'application/pdf' });
  } finally {
    f.remove();
  }
}

// HTML du rapport général (statistiques de l'entreprise)
async function preparerRapportGeneral(p) {
  const incl = k => document.getElementById('rpt-s-' + k)?.checked;
  const needCmds = incl('commandes') || incl('observations');
  const [stats, serie, cmdsRes] = await Promise.all([
    rpc('stats_periode', { p_from: p.from, p_to: p.to }),
    rptType === 'annee' ? rpc('serie_periode', { p_from: p.from, p_to: p.to, p_pas: 'mois' }) : Promise.resolve([]),
    needCmds ? fetchAll(() => sb.from('commandes')
      .select('id, date_course, nom_client, adresse_depart, adresse_arrivee, service_id, prix_total, statut, observations')
      .gte('date_course', p.from).lte('date_course', p.to)
      .order('date_course').order('id')) : Promise.resolve({ data: [] })
  ]);
  if (!stats) return null;

  const html = buildRapportHTML({
    p, s: stats, serie: serie || [], cmds: cmdsRes.data || [],
    note: document.getElementById('rpt-note')?.value?.trim() || '',
    inclResume: incl('resume'), inclMensuel: rptType === 'annee', inclServices: incl('services'),
    inclDepenses: incl('depenses'), inclLivreurs: incl('livreurs'),
    inclCommandes: incl('commandes'), inclObs: incl('observations')
  });
  return { html, fichier: `rapport-faichap-${slugFichier(p.libelle)}.pdf` };
}

function buildRapportHTML(d) {
  const { p, s, serie, cmds, note } = d;
  const resultat = s.revenus - s.depenses;
  const cls = v => v >= 0 ? 'pos' : 'neg';
  const livrees = cmds.filter(c => c.statut === 'livré');
  const typeLib = rptTypeLib();

  // Tableau mois par mois (annuel) avec caisse cumulée
  let caisse = Number(s.solde_reporte);
  const lignesMois = serie.map(m => {
    const r = Number(m.revenus), dp = Number(m.depenses), en = Number(m.encaisse);
    caisse += en - dp;
    return `<tr><td>${MONTHS_FR[parseDate(m.periode).getMonth()]}</td><td class="pos">${fmtFCFA(r)}</td>
      <td class="neg">${fmtFCFA(dp)}</td><td class="${cls(r - dp)}">${fmtFCFA(r - dp)}</td><td>${fmtFCFA(en)}</td><td class="${cls(caisse)}">${fmtFCFA(caisse)}</td></tr>`;
  }).join('');

  // Livreurs : actifs + ceux qui ont roulé sur la période
  const livStats = Object.fromEntries(s.par_livreur.map(l => [l.livreur_id, l]));
  const livRows = allLivreurs.filter(l => l.actif || livStats[l.id])
    .map(l => ({ nom: livreurLabel(l), x: livStats[l.id] || { courses: 0, revenus: 0, part: 0 } }))
    .sort((a, b) => b.x.courses - a.x.courses);

  const observations = d.inclObs
    ? cmds.filter(c => c.observations).map(c =>
        `<li><strong>${esc(c.nom_client || 'Client')}</strong> (${fmtDate(c.date_course)}) : ${esc(c.observations)}</li>`).join('')
    : '';
  const logoUrl = new URL('assets/img/logo-blue.svg', location.href).href;

  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<title>Rapport FaiChap — ${esc(p.libelle)}</title>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0;padding:0;}
body{font-family:'IBM Plex Sans',sans-serif;font-size:13px;color:#15151c;background:#fff;padding:32px;}
.header{display:flex;align-items:center;justify-content:space-between;padding-bottom:20px;border-bottom:2px solid #2021a0;margin-bottom:24px;}
.report-meta{text-align:right;}
.report-title{font-size:18px;font-weight:600;color:#15151c;}
.report-sub{font-size:12px;color:#5f5f6e;margin-top:3px;}
.section{margin-bottom:24px;page-break-inside:avoid;}
.section-title{font-size:14px;font-weight:600;color:#15151c;border-bottom:1px solid #e6e6e1;padding-bottom:7px;margin-bottom:12px;}
.kpi-row{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:10px;}
.kpi{border:1px solid #e6e6e1;border-radius:6px;padding:12px 14px;}
.kpi-l{font-size:11px;color:#5f5f6e;margin-bottom:4px;}
.kpi-v{font-size:17px;font-weight:600;font-variant-numeric:tabular-nums;}
table{width:100%;border-collapse:collapse;font-size:12px;}
th{background:#fafaf8;padding:8px 12px;text-align:left;font-size:11px;font-weight:500;color:#5f5f6e;border-bottom:1px solid #e6e6e1;}
td{padding:8px 12px;border-bottom:1px solid #efefeb;color:#15151c;font-variant-numeric:tabular-nums;}
tfoot td{font-weight:600;border-top:1px solid #15151c;}
.pos{color:#1c7a4b;font-weight:600;}
.neg{color:#b4141a;font-weight:600;}
.note-box{border:1px solid #e6e6e1;padding:12px 16px;border-radius:6px;font-size:12px;color:#3d3d4a;line-height:1.6;white-space:pre-wrap;}
.footer{margin-top:28px;padding-top:14px;border-top:1px solid #e6e6e1;display:flex;justify-content:space-between;font-size:11px;color:#5f5f6e;}
@media print{body{padding:16px;}@page{margin:1cm;}}
</style>
</head>
<body>
<div class="header">
  <img src="${logoUrl}" alt="FaiChap" style="height:44px;width:auto;object-fit:contain">
  <div class="report-meta">
    <div class="report-title">Rapport ${typeLib}</div>
    <div class="report-sub">${esc(p.libelle)} · Généré le ${new Date().toLocaleDateString('fr-FR')}</div>
  </div>
</div>

${d.inclResume ? `
<div class="section">
  <div class="section-title">Résumé financier</div>
  <div class="kpi-row">
    <div class="kpi"><div class="kpi-l">Livraisons</div><div class="kpi-v" style="color:#2021a0">${s.courses_livrees}</div></div>
    <div class="kpi"><div class="kpi-l">Chiffre d'affaires</div><div class="kpi-v pos">${fmtFCFA(s.revenus)}</div></div>
    <div class="kpi"><div class="kpi-l">Dépenses</div><div class="kpi-v neg">${fmtFCFA(s.depenses)}</div></div>
    <div class="kpi"><div class="kpi-l">Résultat</div><div class="kpi-v ${cls(resultat)}">${fmtFCFA(resultat)}</div></div>
  </div>
  <div class="kpi-row">
    <div class="kpi"><div class="kpi-l">Encaissé</div><div class="kpi-v pos">${fmtFCFA(s.encaisse)}</div></div>
    <div class="kpi"><div class="kpi-l">Impayés fin de période</div><div class="kpi-v" style="color:#9a6400">${fmtFCFA(s.impayes)}</div></div>
    <div class="kpi"><div class="kpi-l">Solde reporté</div><div class="kpi-v">${fmtFCFA(s.solde_reporte)}</div></div>
    <div class="kpi"><div class="kpi-l">Solde de clôture</div><div class="kpi-v ${cls(s.solde_cloture)}">${fmtFCFA(s.solde_cloture)}</div></div>
  </div>
  <div class="kpi-row">
    <div class="kpi"><div class="kpi-l">Part livreurs</div><div class="kpi-v" style="color:#2021a0">${fmtFCFA(s.part_livreurs)}</div></div>
    <div class="kpi"><div class="kpi-l">Courses annulées</div><div class="kpi-v">${s.courses_annulees}</div></div>
    ${s.par_mode.map(m => `<div class="kpi"><div class="kpi-l">Encaissé · ${esc(modeLabel(m.mode, true))}</div><div class="kpi-v">${fmtFCFA(m.montant)}</div></div>`).join('')}
  </div>
  <p style="font-size:10px;color:#5f5f6e;margin-top:4px">Solde de clôture = solde reporté + encaissé − dépenses : la caisse ne compte que l'argent réellement reçu.</p>
</div>` : ''}

${d.inclMensuel && serie.length ? `
<div class="section">
  <div class="section-title">Évolution mois par mois</div>
  <table>
    <thead><tr><th>Mois</th><th>CA</th><th>Dépenses</th><th>Résultat</th><th>Encaissé</th><th>Caisse fin de mois</th></tr></thead>
    <tbody>${lignesMois}</tbody>
    <tfoot><tr><td>Total ${p.annee}</td><td class="pos">${fmtFCFA(s.revenus)}</td><td class="neg">${fmtFCFA(s.depenses)}</td><td class="${cls(resultat)}">${fmtFCFA(resultat)}</td><td>${fmtFCFA(s.encaisse)}</td><td class="${cls(s.solde_cloture)}">${fmtFCFA(s.solde_cloture)}</td></tr></tfoot>
  </table>
</div>` : ''}

${d.inclServices && s.par_service.length ? `
<div class="section">
  <div class="section-title">Analyse des services</div>
  <table>
    <thead><tr><th>Service</th><th>Courses</th><th>Revenus</th><th>Moy/course</th></tr></thead>
    <tbody>${s.par_service.map(x => `
      <tr><td style="font-weight:600">${esc(servicesMap[x.service_id] || 'Autre')}</td><td>${x.courses}</td><td class="pos">${fmtFCFA(x.revenus)}</td><td>${fmtFCFA(Math.round(x.revenus / x.courses))}</td></tr>`).join('')}
    </tbody>
  </table>
</div>` : ''}

${d.inclDepenses && s.par_categorie.length ? `
<div class="section">
  <div class="section-title">Analyse des dépenses</div>
  <table>
    <thead><tr><th>Catégorie</th><th>Nombre</th><th>Montant</th><th>% du total</th></tr></thead>
    <tbody>${s.par_categorie.map(x => `
      <tr><td>${esc(catMeta(x.categorie).label)}</td><td>${x.nb}</td><td class="neg">${fmtFCFA(x.montant)}</td><td>${s.depenses ? Math.round(x.montant / s.depenses * 100) : 0}%</td></tr>`).join('')}
    </tbody>
  </table>
</div>` : ''}

${d.inclLivreurs && livRows.length ? `
<div class="section">
  <div class="section-title">Performance des livreurs</div>
  <table>
    <thead><tr><th>Livreur</th><th>Courses livrées</th><th>CA généré</th><th>Part livreur</th></tr></thead>
    <tbody>${livRows.map(l => `
      <tr><td style="font-weight:600">${esc(l.nom)}</td><td>${l.x.courses}</td><td class="pos">${fmtFCFA(l.x.revenus)}</td><td style="color:#2021a0;font-weight:700">${fmtFCFA(l.x.part)}</td></tr>`).join('')}
    </tbody>
  </table>
</div>` : ''}

${d.inclCommandes && livrees.length ? `
<div class="section">
  <div class="section-title">Détail des courses livrées (${livrees.length})</div>
  <table>
    <thead><tr><th>Date</th><th>Client</th><th>Trajet</th><th>Service</th><th>Montant</th></tr></thead>
    <tbody>${livrees.map(c => `
      <tr>
        <td>${fmtDate(c.date_course)}</td>
        <td>${esc(c.nom_client || '—')}</td>
        <td style="font-size:11px">${esc(truncate(c.adresse_depart, 22))} → ${esc(truncate(c.adresse_arrivee, 22))}</td>
        <td style="font-size:11px">${esc(servicesMap[c.service_id] || '—')}</td>
        <td class="pos">${fmtFCFA(c.prix_total)}</td>
      </tr>`).join('')}
    </tbody>
  </table>
</div>` : ''}

${d.inclObs && observations ? `
<div class="section">
  <div class="section-title">Observations</div>
  <ul style="padding-left:16px;display:flex;flex-direction:column;gap:6px;font-size:12px;color:#3d3d4a;line-height:1.6">${observations}</ul>
</div>` : ''}

${note ? `
<div class="section">
  <div class="section-title">Note de conclusion</div>
  <div class="note-box">${esc(note)}</div>
</div>` : ''}

<div class="footer">
  <span>FaiChap · Rapport ${typeLib} ${esc(p.libelle)}</span>
  <span>Document confidentiel — Usage interne</span>
</div>
</body></html>`;
}

// ══════════════════════════════════════
// RAPPORT PAR CLIENT
// Calculé sur les courses du client (même clé que clients_stats) :
// CA = courses livrées, payé / reste à régler selon statut_paiement.
// ══════════════════════════════════════
const RPT_CLIENT_COLS = 'id, date_course, adresse_depart, adresse_arrivee, service_id, prix_total, statut, statut_paiement, mode_paiement, date_encaissement, observations';

async function chargerCoursesClient(c, p) {
  return fetchAll(() => {
    let q = requeteCommandesClient(c, RPT_CLIENT_COLS);
    if (p.from) q = q.gte('date_course', p.from).lte('date_course', p.to);
    return q.order('date_course').order('id');
  });
}

function statsClient(cmds) {
  const livrees = cmds.filter(c => c.statut === 'livré');
  const somme = l => l.reduce((t, c) => t + Number(c.prix_total || 0), 0);
  const ca = somme(livrees);
  const impayees = livrees.filter(estImpayee);
  const parService = {};
  livrees.forEach(c => {
    const s = parService[c.service_id] ||= { service_id: c.service_id, courses: 0, revenus: 0 };
    s.courses++; s.revenus += Number(c.prix_total || 0);
  });
  return {
    courses: cmds.length, livrees, impayees,
    annulees: cmds.filter(c => c.statut === 'annulé').length,
    enCours: cmds.filter(c => c.statut === 'en_attente' || c.statut === 'en_cours').length,
    ca, du: somme(impayees), paye: ca - somme(impayees),
    panier: livrees.length ? Math.round(ca / livrees.length) : 0,
    premiere: cmds[0]?.date_course, derniere: cmds[cmds.length - 1]?.date_course,
    parService: Object.values(parService).sort((a, b) => b.revenus - a.revenus)
  };
}

async function updateRapportClientPreview(id, p) {
  const box = document.getElementById('rpt-preview');
  const c = rptClient;
  if (!c) {
    box.innerHTML = `<div class="empty"><i class="fa-solid fa-user"></i><p>Choisissez un client pour voir l'aperçu</p></div>`;
    return;
  }
  const { data, error } = await chargerCoursesClient(c, p);
  if (id !== rptPreviewId) return;
  if (error) { box.innerHTML = `<p class="td-muted">Erreur : ${esc(error.message)}</p>`; return; }
  const s = statsClient(data);
  const tile = (label, value, color) => `
    <div class="rpt-tile"><div class="rpt-tile-l">${label}</div><div class="rpt-tile-v" style="color:${color}">${value}</div></div>`;

  box.innerHTML = `
    <div class="rpt-mini">
      <div class="rpt-mini-head">
        <div>
          <div class="rpt-mini-title">Rapport client · ${esc(c.nom || 'Client sans nom')}</div>
          <div class="rpt-mini-sub">${esc(p.libelle)}${c.telephone ? ' · ' + esc(c.telephone) : ''}</div>
        </div>
        <span class="icon3d" style="--c:#ffffff33"><i class="fa-solid fa-file-pdf"></i></span>
      </div>
      <div class="rpt-mini-body">
        ${tile('Courses', s.courses, 'var(--blue)')}
        ${tile('Livrées', s.livrees.length, 'var(--blue)')}
        ${tile("Chiffre d'affaires", fmtFCFA(s.ca), 'var(--success)')}
        ${tile('Panier moyen', fmtFCFA(s.panier), 'var(--text2)')}
        ${tile('Payé', fmtFCFA(s.paye), 'var(--success)')}
        ${tile('Reste à régler', fmtFCFA(s.du), s.du ? 'var(--warning)' : 'var(--text2)')}
      </div>
    </div>
    <p style="font-size:11px;color:var(--text3);margin-top:10px;text-align:center">${s.courses ? 'Cliquez sur « Télécharger » pour le PDF complet' : 'Aucune course sur cette période'}</p>`;
}

async function preparerRapportClient(p) {
  const c = rptClient;
  const incl = k => document.getElementById('rpt-c-' + k)?.checked;
  const { data, error } = await chargerCoursesClient(c, p);
  if (error) { toast('Erreur : ' + error.message, 'error'); return null; }
  const html = buildRapportClientHTML({
    c, p, cmds: data, s: statsClient(data),
    note: document.getElementById('rpt-note')?.value?.trim() || '',
    inclResume: incl('resume'), inclImpayes: incl('impayes'), inclServices: incl('services'),
    inclCommandes: incl('commandes'), inclObs: incl('observations')
  });
  return { html, fichier: `rapport-client-${slugFichier(c.nom || c.telephone || 'client')}-${slugFichier(p.libelle)}.pdf` };
}

function buildRapportClientHTML(d) {
  const { c, p, cmds, s, note } = d;
  const logoUrl = new URL('assets/img/logo-blue.svg', location.href).href;
  const nom = c.nom || 'Client sans nom';
  const trajet = x => `${esc(truncate(x.adresse_depart, 22))} → ${esc(truncate(x.adresse_arrivee, 22))}`;
  const paiement = x => x.statut !== 'livré' ? '—'
    : x.statut_paiement === 'payé'
      ? `<span class="pos">Payé</span>${x.mode_paiement ? ' · ' + esc(modeLabel(x.mode_paiement, true)) : ''}`
      : '<span class="du">Non payé</span>';
  const observations = d.inclObs
    ? cmds.filter(x => x.observations).map(x => `<li>${fmtDate(x.date_course)} : ${esc(x.observations)}</li>`).join('')
    : '';

  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<title>Rapport client ${esc(nom)} — ${esc(p.libelle)}</title>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0;padding:0;}
body{font-family:'IBM Plex Sans',sans-serif;font-size:13px;color:#15151c;background:#fff;padding:32px;}
.header{display:flex;align-items:center;justify-content:space-between;padding-bottom:20px;border-bottom:2px solid #2021a0;margin-bottom:24px;}
.report-meta{text-align:right;}
.report-title{font-size:18px;font-weight:600;color:#15151c;}
.report-sub{font-size:12px;color:#5f5f6e;margin-top:3px;}
.client-box{border:1px solid #e6e6e1;border-radius:6px;padding:12px 16px;margin-bottom:24px;display:flex;justify-content:space-between;gap:16px;}
.client-nom{font-size:15px;font-weight:600;}
.client-l{font-size:11px;color:#5f5f6e;}
.section{margin-bottom:24px;page-break-inside:avoid;}
.section-title{font-size:14px;font-weight:600;color:#15151c;border-bottom:1px solid #e6e6e1;padding-bottom:7px;margin-bottom:12px;}
.kpi-row{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:10px;}
.kpi{border:1px solid #e6e6e1;border-radius:6px;padding:12px 14px;}
.kpi-l{font-size:11px;color:#5f5f6e;margin-bottom:4px;}
.kpi-v{font-size:17px;font-weight:600;font-variant-numeric:tabular-nums;}
table{width:100%;border-collapse:collapse;font-size:12px;}
th{background:#fafaf8;padding:8px 12px;text-align:left;font-size:11px;font-weight:500;color:#5f5f6e;border-bottom:1px solid #e6e6e1;}
td{padding:8px 12px;border-bottom:1px solid #efefeb;color:#15151c;font-variant-numeric:tabular-nums;}
tfoot td{font-weight:600;border-top:1px solid #15151c;}
.pos{color:#1c7a4b;font-weight:600;}
.du{color:#9a6400;font-weight:600;}
.muted{color:#8a8a96;}
.note-box{border:1px solid #e6e6e1;padding:12px 16px;border-radius:6px;font-size:12px;color:#3d3d4a;line-height:1.6;white-space:pre-wrap;}
.footer{margin-top:28px;padding-top:14px;border-top:1px solid #e6e6e1;display:flex;justify-content:space-between;font-size:11px;color:#5f5f6e;}
@media print{body{padding:16px;}@page{margin:1cm;}}
</style>
</head>
<body>
<div class="header">
  <img src="${logoUrl}" alt="FaiChap" style="height:44px;width:auto;object-fit:contain">
  <div class="report-meta">
    <div class="report-title">Rapport client</div>
    <div class="report-sub">${esc(p.libelle)} · Généré le ${new Date().toLocaleDateString('fr-FR')}</div>
  </div>
</div>

<div class="client-box">
  <div><div class="client-l">Client</div><div class="client-nom">${esc(nom)}</div>${c.telephone ? `<div>${esc(c.telephone)}</div>` : ''}</div>
  <div style="text-align:right"><div class="client-l">Courses sur la période</div><div>${s.courses ? `du ${fmtDate(s.premiere)} au ${fmtDate(s.derniere)}` : 'Aucune course'}</div></div>
</div>

${d.inclResume ? `
<div class="section">
  <div class="section-title">Résumé</div>
  <div class="kpi-row">
    <div class="kpi"><div class="kpi-l">Courses</div><div class="kpi-v" style="color:#2021a0">${s.courses}</div></div>
    <div class="kpi"><div class="kpi-l">Livrées</div><div class="kpi-v" style="color:#2021a0">${s.livrees.length}</div></div>
    <div class="kpi"><div class="kpi-l">Annulées</div><div class="kpi-v">${s.annulees}</div></div>
    <div class="kpi"><div class="kpi-l">En attente / en cours</div><div class="kpi-v">${s.enCours}</div></div>
  </div>
  <div class="kpi-row">
    <div class="kpi"><div class="kpi-l">Montant des courses livrées</div><div class="kpi-v pos">${fmtFCFA(s.ca)}</div></div>
    <div class="kpi"><div class="kpi-l">Panier moyen</div><div class="kpi-v">${fmtFCFA(s.panier)}</div></div>
    <div class="kpi"><div class="kpi-l">Payé</div><div class="kpi-v pos">${fmtFCFA(s.paye)}</div></div>
    <div class="kpi"><div class="kpi-l">Reste à régler</div><div class="kpi-v${s.du ? ' du' : ''}">${fmtFCFA(s.du)}</div></div>
  </div>
</div>` : ''}

${d.inclImpayes && s.impayees.length ? `
<div class="section">
  <div class="section-title">Courses à régler (${s.impayees.length})</div>
  <table>
    <thead><tr><th>Date</th><th>Trajet</th><th>Service</th><th>Montant</th></tr></thead>
    <tbody>${s.impayees.map(x => `
      <tr><td>${fmtDate(x.date_course)}</td><td style="font-size:11px">${trajet(x)}</td><td style="font-size:11px">${esc(servicesMap[x.service_id] || '—')}</td><td class="du">${fmtFCFA(x.prix_total)}</td></tr>`).join('')}
    </tbody>
    <tfoot><tr><td colspan="3">Total à régler</td><td class="du">${fmtFCFA(s.du)}</td></tr></tfoot>
  </table>
</div>` : ''}

${d.inclServices && s.parService.length ? `
<div class="section">
  <div class="section-title">Répartition par service</div>
  <table>
    <thead><tr><th>Service</th><th>Courses livrées</th><th>Montant</th><th>Moy/course</th></tr></thead>
    <tbody>${s.parService.map(x => `
      <tr><td style="font-weight:600">${esc(servicesMap[x.service_id] || 'Autre')}</td><td>${x.courses}</td><td class="pos">${fmtFCFA(x.revenus)}</td><td>${fmtFCFA(Math.round(x.revenus / x.courses))}</td></tr>`).join('')}
    </tbody>
  </table>
</div>` : ''}

${d.inclCommandes && cmds.length ? `
<div class="section">
  <div class="section-title">Détail des courses (${cmds.length})</div>
  <table>
    <thead><tr><th>Date</th><th>Trajet</th><th>Service</th><th>Statut</th><th>Paiement</th><th>Montant</th></tr></thead>
    <tbody>${cmds.map(x => `
      <tr${x.statut === 'annulé' ? ' class="muted"' : ''}>
        <td>${fmtDate(x.date_course)}</td>
        <td style="font-size:11px">${trajet(x)}</td>
        <td style="font-size:11px">${esc(servicesMap[x.service_id] || '—')}</td>
        <td style="font-size:11px">${esc(STATUTS[x.statut]?.label || x.statut)}</td>
        <td style="font-size:11px">${paiement(x)}</td>
        <td>${fmtFCFA(x.prix_total)}</td>
      </tr>`).join('')}
    </tbody>
    <tfoot><tr><td colspan="5">Total des courses livrées</td><td class="pos">${fmtFCFA(s.ca)}</td></tr></tfoot>
  </table>
</div>` : ''}

${d.inclObs && observations ? `
<div class="section">
  <div class="section-title">Observations</div>
  <ul style="padding-left:16px;display:flex;flex-direction:column;gap:6px;font-size:12px;color:#3d3d4a;line-height:1.6">${observations}</ul>
</div>` : ''}

${note ? `
<div class="section">
  <div class="section-title">Note</div>
  <div class="note-box">${esc(note)}</div>
</div>` : ''}

<div class="footer">
  <span>FaiChap · Rapport client ${esc(nom)} · ${esc(p.libelle)}</span>
  <span>Montants en FCFA</span>
</div>
</body></html>`;
}
