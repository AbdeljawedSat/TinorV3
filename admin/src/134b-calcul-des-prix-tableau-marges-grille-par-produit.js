  // ============================================================================
  // CALCUL DES PRIX ET DES MARGES (gérant) — tableau huile × format et grille par produit.
  // Tout est dérivé des grilles (coût de revient, prix détail), des paramètres (salaire, marge, TVA),
  // des remises en % et de /couts/frais (conditionnement, charges, transport de vente).
  // ============================================================================
  const CALC_FRAC = { '10ml': 0.01, '30ml': 0.03, '100ml': 0.10, '250ml': 0.25, '1000ml': 1 };
  let CALC_PARAMS = { frais_conditionnement: 0, charges_pct: 0, transport_unite: 0 }, CALC_CHARGE = false, CALC_SEL = null;

  function calculFormat(g, k) {
    const s = APP_DATA.settings || {}, frac = CALC_FRAC[k], f = g.formats[k], tva = Number(s.tva ?? 19);
    const ce = g.costEntry || {}, prodJ = Math.max(0.1, Number(ce.rendement_jour || g.prod || 1) * (1 + Number(s.rend_pct || 0) / 100));
    const mat = Number(ce.cout_matiere ?? g.matiere) * (1 + Number(s.matiere_pct || 0) / 100) * frac;
    const ouv = Number(s.salaire || 0) / prodJ * frac;
    const ae = (Number(g.amortissement ?? 5) + Number(g.electricite_par_litre || 0)) * frac;
    const emb = f.baseHT - g.coutRevient * frac;
    const autres = f.baseHT - (mat + ouv + ae + emb);            // écart si le coût de revient est forcé
    const cond = Number(CALC_PARAMS.frais_conditionnement || 0);
    const cout = f.baseHT + cond;
    const niveaux = [{ nom: 'Détail', pct: 0 }, ...REF_DATA.remises.filter(r => r.type === 'pourcentage' && Number(r.pourcentage) > 0).map(r => ({ nom: r.nom, pct: Number(r.pourcentage) }))].map(n => {
      const prix = f.prixDetail * (1 - n.pct / 100), ht = prix / (1 + tva / 100);
      const benef = ht - cout - ht * Number(CALC_PARAMS.charges_pct || 0) / 100 - Number(CALC_PARAMS.transport_unite || 0);
      return { ...n, prix, ht, benef, mn: ht > 0 ? benef / ht * 100 : 0, mc: cout > 0 ? (ht - cout) / cout * 100 : 0 };
    });
    const conseille = cout * (1 + Number(s.marge || 0) / 100) * (1 + tva / 100);
    return { mat, ouv, ae, emb, autres, cond, cout, prixDetail: f.prixDetail, conseille, niveaux };
  }
  // Mode « catalogue » : sans grille de prix, on calcule à partir des produits vendables (prix de vente TTC + fiche de coût).
  function produitsCalc() { return (APP_DATA.produits || []).filter(p => p.actif !== false && p.vendable && Number(p.prix_vente) > 0); }
  function calculProduit(p) {
    const s = APP_DATA.settings || {}, tva = Number(p.tva ?? s.tva ?? 19);
    let f = null; try { f = typeof p.cout_fiche === 'string' ? JSON.parse(p.cout_fiche) : p.cout_fiche; } catch (e) {}
    const n = k => Math.max(0, Number(f && f[k]) || 0);
    let somme = n('matiere') + n('transport_achat') + n('ouvrier') + n('electricite') + n('amortissement') + n('emballage') + n('conditionnement'), estime = false;
    if (!(somme > 0) && !(Number(p.cout_standard) > 0)) {
      // Fiche vide : coût estimé depuis le tableau « coût de production par huile » (Paramètres), sans rien enregistrer.
      const e = typeof ctabPlan === 'function' ? ctabPlan().find(x => x.p.id === p.id) : null;
      if (e) { f = e.fiche; somme = e.nouveau; estime = true; }
    }
    const cout = somme > 0 ? somme : (Number(p.cout_standard) > 0 ? Number(p.cout_standard) : null);
    const vente = n('vente'), prixDetail = Number(p.prix_vente);
    const parts = somme > 0 ? { mat: n('matiere') + n('transport_achat'), ouv: n('ouvrier'), ae: n('electricite') + n('amortissement'), emb: n('emballage'), cond: n('conditionnement') } : { mat: 0, ouv: 0, ae: 0, emb: cout || 0, cond: 0 };
    const niveaux = [{ nom: 'Détail', pct: 0 }, ...REF_DATA.remises.filter(r => r.type === 'pourcentage' && Number(r.pourcentage) > 0).map(r => ({ nom: r.nom, pct: Number(r.pourcentage) }))].map(nv => {
      const prix = prixDetail * (1 - nv.pct / 100), ht = prix / (1 + tva / 100);
      const benef = cout === null ? null : ht - cout - ht * Number(CALC_PARAMS.charges_pct || 0) / 100 - Number(CALC_PARAMS.transport_unite || 0) - vente;
      return { ...nv, prix, ht, benef, mn: benef === null || ht <= 0 ? null : benef / ht * 100 };
    });
    return { nom: p.nom, id: p.id, estime, cout, parts, prixDetail, vente, niveaux, conseille: cout === null ? null : (cout + vente) * (1 + Number(s.marge || 0) / 100) * (1 + tva / 100) };
  }
  const fmtB = v => v === null ? '—' : fmtDT(v), fmtM = v => v === null ? '—' : fmtNum(v, 1) + ' %';
  const calcCls = (x) => x !== null && x < 0 ? 'style="color:var(--danger,#b00020); font-weight:700;"' : '';

  // Lignes du tableur « Prix et marges » : une par format de grille, ou (sans grille) une par produit vendable.
  let CX_SEL = null, CX_FILTRE = 'tous', CX_Q = '';
  function cxLignes() {
    const gr = APP_DATA.grilles || [], L = [];
    if (gr.length) gr.forEach(g => Object.keys(CALC_FRAC).filter(k => g.formats[k]).forEach(k => { const c = calculFormat(g, k); L.push({ cle: 'g' + g.id + k, groupe: g.produit_nom || '—', nom: 'Flacon ' + k.replace('ml', ' ml').replace('1000 ml', '1 L'), c: { ...c, parts: { mat: c.mat, ouv: c.ouv, ae: c.ae, emb: c.emb + c.autres, cond: c.cond }, estime: false }, modifiable: null }); }));
    else produitsCalc().forEach(p => { const c = calculProduit(p), m = String(p.nom).split(/\s+[—–-]\s+/); L.push({ cle: 'p' + p.id, groupe: m.length > 1 ? m[0] : 'Autres produits', nom: m.length > 1 ? m.slice(1).join(' — ') : p.nom, c, modifiable: p }); });
    return L;
  }
  const cxClasse = (n, cout) => n.benef === null || cout === null ? 'cxMn' : n.benef < 0 ? 'cxM0' : (n.benef / cout * 100 >= Number((APP_DATA.settings || {}).marge || 0)) ? 'cxM3' : 'cxM2';
  const cxPill = (n, cout) => `<span class="cxM ${cxClasse(n, cout)}" title="Bénéfice ${fmtB(n.benef)} · prix TTC ${fmtDT(n.prix)}">${n.mn === null || n.mn === undefined ? '—' : fmtNum(n.mn, 0) + ' %'}</span><span class="cxSub">${fmtNum(n.prix, 2)} DT</span>`;
  function renderCalculPrix() {
    if (!document.getElementById('view-calcul-prix') || typeof isGerant !== 'function' || !isGerant()) return;
    if (!CALC_CHARGE) { CALC_CHARGE = true; apiFetch('/couts/frais').then(p => { CALC_PARAMS = p; renderCalculPrix(); }).catch(() => {}); }
    if (typeof ctabRender === 'function' && !document.getElementById('calcPrixPaneTableauCout').contains(document.activeElement)) ctabRender();
    const sg = APP_DATA.settings || {}, setv = (id, v) => { const e = document.getElementById(id); if (e && document.activeElement !== e) e.value = v ?? 0; };
    setv('cpSalaire', sg.salaire); setv('cpMatierePct', sg.matiere_pct); setv('cpRendPct', sg.rend_pct); setv('cpMarge', sg.marge); setv('cpTva', sg.tva);
    setv('cpCond', CALC_PARAMS.frais_conditionnement); setv('cpCharges', CALC_PARAMS.charges_pct); setv('cpTransport', CALC_PARAMS.transport_unite);
    if (document.activeElement && document.activeElement.id === 'cxSearch') { /* garde la saisie */ }
    const toutes = cxLignes(), niveaux = toutes.length ? toutes[0].c.niveaux : [];
    const groupes = [...new Set(toutes.map(l => l.groupe))];
    const perte = l => l.c.niveaux.some(n => n.benef !== null && n.benef < 0), sans = l => l.c.cout === null;
    const lignes = toutes.filter(l => (CX_FILTRE === 'tous' || (CX_FILTRE === 'perte' ? perte(l) : CX_FILTRE === 'sans' ? sans(l) : l.groupe === CX_FILTRE)) && sansAccent(l.groupe + ' ' + l.nom).includes(sansAccent(CX_Q)));
    const connus = toutes.filter(l => l.c.niveaux[0].mn !== null && l.c.niveaux[0].mn !== undefined), moy = connus.length ? connus.reduce((t, l) => t + l.c.niveaux[0].mn, 0) / connus.length : null;
    document.getElementById('cxKpi').innerHTML = `<div><b>Produits</b><span>${toutes.length}</span></div><div><b>Marge nette moyenne</b><span class="${moy !== null && moy < 0 ? 'cxNeg' : 'cxPos'}">${moy === null ? '—' : fmtNum(moy, 0) + ' %'}</span></div><div><b>Vendus à perte</b><span class="${toutes.filter(perte).length ? 'cxNeg' : ''}">${toutes.filter(perte).length}</span></div><div><b>Sans coût</b><span style="color:#b45309">${toutes.filter(sans).length}</span></div><div><b>Marge visée</b><span>${fmtNum(sg.marge || 0, 0)} %</span></div>`;
    const chip = (k, t) => `<button class="cxChip ${CX_FILTRE === k ? 'on' : ''}" data-cx="${esc(k)}">${esc(t)}</button>`;
    document.getElementById('cxChips').innerHTML = chip('tous', 'Tous') + groupes.map(g => chip(g, g.replace(/^Huile (de |d['’])/i, ''))).join('') + chip('perte', 'À perte') + chip('sans', 'Sans coût');
    document.getElementById('cxHead').innerHTML = `<tr><th>Produit</th><th>Coût de revient</th><th>Prix TTC</th>${niveaux.map(n => `<th>${esc(n.nom)}${n.pct ? ' −' + n.pct + ' %' : ''}</th>`).join('')}</tr>`;
    let html = '', dernier = null;
    lignes.forEach(l => {
      if (l.groupe !== dernier) { html += `<tr class="cxG"><td colspan="${3 + niveaux.length}">${esc(l.groupe)}</td></tr>`; dernier = l.groupe; }
      const c = l.c;
      html += `<tr data-cx="${l.cle}" class="${CX_SEL === l.cle ? 'cxSel' : ''}"><td><b>${esc(l.nom)}</b></td><td>${c.cout === null ? '<span class="cxSub" style="font-size:13px">à renseigner</span>' : fmtNum(c.cout, 3) + (c.estime ? ' <span class="cxSub" style="display:inline" title="Estimé depuis le tableau coût de production">est.</span>' : '')}</td>
        <td>${l.modifiable ? `<input class="cxEdit" type="number" step="any" min="0" data-prix="${l.modifiable.id}" value="${c.prixDetail}">` : fmtNum(c.prixDetail, 3)}</td>${c.niveaux.map(n => `<td>${cxPill(n, c.cout === null ? null : c.cout)}</td>`).join('')}</tr>`;
    });
    document.getElementById('cxBody').innerHTML = html || `<tr><td colspan="${3 + niveaux.length}" class="rowMeta" style="text-align:center;padding:24px;">${toutes.length ? 'Aucun produit ne correspond au filtre.' : 'Aucun produit vendable avec un prix : créez les produits dans Paramètres ou renseignez les prix dans Stock &gt; Produits.'}</td></tr>`;
    document.getElementById('cxNote').textContent = (APP_DATA.grilles || []).length ? 'Calcul à partir de la Grille de prix (prix modifiables dans Grille de prix > Détail). Pastille = marge nette ; vert si le bénéfice atteint la marge visée, jaune s\'il est plus bas, rouge à perte.' : 'Calcul à partir des produits vendables. Modifiez le prix TTC dans la case : il est enregistré sur le produit. Pastille = marge nette ; vert si le bénéfice atteint la marge visée, jaune s\'il est plus bas, rouge à perte.';
    cxTiroir(toutes);
  }
  function cxTiroir(toutes) {
    const dr = document.getElementById('cxDrawer'), l = (toutes || cxLignes()).find(x => x.cle === CX_SEL);
    if (!l) { dr.style.display = 'none'; return; }
    const c = l.c, COL = { mat: '#0f4c6b', ouv: '#C8963A', ae: '#8a6a1f', emb: '#6f8f72', cond: '#b9b29a' }, noms = { mat: 'Matière', ouv: 'Ouvrier', ae: 'Élec. + amort.', emb: 'Emballage', cond: 'Conditionnement' };
    const keys = Object.keys(noms).filter(k => c.parts[k] > 0);
    dr.style.display = '';
    dr.innerHTML = `<h3>${esc(l.groupe)} — ${esc(l.nom)}</h3><div class="rowMeta">Coût de revient détaillé</div>
      ${c.cout ? `<div class="cxBar">${keys.map(k => `<i style="width:${c.parts[k] / c.cout * 100}%;background:${COL[k]}"></i>`).join('')}</div>` : '<div class="rowMeta" style="margin:10px 0">Coût à renseigner : Stock &gt; Produits &gt; Modifier &gt; fiche de coût, ou Paramètres &gt; « Appliquer aux fiches de coût ».</div>'}
      ${keys.map(k => `<div class="l"><span><b style="display:inline-block;width:9px;height:9px;background:${COL[k]};border-radius:3px;margin-right:6px"></b>${noms[k]}</span><b>${fmtNum(c.parts[k], 3)}</b></div>`).join('')}
      <div class="l t"><span>Coût de revient</span><b>${c.cout === null ? '—' : fmtNum(c.cout, 3) + ' DT'}</b></div>${c.estime ? '<div class="rowMeta">Estimé depuis le tableau coût de production (fiche vide).</div>' : ''}
      <div class="l" style="margin-top:8px"><span>Prix conseillé (marge ${fmtNum((APP_DATA.settings || {}).marge || 0, 0)} %)</span><b>${c.conseille === null ? '—' : fmtNum(c.conseille, 3) + ' DT'}</b></div>
      <table style="width:100%;margin-top:10px;font-size:13px;border-collapse:collapse"><tr><th style="text-align:left">Niveau</th><th style="text-align:right">Prix TTC</th><th style="text-align:right">Bénéfice</th></tr>${c.niveaux.map(n => `<tr><td>${esc(n.nom)}${n.pct ? ' −' + n.pct + ' %' : ''}</td><td style="text-align:right">${fmtNum(n.prix, 3)}</td><td style="text-align:right" class="${n.benef !== null && n.benef < 0 ? 'cxNeg' : 'cxPos'}">${n.benef === null ? '—' : fmtNum(n.benef, 3)}</td></tr>`).join('')}</table>`;
  }
  function renderCalculPrixProduit() { renderCalculPrix(); }
  document.getElementById('cxBody').addEventListener('click', e => {
    if (e.target.closest('input')) return;
    const tr = e.target.closest('tr[data-cx]'); if (!tr) return;
    CX_SEL = CX_SEL === tr.dataset.cx ? null : tr.dataset.cx; renderCalculPrix();
  });
  document.getElementById('cxBody').addEventListener('change', async e => {
    const id = e.target.dataset.prix; if (!id) return;
    const p = (APP_DATA.produits || []).find(x => String(x.id) === id), v = Number(e.target.value);
    if (!p || !(v >= 0)) return;
    try { await apiFetch('/produits/' + id, { method: 'PUT', body: JSON.stringify({ ...p, prix_vente: v }) }); APP_DATA.produits = await apiFetch('/produits'); notifier('Prix enregistré : ' + p.nom + ' → ' + fmtDT(v), 'succes'); }
    catch (err) { notifier(err.message, 'erreur'); }
    renderCalculPrix();
  });
  document.getElementById('cxChips').addEventListener('click', e => { const b = e.target.closest('[data-cx]'); if (b) { CX_FILTRE = b.dataset.cx; renderCalculPrix(); } });
  document.getElementById('cxSearch').addEventListener('input', e => { CX_Q = e.target.value; renderCalculPrix(); document.getElementById('cxSearch').focus(); });

  document.getElementById('cpSave').addEventListener('click', async () => {
    const st = document.getElementById('cpStatus'), v = id => Number(document.getElementById(id).value) || 0;
    try {
      APP_DATA.settings = await apiFetch('/settings', { method: 'PUT', body: JSON.stringify({ salaire: v('cpSalaire'), matiere_pct: v('cpMatierePct'), rend_pct: v('cpRendPct'), marge: v('cpMarge'), tva: v('cpTva') }) });
      CALC_PARAMS = await apiFetch('/couts/frais', { method: 'PUT', body: JSON.stringify({ frais_presse: CALC_PARAMS.frais_presse || 0, frais_filtration: CALC_PARAMS.frais_filtration || 0, frais_melange: CALC_PARAMS.frais_melange || 0, frais_conditionnement: v('cpCond'), charges_pct: v('cpCharges'), transport_unite: v('cpTransport') }) });
      try { const g = await apiFetch('/grille-huiles'); APP_DATA.grilles = g; } catch (e) {}
      st.textContent = 'Enregistré — prix recalculés.'; setTimeout(() => { st.textContent = ''; }, 2500);
      renderCalculPrix();
    } catch (e) { st.textContent = e.message; }
  });
  // Le contenu de l'ancien écran « Marges & coûts » (période, regroupement, frais) devient l'onglet « Résultats ».
  (function () {
    const src = document.getElementById('view-marges'), dst = document.getElementById('calcPrixPaneResultats');
    if (!src || !dst) return;
    [...src.children].filter(e => !e.classList.contains('pageHead')).forEach(e => dst.appendChild(e));
    src.style.display = 'none';
  })();
  let CALC_TAB = 'resultats';
  function calcOnglet(tab) {
    if (tab) CALC_TAB = tab;
    document.querySelectorAll('.calcPrixTab').forEach(x => x.classList.toggle('on', x.dataset.tab === CALC_TAB));
    ['Resultats', 'Prix', 'Parametres'].forEach(n => { document.getElementById('calcPrixPane' + n).style.display = n.toLowerCase() === CALC_TAB ? '' : 'none'; });
    if (CALC_TAB === 'resultats' && typeof chargerMarges === 'function') chargerMarges().catch(e => notifier(e.message, 'erreur'));
  }
  document.querySelectorAll('.calcPrixTab').forEach(b => b.addEventListener('click', () => calcOnglet(b.dataset.tab)));

  // ---- Tableau « coût de production par huile » → fiches de coût des produits ----
  const CTAB_DEFAUT = { huiles: [
    { mot: 'sésame', mat: 19.23, rend: 35 }, { mot: 'nigelle', mat: 56.6, rend: 20 }, { mot: 'ricin', mat: 69.23, rend: 20 },
    { mot: 'amande', mat: 83.33, rend: 15 }, { mot: 'lin', mat: 16.67, rend: 35 }, { mot: 'figue', mat: 660, rend: 1 }, { mot: 'datte', mat: 88.5, rend: 1 }],
    emb: { '10ml': 1.5, '30ml': 2, '100ml': 1.8, '250ml': 2.5, '1000ml': 4 }, amort: 5, elec: 0 };
  let CTAB = JSON.parse(JSON.stringify(CTAB_DEFAUT)), CTAB_PLAN = [];
  try { const sv = JSON.parse(localStorage.getItem('tinor_ctab') || 'null'); if (sv && sv.huiles && sv.emb) CTAB = sv; } catch (e) {}
  const ctabSauve = () => { try { localStorage.setItem('tinor_ctab', JSON.stringify(CTAB)); } catch (e) {} };
  const sansAccent = x => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  function ctabCoutLitre(h) { const sal = Number((APP_DATA.settings || {}).salaire || 0); return h.mat + sal / Math.max(0.1, h.rend) + CTAB.amort + CTAB.elec; }
  function ctabRender() {
    const sal = Number((APP_DATA.settings || {}).salaire || 0);
    document.getElementById('cpTabHuiles').innerHTML = CTAB.huiles.map((h, i) => `<tr><td><input data-ct="mot" data-i="${i}" value="${esc(h.mot)}" style="width:150px"></td><td class="num"><input type="number" step="any" min="0" data-ct="mat" data-i="${i}" value="${h.mat}" style="width:100px"></td><td class="num"><input type="number" step="any" min="0.1" data-ct="rend" data-i="${i}" value="${h.rend}" style="width:100px"></td><td class="num"><b>${fmtDT(ctabCoutLitre(h))}</b></td></tr>`).join('');
    document.getElementById('cpTabEmb').innerHTML = Object.keys(CALC_FRAC).map(k => `<div><label style="display:block;font-size:12px;margin-bottom:3px;">Emballage ${k.replace('ml', ' ml')} (DT)</label><input type="number" step="any" min="0" data-ce="${k}" value="${CTAB.emb[k]}" style="width:100px"></div>`).join('')
      + `<div><label style="display:block;font-size:12px;margin-bottom:3px;">Amortissement (DT/L)</label><input type="number" step="any" min="0" data-ca="amort" value="${CTAB.amort}" style="width:110px"></div><div><label style="display:block;font-size:12px;margin-bottom:3px;">Électricité (DT/L)</label><input type="number" step="any" min="0" data-ca="elec" value="${CTAB.elec}" style="width:110px"></div><span class="rowMeta">Salaire ouvrier : ${fmtDT(sal)}/jour (onglet Paramètres)</span>`;
  }
  document.getElementById('cpTabHuiles').addEventListener('change', e => { const i = e.target.dataset.i; if (i === undefined) return; const k = e.target.dataset.ct; CTAB.huiles[i][k] = k === 'mot' ? e.target.value.trim() : Number(e.target.value) || 0; ctabSauve(); ctabRender(); });
  document.getElementById('cpTabEmb').addEventListener('change', e => { if (e.target.dataset.ce) CTAB.emb[e.target.dataset.ce] = Number(e.target.value) || 0; if (e.target.dataset.ca) CTAB[e.target.dataset.ca] = Number(e.target.value) || 0; ctabSauve(); ctabRender(); });
  function ctabFormat(nom) {
    const n = sansAccent(nom);
    const m = n.match(/(\d+)\s*ml/); if (m && CALC_FRAC[m[1] + 'ml']) return m[1] + 'ml';
    if (/\b1\s*(l|litre)\b/.test(n) && /flacon|bouteille/.test(n)) return '1000ml';
    if (/vrac|filtree/.test(n)) return 'litre';
    return null;
  }
  function ctabPlan() {
    const sal = Number((APP_DATA.settings || {}).salaire || 0), plan = [];
    (APP_DATA.produits || []).filter(p => p.actif !== false && /huile/.test(sansAccent(p.nom))).forEach(p => {
      const n = sansAccent(p.nom), h = CTAB.huiles.find(x => x.mot && new RegExp('(^|[^a-z])' + sansAccent(x.mot) + '([^a-z]|$)').test(n)), fm = ctabFormat(p.nom);
      if (!h || !fm) return;
      const frac = fm === 'litre' ? 1 : CALC_FRAC[fm];
      let ancien = null; try { const f = typeof p.cout_fiche === 'string' ? JSON.parse(p.cout_fiche) : p.cout_fiche; ancien = f || null; } catch (e) {}
      const garde = k => Math.max(0, Number(ancien && ancien[k]) || 0);
      const fiche = { matiere: +(h.mat * frac).toFixed(4), transport_achat: garde('transport_achat'), ouvrier: +(sal / Math.max(0.1, h.rend) * frac).toFixed(4), electricite: +(CTAB.elec * frac).toFixed(4), amortissement: +(CTAB.amort * frac).toFixed(4), emballage: fm === 'litre' ? 0 : Number(CTAB.emb[fm] || 0), conditionnement: garde('conditionnement'), vente: garde('vente') };
      const nouveau = ['matiere', 'transport_achat', 'ouvrier', 'electricite', 'amortissement', 'emballage', 'conditionnement'].reduce((t, k) => t + fiche[k], 0);
      const av = ancien ? ['matiere', 'transport_achat', 'ouvrier', 'electricite', 'amortissement', 'emballage', 'conditionnement'].reduce((t, k) => t + garde(k), 0) : (Number(p.cout_standard) || null);
      plan.push({ p, h, fm, fiche, nouveau, ancien: av || null });
    });
    return plan;
  }
  document.getElementById('cpTabApercu').addEventListener('click', () => {
    CTAB_PLAN = ctabPlan();
    const st = document.getElementById('cpTabStatus'), tb = document.getElementById('cpTabPreviewBody');
    document.getElementById('cpTabPreview').style.display = CTAB_PLAN.length ? '' : 'none';
    tb.innerHTML = CTAB_PLAN.map(x => `<tr><td>${esc(x.p.nom)}</td><td>${esc(x.h.mot)} · ${x.fm === 'litre' ? 'au litre (vrac/filtrée)' : x.fm.replace('ml', ' ml')}</td><td class="num">${x.ancien === null ? '—' : fmtDT(x.ancien)}</td><td class="num"><b>${fmtDT(x.nouveau)}</b></td></tr>`).join('');
    document.getElementById('cpTabAppliquer').disabled = !CTAB_PLAN.length;
    st.textContent = CTAB_PLAN.length ? CTAB_PLAN.length + ' produit(s) concerné(s).' : 'Aucun produit « Huile de … Flacon/Vrac/Filtrée » ne correspond aux huiles du tableau.';
  });
  document.getElementById('cpTabAppliquer').addEventListener('click', async () => {
    const st = document.getElementById('cpTabStatus'), btn = document.getElementById('cpTabAppliquer'); let ok = 0;
    btn.disabled = true;
    try {
      for (const x of CTAB_PLAN) { await apiFetch('/produits/' + x.p.id, { method: 'PUT', body: JSON.stringify({ ...x.p, cout_fiche: x.fiche }) }); ok++; st.textContent = ok + ' / ' + CTAB_PLAN.length + '…'; }
      if (typeof loadAllData === 'function') { try { await loadAllData(); } catch (e) {} } else { APP_DATA.produits = await apiFetch('/produits'); }
      st.textContent = ok + ' fiche(s) de coût remplie(s).'; document.getElementById('cpTabPreview').style.display = 'none'; CTAB_PLAN = []; renderCalculPrix();
    } catch (e) { st.textContent = ok + ' faite(s), erreur : ' + e.message; btn.disabled = false; }
  });
  ctabRender();

  // ---- Catalogue des huiles : création des graines, vrac, filtrée et flacons manquants ----
  const CCAT_DEFAUT = [
    { on: true, nom: 'Graines de sésame', mot: 'sésame', p: [11, 9, 18.5, 72] }, { on: true, nom: 'Graines de nigelle', mot: 'nigelle', p: [14, 15, 35, 135] },
    { on: true, nom: 'Graines de ricin', mot: 'ricin', p: [12.5, 17, 40, 155] }, { on: true, nom: "Graines d'amande douce", mot: 'amande', p: [13, 20, 47, 180] },
    { on: true, nom: 'Graines de lin', mot: 'lin', p: [11, 9, 17, 60] }, { on: true, nom: 'Pépins de figue de barbarie', mot: 'figue', p: [78, 170, 400, 1550] },
    { on: true, nom: 'Graines de noyau de datte', mot: 'datte', p: [38, 22, 50, 190] }];
  let CCAT = JSON.parse(JSON.stringify(CCAT_DEFAUT));
  try { const sv = JSON.parse(localStorage.getItem('tinor_ccat') || 'null'); if (Array.isArray(sv) && sv.length) CCAT = sv; } catch (e) {}
  const ccatSauve = () => { try { localStorage.setItem('tinor_ccat', JSON.stringify(CCAT)); } catch (e) {} };
  function ccatRender() {
    document.getElementById('cpCatBody').innerHTML = CCAT.map((c, i) => `<tr><td><input type="checkbox" data-cc="on" data-i="${i}" ${c.on ? 'checked' : ''}></td><td><input data-cc="nom" data-i="${i}" value="${esc(c.nom)}" style="width:230px"></td><td><input data-cc="mot" data-i="${i}" value="${esc(c.mot)}" style="width:90px"></td>${c.p.map((v, k) => `<td class="num"><input type="number" step="any" min="0" data-cc="p${k}" data-i="${i}" value="${v}" style="width:80px"></td>`).join('')}</tr>`).join('');
  }
  document.getElementById('cpCatBody').addEventListener('change', e => {
    const i = e.target.dataset.i, k = e.target.dataset.cc; if (i === undefined) return;
    if (k === 'on') CCAT[i].on = e.target.checked; else if (k === 'nom' || k === 'mot') CCAT[i][k] = e.target.value.trim(); else CCAT[i].p[Number(k.slice(1))] = e.target.value === '' ? null : Number(e.target.value) || 0;
    ccatSauve();
  });
  document.getElementById('cpCatCreer').addEventListener('click', async () => {
    const st = document.getElementById('cpCatStatus'), btn = document.getElementById('cpCatCreer');
    const fmts = ['10ml', '30ml', '100ml', '250ml', '1000ml'].map(code => REF_DATA.formats.find(f => f.code === code)).filter(Boolean);
    const prixDe = (c, code) => ({ '30ml': c.p[0], '100ml': c.p[1], '250ml': c.p[2], '1000ml': c.p[3] }[code] ?? null);
    const lignes = CCAT.filter(c => c.on && c.nom && c.mot);
    if (!lignes.length) { st.textContent = 'Aucune ligne cochée.'; return; }
    btn.disabled = true; let crees = 0, ignores = 0, fait = 0;
    try {
      for (const c of lignes) {
        const derives = { vrac: true, filtree: true, formats: fmts.map(f => ({ format_id: f.id, prix_vente: prixDe(c, f.code) })) };
        const mot = new RegExp('(^|[^a-z])' + sansAccent(c.mot) + '([^a-z]|$)');
        const graine = (APP_DATA.produits || []).find(p => p.type_article === 'MATIERE_PREMIERE' && p.actif !== false && mot.test(sansAccent(p.nom)));
        let r;
        if (graine) r = await apiFetch('/produits/' + graine.id + '/derives', { method: 'POST', body: JSON.stringify({ derives }) });
        else {
          const modele = (APP_DATA.produits || []).find(p => p.type_article === 'MATIERE_PREMIERE') || {};
          const kg = REF_DATA.unites.find(u => u.code === 'kg'), cat = REF_DATA.categories.find(x => x.code === 'HUILE') || REF_DATA.categories[0];
          r = await apiFetch('/produits/avec-derives', { method: 'POST', body: JSON.stringify({ graine: { nom: c.nom, categorie_id: modele.categorie_id || cat.id, unite_id: kg ? kg.id : modele.unite_id, achetable: true, stockable: true, actif: true, tva: 19 }, derives }) });
        }
        crees += (r.crees || []).length; ignores += (r.ignores || []).length; fait++;
        st.textContent = fait + ' / ' + lignes.length + '…';
        APP_DATA.produits = await apiFetch('/produits');
      }
      st.textContent = crees + ' produit(s) créé(s), ' + ignores + ' déjà existant(s) ignoré(s).';
      try { if (typeof renderProduits === 'function') renderProduits(); } catch (e) {} renderCalculPrix();
    } catch (e) { st.textContent = fait + ' ligne(s) faite(s), erreur : ' + e.message; }
    btn.disabled = false;
  });
  ccatRender();
