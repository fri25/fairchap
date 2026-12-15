// ══════════════════════════════════════
// MODULE IMPAYÉS
// Courses livrées pas encore payées, regroupées par client.
// Un opérateur ne voit que les siennes (RLS sur commandes).
// Clé client = téléphone, sinon nom (comme clients_stats), en
// attendant la fiche client.
// ══════════════════════════════════════
let impCourses = [];        // courses impayées chargées
const impOuverts = new Set(); // clés des clients dépliés
let impAffiches = [];         // groupes affichés (index utilisé dans les onclick)

// Toutes les courses livrées non payées (sans limite de 1000 lignes)
async function fetchImpayes() {
  return fetchAll(() => sb
    .from('commandes')
    .select('id, date_course, nom_client, telephone_client, adresse_depart, adresse_arrivee, prix_total, service_id, statut, statut_paiement')
    .eq('statut', 'livré')
    .eq('statut_paiement', 'non_payé')
    .order('date_course')
    .order('id'));
}

function majBadgeImpayes(list) {
  const el = document.getElementById('badge-impayes');
  if (el) el.textContent = list.length || '';
}

async function loadImpayes() {
  const { data, error } = await fetchImpayes();
  if (error) { toast('Erreur chargement impayés : ' + error.message, 'error'); return; }
  impCourses = data;
  majBadgeImpayes(data);
  renderImpayes();
}

function cleClient(c) {
  return norm(c.telephone_client || c.nom_client || '') || '__inconnu__';
}

function joursDepuis(dateStr) {
  return Math.max(0, Math.round((parseDate(isoDate()) - parseDate(dateStr)) / 86400000));
}
function libDepuis(dateStr) {
  const j = joursDepuis(dateStr);
  return j === 0 ? "aujourd'hui" : j === 1 ? 'hier' : `${j} jours`;
}

// Regroupe par client ; courses du plus ancien au plus récent
function groupesImpayes() {
  const map = new Map();
  impCourses.forEach(c => {
    const k = cleClient(c);
    if (!map.has(k)) map.set(k, { cle: k, nom: null, tel: null, courses: [], total: 0 });
    const g = map.get(k);
    g.courses.push(c);
    g.total += Number(c.prix_total || 0);
    // Nom et téléphone les plus récents
    if (c.nom_client) g.nom = c.nom_client;
    if (c.telephone_client) g.tel = c.telephone_client;
  });
  return [...map.values()].map(g => ({ ...g, ancien: g.courses[0].date_course }));
}

function renderImpayes() {
  const q   = norm(document.getElementById('imp-search')?.value);
  const tri = document.getElementById('imp-tri')?.value || 'montant';
  const groupes = groupesImpayes();

  // Résumé (sur tous les impayés, pas seulement la recherche)
  const total = groupes.reduce((s, g) => s + g.total, 0);
  document.getElementById('imp-total').textContent   = fmtFCFA(total);
  document.getElementById('imp-nb').textContent      = impCourses.length;
  document.getElementById('imp-clients').textContent = groupes.length;
  document.getElementById('imp-ancien').textContent  = impCourses.length
    ? `${fmtDate(impCourses[0].date_course)} (${libDepuis(impCourses[0].date_course)})` : '—';

  const list = groupes
    .filter(g => !q || norm(`${g.nom || ''} ${g.tel || ''}`).includes(q))
    .sort((a, b) =>
      tri === 'ancien' ? a.ancien.localeCompare(b.ancien)
      : tri === 'nom'  ? (a.nom || '').localeCompare(b.nom || '', 'fr')
      : b.total - a.total);

  impAffiches = list;
  const tbody = document.getElementById('imp-tbody');
  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="5"><div class="empty">
      <i class="fa-solid fa-circle-check" style="color:var(--success);opacity:1"></i>
      <p>${impCourses.length ? 'Aucun client ne correspond à la recherche' : 'Aucun impayé : tout est encaissé 🎉'}</p>
    </div></td></tr>`;
    return;
  }

  tbody.innerHTML = list.map((g, i) => {
    const ouvert = impOuverts.has(g.cle);
    const ids = g.courses.map(c => `'${esc(c.id)}'`).join(',');
    const ageCls = joursDepuis(g.ancien) > 30 ? 'imp-age-old' : '';
    const ligne = `<tr class="imp-client ${ouvert ? 'open' : ''}" onclick="toggleImpClient(${i})">
      <td>
        <div style="font-weight:500"><i class="fa-solid fa-chevron-right" style="font-size:11px;margin-right:6px"></i>${g.nom ? esc(g.nom) : '<span class="td-muted">Client sans nom</span>'}</div>
        ${g.tel ? `<div class="td-muted" style="padding-left:20px">${esc(g.tel)}</div>` : ''}
      </td>
      <td>${g.courses.length}</td>
      <td class="td-mono" style="color:var(--warning)">${fmtFCFA(g.total)}</td>
      <td class="${ageCls}">${esc(libDepuis(g.ancien))}</td>
      <td style="text-align:right">
        <button class="header-btn btn-sm btn-success-soft" onclick="event.stopPropagation();ouvrirPaiement([${ids}])">
          <i class="fa-solid fa-hand-holding-dollar"></i> ${g.courses.length > 1 ? 'Tout encaisser' : 'Encaisser'}
        </button>
      </td>
    </tr>`;
    const details = !ouvert ? '' : g.courses.map(c => `<tr class="imp-course">
      <td>
        <div>${esc(fmtDate(c.date_course))} <span class="td-muted">· ${esc(servicesMap[c.service_id] || '—')}</span></div>
        <div class="td-muted" style="font-size:12px">${esc(truncate(c.adresse_depart, 30))} → ${esc(truncate(c.adresse_arrivee, 30))}</div>
      </td>
      <td></td>
      <td class="td-mono">${fmtFCFA(c.prix_total)}</td>
      <td class="td-muted">${esc(libDepuis(c.date_course))}</td>
      <td style="text-align:right">
        <button class="header-btn btn-ghost btn-sm" onclick="ouvrirPaiement(['${esc(c.id)}'])" title="Encaisser cette course seulement">
          <i class="fa-solid fa-hand-holding-dollar"></i> Encaisser
        </button>
      </td>
    </tr>`).join('');
    return ligne + details;
  }).join('');
}

function toggleImpClient(i) {
  const cle = impAffiches[i]?.cle;
  if (!cle) return;
  impOuverts.has(cle) ? impOuverts.delete(cle) : impOuverts.add(cle);
  renderImpayes();
}

// ══════════════════════════════════════
// ENCAISSER (une ou plusieurs courses)
// Un clic sur le mode de paiement suffit.
// ══════════════════════════════════════
let payIds = [];

function ouvrirPaiement(ids) {
  const parId = new Map([...allCommandes, ...impCourses].map(c => [c.id, c]));
  const courses = ids.map(id => parId.get(id)).filter(Boolean);
  if (!courses.length) return;
  payIds = courses.map(c => c.id);

  const total = courses.reduce((s, c) => s + Number(c.prix_total || 0), 0);
  const noms  = [...new Set(courses.map(c => c.nom_client).filter(Boolean))];
  document.getElementById('pay-recap').innerHTML =
    `${noms.length === 1 ? `<strong>${esc(noms[0])}</strong> · ` : ''}` +
    `${courses.length} course${courses.length > 1 ? 's' : ''} · <strong>${fmtFCFA(total)}</strong>`;
  fpSet('pay-date', isoDate());
  document.querySelectorAll('#m-paiement .pay-mode').forEach(b => { b.disabled = false; });
  openModal('m-paiement');
}

async function confirmerPaiement(mode) {
  if (!payIds.length) return;
  const btns = document.querySelectorAll('#m-paiement .pay-mode');
  btns.forEach(b => { b.disabled = true; });
  const n = await rpc('marquer_paye', {
    p_ids:  payIds,
    p_mode: mode,
    p_date: document.getElementById('pay-date').value || null
  });
  btns.forEach(b => { b.disabled = false; });
  if (n === null) return;

  closeModal('m-paiement');
  toast(n > 1 ? `${n} courses encaissées (${modeLabel(mode, true)}) ✓` : `Course encaissée (${modeLabel(mode, true)}) ✓`);
  payIds = [];
  refreshCurrentView();
}
