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

  function renderCalculPrix() {
    if (!document.getElementById('view-calcul-prix') || typeof isGerant !== 'function' || !isGerant()) return;
    if (!CALC_CHARGE) { CALC_CHARGE = true; apiFetch('/couts/frais').then(p => { CALC_PARAMS = p; renderCalculPrix(); }).catch(() => {}); }
    if (typeof ctabRender === 'function' && !document.getElementById('calcPrixPaneTableauCout').contains(document.activeElement)) ctabRender();
    const sg = APP_DATA.settings || {}, setv = (id, v) => { const e = document.getElementById(id); if (e && document.activeElement !== e) e.value = v ?? 0; };
    setv('cpSalaire', sg.salaire); setv('cpMatierePct', sg.matiere_pct); setv('cpRendPct', sg.rend_pct); setv('cpMarge', sg.marge); setv('cpTva', sg.tva);
    setv('cpCond', CALC_PARAMS.frais_conditionnement); setv('cpCharges', CALC_PARAMS.charges_pct); setv('cpTransport', CALC_PARAMS.transport_unite);
    const gr = APP_DATA.grilles || [], tbody = document.getElementById('calcPrixBody');
    const selO = document.getElementById('calcPrixOil'), selF = document.getElementById('calcPrixFmt');
    const o0 = selO.value, f0 = selF.value;
    selO.innerHTML = `<option value="">Toutes les huiles</option>` + gr.map(g => `<option value="${g.id}">${esc(g.produit_nom || '—')}</option>`).join('');
    selF.innerHTML = `<option value="">Tous les formats</option>` + Object.keys(CALC_FRAC).map(k => `<option value="${k}">${k.replace('ml', ' ml')}</option>`).join('');
    selO.value = o0; selF.value = f0;
    const s = APP_DATA.settings || {};
    document.getElementById('calcPrixParams').innerHTML = `Paramètres : salaire <b>${fmtDT(s.salaire)}</b>/jour · marge visée <b>${Number(s.marge || 0)} %</b> · TVA <b>${Number(s.tva ?? 19)} %</b> · conditionnement <b>${fmtDT(CALC_PARAMS.frais_conditionnement)}</b>/flacon · charges <b>${Number(CALC_PARAMS.charges_pct || 0)} %</b> · transport <b>${fmtDT(CALC_PARAMS.transport_unite)}</b>/unité`;
    const nivNoms = [{ nom: 'Détail' }, ...REF_DATA.remises.filter(r => r.type === 'pourcentage' && Number(r.pourcentage) > 0)];
    document.getElementById('calcPrixHead').innerHTML = `<tr><th>Huile</th><th>Format</th><th class="num">Matière</th><th class="num">Ouvrier</th><th class="num">Élec.+amort.</th><th class="num">Emballage</th><th class="num">Conditionnement</th><th class="num">Coût de revient</th><th class="num">Prix conseillé TTC</th>${nivNoms.map(n => `<th class="num">${esc(n.nom)}${n.pourcentage ? ` −${Number(n.pourcentage)}%` : ''} · prix TTC</th><th class="num">Bénéfice</th><th class="num">Marge nette</th>`).join('')}</tr>`;
    const lignes = [];
    gr.filter(g => !selO.value || String(g.id) === selO.value).forEach(g => Object.keys(CALC_FRAC).filter(k => g.formats[k] && (!selF.value || selF.value === k)).forEach(k => {
      const c = calculFormat(g, k);
      lignes.push(`<tr><td>${esc(g.produit_nom || '—')}</td><td>${k.replace('ml', ' ml')}</td><td class="num">${fmtDT(c.mat)}</td><td class="num">${fmtDT(c.ouv)}</td><td class="num">${fmtDT(c.ae)}</td><td class="num">${fmtDT(c.emb + c.autres)}</td><td class="num">${fmtDT(c.cond)}</td><td class="num"><b>${fmtDT(c.cout)}</b></td><td class="num">${fmtDT(c.conseille)}</td>${c.niveaux.map(n => `<td class="num">${fmtDT(n.prix)}</td><td class="num" ${calcCls(n.benef)}>${fmtDT(n.benef)}</td><td class="num" ${calcCls(n.mn)}>${fmtNum(n.mn, 1)} %</td>`).join('')}</tr>`);
    }));
    if (!gr.length) {
      const pr = produitsCalc();
      document.getElementById('calcPrixHead').innerHTML = `<tr><th>Produit</th><th class="num">Coût de revient</th><th class="num">Prix conseillé TTC</th>${nivNoms.map(n => `<th class="num">${esc(n.nom)}${n.pourcentage ? ` −${Number(n.pourcentage)}%` : ''} · prix TTC</th><th class="num">Bénéfice</th><th class="num">Marge nette</th>`).join('')}</tr>`;
      selO.style.display = selF.style.display = 'none';
      tbody.innerHTML = pr.length ? pr.map(p => { const c = calculProduit(p); return `<tr><td>${esc(c.nom)}</td><td class="num">${c.cout === null ? '<span class="rowMeta">à renseigner</span>' : '<b>' + fmtDT(c.cout) + '</b>' + (c.estime ? ' <span class="rowMeta" title="Estimé depuis le tableau coût de production (fiche de coût vide)">est.</span>' : '')}</td><td class="num">${fmtB(c.conseille)}</td>${c.niveaux.map(n => `<td class="num">${fmtDT(n.prix)}</td><td class="num" ${calcCls(n.benef)}>${fmtB(n.benef)}</td><td class="num" ${calcCls(n.mn)}>${fmtM(n.mn)}</td>`).join('')}</tr>`; }).join('')
        : `<tr><td colspan="6" class="rowMeta" style="text-align:center; padding:22px;">Aucun produit vendable avec un prix de vente — renseignez-le dans Stock &gt; Produits.</td></tr>`;
      renderCalculPrixProduit(); return;
    }
    selO.style.display = selF.style.display = '';
    tbody.innerHTML = lignes.length ? lignes.join('') : `<tr><td colspan="12" class="rowMeta" style="text-align:center; padding:22px;">Aucune grille de prix — créez-en une dans « Grille de prix ».</td></tr>`;
    renderCalculPrixProduit();
  }

  function renderCalculPrixProduit() {
    const gr = APP_DATA.grilles || [];
    if (!gr.length) {
      const pr = produitsCalc(), chips = document.getElementById('calcPrixChips'), cards = document.getElementById('calcPrixCards'), head = document.getElementById('calcPrixProdHead');
      if (!pr.length) { chips.innerHTML = ''; cards.innerHTML = ''; head.textContent = 'Aucun produit vendable avec un prix de vente — renseignez-le dans Stock > Produits.'; return; }
      if (!pr.some(x => x.id === CALC_SEL)) CALC_SEL = pr[0].id;
      chips.innerHTML = pr.map(x => `<span class="chip ${x.id === CALC_SEL ? 'active' : ''}" data-calc-oil="${x.id}">${esc(x.nom)}</span>`).join('');
      const c = calculProduit(pr.find(x => x.id === CALC_SEL)), COL = { mat: '#1b2a4a', ouv: '#C8963A', ae: '#8a6a1f', emb: '#6f8f72', cond: '#b9b29a' }, noms = { mat: 'Matière + transport', ouv: 'Ouvrier', ae: 'Élec.+amort.', emb: 'Emballage', cond: 'Conditionnement' };
      head.innerHTML = `<b>${esc(c.nom)}</b> — prix de vente TTC ${fmtDT(c.prixDetail)} · coût de revient ${c.cout === null ? '<b>à renseigner</b> (Stock &gt; Produits &gt; Modifier &gt; fiche de coût)' : '<b>' + fmtDT(c.cout) + '</b>' + (c.estime ? ' <i>(estimé depuis le tableau coût de production — « Appliquer aux fiches de coût » pour l\'enregistrer)</i>' : '')}${c.vente ? ' · frais de vente ' + fmtDT(c.vente) : ''}`;
      const bar = c.cout ? Object.keys(c.parts).map(k => c.parts[k] > 0 ? `<i style="display:block; height:100%; width:${c.parts[k] / c.cout * 100}%; background:${COL[k]};" title="${noms[k]} ${fmtDT(c.parts[k])}"></i>` : '').join('') : '';
      const leg = c.cout ? Object.keys(c.parts).filter(k => c.parts[k] > 0).map(k => `<span style="margin-right:10px; white-space:nowrap;"><b style="display:inline-block; width:9px; height:9px; background:${COL[k]}; margin-right:4px;"></b>${noms[k]} ${fmtDT(c.parts[k])}</span>`).join('') : '';
      cards.innerHTML = `<div class="panel" style="padding:12px 14px; min-width:0; grid-column:1/-1;">${c.cout ? `<div style="display:flex; height:20px; border-radius:5px; overflow:hidden; border:1px solid var(--line, #ddd); margin:4px 0;">${bar}</div><div class="rowMeta" style="margin-bottom:8px;">${leg}</div>` : ''}
        <div style="overflow-x:auto;"><table><thead><tr><th>Niveau</th><th class="num">Prix TTC</th><th class="num">Prix HT</th><th class="num">Bénéfice</th><th class="num">Marge nette</th></tr></thead><tbody>${c.niveaux.map(n => `<tr><td>${esc(n.nom)}${n.pct ? ` −${n.pct}%` : ''}</td><td class="num">${fmtDT(n.prix)}</td><td class="num">${fmtDT(n.ht)}</td><td class="num" ${calcCls(n.benef)}>${fmtB(n.benef)}</td><td class="num" ${calcCls(n.mn)}>${fmtM(n.mn)}</td></tr>`).join('')}</tbody></table></div>
        ${c.conseille === null ? '' : `<div class="rowMeta" style="margin-top:6px;">Prix conseillé (marge ${Number((APP_DATA.settings || {}).marge || 0)} %) : ${fmtDT(c.conseille)} TTC.</div>`}</div>`;
      return;
    }
    if (!gr.some(g => g.id === CALC_SEL)) CALC_SEL = gr[0].id;
    const g = gr.find(x => x.id === CALC_SEL), s = APP_DATA.settings || {};
    document.getElementById('calcPrixChips').innerHTML = gr.map(x => `<span class="chip ${x.id === CALC_SEL ? 'active' : ''}" data-calc-oil="${x.id}">${esc(x.produit_nom || '—')}</span>`).join('');
    document.getElementById('calcPrixProdHead').innerHTML = `<b>${esc(g.produit_nom || '')}</b> — matière ${fmtDT(g.matiere)}/L · rendement ${fmtNum(g.prod, 1)} L/j · coût de revient au litre <b>${fmtDT(g.coutRevient)}</b>${g.coutOverride ? ' (forcé)' : ''}`;
    const COL = { mat: '#1b2a4a', ouv: '#C8963A', ae: '#8a6a1f', emb: '#6f8f72', cond: '#b9b29a' }, noms = { mat: 'Matière', ouv: 'Ouvrier', ae: 'Élec.+amort.', emb: 'Emballage', cond: 'Conditionnement' };
    document.getElementById('calcPrixCards').innerHTML = Object.keys(CALC_FRAC).filter(k => g.formats[k]).map(k => {
      const c = calculFormat(g, k), parts = { mat: c.mat, ouv: c.ouv, ae: c.ae, emb: c.emb + c.autres, cond: c.cond };
      const bar = Object.keys(parts).map(p => parts[p] > 0 && c.cout > 0 ? `<i style="display:block; height:100%; width:${parts[p] / c.cout * 100}%; background:${COL[p]};" title="${noms[p]} ${fmtDT(parts[p])}"></i>` : '').join('');
      const leg = Object.keys(parts).map(p => `<span style="margin-right:10px; white-space:nowrap;"><b style="display:inline-block; width:9px; height:9px; background:${COL[p]}; margin-right:4px;"></b>${noms[p]} ${fmtDT(parts[p])}</span>`).join('');
      return `<div class="panel" style="padding:12px 14px; min-width:0;"><div style="font-weight:700; font-size:15px;">${k.replace('ml', ' ml')} <span class="rowMeta">· prix détail ${fmtDT(c.prixDetail)}${g.formats[k].override ? ' (forcé)' : ''}</span></div>
        <div style="display:flex; height:20px; border-radius:5px; overflow:hidden; border:1px solid var(--line, #ddd); margin:8px 0 4px;">${bar}</div>
        <div class="rowMeta" style="margin-bottom:8px;">${leg}</div>
        <div class="rowMeta" style="margin-bottom:8px;">Coût de revient <b>${fmtDT(c.cout)}</b> · prix conseillé (marge ${Number(s.marge || 0)} %) <b>${fmtDT(c.conseille)}</b></div>
        <div style="overflow-x:auto;"><table><thead><tr><th>Niveau</th><th class="num">Prix TTC</th><th class="num">Prix HT</th><th class="num">Bénéfice</th><th class="num">Marge nette</th></tr></thead><tbody>${c.niveaux.map(n => `<tr><td>${esc(n.nom)}${n.pct ? ` −${n.pct}%` : ''}</td><td class="num">${fmtDT(n.prix)}</td><td class="num">${fmtDT(n.ht)}</td><td class="num" ${calcCls(n.benef)}>${fmtDT(n.benef)}</td><td class="num" ${calcCls(n.mn)}>${fmtNum(n.mn, 1)} %</td></tr>`).join('')}</tbody></table></div>
        <div class="rowMeta" style="margin-top:6px;">Pour 10 flacons au prix détail : ${fmtDT(c.niveaux[0].benef * 10)} de bénéfice.</div></div>`;
    }).join('');
  }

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
    document.querySelectorAll('.calcPrixTab').forEach(x => x.classList.toggle('active', x.dataset.tab === CALC_TAB));
    ['Resultats', 'Parametres', 'Tableau', 'Produit'].forEach(n => { document.getElementById('calcPrixPane' + n).style.display = n.toLowerCase() === CALC_TAB ? '' : 'none'; });
    document.getElementById('calcPrixParams').style.display = CALC_TAB === 'resultats' ? 'none' : '';
    if (CALC_TAB === 'resultats' && typeof chargerMarges === 'function') chargerMarges().catch(e => notifier(e.message, 'erreur'));
  }
  document.querySelectorAll('.calcPrixTab').forEach(b => b.addEventListener('click', () => calcOnglet(b.dataset.tab)));
  document.getElementById('calcPrixChips').addEventListener('click', e => { const c = e.target.closest('[data-calc-oil]'); if (c) { CALC_SEL = Number(c.dataset.calcOil); renderCalculPrixProduit(); } });
  document.getElementById('calcPrixOil').addEventListener('change', renderCalculPrix);
  document.getElementById('calcPrixFmt').addEventListener('change', renderCalculPrix);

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
