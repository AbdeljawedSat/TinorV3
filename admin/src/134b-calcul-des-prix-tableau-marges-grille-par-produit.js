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
  const calcCls = (x) => x < 0 ? 'style="color:var(--danger,#b00020); font-weight:700;"' : '';

  function renderCalculPrix() {
    if (!document.getElementById('view-calcul-prix') || typeof isGerant !== 'function' || !isGerant()) return;
    if (!CALC_CHARGE) { CALC_CHARGE = true; apiFetch('/couts/frais').then(p => { CALC_PARAMS = p; renderCalculPrix(); }).catch(() => {}); }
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
    tbody.innerHTML = lignes.length ? lignes.join('') : `<tr><td colspan="12" class="rowMeta" style="text-align:center; padding:22px;">Aucune grille de prix — créez-en une dans « Grille de prix ».</td></tr>`;
    renderCalculPrixProduit();
  }

  function renderCalculPrixProduit() {
    const gr = APP_DATA.grilles || [];
    if (!gr.length) { document.getElementById('calcPrixCards').innerHTML = ''; document.getElementById('calcPrixChips').innerHTML = ''; return; }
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
  document.querySelectorAll('.calcPrixTab').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('.calcPrixTab').forEach(x => x.classList.toggle('active', x === b));
    document.getElementById('calcPrixPaneParametres').style.display = b.dataset.tab === 'parametres' ? '' : 'none';
    document.getElementById('calcPrixPaneTableau').style.display = b.dataset.tab === 'tableau' ? '' : 'none';
    document.getElementById('calcPrixPaneProduit').style.display = b.dataset.tab === 'produit' ? '' : 'none';
  }));
  document.getElementById('calcPrixChips').addEventListener('click', e => { const c = e.target.closest('[data-calc-oil]'); if (c) { CALC_SEL = Number(c.dataset.calcOil); renderCalculPrixProduit(); } });
  document.getElementById('calcPrixOil').addEventListener('change', renderCalculPrix);
  document.getElementById('calcPrixFmt').addEventListener('change', renderCalculPrix);
