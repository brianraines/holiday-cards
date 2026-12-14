(() => {
  const CARDS_DIR = "cards";
  const MIN_PROBE_YEAR = 1995;
  const MAX_PROBE_YEAR = new Date().getFullYear() + 1;
  const IS_FILE_PROTOCOL = window.location.protocol === "file:";

  const state = {
    years: [], // Sorted descending (newest first), e.g. [2025, 2024, ..., 2007]
    currentIndex: -1,
    isFlipped: false,
    hasBackMap: new Map(), // year -> boolean
    dimensionsMap: new Map(), // year -> { width, height }
    prefetched: new Set(),
    viewMode: "showcase", // "showcase" | "archive"
    archiveBuilt: false,
    wheelCooldown: false,
  };

  // DOM References
  const el = {
    yearSpan: document.getElementById("yearSpan"),
    viewToggleBtn: document.getElementById("viewToggleBtn"),
    viewToggleLabel: document.getElementById("viewToggleLabel"),
    showcaseView: document.getElementById("showcaseView"),
    archiveView: document.getElementById("archiveView"),
    archiveSubtitle: document.getElementById("archiveSubtitle"),
    archiveGrid: document.getElementById("archiveGrid"),
    prevBtn: document.getElementById("prevBtn"),
    nextBtn: document.getElementById("nextBtn"),
    cardStage: document.getElementById("cardStage"),
    cardScene: document.getElementById("cardScene"),
    card3d: document.getElementById("card3d"),
    frontFace: document.querySelector(".card-front"),
    backFace: document.querySelector(".card-back"),
    frontImg: document.getElementById("frontImg"),
    backImg: document.getElementById("backImg"),
    emptyState: document.getElementById("emptyState"),
    cardToolbar: document.getElementById("cardToolbar"),
    activeYear: document.getElementById("activeYear"),
    sideBadge: document.getElementById("sideBadge"),
    flipBtn: document.getElementById("flipBtn"),
    flipBtnLabel: document.getElementById("flipBtnLabel"),
    zoomBtn: document.getElementById("zoomBtn"),
    timelineRail: document.getElementById("timelineRail"),
    zoomDialog: document.getElementById("zoomDialog"),
    zoomYear: document.getElementById("zoomYear"),
    zoomSide: document.getElementById("zoomSide"),
    zoomFlipBtn: document.getElementById("zoomFlipBtn"),
    zoomCloseBtn: document.getElementById("zoomCloseBtn"),
    zoomImg: document.getElementById("zoomImg"),
  };

  const frontPath = (year) => `${CARDS_DIR}/${year}-front.png`;
  const backPath = (year) => `${CARDS_DIR}/${year}-back.png`;

  /**
   * Check whether an image file exists without downloading the full PNG on HTTP(S).
   * Falls back to Image probing when opened directly over file://.
   */
  async function imageExists(url) {
    if (!IS_FILE_PROTOCOL) {
      try {
        const res = await fetch(url, { method: "HEAD", cache: "no-cache" });
        if (res.ok) return true;
        if (res.status === 405) {
          // Some minimal servers reject HEAD; fall back to Image probe
          return probeWithImage(url);
        }
        return false;
      } catch {
        return probeWithImage(url);
      }
    }
    return probeWithImage(url);
  }

  function probeWithImage(url) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(true);
      img.onerror = () => resolve(false);
      img.src = url;
    });
  }

  /**
   * Automatically discovers all {year}-front.png files in cards/.
   * Finds the most recent year first so the hero card renders immediately.
   */
  async function discoverCards() {
    // 1. Fast-path: check top 3 candidate years in parallel first
    let latestYear = null;
    const topCandidates = [];
    for (let y = MAX_PROBE_YEAR; y >= Math.max(MIN_PROBE_YEAR, MAX_PROBE_YEAR - 2); y--) {
      topCandidates.push(y);
    }

    const topResults = await Promise.all(
      topCandidates.map(async (year) => ({
        year,
        exists: await imageExists(frontPath(year)),
      }))
    );

    const foundTop = topResults.filter((r) => r.exists).map((r) => r.year);
    if (foundTop.length > 0) {
      latestYear = Math.max(...foundTop);
    } else {
      // Scan downward in small parallel chunks until we find the most recent card
      for (let start = MAX_PROBE_YEAR - 3; start >= MIN_PROBE_YEAR; start -= 6) {
        const batch = [];
        for (let y = start; y > Math.max(MIN_PROBE_YEAR - 1, start - 6); y--) {
          batch.push(y);
        }
        const results = await Promise.all(
          batch.map(async (year) => ({
            year,
            exists: await imageExists(frontPath(year)),
          }))
        );
        const hits = results.filter((r) => r.exists).map((r) => r.year);
        if (hits.length > 0) {
          latestYear = Math.max(...hits);
          break;
        }
      }
    }

    if (latestYear === null) {
      showEmptyState();
      return;
    }

    // Check if URL hash requests a specific year
    const hashYear = parseInt(window.location.hash.replace("#", ""), 10);

    // Immediately show the most recent card while scanning older years
    state.years = [latestYear];
    state.currentIndex = 0;
    renderCurrentCard({ animate: false });

    // 2. Discover all remaining historical years in parallel
    const remainingYears = [];
    for (let y = latestYear - 1; y >= MIN_PROBE_YEAR; y--) {
      remainingYears.push(y);
    }

    const restResults = await Promise.all(
      remainingYears.map(async (year) => ({
        year,
        exists: await imageExists(frontPath(year)),
      }))
    );

    const discovered = restResults
      .filter((r) => r.exists)
      .map((r) => r.year);

    discovered.push(latestYear);
    discovered.sort((a, b) => b - a);

    state.years = discovered;

    // If URL hash points to a valid discovered year, jump to it; otherwise stay on latest (index 0)
    const hashIndex = state.years.indexOf(hashYear);
    if (hashIndex !== -1 && hashYear !== latestYear) {
      state.currentIndex = hashIndex;
      renderCurrentCard({ animate: false });
    } else {
      state.currentIndex = 0;
    }

    updateCollectionMeta();
    buildTimeline();
    updateNavControls();
    prefetchAdjacent(state.currentIndex);
  }

  function showEmptyState() {
    el.cardScene.hidden = true;
    el.cardToolbar.hidden = true;
    el.emptyState.hidden = false;
    el.yearSpan.textContent = "No cards found";
  }

  function updateCollectionMeta() {
    if (state.years.length === 0) return;
    const newest = state.years[0];
    const oldest = state.years[state.years.length - 1];
    el.yearSpan.textContent =
      oldest === newest
        ? `${newest}`
        : `${oldest}–${newest} (${state.years.length} cards)`;
    el.archiveSubtitle.textContent =
      oldest === newest
        ? `1 holiday card from ${newest}. Select it to view it up close.`
        : `${state.years.length} holiday cards from ${newest} all the way back to ${oldest}. Select any card to view it up close.`;
  }

  /**
   * Computes fitted dimensions for the 3D card stage based on the image's true aspect ratio.
   */
  function applyCardDimensions(naturalWidth, naturalHeight) {
    if (!naturalWidth || !naturalHeight) return;

    const isMobile = window.innerWidth <= 720;
    const maxW = Math.min(window.innerWidth * (isMobile ? 0.9 : 0.84), 880);
    const maxH = Math.min(window.innerHeight * (isMobile ? 0.52 : 0.58), 620);

    const ratio = naturalWidth / naturalHeight;
    let width = maxW;
    let height = width / ratio;

    if (height > maxH) {
      height = maxH;
      width = height * ratio;
    }

    el.cardScene.style.setProperty("--card-width", `${Math.round(width)}px`);
    el.cardScene.style.setProperty("--card-height", `${Math.round(height)}px`);
  }

  function updateFlipUI() {
    const year = state.years[state.currentIndex];
    const hasBack = state.hasBackMap.get(year) !== false;

    el.card3d.classList.toggle("is-flipped", state.isFlipped);
    el.sideBadge.textContent = state.isFlipped ? "Back" : "Front";
    el.flipBtnLabel.textContent = state.isFlipped ? "Flip to front" : "Flip to back";
    el.flipBtn.disabled = !hasBack;
    el.card3d.setAttribute(
      "aria-label",
      hasBack
        ? `Flip ${year} holiday card to see the ${state.isFlipped ? "front" : "back"}`
        : `${year} holiday card front`
    );

    if (el.zoomDialog.open) {
      syncZoomDialog();
    }
  }

  function setFlipped(nextFlipped) {
    const year = state.years[state.currentIndex];
    if (nextFlipped && state.hasBackMap.get(year) === false) return;
    state.isFlipped = nextFlipped;
    updateFlipUI();
  }

  function toggleFlip() {
    setFlipped(!state.isFlipped);
  }

  function renderCurrentCard({ animate = true, direction = "forward" } = {}) {
    const year = state.years[state.currentIndex];
    if (!year) return;

    const updateDOM = () => {
      state.isFlipped = false;
      el.card3d.style.setProperty("--tilt-x", "0deg");
      el.card3d.style.setProperty("--tilt-y", "0deg");
      el.card3d.classList.remove("is-tilting");

      el.activeYear.textContent = String(year);
      document.title = `${year} — Raines Family Holiday Cards`;

      // Apply cached dimensions immediately if we've seen this year before
      const cachedDim = state.dimensionsMap.get(year);
      if (cachedDim) {
        applyCardDimensions(cachedDim.width, cachedDim.height);
      }

      // Reset loaded state for smooth transition
      el.frontFace.classList.remove("has-loaded");
      el.backFace.classList.remove("has-loaded");
      el.frontImg.classList.remove("is-loaded");
      el.backImg.classList.remove("is-loaded");

      const fSrc = frontPath(year);
      const bSrc = backPath(year);

      el.frontImg.alt = `${year} family holiday card — front`;
      el.backImg.alt = `${year} family holiday card — back`;

      el.frontImg.onload = () => {
        if (state.years[state.currentIndex] !== year) return;
        const dim = {
          width: el.frontImg.naturalWidth,
          height: el.frontImg.naturalHeight,
        };
        state.dimensionsMap.set(year, dim);
        applyCardDimensions(dim.width, dim.height);
        el.frontImg.classList.add("is-loaded");
        el.frontFace.classList.add("has-loaded");
        prefetchAdjacent(state.currentIndex);
      };

      el.backImg.onload = () => {
        if (state.years[state.currentIndex] !== year) return;
        state.hasBackMap.set(year, true);
        el.backImg.classList.add("is-loaded");
        el.backFace.classList.add("has-loaded");
        updateFlipUI();
      };

      el.backImg.onerror = () => {
        if (state.years[state.currentIndex] !== year) return;
        // Only disable flip if the back image is genuinely missing (404), not on transient network errors
        imageExists(bSrc).then((exists) => {
          if (state.years[state.currentIndex] !== year) return;
          if (!exists) {
            state.hasBackMap.set(year, false);
          }
          el.backFace.classList.add("has-loaded");
          updateFlipUI();
        });
      };

      el.frontImg.src = fSrc;
      el.backImg.src = bSrc;

      // Handle already-cached images synchronously
      if (el.frontImg.complete && el.frontImg.naturalWidth > 0) {
        el.frontImg.onload();
      }
      if (el.backImg.complete && el.backImg.naturalWidth > 0) {
        el.backImg.onload();
      }

      updateFlipUI();
      updateNavControls();
      syncTimelineActive();
    };

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (animate && !reducedMotion && typeof document.startViewTransition === "function") {
      document.startViewTransition({
        update: updateDOM,
        types: [direction],
      });
    } else {
      updateDOM();
    }
  }

  function goToIndex(nextIndex, { animate = true, updateHash = true } = {}) {
    if (nextIndex < 0 || nextIndex >= state.years.length) return;
    if (nextIndex === state.currentIndex) return;

    const direction = nextIndex > state.currentIndex ? "forward" : "backward";
    state.currentIndex = nextIndex;

    if (updateHash) {
      const year = state.years[state.currentIndex];
      history.replaceState(null, "", `#${year}`);
    }

    renderCurrentCard({ animate, direction });
  }

  function stepYear(delta) {
    goToIndex(state.currentIndex + delta, { animate: true });
  }

  function updateNavControls() {
    const prevYear = state.years[state.currentIndex - 1];
    const nextYear = state.years[state.currentIndex + 1];

    el.prevBtn.disabled = !prevYear;
    el.nextBtn.disabled = !nextYear;
    el.prevBtn.title = prevYear ? `${prevYear}` : "";
    el.nextBtn.title = nextYear ? `${nextYear}` : "";

    el.prevBtn.setAttribute("aria-label", prevYear ? `View ${prevYear} card` : "No newer card");
    el.nextBtn.setAttribute("aria-label", nextYear ? `View ${nextYear} card` : "No older card");
  }

  /**
   * Gently prefetch the immediately adjacent years' front images so stepping feels instant.
   */
  function prefetchAdjacent(index) {
    const neighbors = [index - 1, index + 1];
    for (const idx of neighbors) {
      const year = state.years[idx];
      if (!year || state.prefetched.has(year)) continue;
      state.prefetched.add(year);
      const img = new Image();
      img.decoding = "async";
      img.src = frontPath(year);
    }
  }

  /**
   * Build the interactive chronological timeline scrubber.
   */
  function buildTimeline() {
    el.timelineRail.innerHTML = "";
    const fragment = document.createDocumentFragment();

    state.years.forEach((year, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "year-tick";
      if (year % 5 === 0) btn.classList.add("is-decade");
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", String(idx === state.currentIndex));
      btn.dataset.index = String(idx);
      btn.dataset.year = String(year);

      btn.innerHTML = `
        <span class="tick-bar" aria-hidden="true"></span>
        <span class="year-tick-label">${year}</span>
      `;

      btn.addEventListener("click", () => {
        goToIndex(idx, { animate: true });
      });

      fragment.appendChild(btn);
    });

    el.timelineRail.appendChild(fragment);
    syncTimelineActive(false);
  }

  function syncTimelineActive(smooth = true) {
    const ticks = el.timelineRail.querySelectorAll(".year-tick");
    ticks.forEach((tick, idx) => {
      const active = idx === state.currentIndex;
      tick.classList.toggle("is-active", active);
      tick.setAttribute("aria-selected", String(active));
      if (active) {
        tick.scrollIntoView({
          behavior: smooth ? "smooth" : "instant",
          inline: "center",
          block: "nearest",
        });
      }
    });
  }

  /**
   * Drag-to-scrub interaction on the timeline rail.
   */
  function setupTimelineScrubbing() {
    let isPointerDown = false;
    let pointerId = null;

    const selectTickAtClientX = (clientX) => {
      const ticks = el.timelineRail.querySelectorAll(".year-tick");
      let closestIdx = -1;
      let closestDist = Infinity;

      ticks.forEach((tick, idx) => {
        const rect = tick.getBoundingClientRect();
        const center = rect.left + rect.width / 2;
        const dist = Math.abs(clientX - center);
        if (dist < closestDist) {
          closestDist = dist;
          closestIdx = idx;
        }
      });

      if (closestIdx !== -1 && closestIdx !== state.currentIndex) {
        goToIndex(closestIdx, { animate: false });
      }
    };

    el.timelineRail.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      isPointerDown = true;
      pointerId = e.pointerId;
    });

    window.addEventListener("pointermove", (e) => {
      if (!isPointerDown || e.pointerId !== pointerId) return;
      selectTickAtClientX(e.clientX);
    });

    window.addEventListener("pointerup", (e) => {
      if (e.pointerId === pointerId) {
        isPointerDown = false;
        pointerId = null;
      }
    });
  }

  /**
   * Subtle 3D cardstock tilt + paper sheen on pointer hover.
   */
  function setupCardTilt() {
    const finePointer = window.matchMedia("(pointer: fine)");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

    el.cardScene.addEventListener("pointermove", (e) => {
      if (!finePointer.matches || reducedMotion.matches) return;
      const rect = el.cardScene.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width; // 0..1
      const y = (e.clientY - rect.top) / rect.height; // 0..1

      const tiltY = (x - 0.5) * 9; // -4.5deg .. +4.5deg
      const tiltX = (0.5 - y) * 7; // -3.5deg .. +3.5deg

      el.card3d.classList.add("is-tilting");
      el.card3d.style.setProperty("--tilt-x", `${tiltX.toFixed(2)}deg`);
      el.card3d.style.setProperty("--tilt-y", `${tiltY.toFixed(2)}deg`);
      el.card3d.style.setProperty("--sheen-x", `${(x * 100).toFixed(1)}%`);
      el.card3d.style.setProperty("--sheen-y", `${(y * 100).toFixed(1)}%`);
    });

    el.cardScene.addEventListener("pointerleave", () => {
      el.card3d.classList.remove("is-tilting");
      el.card3d.style.setProperty("--tilt-x", "0deg");
      el.card3d.style.setProperty("--tilt-y", "0deg");
    });
  }

  /**
   * Touch swipe & mouse wheel traversal through years.
   */
  function setupGestures() {
    // Touch swipe on the card stage
    let touchStartX = 0;
    let touchStartY = 0;

    el.cardStage.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length !== 1) return;
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
      },
      { passive: true }
    );

    el.cardStage.addEventListener(
      "touchend",
      (e) => {
        if (e.changedTouches.length !== 1) return;
        const dx = e.changedTouches[0].clientX - touchStartX;
        const dy = e.changedTouches[0].clientY - touchStartY;
        if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          // Swipe left -> newer year, swipe right -> older year
          stepYear(dx < 0 ? 1 : -1);
        }
      },
      { passive: true }
    );

    // Wheel / trackpad navigation in showcase mode
    el.showcaseView.addEventListener(
      "wheel",
      (e) => {
        if (state.viewMode !== "showcase" || el.zoomDialog.open) return;
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        if (Math.abs(delta) < 18) return;

        e.preventDefault();
        if (state.wheelCooldown) return;
        state.wheelCooldown = true;

        stepYear(delta > 0 ? 1 : -1);
        window.setTimeout(() => {
          state.wheelCooldown = false;
        }, 280);
      },
      { passive: false }
    );
  }

  /**
   * All Years Archive Grid (lazy-mounted so images never download until opened).
   */
  function buildArchiveGrid() {
    if (state.archiveBuilt) return;
    state.archiveBuilt = true;

    const latestYear = state.years[0];
    const fragment = document.createDocumentFragment();

    state.years.forEach((year, idx) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "archive-card";
      card.dataset.year = String(year);
      if (idx === state.currentIndex) card.classList.add("is-current");

      card.innerHTML = `
        <div class="archive-thumb-frame">
          <img src="${frontPath(year)}" alt="${year} holiday card" loading="lazy" decoding="async">
        </div>
        <div class="archive-card-meta">
          <span class="archive-card-year">${year}</span>
          ${year === latestYear ? '<span class="archive-card-tag">Latest</span>' : ""}
        </div>
      `;

      card.addEventListener("click", () => {
        setViewMode("showcase");
        goToIndex(idx, { animate: false });
      });

      fragment.appendChild(card);
    });

    el.archiveGrid.innerHTML = "";
    el.archiveGrid.appendChild(fragment);
  }

  function syncArchiveHighlight() {
    const activeYear = String(state.years[state.currentIndex]);
    el.archiveGrid.querySelectorAll(".archive-card").forEach((card) => {
      card.classList.toggle("is-current", card.dataset.year === activeYear);
    });
  }

  function setViewMode(mode) {
    state.viewMode = mode;
    const isArchive = mode === "archive";

    el.showcaseView.hidden = isArchive;
    el.archiveView.hidden = !isArchive;
    el.viewToggleBtn.setAttribute("aria-pressed", String(isArchive));
    el.viewToggleLabel.textContent = isArchive ? "Back to showcase" : "All years";

    if (isArchive) {
      buildArchiveGrid();
      syncArchiveHighlight();
    } else {
      const dim = state.dimensionsMap.get(state.years[state.currentIndex]);
      if (dim) applyCardDimensions(dim.width, dim.height);
      syncTimelineActive(false);
    }
  }

  /**
   * Native <dialog> full-size inspector.
   */
  function syncZoomDialog() {
    const year = state.years[state.currentIndex];
    if (!year) return;
    const hasBack = state.hasBackMap.get(year) !== false;

    el.zoomYear.textContent = String(year);
    el.zoomSide.textContent = state.isFlipped ? "Back" : "Front";
    el.zoomFlipBtn.disabled = !hasBack;
    el.zoomImg.src = state.isFlipped ? backPath(year) : frontPath(year);
    el.zoomImg.alt = `${year} family holiday card — ${state.isFlipped ? "back" : "front"}`;
  }

  function openZoomDialog() {
    if (state.years.length === 0) return;
    syncZoomDialog();
    el.zoomDialog.showModal();
  }

  function closeZoomDialog() {
    if (el.zoomDialog.open) {
      el.zoomDialog.close();
    }
  }

  /**
   * Wire up all event listeners.
   */
  function bindEvents() {
    el.prevBtn.addEventListener("click", () => stepYear(-1));
    el.nextBtn.addEventListener("click", () => stepYear(1));
    el.flipBtn.addEventListener("click", toggleFlip);

    el.card3d.addEventListener("click", toggleFlip);
    el.card3d.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        toggleFlip();
      }
    });

    el.viewToggleBtn.addEventListener("click", () => {
      setViewMode(state.viewMode === "showcase" ? "archive" : "showcase");
    });

    el.zoomBtn.addEventListener("click", openZoomDialog);
    el.zoomCloseBtn.addEventListener("click", closeZoomDialog);
    el.zoomFlipBtn.addEventListener("click", toggleFlip);

    // Close inspect dialog when clicking outside the image
    el.zoomDialog.addEventListener("click", (e) => {
      if (e.target === el.zoomDialog || e.target.id === "zoomCanvas") {
        closeZoomDialog();
      }
    });

    // Global keyboard shortcuts
    window.addEventListener("keydown", (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (el.zoomDialog.open) {
        if (e.key === " " || e.key.toLowerCase() === "f") {
          e.preventDefault();
          toggleFlip();
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          setFlipped(false);
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          setFlipped(true);
        } else if (e.key.toLowerCase() === "z") {
          e.preventDefault();
          closeZoomDialog();
        }
        return;
      }

      if (state.viewMode !== "showcase") {
        if (e.key === "Escape") {
          setViewMode("showcase");
        }
        return;
      }

      switch (e.key) {
        case "ArrowLeft":
          e.preventDefault();
          stepYear(-1);
          break;
        case "ArrowRight":
          e.preventDefault();
          stepYear(1);
          break;
        case "ArrowUp":
          e.preventDefault();
          setFlipped(false);
          break;
        case "ArrowDown":
          e.preventDefault();
          setFlipped(true);
          break;
        case "Home":
          e.preventDefault();
          goToIndex(0, { animate: true });
          break;
        case "End":
          e.preventDefault();
          goToIndex(state.years.length - 1, { animate: true });
          break;
        case " ":
        case "f":
        case "F":
          if (document.activeElement !== el.card3d) {
            e.preventDefault();
            toggleFlip();
          }
          break;
        case "z":
        case "Z":
          e.preventDefault();
          openZoomDialog();
          break;
      }
    });

    // Recalculate card dimensions on window resize
    let resizeRaf = null;
    window.addEventListener("resize", () => {
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        const year = state.years[state.currentIndex];
        const dim = state.dimensionsMap.get(year);
        if (dim) applyCardDimensions(dim.width, dim.height);
      });
    });

    // Support browser back/forward hash navigation
    window.addEventListener("hashchange", () => {
      const hashYear = parseInt(window.location.hash.replace("#", ""), 10);
      const idx = state.years.indexOf(hashYear);
      if (idx !== -1 && idx !== state.currentIndex) {
        goToIndex(idx, { animate: true, updateHash: false });
      }
    });
  }

  // Initialize
  bindEvents();
  setupTimelineScrubbing();
  setupCardTilt();
  setupGestures();
  discoverCards();
})();
