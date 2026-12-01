"use strict";

(() => {
  const $ = (id) => document.getElementById(id);
  const { parseList, countProxies } = window.DeckInventory;
  const store = window.DeckFiles;
  const MAX_BYTES = 20 * 1024 * 1024;
  const MAX_DECKS = 100;
  let decks = [];
  let nextId = 0;
  let busy = false;
  let saveTimer;
  let revision = 0;
  let lastResult = null;
  let activeFilter = "proxies";

  function status(text, error = false) {
    $("proxy-status").textContent = text;
    $("proxy-status").classList.toggle("error", error);
  }

  function invalidate() {
    revision++;
    lastResult = null;
    $("proxy-results").hidden = true;
    $("proxy-output").value = "";
    for (const id of ["proxy-copy", "proxy-download"]) $(id).disabled = true;
  }

  function setBusy(value) {
    busy = value;
    for (const id of ["proxy-files", "proxy-add", "proxy-example", "proxy-count"]) $(id).disabled = value;
    $("proxy-inputs").querySelectorAll("textarea, button").forEach((input) => { input.disabled = value; });
  }

  function fresh(text = "", name = "", picked = false, file = {}) {
    return { id: ++nextId, text, name, picked, type: file.type || "text/plain", lastModified: file.lastModified || Date.now() };
  }

  async function remember() {
    clearTimeout(saveTimer);
    const version = revision;
    const snapshots = decks.map(({ name, text, picked, type, lastModified }) => ({ name, text, picked, type, lastModified }));
    try { await store.saveMany("proxy-decks", snapshots); }
    catch { if (version === revision) status("Your decks are loaded, but browser storage could not remember them.", true); }
  }

  function restorePicker() {
    store.restorePicker($("proxy-files"), decks.filter((deck) => deck.picked));
    const picked = decks.filter((deck) => deck.picked).length;
    $("proxy-file-hint").textContent = picked ? `${picked} file(s) loaded · Saved copies are remembered · Re-select files to load changes from disk` : "Text, Arena, or CSV · Add more files anytime · Last lists remembered in this browser";
  }

  function updateFilterButtons() {
    document.querySelectorAll("[data-proxy-filter]").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.proxyFilter === activeFilter));
    });
  }

  function renderTable() {
    if (!lastResult) return;
    const query = $("proxy-search").value.trim().toLocaleLowerCase();
    const orderedRows = activeFilter === "proxies"
      ? lastResult.proxyRows
      : [...lastResult.proxyRows, ...lastResult.rows.filter((card) => card.proxies === 0)];
    const visible = query
      ? orderedRows.filter((card) => card.name.toLocaleLowerCase().includes(query))
      : orderedRows;
    const body = document.createDocumentFragment();
    for (const card of visible) {
      const row = document.createElement("tr");
      const nameCell = document.createElement("td");
      nameCell.textContent = card.name;
      row.append(nameCell);

      const proxyCell = document.createElement("td");
      const pill = document.createElement("span");
      pill.className = card.proxies > 0 ? "proxy-pill" : "proxy-pill zero";
      pill.textContent = card.proxies;
      if (card.proxies > 0) {
        pill.title = `Total ${card.totalCopies} copies across decks − highest single-deck count ${card.maxCopies} = ${card.proxies} ${card.proxies === 1 ? "proxy" : "proxies"}`;
      }
      proxyCell.append(pill);
      row.append(proxyCell);

      for (const qty of card.quantities) {
        const td = document.createElement("td");
        const span = document.createElement("span");
        if (qty > 0) {
          span.className = "proxy-deck-qty";
          span.textContent = qty;
        } else {
          span.className = "proxy-deck-zero";
          span.textContent = "—";
          span.setAttribute("aria-label", "0");
        }
        td.append(span);
        row.append(td);
      }

      const totalCell = document.createElement("td");
      totalCell.className = "proxy-total";
      totalCell.textContent = card.totalCopies;
      row.append(totalCell);
      body.append(row);
    }
    $("proxy-rows").replaceChildren(body);
    const empty = $("proxy-table-empty");
    empty.hidden = visible.length > 0;
    if (!visible.length) {
      empty.textContent = query
        ? "No cards match your search."
        : "No cards are shared across decks. Switch to All cards to see every deck's counts.";
    }
  }

  function renderInputs() {
    const fragment = document.createDocumentFragment();
    decks.forEach((deck, index) => {
      const section = document.createElement("section");
      section.className = "panel input-panel merger-deck";
      const heading = document.createElement("div");
      heading.className = "section-heading";
      const label = document.createElement("label");
      label.htmlFor = `proxy-deck-${deck.id}`;
      label.className = "merger-deck-title";
      label.textContent = `Deck ${index + 1}${deck.name ? ` · ${deck.name}` : ""}`;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "text-button inventory-use";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", `Remove deck ${index + 1}`);
      remove.addEventListener("click", () => {
        decks = decks.filter((item) => item.id !== deck.id);
        invalidate(); renderInputs(); restorePicker(); void remember();
        status("Deck removed. Count proxies again to update your list.");
        $("proxy-add").focus();
      });
      heading.append(label, remove);
      const textarea = document.createElement("textarea");
      textarea.id = label.htmlFor;
      textarea.spellcheck = false;
      textarea.placeholder = "Deck\n3 Thoughtseize\n4 Fatal Push\n20 Swamp\n\nSideboard\n1 Duress";
      textarea.value = deck.text;
      textarea.addEventListener("input", () => {
        deck.text = textarea.value;
        invalidate();
        status("Deck edited. Count proxies again to update your list.");
        clearTimeout(saveTimer);
        saveTimer = setTimeout(remember, 250);
      });
      section.append(heading, textarea);
      fragment.append(section);
    });
    $("proxy-inputs").replaceChildren(fragment);
  }

  $("proxy-files").addEventListener("change", async (event) => {
    const files = [...event.target.files];
    if (!files.length || busy) return;
    const existing = decks.filter((deck) => deck.text.trim());
    // Replace prior selections by name, but retain same-named files within a batch.
    const slots = new Map();
    existing.forEach((deck, index) => {
      if (!deck.picked) return;
      if (!slots.has(deck.name)) slots.set(deck.name, []);
      slots.get(deck.name).push(index);
    });
    const planned = files.map((file) => ({ file, index: slots.get(file.name)?.shift() ?? -1 }));
    if (existing.length + planned.filter((item) => item.index < 0).length > MAX_DECKS) {
      status(`Please check at most ${MAX_DECKS} decks at a time.`, true); restorePicker(); return;
    }
    setBusy(true);
    invalidate();
    status("Reading your deck lists locally…");
    const results = await Promise.allSettled(planned.map(async ({ file, index }) => {
      if (file.size > MAX_BYTES) throw new Error(`${file.name}: choose a file smaller than 20 MB.`);
      let text;
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer()); }
      catch { throw new Error(`${file.name}: could not read UTF-8 text.`); }
      if (text.includes("\0")) throw new Error(`${file.name}: choose a text or CSV deck list.`);
      return { deck: fresh(text, file.name, true, file), index };
    }));
    decks = existing;
    const failures = [];
    for (const result of results) {
      if (result.status === "rejected") { failures.push(result.reason.message); continue; }
      const { deck, index } = result.value;
      if (index < 0) decks.push(deck);
      else decks[index] = deck;
    }
    renderInputs(); restorePicker(); setBusy(false);
    status(failures.length ? failures.join(" ") : `Loaded ${files.length} file(s). Review your decks, then count proxies.`, failures.length > 0);
    await remember();
  });

  $("proxy-add").addEventListener("click", () => {
    if (decks.length >= MAX_DECKS) { status(`Please check at most ${MAX_DECKS} decks at a time.`, true); return; }
    decks.push(fresh());
    invalidate(); renderInputs(); void remember();
    $("proxy-inputs").querySelector("section:last-child textarea").focus();
    status("Paste the next deck in its own input, then count proxies.");
  });

  $("proxy-example").addEventListener("click", () => {
    decks = [
      fresh("Deck\n4 Thoughtseize\n4 Fatal Push\n20 Swamp\n\nSideboard\n1 Duress", "Example A"),
      fresh("Deck\n1 Thoughtseize\n2 Fatal Push\n20 Island\n\nSideboard\n2 Negate", "Example B"),
      fresh("Deck\n2 Thoughtseize\n1 Duress\n20 Forest", "Example C"),
    ];
    invalidate(); renderInputs(); restorePicker(); void remember();
    status("Three examples loaded. Count proxies to see how many copies each shared card needs.");
  });

  $("proxy-count").addEventListener("click", () => {
    invalidate();
    try {
      if (decks.length < 2) throw new Error("Add at least two decks to count proxies.");
      const parsed = decks.map((deck, index) => {
        const label = `Deck ${index + 1}${deck.name ? ` (${deck.name})` : ""}`;
        if (new TextEncoder().encode(deck.text).length > MAX_BYTES) throw new Error(`${label}: use a list smaller than 20 MB.`);
        const format = /\.csv$/i.test(deck.name) ? "csv" : /\.tsv$/i.test(deck.name) ? "tsv" : "auto";
        const cards = parseList(deck.text, label, format);
        if (!cards.length) throw new Error(`${label}: no cards found. Add cards or remove this empty deck.`);
        return cards;
      });
      const result = countProxies(parsed);
      lastResult = result;
      $("proxy-output").value = result.text;
      $("proxy-stats").replaceChildren();
      for (const [value, caption] of [
        [decks.length, "Decks checked"],
        [result.proxyRows.length, "Cards needing proxies"],
        [result.totalProxies, "Total proxies needed"],
        [result.rows.length, "Different cards total"],
      ]) {
        const stat = document.createElement("div");
        stat.className = "stat";
        const count = document.createElement("strong");
        count.textContent = value;
        const label = document.createElement("span");
        label.textContent = caption;
        stat.append(count, label);
        $("proxy-stats").append(stat);
      }
      const tr = document.createElement("tr");
      for (const title of ["Card", "Proxies", ...decks.map((deck, index) => `Deck ${index + 1}${deck.name ? ` · ${deck.name}` : ""}`), "Total"]) {
        const th = document.createElement("th");
        th.scope = "col";
        th.textContent = title;
        tr.append(th);
      }
      $("proxy-table-head").replaceChildren(tr);
      $("proxy-filter-proxies").textContent = `Needs proxies (${result.proxyRows.length})`;
      $("proxy-filter-all").textContent = `All cards (${result.rows.length})`;
      $("proxy-search").value = "";
      activeFilter = result.proxyRows.length ? "proxies" : "all";
      updateFilterButtons();
      renderTable();
      $("proxy-results").hidden = false;
      for (const id of ["proxy-copy", "proxy-download"]) $(id).disabled = !result.totalProxies;
      status(result.totalProxies
        ? `Checked ${decks.length} decks: you need ${result.totalProxies} ${result.totalProxies === 1 ? "proxy" : "proxies"} across ${result.proxyRows.length} different ${result.proxyRows.length === 1 ? "card" : "cards"}.`
        : `Checked ${decks.length} decks: no proxies needed because no cards are shared across decks.`);
      void remember();
    } catch (error) { status(error.message, true); }
  });

  document.querySelectorAll("[data-proxy-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      activeFilter = button.dataset.proxyFilter;
      updateFilterButtons();
      renderTable();
    });
  });

  $("proxy-search").addEventListener("input", renderTable);

  $("proxy-copy").addEventListener("click", async () => {
    const output = $("proxy-output");
    const text = output.value;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(text);
      if (output.value === text) status("Proxy list copied to clipboard.");
    } catch {
      output.focus(); output.select();
      status("The proxy list is selected. Press Ctrl+C (or ⌘C on Mac) to copy it.");
    }
  });

  $("proxy-download").addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([$("proxy-output").value + "\n"], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url; link.download = "proxy-list.txt"; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  setBusy(true);
  store.loadMany("proxy-decks").then((saved) => {
    decks = saved.slice(0, MAX_DECKS).map((file) => fresh(file.text, file.name, file.picked === true, file));
    if (!decks.length) decks = [fresh(), fresh()];
    else status("Restored your saved decks. Review the lists, then count proxies.");
    renderInputs(); restorePicker();
  }).finally(() => setBusy(false));
})();
