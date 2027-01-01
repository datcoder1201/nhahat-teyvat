(() => {
  const STORAGE_KEY = "it_planner_universal_v1";

  function createEmptyActs() {
    const map = {};
    ACTS.forEach((a) => { map[a.id] = [null, null, null, null]; });
    return map;
  }

  function createEmptyActNotes() {
    const map = {};
    ACTS.forEach((a) => { map[a.id] = ""; });
    return map;
  }

  function createDefaultState() {
    return {
      seasonName: "Mùa hiện tại",
      // 3 nguyên tố của mùa — Sếp tự đổi bất kỳ lúc nào
      seasonElements: ["Electro", "Cryo", "Anemo"],
      characters: JSON.parse(JSON.stringify(ALL_CHARACTERS)).map((c) => ({
        maxVigor: 2,
        note: "",
        ...c
      })),
      // 6 ô Mở Màn & 4 ô Diễn Viên Thay Thế đều để trống để Sếp tự chọn
      openingIds: [null, null, null, null, null, null],
      guestIds: [null, null, null, null],
      pickedIds: [],
      activePreset: "A",
      presets: {
        A: createEmptyActs(),
        B: createEmptyActs(),
        C: createEmptyActs()
      },
      actNotes: createEmptyActNotes(),
      blessingLevel: 2,
      seasonNotes: ""
    };
  }

  let state = loadState();
  let activeActId = "m1";
  let poolElFilter = "season"; // 'season' | 'all' | element key
  let poolSubFilter = "all";
  let poolSearch = "";
  let plannerFilter = "all";
  let plannerSearch = "";
  let onlyAvailable = false;

  // Slot picker state (cho 6 Mở Màn và 4 Diễn Viên Thay Thế)
  let slotPickerMode = null; // 'opening' | 'guest'
  let slotPickerIndex = null;
  let slotPickerEl = "all";

  let dragPayload = null;
  let toastTimer = null;

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultState();
      const parsed = JSON.parse(raw);
      if (!parsed.characters || !parsed.presets) return createDefaultState();
      // Đồng bộ đường dẫn avatar mới nhất từ data.js mà không làm mất lựa chọn đã lưu của Sếp
      const imgLookup = {};
      ALL_CHARACTERS.forEach((c) => { imgLookup[c.id] = c.img; });
      parsed.characters.forEach((c) => {
        if (imgLookup[c.id]) {
          c.img = imgLookup[c.id];
          delete c.isSideIcon;
        }
      });
      if (!Array.isArray(parsed.seasonElements)) parsed.seasonElements = ["Electro", "Cryo", "Anemo"];
      if (!Array.isArray(parsed.openingIds)) parsed.openingIds = [null, null, null, null, null, null];
      if (!Array.isArray(parsed.guestIds)) parsed.guestIds = [null, null, null, null];
      if (!Array.isArray(parsed.pickedIds)) parsed.pickedIds = [];
      if (!parsed.actNotes) parsed.actNotes = createEmptyActNotes();
      ["A", "B", "C"].forEach((p) => {
        if (!parsed.presets[p]) parsed.presets[p] = createEmptyActs();
        ACTS.forEach((a) => {
          if (!Array.isArray(parsed.presets[p][a.id])) parsed.presets[p][a.id] = [null, null, null, null];
        });
      });
      return parsed;
    } catch {
      return createDefaultState();
    }
  }

  function saveState() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch {}
  }

  function currentActs() { return state.presets[state.activePreset]; }
  function getChar(id) { return state.characters.find((c) => c.id === id) || null; }
  function getOpeningSet() { return new Set(state.openingIds.filter(Boolean)); }
  function getGuestSet() { return new Set(state.guestIds.filter(Boolean)); }

  function getActiveCastIds() {
    const out = [];
    const seen = new Set();
    [...state.openingIds, ...state.guestIds, ...state.pickedIds].forEach((id) => {
      if (id && !seen.has(id) && getChar(id)) {
        seen.add(id);
        out.push(id);
      }
    });
    return out;
  }

  function getUsageMap() {
    const map = {};
    state.characters.forEach((c) => (map[c.id] = []));
    const acts = currentActs();
    ACTS.forEach((a) => {
      (acts[a.id] || []).forEach((cid) => {
        if (cid && map[cid]) map[cid].push(a.id);
      });
    });
    return map;
  }

  function esc(str) {
    return String(str ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.hidden = true), 2300);
  }

  function syncTopbarHeight() {
    const bar = document.querySelector(".topbar");
    if (bar) document.documentElement.style.setProperty("--topbar-h", `${Math.ceil(bar.getBoundingClientRect().height)}px`);
  }

  function getInitials(name) {
    const cleaned = name.replace(/\(.*?\)/g, "").trim();
    const parts = cleaned.split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    return cleaned.slice(0, 2).toUpperCase();
  }

  function renderAvatar(c) {
    if (c.img) {
      return `<img src="${esc(c.img)}" alt="${esc(c.name)}" class="${c.isSideIcon ? "is-side-icon" : ""}" loading="lazy" />`;
    }
    return `
      <div class="char-fallback" style="background:linear-gradient(155deg, ${ELEMENT_META[c.element]?.color || "#6b5aa8"} 0%, rgba(29,25,36,0.72) 100%)">
        <strong>${esc(getInitials(c.name))}</strong>
        <span>${esc(c.weapon || "")}</span>
      </div>`;
  }

  // ===== Phản ứng & kiểm tra đội hình =====
  function analyzeTeam(act, slotIds) {
    const chars = slotIds.map(getChar).filter(Boolean);
    const tags = [];
    if (chars.length === 0) return tags;
    const els = new Set(chars.map((c) => c.element));
    const hasMain = chars.some((c) => c.role === "Main DPS");
    const hasSustain = chars.some((c) => c.role === "Healer" || c.role === "Shielder");

    if (els.has("Pyro") && els.has("Hydro")) tags.push({ text: "Bốc Hơi", cls: "ok" });
    if (els.has("Pyro") && els.has("Cryo")) tags.push({ text: "Tan Chảy", cls: "ok" });
    if (els.has("Pyro") && els.has("Electro")) tags.push({ text: "Quá Tải", cls: "ok" });
    if (els.has("Hydro") && els.has("Electro")) tags.push({ text: "Điện Cảm", cls: "ok" });
    if (els.has("Hydro") && els.has("Cryo")) tags.push({ text: "Đóng Băng", cls: "ok" });
    if (els.has("Cryo") && els.has("Electro")) tags.push({ text: "Siêu Dẫn", cls: "lunar" });
    if (els.has("Dendro") && els.has("Electro")) tags.push({ text: "Sinh Trưởng / Tăng Cường", cls: "ok" });
    if (els.has("Dendro") && els.has("Hydro")) tags.push({ text: "Sum Suê", cls: "ok" });
    if (els.has("Pyro") && els.has("Dendro")) tags.push({ text: "Thiêu Đốt", cls: "ok" });
    if (els.has("Anemo") && (els.has("Pyro") || els.has("Hydro") || els.has("Electro") || els.has("Cryo"))) {
      tags.push({ text: "Khuếch Tán", cls: "ok" });
    }
    if (els.has("Geo") && (els.has("Pyro") || els.has("Hydro") || els.has("Electro") || els.has("Cryo"))) {
      tags.push({ text: "Kết Tinh", cls: "ok" });
    }

    if (chars.length >= 2 && !hasMain) tags.push({ text: "Chưa có Main DPS", cls: "warn" });
    if (act.needsHeal && chars.length >= 3 && !hasSustain) tags.push({ text: "Thiếu hồi/khiên", cls: "warn" });

    const usage = getUsageMap();
    const over = chars.filter((c) => (usage[c.id]?.length || 0) > (c.maxVigor || 2));
    if (over.length > 0) tags.unshift({ text: `Quá thể lực: ${over.map((c) => c.name).join(", ")}`, cls: "danger" });
    return tags;
  }

  function renderAll() {
    const usage = getUsageMap();
    renderHeaderAndBanner(usage);
    renderSelectView();
    renderPlannerView(usage);
    renderMatrix(usage);
    renderSummary();
    syncTopbarHeight();
  }

  function renderHeaderAndBanner(usage) {
    document.getElementById("seasonLabelHeader").textContent = state.seasonName || "Sổ tay lập đội đa mùa";
    document.getElementById("headerSeasonPills").innerHTML = state.seasonElements
      .map((el) => `<span class="el-pill" style="background:${ELEMENT_META[el].color}cc">${ELEMENT_META[el].label}</span>`)
      .join("");

    // Nút chọn 3 nguyên tố mùa
    const toggleWrap = document.getElementById("seasonElementToggles");
    toggleWrap.innerHTML = ELEMENT_ORDER.map((el) => {
      const m = ELEMENT_META[el];
      const active = state.seasonElements.includes(el);
      return `
        <button type="button" class="sel-el-btn ${active ? "active" : ""}" data-season-el="${el}"
                style="${active ? `background:${m.color}` : ""}">
          <i style="background:${m.color}"></i>${m.label}
        </button>`;
    }).join("");

    toggleWrap.querySelectorAll("[data-season-el]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const el = btn.dataset.seasonEl;
        const idx = state.seasonElements.indexOf(el);
        if (idx >= 0) {
          state.seasonElements.splice(idx, 1);
        } else {
          if (state.seasonElements.length >= 3) {
            showToast("Mỗi mùa chỉ chọn tối đa 3 nguyên tố. Bỏ bớt 1 hệ trước nhé.");
            return;
          }
          state.seasonElements.push(el);
        }
        saveState();
        renderAll();
      });
    });

    const openCnt = state.openingIds.filter((id) => id && getChar(id)).length;
    const guestCnt = state.guestIds.filter((id) => id && getChar(id)).length;
    const castIds = getActiveCastIds();
    const acts = currentActs();
    const actsReady = ACTS.filter((a) => acts[a.id].filter(Boolean).length === 4).length;

    let vigorTotal = 0;
    let vigorUsed = 0;
    castIds.forEach((id) => {
      const c = getChar(id);
      const max = c.maxVigor || 2;
      vigorTotal += max;
      vigorUsed += Math.min(max, usage[id]?.length || 0);
    });

    document.getElementById("statOpeningCount").textContent = `${openCnt}/6`;
    document.getElementById("statGuestCount").textContent = `${guestCnt}/4`;
    document.getElementById("statCastCount").textContent = `${castIds.length}/26`;
    document.getElementById("statActsReady").textContent = `${actsReady}/12`;
    document.getElementById("statVigorLeft").textContent = `${Math.max(0, vigorTotal - vigorUsed)}/${vigorTotal}`;

    // Alert bar
    const alertEl = document.getElementById("globalAlert");
    const overChars = state.characters.filter((c) => (usage[c.id]?.length || 0) > (c.maxVigor || 2));
    const m10Ready = acts.m10.filter(Boolean).length === 4;
    const tbIncomplete = acts.tb1.filter(Boolean).length < 4 || acts.tb2.filter(Boolean).length < 4;

    if (overChars.length > 0) {
      alertEl.hidden = false;
      alertEl.className = "global-alert is-danger";
      alertEl.textContent = `Đang xếp quá thể lực: ${overChars.map((c) => `${c.name} (${usage[c.id].length}/${c.maxVigor || 2})`).join(", ")}.`;
    } else if (m10Ready && tbIncomplete) {
      alertEl.hidden = false;
      alertEl.className = "global-alert";
      alertEl.textContent = "Lưu ý: M10 đã đủ 4 người nhưng 2 màn Thánh Bài (TB-I / TB-II) vẫn chưa đủ. Trong game phải hoàn thành cả 2 màn Thánh Bài trước khi đánh xong M10.";
    } else if (actsReady === 12) {
      alertEl.hidden = false;
      alertEl.className = "global-alert is-ok";
      alertEl.textContent = `Phương án ${state.activePreset} đã kín đủ 12/12 màn và không ai bị quá thể lực.`;
    } else {
      alertEl.hidden = true;
    }
  }

  // ===== VIEW 1: Chọn nhân vật =====
  function renderSelectView() {
    const openingSet = getOpeningSet();
    const guestSet = getGuestSet();
    const pickedSet = new Set(state.pickedIds);

    // Filter pills theo 3 hệ mùa + Tất cả 7 hệ
    const seasonCount = state.characters.filter((c) => state.seasonElements.includes(c.element)).length;
    const elFilterBar = document.getElementById("poolElFilters");
    const pills = [
      { id: "season", label: `3 hệ mùa (${seasonCount})` },
      { id: "all", label: `Tất cả 7 hệ (${state.characters.length})` },
      ...ELEMENT_ORDER.map((el) => ({
        id: el,
        label: `${ELEMENT_META[el].label} (${state.characters.filter((c) => c.element === el).length})`
      }))
    ];
    elFilterBar.innerHTML = pills
      .map((p) => `<button type="button" class="fpill ${poolElFilter === p.id ? "active" : ""}" data-pel="${p.id}">${p.label}</button>`)
      .join("");
    elFilterBar.querySelectorAll("[data-pel]").forEach((btn) => {
      btn.addEventListener("click", () => {
        poolElFilter = btn.dataset.pel;
        renderSelectView();
      });
    });

    document.querySelectorAll("#poolSubFilters .fpill").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.sub === poolSubFilter);
    });

    const q = poolSearch.trim().toLowerCase();
    const filtered = state.characters.filter((c) => {
      if (poolElFilter === "season") {
        if (state.seasonElements.length > 0 && !state.seasonElements.includes(c.element)) return false;
      } else if (poolElFilter !== "all" && c.element !== poolElFilter) {
        return false;
      }
      const isSelected = pickedSet.has(c.id) || openingSet.has(c.id) || guestSet.has(c.id);
      if (poolSubFilter === "5" && c.rarity !== 5) return false;
      if (poolSubFilter === "4" && c.rarity !== 4) return false;
      if (poolSubFilter === "picked" && !isSelected) return false;
      if (poolSubFilter === "unpicked" && isSelected) return false;
      if (q) {
        const hay = `${c.name} ${c.role} ${c.weapon || ""} ${ELEMENT_META[c.element]?.label || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    document.getElementById("fullPoolGrid").innerHTML = filtered.length
      ? filtered.map((c) => renderPickCard(c, openingSet, guestSet)).join("")
      : `<div class="empty-hint" style="grid-column:1/-1;">Không có nhân vật nào khớp bộ lọc.</div>`;

    document.querySelectorAll("#fullPoolGrid .pick-card").forEach((card) => {
      card.addEventListener("click", (e) => {
        if (e.target.closest("[data-edit-char]")) return;
        togglePickCharacter(card.dataset.charId);
      });
    });
    document.querySelectorAll("#fullPoolGrid [data-edit-char]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        openCharModal(btn.dataset.editChar);
      });
    });

    // 6 ô Mở Màn
    const openCnt = state.openingIds.filter((id) => id && getChar(id)).length;
    document.getElementById("openingCountPill").textContent = `${openCnt}/6`;
    document.getElementById("openingSlotsGrid").innerHTML = state.openingIds
      .map((cid, idx) => renderSpecialSlot(cid, idx, "opening"))
      .join("");

    // 4 ô Diễn Viên Thay Thế
    const guestCnt = state.guestIds.filter((id) => id && getChar(id)).length;
    document.getElementById("guestCountPill").textContent = `${guestCnt}/4`;
    document.getElementById("guestSlotsGrid").innerHTML = state.guestIds
      .map((cid, idx) => renderSpecialSlot(cid, idx, "guest"))
      .join("");

    document.querySelectorAll("[data-special-slot]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const [mode, idxStr] = btn.dataset.specialSlot.split(":");
        openSlotPicker(mode, Number(idxStr));
      });
    });

    // Thống kê đã nhặt
    const castIds = getActiveCastIds();
    const elCounts = {};
    ELEMENT_ORDER.forEach((e) => (elCounts[e] = 0));
    castIds.forEach((id) => {
      const c = getChar(id);
      if (c) elCounts[c.element]++;
    });

    document.getElementById("pickedStatsRow").innerHTML = [
      `<span class="pstat">Tổng ${castIds.length}/26</span>`,
      ...ELEMENT_ORDER.filter((e) => elCounts[e] > 0).map(
        (e) => `<span class="pstat" style="color:${ELEMENT_META[e].color}">${ELEMENT_META[e].short} ×${elCounts[e]}</span>`
      )
    ].join("");

    const needed = Math.max(0, 22 - castIds.length);
    const bonusLeft = Math.max(0, 26 - castIds.length);
    document.getElementById("pickedSubText").textContent =
      needed > 0
        ? `Cần thêm ${needed} người nữa để đủ 22 (tính cả Mở Màn và Thay Thế).`
        : bonusLeft > 0
        ? `Đã đủ 22 người. Thêm ${bonusLeft} người nữa để đạt mốc tối đa 26.`
        : "Đã đủ tối đa 26 nhân sự.";

    const wrap = document.getElementById("pickedListWrap");
    if (state.pickedIds.length === 0) {
      wrap.innerHTML = `<div class="empty-hint">Chưa nhặt thêm nhân vật nào. Bấm thẻ ở danh sách bên trái để thêm vào.</div>`;
    } else {
      wrap.innerHTML = state.pickedIds
        .map((id, i) => {
          const c = getChar(id);
          if (!c) return "";
          return `
            <div class="picked-row">
              <div class="picked-row-left">
                <span style="font-size:11px;font-weight:700;color:#8b7b6e;min-width:18px;">${i + 1}</span>
                ${c.img ? `<img class="picked-mini-img" src="${esc(c.img)}" alt="" />` : `<span class="picked-mini-fb" style="background:${ELEMENT_META[c.element]?.color || "#6b5aa8"}">${esc(getInitials(c.name))}</span>`}
                <div style="min-width:0;">
                  <div class="picked-row-name">${esc(c.name)}</div>
                  <div class="picked-row-meta">${ELEMENT_META[c.element]?.short || ""} · ${c.rarity}★ · ${c.role}</div>
                </div>
              </div>
              <button type="button" class="picked-remove" data-unpick="${c.id}" aria-label="Bỏ ${esc(c.name)}">×</button>
            </div>`;
        })
        .join("");

      wrap.querySelectorAll("[data-unpick]").forEach((btn) => {
        btn.addEventListener("click", () => togglePickCharacter(btn.dataset.unpick));
      });
    }
  }

  function renderSpecialSlot(cid, idx, mode) {
    const c = cid ? getChar(cid) : null;
    const label = mode === "opening" ? `Mở màn ${idx + 1}` : `Thay thế ${idx + 1}`;
    if (!c) {
      return `
        <button type="button" class="slot-pick-btn is-empty ${mode}" data-special-slot="${mode}:${idx}">
          <span style="font-size:18px;line-height:1;">+</span>
          <span style="font-size:10px;">${label}</span>
        </button>`;
    }
    return `
      <button type="button" class="slot-pick-btn ${mode}" data-special-slot="${mode}:${idx}" title="Bấm để đổi ${esc(c.name)}">
        <div class="char-portrait-wrap ${c.rarity === 5 ? "r5" : "r4"}">
          ${renderAvatar(c)}
          <span class="char-el-badge ${c.element}">${ELEMENT_META[c.element]?.short || c.element}</span>
        </div>
        <div class="char-name">${esc(c.name)}</div>
      </button>`;
  }

  function renderPickCard(c, openingSet, guestSet) {
    const isOpening = openingSet.has(c.id);
    const isGuest = guestSet.has(c.id);
    const pickIdx = state.pickedIds.indexOf(c.id);
    const isPicked = pickIdx >= 0;

    return `
      <div class="pick-card ${isPicked ? "is-picked" : ""} ${isOpening ? "is-opening-locked" : ""} ${isGuest ? "is-guest-locked" : ""}"
           data-char-id="${c.id}" title="${esc(c.name)} (${ELEMENT_META[c.element]?.label}, ${c.role}, ${c.weapon || ""})">
        ${
          isOpening
            ? `<span class="pick-num opening">Mở màn</span>`
            : isGuest
            ? `<span class="pick-num guest">Thay thế</span>`
            : isPicked
            ? `<span class="pick-num">${pickIdx + 1}</span>`
            : ""
        }
        <div class="char-portrait-wrap ${c.rarity === 5 ? "r5" : "r4"}">
          ${renderAvatar(c)}
          <span class="char-el-badge ${c.element}">${ELEMENT_META[c.element]?.short || c.element}</span>
          <button type="button" class="pick-edit-btn" data-edit-char="${c.id}" title="Chỉnh sửa" aria-label="Sửa ${esc(c.name)}">✎</button>
        </div>
        <div class="char-name">${esc(c.name)}</div>
        <div class="char-meta-row">
          <span>${c.role.replace("Main ", "")}</span>
          <span>${c.rarity}★</span>
        </div>
      </div>`;
  }

  function togglePickCharacter(charId) {
    if (getOpeningSet().has(charId)) {
      showToast("Người này đang nằm ở mục 6 Mở Màn.");
      return;
    }
    if (getGuestSet().has(charId)) {
      showToast("Người này đang nằm ở mục 4 Diễn Viên Thay Thế.");
      return;
    }
    const idx = state.pickedIds.indexOf(charId);
    if (idx >= 0) {
      state.pickedIds.splice(idx, 1);
      ["A", "B", "C"].forEach((p) => {
        ACTS.forEach((a) => {
          state.presets[p][a.id] = state.presets[p][a.id].map((cid) => (cid === charId ? null : cid));
        });
      });
    } else {
      state.pickedIds.push(charId);
    }
    saveState();
    renderAll();
  }

  // ===== Slot Picker Modal (cho Mở Màn & Thay Thế) =====
  function openSlotPicker(mode, idx) {
    slotPickerMode = mode;
    slotPickerIndex = idx;
    slotPickerEl = "all";
    document.getElementById("slotPickerTitle").textContent =
      mode === "opening" ? `Chọn nhân vật · Ô Mở Màn ${idx + 1}` : `Chọn nhân vật · Ô Thay Thế ${idx + 1}`;
    document.getElementById("slotPickerSearch").value = "";
    renderSlotPicker();
    document.getElementById("slotPickerModal").hidden = false;
    setTimeout(() => document.getElementById("slotPickerSearch").focus(), 40);
  }

  function renderSlotPicker() {
    const pillsWrap = document.getElementById("slotPickerElPills");
    pillsWrap.innerHTML = [
      { id: "all", label: "Tất cả 7 hệ" },
      ...ELEMENT_ORDER.map((e) => ({ id: e, label: ELEMENT_META[e].label }))
    ]
      .map((p) => `<button type="button" class="fpill ${slotPickerEl === p.id ? "active" : ""}" data-sp-el="${p.id}">${p.label}</button>`)
      .join("");
    pillsWrap.querySelectorAll("[data-sp-el]").forEach((btn) => {
      btn.addEventListener("click", () => {
        slotPickerEl = btn.dataset.spEl;
        renderSlotPicker();
      });
    });

    const arr = slotPickerMode === "opening" ? state.openingIds : state.guestIds;
    const currentId = arr[slotPickerIndex];
    const q = document.getElementById("slotPickerSearch").value.trim().toLowerCase();

    const list = state.characters.filter((c) => {
      if (slotPickerEl !== "all" && c.element !== slotPickerEl) return false;
      if (q && !`${c.name} ${c.role} ${ELEMENT_META[c.element]?.label || ""}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const grid = document.getElementById("slotPickerGrid");
    grid.innerHTML = list
      .map(
        (c) => `
        <button type="button" class="pick-card ${c.id === currentId ? "is-picked" : ""}" data-sp-pick="${c.id}">
          <div class="char-portrait-wrap ${c.rarity === 5 ? "r5" : "r4"}">
            ${renderAvatar(c)}
            <span class="char-el-badge ${c.element}">${ELEMENT_META[c.element]?.short || c.element}</span>
          </div>
          <div class="char-name">${esc(c.name)}</div>
          <div class="char-meta-row"><span>${c.role.replace("Main ", "")}</span><span>${c.rarity}★</span></div>
        </button>`
      )
      .join("");

    grid.querySelectorAll("[data-sp-pick]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cid = btn.dataset.spPick;
        const targetArr = slotPickerMode === "opening" ? state.openingIds : state.guestIds;
        const otherArr = slotPickerMode === "opening" ? state.guestIds : state.openingIds;

        // Tránh trùng trong cùng nhóm (hoán đổi vị trí)
        const sameIdx = targetArr.indexOf(cid);
        if (sameIdx >= 0 && sameIdx !== slotPickerIndex) {
          targetArr[sameIdx] = targetArr[slotPickerIndex];
        }
        // Gỡ khỏi nhóm kia và khỏi pickedIds nếu đang có
        const otherIdx = otherArr.indexOf(cid);
        if (otherIdx >= 0) otherArr[otherIdx] = null;
        state.pickedIds = state.pickedIds.filter((id) => id !== cid);

        targetArr[slotPickerIndex] = cid;
        saveState();
        document.getElementById("slotPickerModal").hidden = true;
        renderAll();
      });
    });
  }

  // ===== VIEW 2: Xếp M1-M10 rồi TB-I, TB-II =====
  function renderPlannerView(usage) {
    const activeAct = ACTS.find((a) => a.id === activeActId);
    const activeSlots = currentActs()[activeActId] || [];
    document.getElementById("activeActHint").textContent = activeAct
      ? `Đang xếp: ${activeAct.short} (${activeAct.name}). Bấm nhân vật để thêm/gỡ.`
      : "Chọn một màn bên phải rồi bấm nhân vật để xếp vào.";

    // Filter pills theo 3 hệ mùa + nhóm
    const pfBar = document.getElementById("plannerFilters");
    const pfList = [
      { id: "all", label: "Tất cả" },
      { id: "opening", label: "Mở màn" },
      { id: "guest", label: "Thay thế" },
      ...state.seasonElements.map((e) => ({ id: e, label: ELEMENT_META[e].label }))
    ];
    pfBar.innerHTML = pfList
      .map((p) => `<button type="button" class="fpill ${plannerFilter === p.id ? "active" : ""}" data-pf="${p.id}">${p.label}</button>`)
      .join("");
    pfBar.querySelectorAll("[data-pf]").forEach((btn) => {
      btn.addEventListener("click", () => {
        plannerFilter = btn.dataset.pf;
        renderPlannerView(getUsageMap());
      });
    });

    const openingSet = getOpeningSet();
    const guestSet = getGuestSet();
    const q = plannerSearch.trim().toLowerCase();

    function match(c) {
      if (plannerFilter === "opening" && !openingSet.has(c.id)) return false;
      if (plannerFilter === "guest" && !guestSet.has(c.id)) return false;
      if (ELEMENT_ORDER.includes(plannerFilter) && c.element !== plannerFilter) return false;
      if (onlyAvailable && (usage[c.id]?.length || 0) >= (c.maxVigor || 2)) return false;
      if (q && !`${c.name} ${c.role} ${ELEMENT_META[c.element]?.label || ""}`.toLowerCase().includes(q)) return false;
      return true;
    }

    const openChars = state.openingIds.map(getChar).filter(Boolean).filter(match);
    const guestChars = state.guestIds.map(getChar).filter(Boolean).filter(match);
    const pickChars = state.pickedIds.map(getChar).filter(Boolean).filter(match);

    const sections = [];
    sections.push(`
      <div>
        <div class="roster-sub-head lunar"><span>6 Nhân Vật Mở Màn</span><span>${openChars.length}</span></div>
        ${openChars.length ? `<div class="roster-grid">${openChars.map((c) => renderPlannerCard(c, usage, activeSlots, "opening")).join("")}</div>` : `<div class="empty-hint" style="padding:8px;">Chưa chọn Mở Màn.</div>`}
      </div>`);
    sections.push(`
      <div>
        <div class="roster-sub-head gold"><span>4 Diễn Viên Thay Thế</span><span>${guestChars.length}</span></div>
        ${guestChars.length ? `<div class="roster-grid">${guestChars.map((c) => renderPlannerCard(c, usage, activeSlots, "guest")).join("")}</div>` : `<div class="empty-hint" style="padding:8px;">Chưa chọn Thay Thế.</div>`}
      </div>`);
    sections.push(`
      <div>
        <div class="roster-sub-head"><span>Nhân Vật Đã Nhặt</span><span>${pickChars.length}</span></div>
        ${pickChars.length ? `<div class="roster-grid">${pickChars.map((c) => renderPlannerCard(c, usage, activeSlots, "")).join("")}</div>` : `<div class="empty-hint" style="padding:8px;">Chưa nhặt thêm người nào ở tab Chọn Nhân Vật.</div>`}
      </div>`);

    const scrollEl = document.getElementById("plannerRosterScroll");
    scrollEl.innerHTML = sections.join("");
    scrollEl.querySelectorAll(".char-card").forEach((card) => {
      const cid = card.dataset.charId;
      card.addEventListener("click", () => toggleCharInActiveAct(cid));
      card.addEventListener("dragstart", (e) => {
        dragPayload = { charId: cid, fromActId: null, fromSlot: null };
        e.dataTransfer.setData("text/plain", cid);
      });
    });

    // Render M1-M10 trước, 2 màn Thánh Bài sau
    const acts = currentActs();
    document.getElementById("mainActsList").innerHTML = ACTS.filter((a) => a.type !== "arcana")
      .map((a) => renderActCard(a, acts[a.id], usage))
      .join("");
    document.getElementById("arcanaActsList").innerHTML = ACTS.filter((a) => a.type === "arcana")
      .map((a) => renderActCard(a, acts[a.id], usage))
      .join("");

    document.querySelectorAll(".preset-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.preset === state.activePreset);
    });

    bindActCardEvents();
  }

  function renderPlannerCard(c, usage, activeSlots, tagType) {
    const usedIds = usage[c.id] || [];
    const maxV = c.maxVigor || 2;
    const left = maxV - usedIds.length;
    const dots = [];
    for (let i = 0; i < Math.max(maxV, usedIds.length); i++) {
      if (i >= maxV) dots.push('<i class="vdot over"></i>');
      else if (i < left) dots.push('<i class="vdot full"></i>');
      else dots.push('<i class="vdot"></i>');
    }
    const usedShort = usedIds.map((aid) => ACTS.find((a) => a.id === aid)?.short || aid).join(", ");
    return `
      <div class="char-card ${left === 0 ? "is-depleted" : ""} ${left < 0 ? "is-overused" : ""} ${activeSlots.includes(c.id) ? "is-in-active" : ""}"
           draggable="true" data-char-id="${c.id}" title="${esc(c.name)} · ${c.role}">
        <div class="char-portrait-wrap ${c.rarity === 5 ? "r5" : "r4"}">
          ${renderAvatar(c)}
          <span class="char-el-badge ${c.element}">${ELEMENT_META[c.element]?.short || c.element}</span>
          ${tagType === "opening" ? `<span class="char-cat-tag opening">Mở màn</span>` : tagType === "guest" ? `<span class="char-cat-tag guest">Thay thế</span>` : ""}
        </div>
        <div class="char-name">${esc(c.name)}</div>
        <div class="char-meta-row"><span>${c.role.replace("Main ", "")}</span><span class="vigor-dots">${dots.join("")}</span></div>
        <div class="char-used-acts">${usedShort ? `Xếp: ${usedShort}` : "Chưa xếp"}</div>
      </div>`;
  }

  function renderActCard(act, slots, usage) {
    const isActive = activeActId === act.id;
    const filledCount = slots.filter(Boolean).length;
    const tags = analyzeTeam(act, slots);
    const noteVal = state.actNotes[act.id] || "";

    const thumbHtml = act.img
      ? `<img class="act-thumb arcana" src="${act.img}" alt="${esc(act.name)}" />`
      : `<div class="act-badge ${act.type === "boss" ? "boss" : ""}">${act.short}</div>`;

    const slotsHtml = slots
      .map((cid, idx) => {
        const c = cid ? getChar(cid) : null;
        if (!c) {
          return `<div class="slot-box is-empty" data-act-id="${act.id}" data-slot-index="${idx}"><span class="slot-plus">+</span><span class="slot-empty-label">Ô ${idx + 1}</span></div>`;
        }
        const isOver = (usage[c.id]?.length || 0) > (c.maxVigor || 2);
        return `
          <div class="slot-box is-filled ${isOver ? "is-overused" : ""}" draggable="true" data-act-id="${act.id}" data-slot-index="${idx}" data-char-id="${c.id}">
            <div class="slot-img-wrap ${c.rarity === 5 ? "r5" : "r4"}">
              ${renderAvatar(c)}
              <span class="char-el-badge ${c.element}">${ELEMENT_META[c.element]?.short || c.element}</span>
              <button type="button" class="slot-remove" data-remove-slot="${act.id}:${idx}" aria-label="Gỡ ${esc(c.name)}">×</button>
            </div>
            <div class="slot-char-name">${esc(c.name)}</div>
          </div>`;
      })
      .join("");

    return `
      <article class="act-card ${act.type === "boss" ? "is-boss" : ""} ${act.type === "arcana" ? "is-arcana" : ""} ${isActive ? "is-active" : ""}" data-act-card="${act.id}">
        <div class="act-top">
          <div class="act-title-block">
            ${thumbHtml}
            <div style="min-width:0;flex:1;">
              <div class="act-name-line">
                <span class="act-name">${esc(act.name)}</span>
              </div>
              <input type="text" class="act-note-input" data-act-note="${act.id}" value="${esc(noteVal)}" placeholder="${esc(act.tip)} (bấm để ghi chú riêng)" />
            </div>
          </div>
          <button type="button" class="act-icon-btn" data-clear-act="${act.id}" title="Xóa màn này" aria-label="Xóa màn">↺</button>
        </div>
        <div class="slots-row">${slotsHtml}</div>
        <div class="act-foot">
          <div class="tag-row">
            ${tags.length ? tags.map((t) => `<span class="mini-tag ${t.cls}">${esc(t.text)}</span>`).join("") : `<span class="mini-tag">Trống</span>`}
          </div>
          <span class="act-slot-count" style="color:${filledCount === 4 ? "var(--ok)" : "var(--ink-muted)"}">${filledCount}/4</span>
        </div>
      </article>`;
  }

  function bindActCardEvents() {
    document.querySelectorAll(".act-card").forEach((card) => {
      const aid = card.dataset.actCard;
      card.addEventListener("click", (e) => {
        if (e.target.closest("button") || e.target.closest("input")) return;
        activeActId = aid;
        renderPlannerView(getUsageMap());
      });
      card.addEventListener("dragover", (e) => { e.preventDefault(); card.classList.add("is-drag-over"); });
      card.addEventListener("dragleave", (e) => { if (!card.contains(e.relatedTarget)) card.classList.remove("is-drag-over"); });
      card.addEventListener("drop", (e) => {
        e.preventDefault();
        card.classList.remove("is-drag-over");
        if (!dragPayload || e.target.closest(".slot-box")) return;
        placeCharInAct(dragPayload.charId, aid, null, dragPayload.fromActId, dragPayload.fromSlot);
        dragPayload = null;
      });
    });

    document.querySelectorAll("[data-act-note]").forEach((inp) => {
      inp.addEventListener("input", () => {
        state.actNotes[inp.dataset.actNote] = inp.value;
        saveState();
      });
    });

    document.querySelectorAll(".slot-box").forEach((slotEl) => {
      const aid = slotEl.dataset.actId;
      const idx = Number(slotEl.dataset.slotIndex);
      const cid = slotEl.dataset.charId || null;
      if (cid) {
        slotEl.addEventListener("dragstart", (e) => {
          dragPayload = { charId: cid, fromActId: aid, fromSlot: idx };
          e.dataTransfer.setData("text/plain", cid);
        });
      }
      slotEl.addEventListener("dragover", (e) => { e.preventDefault(); slotEl.classList.add("is-drag-over"); });
      slotEl.addEventListener("dragleave", () => slotEl.classList.remove("is-drag-over"));
      slotEl.addEventListener("drop", (e) => {
        e.preventDefault();
        e.stopPropagation();
        slotEl.classList.remove("is-drag-over");
        if (!dragPayload) return;
        placeCharInAct(dragPayload.charId, aid, idx, dragPayload.fromActId, dragPayload.fromSlot);
        dragPayload = null;
      });
    });

    document.querySelectorAll("[data-remove-slot]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const [aid, idx] = btn.dataset.removeSlot.split(":");
        currentActs()[aid][Number(idx)] = null;
        saveState();
        renderAll();
      });
    });

    document.querySelectorAll("[data-clear-act]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        currentActs()[btn.dataset.clearAct] = [null, null, null, null];
        saveState();
        renderAll();
      });
    });
  }

  function toggleCharInActiveAct(cid) {
    const slots = currentActs()[activeActId];
    const ex = slots.indexOf(cid);
    if (ex >= 0) slots[ex] = null;
    else {
      const empty = slots.indexOf(null);
      if (empty === -1) return showToast(`${ACTS.find((a) => a.id === activeActId)?.short} đã đủ 4 người rồi.`);
      slots[empty] = cid;
    }
    saveState();
    renderAll();
  }

  function placeCharInAct(cid, targetActId, targetSlotIdx, fromActId, fromSlotIdx) {
    const acts = currentActs();
    const tSlots = acts[targetActId];
    const ex = tSlots.indexOf(cid);

    if (fromActId === targetActId && fromSlotIdx !== null && targetSlotIdx !== null) {
      const tmp = tSlots[targetSlotIdx];
      tSlots[targetSlotIdx] = cid;
      tSlots[fromSlotIdx] = tmp;
      activeActId = targetActId;
      saveState();
      renderAll();
      return;
    }
    if (ex >= 0 && ex !== targetSlotIdx) return showToast("Nhân vật này đã có trong màn này rồi.");

    let dest = targetSlotIdx;
    if (dest === null) {
      dest = tSlots.indexOf(null);
      if (dest === -1) return showToast(`${ACTS.find((a) => a.id === targetActId)?.short} đã đủ 4 người.`);
    }
    const prev = tSlots[dest];
    tSlots[dest] = cid;
    if (fromActId && fromSlotIdx !== null) {
      acts[fromActId][fromSlotIdx] = prev && !acts[fromActId].includes(prev) ? prev : null;
    }
    activeActId = targetActId;
    saveState();
    renderAll();
  }

  // ===== VIEW 3: Ma trận =====
  function renderMatrix(usage) {
    const table = document.getElementById("vigorMatrixTable");
    const filter = document.getElementById("matrixElFilter").value;
    const openingSet = getOpeningSet();
    const guestSet = getGuestSet();
    const acts = currentActs();

    const rows = getActiveCastIds()
      .map(getChar)
      .filter((c) => {
        if (!c) return false;
        if (filter === "opening") return openingSet.has(c.id);
        if (filter === "guest") return guestSet.has(c.id);
        if (filter === "unused") return (usage[c.id]?.length || 0) < (c.maxVigor || 2);
        if (ELEMENT_ORDER.includes(filter)) return c.element === filter;
        return true;
      });

    const headCols = ACTS.map((a) => {
      const cnt = acts[a.id].filter(Boolean).length;
      return `<th>${a.short}<br/><span style="font-weight:500;color:#68594e">${cnt}/4</span></th>`;
    }).join("");

    if (rows.length === 0) {
      table.innerHTML = `<tbody><tr><td style="padding:24px;color:#8b7b6e;">Chưa có nhân vật nào phù hợp. Hãy chọn Mở Màn, Thay Thế hoặc nhặt nhân vật ở tab đầu tiên.</td></tr></tbody>`;
      return;
    }

    const bodyRows = rows
      .map((c) => {
        const usedIds = usage[c.id] || [];
        const maxV = c.maxVigor || 2;
        const isOver = usedIds.length > maxV;
        const badge = openingSet.has(c.id) ? " (Mở màn)" : guestSet.has(c.id) ? " (Thay thế)" : "";
        const cells = ACTS.map((a) => {
          const isOn = acts[a.id].includes(c.id);
          return `<td><button type="button" class="matrix-cell-btn ${isOn ? "is-on" : ""} ${isOn && (a.type === "boss" || a.type === "arcana") ? "is-boss" : ""} ${isOn && isOver ? "is-over" : ""}" data-mx="${c.id}:${a.id}">${isOn ? "✓" : ""}</button></td>`;
        }).join("");
        return `
          <tr class="${isOver ? "row-over" : ""}">
            <td class="char-col">
              <div class="matrix-char-cell">
                ${c.img ? `<img src="${esc(c.img)}" alt="" />` : `<span class="mc-fallback" style="background:${ELEMENT_META[c.element]?.color || "#6b5aa8"}">${esc(getInitials(c.name))}</span>`}
                <div>
                  <div style="font-weight:700;line-height:1.15">${esc(c.name)}<span style="color:#6b5aa8;font-size:10px;">${badge}</span></div>
                  <div style="font-size:10.5px;color:#8b7b6e">${ELEMENT_META[c.element]?.short || ""} · ${c.role}</div>
                </div>
              </div>
            </td>
            <td style="font-weight:700;color:${isOver ? "var(--danger)" : usedIds.length === maxV ? "var(--ink-muted)" : "var(--ok)"}">${usedIds.length}/${maxV}</td>
            ${cells}
          </tr>`;
      })
      .join("");

    table.innerHTML = `<thead><tr><th class="char-col">Nhân vật</th><th>Dùng</th>${headCols}</tr></thead><tbody>${bodyRows}</tbody>`;
    table.querySelectorAll("[data-mx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const [cid, aid] = btn.dataset.mx.split(":");
        const slots = currentActs()[aid];
        const idx = slots.indexOf(cid);
        if (idx >= 0) slots[idx] = null;
        else {
          const empty = slots.indexOf(null);
          if (empty === -1) return showToast(`${ACTS.find((a) => a.id === aid)?.short} đã đủ 4 người.`);
          slots[empty] = cid;
        }
        saveState();
        renderAll();
      });
    });
  }

  // ===== VIEW 4: Summary =====
  function renderSummary() {
    const sn = document.getElementById("seasonNameInput");
    if (document.activeElement !== sn) sn.value = state.seasonName || "";

    document.getElementById("rngBlessing").value = state.blessingLevel;
    document.getElementById("blessingVal").textContent = `Lv.${state.blessingLevel}`;
    document.getElementById("blessingDesc").textContent = BLESSING_INFO[state.blessingLevel] || "";

    const count = getActiveCastIds().length;
    document.getElementById("castBonusLabel").textContent = `${count} / 26 nhân sự`;
    document.getElementById("castBonusFill").style.width = `${Math.min(100, (count / 26) * 100)}%`;
    document.getElementById("castBonusDesc").textContent =
      count < 22
        ? `Cần thêm ${22 - count} người nữa để đủ 22.`
        : count < 26
        ? `Đã đủ 22 người. Thêm ${26 - count} người nữa để lấy buff tối đa.`
        : "Đã đạt mốc 26 nhân sự.";

    const counts = {};
    ELEMENT_ORDER.forEach((e) => (counts[e] = 0));
    getActiveCastIds().forEach((id) => {
      const c = getChar(id);
      if (c) counts[c.element]++;
    });
    document.getElementById("elementBreakdown").innerHTML = ELEMENT_ORDER.map(
      (el) => `
        <div class="eb-item">
          <span style="display:inline-flex;align-items:center;gap:6px;">
            <i style="width:9px;height:9px;border-radius:50%;background:${ELEMENT_META[el].color};display:inline-block;"></i>
            ${ELEMENT_META[el].label}
          </span>
          <strong>×${counts[el]}</strong>
        </div>`
    ).join("");

    const notesEl = document.getElementById("seasonNotes");
    if (document.activeElement !== notesEl) notesEl.value = state.seasonNotes || "";
  }

  // ===== Custom / Edit Character Modal =====
  function openCharModal(charId = null) {
    const isEdit = !!charId;
    const c = isEdit ? getChar(charId) : null;
    document.getElementById("charModalTitle").textContent = isEdit ? `Chỉnh sửa: ${c.name}` : "Thêm nhân vật ngoài danh sách";
    document.getElementById("fId").value = isEdit ? c.id : "";
    document.getElementById("fName").value = isEdit ? c.name : "";
    document.getElementById("fElement").value = isEdit ? c.element : state.seasonElements[0] || "Pyro";
    document.getElementById("fRarity").value = isEdit ? String(c.rarity) : "5";
    document.getElementById("fRole").value = isEdit ? c.role : "Main DPS";
    document.getElementById("fWeapon").value = isEdit ? c.weapon || "Kiếm" : "Kiếm";
    document.getElementById("fMaxVigor").value = isEdit ? c.maxVigor || 2 : 2;
    document.getElementById("fNote").value = isEdit ? c.note || "" : "";
    document.getElementById("btnDeleteChar").style.visibility = isEdit && c.isCustom ? "visible" : "hidden";
    document.getElementById("charModal").hidden = false;
    setTimeout(() => document.getElementById("fName").focus(), 40);
  }

  function handleSaveChar(e) {
    e.preventDefault();
    const id = document.getElementById("fId").value;
    const payload = {
      name: document.getElementById("fName").value.trim(),
      element: document.getElementById("fElement").value,
      rarity: Number(document.getElementById("fRarity").value),
      role: document.getElementById("fRole").value,
      weapon: document.getElementById("fWeapon").value,
      maxVigor: Math.max(1, Math.min(4, Number(document.getElementById("fMaxVigor").value) || 2)),
      note: document.getElementById("fNote").value.trim()
    };
    if (!payload.name) return;

    if (id) {
      const target = getChar(id);
      if (target) Object.assign(target, payload);
      showToast(`Đã cập nhật ${payload.name}.`);
    } else {
      const newId = `custom_${Date.now()}`;
      state.characters.push({ id: newId, img: "", isCustom: true, ...payload });
      state.pickedIds.push(newId);
      showToast(`Đã thêm ${payload.name} và đưa vào danh sách.`);
    }
    saveState();
    document.getElementById("charModal").hidden = true;
    renderAll();
  }

  function handleDeleteChar() {
    const id = document.getElementById("fId").value;
    if (!id) return;
    state.characters = state.characters.filter((c) => c.id !== id);
    state.pickedIds = state.pickedIds.filter((pid) => pid !== id);
    state.openingIds = state.openingIds.map((oid) => (oid === id ? null : oid));
    state.guestIds = state.guestIds.map((gid) => (gid === id ? null : gid));
    ["A", "B", "C"].forEach((p) => {
      ACTS.forEach((a) => {
        state.presets[p][a.id] = state.presets[p][a.id].map((cid) => (cid === id ? null : cid));
      });
    });
    saveState();
    document.getElementById("charModal").hidden = true;
    renderAll();
    showToast("Đã xóa thẻ tùy chỉnh.");
  }

  function copySummary() {
    const acts = currentActs();
    const elsLabel = state.seasonElements.map((e) => ELEMENT_META[e].label).join(" · ") || "Chưa chọn";
    const lines = [
      `Nhà Hát Giả Tưởng · ${state.seasonName} (${elsLabel}) · Phương án ${state.activePreset}`,
      `6 Mở Màn: ${state.openingIds.map((id) => getChar(id)?.name || "—").join(", ")}`,
      `4 Thay Thế: ${state.guestIds.map((id) => getChar(id)?.name || "—").join(", ")}`,
      `Đã nhặt (${state.pickedIds.length}): ${state.pickedIds.map((id) => getChar(id)?.name || "—").join(", ") || "Chưa chọn"}`,
      ""
    ];
    ACTS.forEach((a) => {
      const team = acts[a.id].map((id) => getChar(id)?.name || "—").join(", ");
      const note = state.actNotes[a.id] ? ` [${state.actNotes[a.id]}]` : "";
      lines.push(`${a.short}${note}: ${team}`);
    });
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(lines.join("\n")).then(() => showToast("Đã sao chép danh sách và đội hình."));
    } else {
      showToast("Không copy trực tiếp được, hãy dùng Xuất file JSON.");
    }
  }

  function exportJson() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `nha-hat-gia-tuong-${state.activePreset}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("Đã tải file JSON.");
  }

  function switchView(view) {
    document.querySelectorAll(".view-tab").forEach((t) => t.classList.toggle("active", t.dataset.view === view));
    document.querySelectorAll(".view-section").forEach((s) => s.classList.toggle("active", s.id === `view-${view}`));
  }

  function bindEvents() {
    document.querySelectorAll(".view-tab").forEach((b) => b.addEventListener("click", () => switchView(b.dataset.view)));
    document.getElementById("btnGoPlanner").addEventListener("click", () => switchView("planner"));
    document.getElementById("btnBackToSelect").addEventListener("click", () => switchView("select"));

    document.getElementById("poolSearch").addEventListener("input", (e) => { poolSearch = e.target.value; renderSelectView(); });
    document.querySelectorAll("#poolSubFilters .fpill").forEach((btn) => {
      btn.addEventListener("click", () => { poolSubFilter = btn.dataset.sub; renderSelectView(); });
    });

    document.getElementById("rosterSearch").addEventListener("input", (e) => { plannerSearch = e.target.value; renderPlannerView(getUsageMap()); });
    document.getElementById("chkOnlyAvailable").addEventListener("change", (e) => { onlyAvailable = e.target.checked; renderPlannerView(getUsageMap()); });

    document.querySelectorAll(".preset-btn").forEach((btn) => {
      btn.addEventListener("click", () => { state.activePreset = btn.dataset.preset; saveState(); renderAll(); showToast(`Đã chuyển sang Phương án ${state.activePreset}.`); });
    });

    document.getElementById("btnClearCurrentActs").addEventListener("click", () => { state.presets[state.activePreset] = createEmptyActs(); saveState(); renderAll(); showToast("Đã xóa hết đội hình trên 12 màn."); });
    document.getElementById("btnClearPicks").addEventListener("click", () => { state.pickedIds = []; saveState(); renderAll(); showToast("Đã bỏ chọn danh sách đã nhặt."); });
    document.getElementById("btnClearOpeningAll").addEventListener("click", () => { state.openingIds = [null, null, null, null, null, null]; saveState(); renderAll(); showToast("Đã xóa 6 ô Mở Màn."); });
    document.getElementById("btnClearGuestAll").addEventListener("click", () => { state.guestIds = [null, null, null, null]; saveState(); renderAll(); showToast("Đã xóa 4 ô Thay Thế."); });

    document.getElementById("slotPickerSearch").addEventListener("input", renderSlotPicker);
    document.getElementById("btnCloseSlotPicker").addEventListener("click", () => (document.getElementById("slotPickerModal").hidden = true));
    document.getElementById("btnClearPickedSlot").addEventListener("click", () => {
      if (slotPickerMode === "opening") state.openingIds[slotPickerIndex] = null;
      if (slotPickerMode === "guest") state.guestIds[slotPickerIndex] = null;
      saveState();
      document.getElementById("slotPickerModal").hidden = true;
      renderAll();
    });
    document.getElementById("slotPickerModal").addEventListener("click", (e) => {
      if (e.target.id === "slotPickerModal") e.target.hidden = true;
    });

    document.getElementById("btnCloseCharModal").addEventListener("click", () => (document.getElementById("charModal").hidden = true));
    document.getElementById("btnCancelChar").addEventListener("click", () => (document.getElementById("charModal").hidden = true));
    document.getElementById("charForm").addEventListener("submit", handleSaveChar);
    document.getElementById("btnDeleteChar").addEventListener("click", handleDeleteChar);
    document.getElementById("charModal").addEventListener("click", (e) => { if (e.target.id === "charModal") e.target.hidden = true; });

    document.getElementById("btnCopyPlan").addEventListener("click", copySummary);
    document.getElementById("matrixElFilter").addEventListener("change", () => renderMatrix(getUsageMap()));
    document.getElementById("seasonNameInput").addEventListener("input", (e) => { state.seasonName = e.target.value; document.getElementById("seasonLabelHeader").textContent = state.seasonName || "Sổ tay lập đội đa mùa"; saveState(); });
    document.getElementById("rngBlessing").addEventListener("input", (e) => { state.blessingLevel = Number(e.target.value); saveState(); renderSummary(); });
    document.getElementById("seasonNotes").addEventListener("input", (e) => { state.seasonNotes = e.target.value; saveState(); });

    const moreBtn = document.getElementById("btnMoreMenu");
    const moreMenu = document.getElementById("moreMenu");
    moreBtn.addEventListener("click", (e) => { e.stopPropagation(); moreMenu.hidden = !moreMenu.hidden; });
    document.addEventListener("click", () => (moreMenu.hidden = true));
    moreMenu.addEventListener("click", (e) => {
      const action = e.target.closest("[data-action]")?.dataset.action;
      if (!action) return;
      moreMenu.hidden = true;
      if (action === "export-json") exportJson();
      if (action === "import-json") document.getElementById("importFileInput").click();
      if (action === "clear-picks") { state.pickedIds = []; saveState(); renderAll(); showToast("Đã bỏ chọn danh sách đã nhặt."); }
      if (action === "clear-acts") { state.presets[state.activePreset] = createEmptyActs(); saveState(); renderAll(); showToast("Đã xóa đội trên 12 màn."); }
      if (action === "reset-all" && confirm("Đặt lại toàn bộ về trống?")) { state = createDefaultState(); saveState(); renderAll(); showToast("Đã đặt lại toàn bộ."); }
    });

    document.getElementById("importFileInput").addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          if (!parsed.characters || !parsed.presets) throw new Error("invalid");
          state = parsed;
          saveState();
          renderAll();
          showToast("Đã nhập file JSON thành công.");
        } catch { showToast("File JSON không hợp lệ."); }
      };
      reader.readAsText(file);
      e.target.value = "";
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        document.getElementById("slotPickerModal").hidden = true;
        document.getElementById("charModal").hidden = true;
        moreMenu.hidden = true;
      }
    });
  }

  bindEvents();
  window.addEventListener("resize", syncTopbarHeight);
  renderAll();
})();
