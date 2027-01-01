  // ============================================================================
  // TABLEAUX : tri par colonne (clic sur l'en-tête), filtre rapide (tableaux de plus de 8 lignes sans recherche)
  // et menu clic droit sur toutes les lignes qui ont des boutons d'action (Modifier, Supprimer…).
  // Fonctionne sur tous les tableaux de la console, y compris ceux redessinés après chaque chargement.
  // ============================================================================
  (function () {
    const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const nombre = (t) => {
      const m = String(t).replace(/\u202f|\u00a0|\s/g, '').replace(',', '.').match(/^[-+−]?\d+(\.\d+)?(?=(dt|kg|l|u|%|ml|g)?$)/i);
      return m ? Number(m[0].replace('−', '-')) : null;
    };
    const dateFr = (t) => { const m = String(t).trim().match(/^(\d{2})\/(\d{2})\/(\d{4})/); return m ? Number(m[3] + m[2] + m[1]) : null; };
    const valeur = (td) => {
      const t = (td ? td.textContent : '').trim();
      const d = dateFr(t); if (d !== null) return { n: d, t };
      const n = nombre(t); if (n !== null) return { n, t };
      return { n: null, t: norm(t) };
    };
    const triable = (table) => {
      const tb = table.tBodies[0]; if (!tb || !table.tHead || table.classList.contains('noTri') || table.closest('.noTri')) return false;
      if (table.querySelector('tbody input, tbody select, tbody textarea')) return false;        // tableaux de saisie
      const rows = [...tb.rows]; if (rows.length < 2) return false;
      return !rows.some(r => [...r.cells].some(c => c.colSpan > 1));                                   // lignes de groupe ou message vide
    };
    // Modifie le tableau sans réveiller l'observateur (sinon boucle sans fin).
    function sansObserver(table, fn) { if (table._obs) table._obs.disconnect(); try { fn(); } finally { if (table._obs) table._obs.observe(table.tBodies[0], { childList: true }); } }
    function appliquerTri(table) {
      const st = table._tri; if (!st) return;
      const tb = table.tBodies[0], rows = [...tb.rows];
      if (!table._orig) table._orig = rows.slice();
      const cle = rows.map((r, i) => ({ r, i, v: valeur(r.cells[st.col]) }));
      cle.sort((a, b) => {
        let c;
        if (a.v.n !== null && b.v.n !== null) c = a.v.n - b.v.n;
        else if (a.v.n !== null) c = -1; else if (b.v.n !== null) c = 1;
        else c = a.v.t.localeCompare(b.v.t, 'fr', { numeric: true });
        return (c || a.i - b.i) * st.sens;
      });
      sansObserver(table, () => cle.forEach(x => tb.appendChild(x.r)));
    }
    function marquerEntetes(table) {
      [...table.tHead.rows[table.tHead.rows.length - 1].cells].forEach((th, i) => {
        th.querySelectorAll('.triFleche').forEach(x => x.remove());
        if (table._tri && table._tri.col === i) th.insertAdjacentHTML('beforeend', `<span class="triFleche">${table._tri.sens > 0 ? '▲' : '▼'}</span>`);
      });
    }
    function filtrer(table) {
      const box = table._filtre; if (!box) return;
      const tb = table.tBodies[0], rows = [...tb.rows].filter(r => !r.classList.contains('tiVide'));
      const reel = rows.filter(r => !r.querySelector('td[colspan]'));
      box.style.display = reel.length >= 8 ? '' : 'none';
      const mots = norm(box.querySelector('input').value).split(/\s+/).filter(Boolean);
      let vus = 0;
      reel.forEach(r => { const ok = !mots.length || mots.every(m => norm(r.textContent).includes(m)); r.style.display = ok ? '' : 'none'; if (ok) vus++; });
      box.querySelector('.tiNb').textContent = mots.length ? `${vus} / ${reel.length}` : `${reel.length} lignes`;
    }
    function preparer(table) {
      if (table._ti || !table.tHead || !table.tBodies[0]) return;
      table._ti = true;
      const majCurseur = () => table.classList.toggle('triable', triable(table));
      majCurseur();
      const ligne = table.tHead.rows[table.tHead.rows.length - 1];
      if (ligne) ligne.addEventListener('click', (e) => {
        const th = e.target.closest('th'); if (!th || e.target.closest('input,button,select,a')) return;
        if (!triable(table) || !th.textContent.trim()) return;
        const col = th.cellIndex, st = table._tri;
        table._tri = !st || st.col !== col ? { col, sens: 1 } : st.sens === 1 ? { col, sens: -1 } : null;
        if (table._tri) appliquerTri(table); else { table._tri = null; if (table._orig) { const tb = table.tBodies[0]; sansObserver(table, () => table._orig.forEach(r => { if (r.parentNode === tb) tb.appendChild(r); })); table._orig = null; } }
        marquerEntetes(table);
      });
      // Filtre rapide : seulement si l'écran n'a pas déjà sa propre recherche.
      const vue = table.closest('.view');
      const aDejaRecherche = vue && vue.querySelector('input[id$="FilterTexte"], input.search, input[type=search]');
      const enModale = table.closest('.modal, .modalOverlay, #view-calcul-prix .cxGrid');
      if (!aDejaRecherche && !enModale && !table.classList.contains('noFiltre') && !table.closest('.noFiltre')) {
        const panneau = table.closest('.panel') || table.parentElement;
        const box = document.createElement('div');
        box.className = 'tiFiltre'; box.style.display = 'none';
        box.innerHTML = '<input type="search" placeholder="Filtrer ce tableau… (plusieurs mots possibles)" aria-label="Filtrer ce tableau"><span class="tiNb"></span>';
        panneau.insertBefore(box, panneau.firstChild);
        table._filtre = box;
        box.querySelector('input').addEventListener('input', () => filtrer(table));
        box.querySelector('input').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.target.value = ''; filtrer(table); } });
      }
      // Quand la console redessine le tableau : on ré-applique le tri et le filtre.
      let attente = null;
      table._obs = new MutationObserver(() => {
        clearTimeout(attente);
        attente = setTimeout(() => { majCurseur(); table._orig = null; if (table._tri && triable(table)) appliquerTri(table); else if (table._tri) { table._tri = null; marquerEntetes(table); } filtrer(table); }, 40);
      });
      table._obs.observe(table.tBodies[0], { childList: true });
      filtrer(table);
    }
    function scanner() { document.querySelectorAll('table').forEach(t => { try { preparer(t); } catch (e) { console.error('tableaux', e.message); } }); }
    let planifie = null;
    new MutationObserver(() => { clearTimeout(planifie); planifie = setTimeout(scanner, 250); }).observe(document.body, { childList: true, subtree: true });
    scanner();
    // Menu clic droit générique : une entrée par bouton d'action visible de la ligne.
    document.addEventListener('contextmenu', (e) => {
      const tr = e.target.closest('tbody tr'); if (!tr || e.target.closest('input, textarea, select, #menuContextuel')) return;
      const tbody = tr.parentElement; if (tbody._menuContextuelCable && tr.dataset.id) return;      // déjà géré par le menu propre à la liste
      const boutons = [...tr.querySelectorAll('.rowActions button, .rowActions a, td:last-child button')].filter(b => b.offsetParent !== null && b.textContent.trim() && !b.classList.contains('plus'));
      const vus = new Set(), items = [];
      boutons.forEach(b => { const l = b.textContent.trim().replace(/\s+/g, ' '); if (vus.has(l) || b.disabled) return; vus.add(l); items.push({ label: l, danger: /supprim|annul/i.test(l), action: () => b.click() }); });
      const texte = tr.innerText.replace(/\s+/g, ' ').trim();
      if (items.length) items.push(null);
      items.push({ label: 'Copier la ligne', action: () => { try { navigator.clipboard.writeText([...tr.cells].map(c => c.innerText.replace(/\s+/g, ' ').trim()).join('\t')); notifier('Ligne copiée.', 'succes'); } catch (err) {} } });
      if (typeof afficherMenuContextuel === 'function') afficherMenuContextuel(e, items);
    });
  })();
