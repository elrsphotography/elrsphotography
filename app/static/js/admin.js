// Search, filters, drag-to-reorder and sync progress for the admin dashboard
(function () {
    const config = document.getElementById('admin-js').dataset;
    const idInputs = [...document.querySelectorAll('input[type="hidden"][name="special_id"]')];
    const cards = idInputs.map(input => {
        const card = input.closest('form').parentElement.parentElement;
        card.dataset.id = input.value;
        return card;
    });

    const style = document.createElement('style');
    style.textContent = `
        .q-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
        .q-bar input{flex:1;min-width:220px;padding:10px 12px;background:transparent;border:1px solid #737373;font-size:13px;color:inherit}
        .q-btn{border:1px solid #737373;padding:6px 10px;font-size:11px;background:transparent;color:inherit;cursor:pointer}
        .q-btn[aria-pressed="true"]{background:currentColor}
        .q-btn[aria-pressed="true"] span{filter:invert(1)}
        .q-btn:disabled,.q-off .q-handle{opacity:.25;cursor:default}
        .q-tools{display:inline-flex;gap:4px;margin-right:12px;vertical-align:middle}
        .q-handle{cursor:grab;touch-action:none}
        .q-ghost{opacity:.35}
        .q-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#171717;color:#fff;border:1px solid #737373;padding:12px 18px;font-size:12px;z-index:60;max-width:90vw}
        .q-toast a{color:#fff;text-decoration:underline;margin-left:8px}`;
    document.head.appendChild(style);

    // ---------- Small message instead of alert() ----------
    let toastEl, toastTimer;
    function toast(message, link, sticky) {
        if (!toastEl) {
            toastEl = document.createElement('div');
            toastEl.className = 'q-toast';
            toastEl.setAttribute('role', 'status');
            document.body.appendChild(toastEl);
        }
        clearTimeout(toastTimer);
        toastEl.hidden = false;
        toastEl.textContent = message;
        if (link) {
            const a = Object.assign(document.createElement('a'), { href: link, target: '_blank', textContent: 'Open folder' });
            toastEl.appendChild(a);
        }
        if (!sticky) toastTimer = setTimeout(() => { toastEl.hidden = true; }, link ? 15000 : 3000);
    }

    window.copyGalleryLink = id => {
        const link = `${window.location.origin}/gallery/${id}`;
        navigator.clipboard.writeText(link)
            .then(() => toast(`Link copied: ${link}`))
            .catch(() => prompt('Copy this link:', link));
    };

    // ---------- Safe disconnect confirmation (fixes apostrophes) ----------
    document.querySelectorAll('tbody tr form').forEach(form => {
        const name = form.closest('tr').cells[0].textContent.trim();
        form.removeAttribute('onsubmit');
        form.onsubmit = () => confirm(`Disconnect directory ${name}?`);
    });

    // ---------- Reordering ----------
    async function save(url, body) {
        try {
            const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
            if (!res.ok || !(await res.json()).ok) throw new Error();
            toast('Order saved');
        } catch {
            toast('Order not saved. Refresh the page and try again.');
        }
    }

    function makeSortable(items, host, onSave) {
        const container = items[0].parentElement;
        const selector = items[0].tagName === 'TR' ? 'tr' : '[data-id]';
        items.forEach(item => {
            const tools = document.createElement('span');
            tools.className = 'q-tools';
            tools.innerHTML = '<button type="button" class="q-btn q-handle" title="Drag to reorder" aria-label="Drag to reorder">☰</button>' +
                '<button type="button" class="q-btn" title="Move up" aria-label="Move up">↑</button>' +
                '<button type="button" class="q-btn" title="Move down" aria-label="Move down">↓</button>';
            const [, up, down] = tools.children;
            const move = (el, before) => { if (el && el.matches(selector)) { container.insertBefore(item, before ? el : el.nextSibling); onSave(); } };
            up.onclick = () => move(item.previousElementSibling, true);
            down.onclick = () => move(item.nextElementSibling, false);
            host(item).prepend(tools);
        });
        if (window.Sortable) {
            Sortable.create(container, { handle: '.q-handle', draggable: selector, animation: 150, ghostClass: 'q-ghost', onEnd: onSave });
        }
    }

    cards.forEach(card => {
        const rows = [...card.querySelectorAll('tbody tr')];
        if (!rows.length) return;
        rows.forEach(row => { row.dataset.id = row.querySelector('form').getAttribute('action').split('/').pop(); });
        makeSortable(rows, row => row.cells[0], () => save(config.eventsUrl, {
            special_id: card.dataset.id,
            order: [...card.querySelectorAll('tbody tr')].map(r => r.dataset.id)
        }));
    });

    if (!cards.length) return;
    const list = cards[0].parentElement;
    makeSortable(cards, card => card.firstElementChild.firstElementChild, () => save(config.clientsUrl, {
        order: [...list.querySelectorAll(':scope > [data-id]')].map(c => c.dataset.id)
    }));

    // ---------- Collapse, search and filters ----------
    cards.forEach(card => {
        const body = card.children[1];
        const button = Object.assign(document.createElement('button'), { type: 'button', className: 'q-btn', textContent: 'Hide events' });
        button.onclick = () => {
            body.hidden = !body.hidden;
            button.textContent = body.hidden ? 'Show events' : 'Hide events';
        };
        card.firstElementChild.lastElementChild.prepend(button);
        // Collect searchable text: UID, name, email and event names
        card.dataset.search = [card.dataset.id,
            card.querySelector('h3').textContent,
            card.querySelector('h3').parentElement.nextElementSibling.textContent.split('Selections:')[0],
            ...[...card.querySelectorAll('tbody tr')].map(r => r.cells[0].lastChild.textContent)
        ].join(' ').toLowerCase();
    });

    const bar = document.createElement('div');
    bar.className = 'q-bar';
    bar.innerHTML = '<input type="search" placeholder="Search name, UID, email or event ( / )" aria-label="Search clients">' +
        ['all', 'finalized', 'pending'].map((f, i) => `<button type="button" class="q-btn" data-filter="${f}" aria-pressed="${!i}"><span>${f[0].toUpperCase() + f.slice(1)}</span></button>`).join('') +
        '<small aria-live="polite"></small>';
    list.firstElementChild.after(bar);
    const search = bar.querySelector('input');
    let filter = 'all';

    function apply() {
        const term = search.value.trim().toLowerCase();
        let shown = 0;
        cards.forEach(card => {
            const done = !!card.querySelector('.fa-check-double');
            const match = card.dataset.search.includes(term) && (filter === 'all' || (filter === 'finalized') === done);
            card.style.display = match ? '' : 'none';
            if (match) shown++;
        });
        bar.querySelector('small').textContent = `${shown} of ${cards.length} clients`;
        // Client order is locked while the list is filtered
        const locked = term !== '' || filter !== 'all';
        cards.forEach(card => {
            const tools = card.firstElementChild.querySelector('.q-tools');
            tools.style.display = locked ? 'none' : '';
        });
    }
    search.addEventListener('input', apply);
    bar.querySelectorAll('[data-filter]').forEach(button => button.onclick = () => {
        filter = button.dataset.filter;
        bar.querySelectorAll('[data-filter]').forEach(b => b.setAttribute('aria-pressed', b === button));
        apply();
    });
    document.addEventListener('keydown', e => {
        if (e.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); search.focus(); }
    });
    apply();

    // ---------- Sync to Drive with live progress ----------
    const form = document.getElementById('sync-form');
    const submit = document.getElementById('sync-submit-btn');
    const resetButton = () => { submit.disabled = false; submit.textContent = 'Execute Sync'; };
    const openModal = window.openSyncModal;
    window.openSyncModal = id => { resetButton(); openModal(id); };

    form.addEventListener('submit', async e => {
        e.preventDefault(); // stay on the dashboard
        const url = form.getAttribute('action');
        const statusUrl = url.replace('/zip/', '/sync-status/');
        try {
            const res = await fetch(url, { method: 'POST', body: new FormData(form) });
            if (!res.ok || (await res.json()).status !== 'started') throw new Error();
        } catch {
            resetButton();
            return toast('Sync did not start. Refresh the page and try again.');
        }
        closeSyncModal();
        toast('Sync started', null, true);
        const poll = async () => {
            try {
                const data = await (await fetch(statusUrl)).json();
                if (data.status === 'COMPLETED') return toast('Sync complete', data.link);
                if (data.status === 'ERROR') return toast(data.message);
                toast(data.message || 'Syncing…', null, true);
                setTimeout(poll, 2000);
            } catch {
                toast('Lost track of the sync. Check your Drive folder shortly.');
            }
        };
        poll();
    });
})();