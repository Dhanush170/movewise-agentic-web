function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function formatRupees(amount) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0
  }).format(amount);
}

function formatSlot(slot) {
  const date = new Date(`${slot}:00`);
  if (Number.isNaN(date.getTime())) return slot;
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(date);
}

function readOptionalNumber(form, name) {
  const value = form.elements.namedItem(name)?.value;
  return value === undefined || value === "" ? null : Number(value);
}

function auditSummaryMarkup(audit) {
  if (!audit) {
    return `<p class="notice notice-muted">Unaudited listing — inspect landlord notes manually or attach an audit.</p>`;
  }
  const findings = Array.isArray(audit.findings) ? audit.findings : [];
  const questions = Array.isArray(audit.landlord_questions) ? audit.landlord_questions : [];
  const riskFlags = Array.isArray(audit.risk_flags) ? audit.risk_flags : [];
  return `
    <section class="audit-summary" aria-label="Attached audit findings">
      <h3>Attached audit findings</h3>
      ${riskFlags.length ? `<ul class="risk-list">${riskFlags.map((flag) => `<li>${escapeHtml(flag)}</li>`).join("")}</ul>` : ""}
      ${findings.length ? `<ul class="finding-list">${findings.map((finding) => `
        <li>
          <span class="certainty certainty-${escapeHtml(finding.certainty || "estimated")}">${escapeHtml(finding.certainty || "unspecified")}</span>
          ${finding.category ? `<strong>${escapeHtml(finding.category)}</strong>` : ""}
          ${finding.quote ? `<blockquote>“${escapeHtml(finding.quote)}”</blockquote>` : ""}
          ${finding.detail ? `<p>${escapeHtml(finding.detail)}</p>` : ""}
        </li>`).join("")}</ul>` : `<p>No structured findings were attached.</p>`}
      ${questions.length ? `<h4>What to ask the landlord</h4><ul>${questions.map((question) => `<li>${escapeHtml(question)}</li>`).join("")}</ul>` : ""}
    </section>`;
}

function movingQuoteMarkup(quote) {
  if (!quote || typeof quote !== "object") return "";
  const lines = Array.isArray(quote.items)
    ? quote.items
    : Array.isArray(quote.lines)
      ? quote.lines
      : [];
  const rows = lines.map((item) => {
    if (typeof item === "string") return `<li>${escapeHtml(item)}</li>`;
    const label = item.label ?? item.name ?? item.description ?? "Quote item";
    const amount = Number.isSafeInteger(item.amount) ? ` — ${formatRupees(item.amount)}` : "";
    return `<li>${escapeHtml(label)}${amount}</li>`;
  }).join("");
  return `
    <div class="comparison-column">
      <h3>SwiftShift moving quote</h3>
      ${rows ? `<ul class="cost-lines">${rows}</ul>` : `<p>Itemized quote details were not provided.</p>`}
      ${Number.isSafeInteger(quote.total) ? `<p class="comparison-total">Moving total <strong>${formatRupees(quote.total)}</strong></p>` : ""}
    </div>`;
}

export function createRentalsPage({ document, store, visitBook, computeCosts }) {
  if (!document || !store || !visitBook || typeof computeCosts !== "function") {
    throw new TypeError("document, store, visitBook and computeCosts are required.");
  }

  const grid = document.getElementById("listing-grid");
  const count = document.getElementById("listing-count");
  const filterForm = document.getElementById("filter-form");
  const auditDialog = document.getElementById("audit-dialog");
  const auditContent = document.getElementById("audit-content");
  let costResult = null;
  const visitDialog = document.getElementById("visit-dialog");
  const visitForm = document.getElementById("visit-form");
  const visitListing = document.getElementById("visit-listing");
  const visitSlot = document.getElementById("visit-slot");
  const visitFeedback = document.getElementById("visit-feedback");
  const visitsList = document.getElementById("visits-list");
  const cancelForm = document.getElementById("cancel-visit-form");
  const moveInPanel = document.getElementById("move-in-panel");
  const moveInResult = document.getElementById("move-in-result");
  const moveInForm = document.getElementById("move-in-form");
  const comparisonListing = document.getElementById("comparison-listing");
  const globalStatus = document.getElementById("page-status");

  if ([grid, filterForm, auditDialog, visitDialog, visitForm, moveInPanel, moveInForm].some((item) => !item)) {
    throw new Error("The rentals page is missing a required interface element.");
  }

  let lastVisibleListings = [];

  function showMessage(target, message, kind = "info") {
    target.textContent = message;
    target.className = `form-message ${kind}`;
    target.hidden = !message;
  }

  function renderCards() {
    const listings = store.getMatchedListings();
    lastVisibleListings = listings;
    count.textContent = `${listings.length} ${listings.length === 1 ? "home" : "homes"}`;
    if (!listings.length) {
      grid.innerHTML = `<p class="empty-state">No listings match these filters. Try broadening your search.</p>`;
      return;
    }

    const activeVisits = visitBook.getVisits().filter((visit) => visit.status === "confirmed");
    grid.innerHTML = listings.map((listing) => {
      const availableSlots = listing.visit_slots.filter((slot) => !activeVisits.some((visit) =>
        visit.listing_id === listing.id && visit.visit_slot === slot
      )).length;
      const audit = listing.audit;
      return `
        <article class="listing-card">
          <div class="card-topline">
            <span class="eyebrow">${escapeHtml(listing.locality)} · ${escapeHtml(listing.bhk)}</span>
            <span class="dataset-chip">${escapeHtml(store.getState().dataset_meta.source_type)}</span>
          </div>
          <h2>${escapeHtml(listing.title)}</h2>
          <p class="rent">${formatRupees(listing.listed_rent)}<span> / month listed</span></p>
          <dl class="listing-facts">
            <div><dt>Area</dt><dd>${escapeHtml(listing.area_sqft)} sq ft</dd></div>
            <div><dt>Furnishing</dt><dd>${escapeHtml(listing.furnishing)}</dd></div>
            <div><dt>Building</dt><dd>Floor ${escapeHtml(listing.floor)} of ${escapeHtml(listing.total_floors)} · ${listing.has_lift ? "Lift Available" : "No Lift (Walk-up)"}</dd></div>
          </dl>
          ${audit ? `
            <div class="audit-pills">
              ${Number.isSafeInteger(audit.true_monthly_cost) ? `<span class="cost-pill">Audited monthly ${formatRupees(audit.true_monthly_cost)}</span>` : ""}
              ${Number.isSafeInteger(audit.upfront_cash) ? `<span class="cost-pill">Upfront ${formatRupees(audit.upfront_cash)}</span>` : ""}
              ${(audit.risk_flags || []).slice(0, 2).map((flag) => `<span class="risk-pill">${escapeHtml(flag)}</span>`).join("")}
            </div>` : `<span class="unaudited-pill">Not audited</span>`}
          <p class="slot-note">${availableSlots} visit ${availableSlots === 1 ? "slot" : "slots"} open</p>
          <div class="card-actions">
            <button type="button" class="button button-secondary" data-open-audit="${escapeHtml(listing.id)}">Inspect listing</button>
            <button type="button" class="button button-primary" data-open-visit="${escapeHtml(listing.id)}" ${availableSlots ? "" : "disabled"}>Request a visit</button>
          </div>
        </article>`;
    }).join("");
  }

  function renderVisits() {
    const visits = visitBook.getVisits();
    const active = visits.filter((visit) => visit.status === "confirmed");
    if (!active.length) {
      visitsList.innerHTML = `<p class="muted">No active demo visit requests on this device.</p>`;
      return;
    }
    visitsList.innerHTML = active.map((visit) => {
      const listing = store.getListing(visit.listing_id);
      return `<article class="visit-record">
        <div><strong>${escapeHtml(visit.booking_code)}</strong> · ${escapeHtml(listing?.title || visit.listing_id)}</div>
        <div>${escapeHtml(formatSlot(visit.visit_slot))} · ${escapeHtml(visit.visitor_name)}</div>
        <span class="status-badge">Demo request · confirmed locally</span>
      </article>`;
    }).join("");
  }

  function populateVisitSlots(listingId) {
    const listing = store.getListing(listingId);
    const activeVisits = visitBook.getVisits().filter((visit) => visit.status === "confirmed");
    const openSlots = (listing?.visit_slots || []).filter((slot) => !activeVisits.some((visit) =>
      visit.listing_id === listingId && visit.visit_slot === slot
    ));
    visitSlot.innerHTML = openSlots.map((slot) =>
      `<option value="${escapeHtml(slot)}">${escapeHtml(formatSlot(slot))}</option>`
    ).join("");
    visitSlot.disabled = openSlots.length === 0;
    if (!openSlots.length) {
      showMessage(visitFeedback, "No visit slots are currently open for this listing.", "error");
    } else {
      showMessage(visitFeedback, "");
    }
  }

  function openAudit(listingId) {
    const listing = store.getListing(listingId);
    if (!listing) throw new Error(`Unknown listing: ${listingId}`);
    const audit = store.getState().auditsById[listingId] || null;
    const notes = escapeHtml(listing.landlord_notes).replace(/\n/g, "<br>");
    auditContent.innerHTML = `
      <p class="eyebrow">${escapeHtml(listing.locality)} · ${escapeHtml(listing.bhk)} · ${escapeHtml(listing.furnishing)}</p>
      <h2 id="audit-title">${escapeHtml(listing.title)}</h2>
      <p class="rent">${formatRupees(listing.listed_rent)}<span> / month listed</span></p>
      <p class="building-line">Floor ${escapeHtml(listing.floor)} of ${escapeHtml(listing.total_floors)} · ${listing.has_lift ? "Lift Available" : "No Lift (Walk-up)"} · ${escapeHtml(listing.area_sqft)} sq ft</p>
      <section class="notes-panel"><h3>Landlord notes (as provided)</h3><p>${notes}</p></section>
      ${auditSummaryMarkup(audit)}
      <section class="cost-estimator">
        <div><h3>Deterministic cost estimate</h3><p>Uses the curated dataset inputs and fixed rupee arithmetic; it is not an AI-generated calculation.</p></div>
        <button type="button" class="button button-secondary" data-compute-costs="${escapeHtml(listingId)}">Calculate monthly and upfront costs</button>
        <div id="cost-result" class="cost-result" aria-live="polite"></div>
      </section>
      <button type="button" class="text-button" data-open-visit="${escapeHtml(listingId)}">Request a demo visit</button>`;
    costResult = document.getElementById("cost-result");
    auditDialog.showModal();
  }

  function renderCostBreakdown(costs) {
    costResult.innerHTML = `
      <h4>Monthly costs</h4>
      <dl class="cost-lines">
        <div><dt>Confirmed monthly total</dt><dd>${formatRupees(costs.confirmed_monthly_total)}</dd></div>
        <div><dt>Estimated monthly range</dt><dd>${formatRupees(costs.estimated_monthly_range[0])}–${formatRupees(costs.estimated_monthly_range[1])}</dd></div>
      </dl>
      <h4>Cash needed on Day 1</h4>
      <dl class="cost-lines">
        <div><dt>Refundable security deposit</dt><dd>${formatRupees(costs.refundable_deposit)}</dd></div>
        <div><dt>Sunk costs — brokerage</dt><dd>${formatRupees(costs.sunk_upfront_costs.brokerage)}</dd></div>
        <div><dt>Sunk costs — one-time move-in fee</dt><dd>${formatRupees(costs.sunk_upfront_costs.one_time_move_in_fee)}</dd></div>
        <div><dt>Sunk costs — first month's rent</dt><dd>${formatRupees(costs.sunk_upfront_costs.first_month_rent)}</dd></div>
        <div class="cost-total"><dt>Total upfront cash required</dt><dd>${formatRupees(costs.upfront_cash_required)}</dd></div>
        <div><dt>Exit deduction estimate (not a guaranteed deduction)</dt><dd>${formatRupees(costs.exit_deduction_estimate)}</dd></div>
      </dl>`;
  }

  function openVisit(listingId) {
    const listing = store.getListing(listingId);
    if (!listing) throw new Error(`Unknown listing: ${listingId}`);
    visitListing.value = listingId;
    populateVisitSlots(listingId);
    visitDialog.showModal();
  }

  function getRentalsState() {
    const state = store.getState();
    const updated = new Date(`${state.dataset_meta.last_updated}T00:00:00Z`);
    document.getElementById("dataset-updated").textContent =
      Number.isNaN(updated.getTime())
        ? `Updated ${state.dataset_meta.last_updated}`
        : `Updated ${new Intl.DateTimeFormat("en-IN", {
            dateStyle: "medium",
            timeZone: "UTC"
          }).format(updated)}`;
    return {
      ...state,
      visits: visitBook.getVisits()
    };
  }

  function filterAndHighlightListings(options = {}) {
    if (Array.isArray(options.audits)) store.attachAudits(options.audits);
    store.setFilters(options);
    renderCards();
    return lastVisibleListings.map((listing) => listing.id);
  }

  function computeApartmentCostsForListing(input) {
    if (!input || typeof input !== "object" || typeof input.listing_id !== "string") {
      throw new TypeError("input.listing_id is required.");
    }
    const listing = store.getListing(input.listing_id);
    if (!listing) throw new Error(`Unknown listing: ${input.listing_id}`);
    const feeInputs = { ...listing.cost_inputs };
    for (const key of [
      "maintenance_confirmed", "maintenance_min", "maintenance_max",
      "parking_confirmed", "parking_min", "parking_max", "backup_monthly",
      "deposit_months", "brokerage_amount", "one_time_move_in_fee",
      "exit_deduction_estimate"
    ]) {
      if (Object.prototype.hasOwnProperty.call(input, key)) feeInputs[key] = input[key];
    }
    for (const fee of ["maintenance", "parking"]) {
      const confirmedField = `${fee}_confirmed`;
      const minField = `${fee}_min`;
      const maxField = `${fee}_max`;
      const confirmedProvided = Object.prototype.hasOwnProperty.call(input, confirmedField);
      const estimateProvided =
        Object.prototype.hasOwnProperty.call(input, minField) ||
        Object.prototype.hasOwnProperty.call(input, maxField);
      if (confirmedProvided && !estimateProvided) {
        delete feeInputs[minField];
        delete feeInputs[maxField];
      } else if (estimateProvided && !confirmedProvided) {
        delete feeInputs[confirmedField];
      }
    }
    return computeCosts(listing, feeInputs);
  }

  function renderMoveInComparison(payload) {
    if (!payload || typeof payload !== "object" || typeof payload.listing_id !== "string") {
      throw new TypeError("A move-in comparison with listing_id is required.");
    }
    const listing = store.getListing(payload.listing_id);
    if (!listing) throw new Error(`Unknown listing: ${payload.listing_id}`);
    const apartmentUpfront = payload.apartment_upfront;
    const apartmentTotal = typeof apartmentUpfront === "number"
      ? apartmentUpfront
      : apartmentUpfront?.upfront_cash_required;
    if (!Number.isSafeInteger(apartmentTotal) || apartmentTotal < 0) {
      throw new RangeError("apartment_upfront must contain a non-negative upfront_cash_required.");
    }
    const movingQuote = payload.moving_quote;
    if (!movingQuote || typeof movingQuote !== "object" ||
        !Number.isSafeInteger(movingQuote.total) || movingQuote.total < 0) {
      throw new TypeError("moving_quote must provide a non-negative integer total.");
    }
    const comparison = {
      listing_id: listing.id,
      apartment_upfront: typeof apartmentUpfront === "number"
        ? { upfront_cash_required: apartmentUpfront }
        : apartmentUpfront,
      moving_quote: movingQuote
    };
    store.setMoveInComparison(comparison);
    moveInResult.innerHTML = `
      <div class="comparison-grid">
        <div class="comparison-column">
          <h3>${escapeHtml(listing.title)}</h3>
          <p>Refundable security deposit <strong>${formatRupees(comparison.apartment_upfront.refundable_deposit ?? 0)}</strong></p>
          <p>Sunk upfront costs <strong>${formatRupees(comparison.apartment_upfront.sunk_upfront_costs?.total ?? Math.max(0, apartmentTotal - (comparison.apartment_upfront.refundable_deposit ?? 0)))}</strong></p>
          <p class="comparison-total">Apartment upfront <strong>${formatRupees(apartmentTotal)}</strong></p>
        </div>
        ${movingQuoteMarkup(movingQuote)}
      </div>
      <p class="day-one-total">True Day-1 Move-In Cash <strong>${formatRupees(apartmentTotal + movingQuote.total)}</strong></p>`;
    moveInPanel.classList.add("is-highlighted");
    moveInPanel.scrollIntoView({ behavior: "smooth", block: "center" });
    globalStatus.textContent = "Move-in comparison updated.";
    return comparison;
  }

  function validateVisitRequest(details) {
    return visitBook.validateVisitRequest(details);
  }

  function requestApartmentVisit(details) {
    const result = visitBook.createVisitRequest(details);
    renderCards();
    renderVisits();
    return result;
  }

  function validateVisitCancellation(code) {
    return visitBook.validateVisitCancellation(code);
  }

  function cancelApartmentVisit(code) {
    const result = visitBook.cancelVisitRequest(code);
    renderCards();
    renderVisits();
    return result;
  }

  filterForm.addEventListener("submit", (event) => {
    event.preventDefault();
    try {
      filterAndHighlightListings({
        locality: filterForm.elements.locality.value,
        bhk: filterForm.elements.bhk.value,
        furnishing: filterForm.elements.furnishing.value,
        max_listed_rent: readOptionalNumber(filterForm, "max_listed_rent")
      });
    } catch (error) {
      showMessage(globalStatus, error.message, "error");
    }
  });
  document.getElementById("reset-filters").addEventListener("click", () => {
    filterForm.reset();
    filterAndHighlightListings({ reset: true });
    showMessage(globalStatus, "Filters cleared.");
  });
  grid.addEventListener("click", (event) => {
    const auditButton = event.target.closest("[data-open-audit]");
    const visitButton = event.target.closest("[data-open-visit]");
    if (auditButton) openAudit(auditButton.dataset.openAudit);
    if (visitButton) openVisit(visitButton.dataset.openVisit);
  });
  auditContent.addEventListener("click", (event) => {
    const costButton = event.target.closest("[data-compute-costs]");
    const visitButton = event.target.closest("[data-open-visit]");
    if (costButton) {
      renderCostBreakdown(computeApartmentCostsForListing({ listing_id: costButton.dataset.computeCosts }));
    }
    if (visitButton) openVisit(visitButton.dataset.openVisit);
  });
  document.getElementById("open-visits").addEventListener("click", () => {
    renderVisits();
    visitDialog.showModal();
  });
  visitListing.addEventListener("change", () => populateVisitSlots(visitListing.value));
  visitForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = new FormData(visitForm);
    const result = requestApartmentVisit({
      listing_id: data.get("listing_id"),
      visit_slot: data.get("visit_slot"),
      visitor_name: data.get("visitor_name"),
      visitor_contact: data.get("visitor_contact"),
      notes: data.get("notes")
    });
    if (!result.ok) {
      showMessage(visitFeedback, result.reason, "error");
      return;
    }
    visitForm.reset();
    visitListing.value = result.visit.listing_id;
    populateVisitSlots(result.visit.listing_id);
    showMessage(visitFeedback, `Demo visit request ${result.visit.booking_code} saved on this device.`, "success");
    globalStatus.textContent = `Demo visit request ${result.visit.booking_code} created.`;
  });
  cancelForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const code = new FormData(cancelForm).get("booking_code");
    const validation = validateVisitCancellation(code);
    if (!validation.ok) {
      showMessage(visitFeedback, validation.reason, "error");
      return;
    }
    const result = cancelApartmentVisit(code);
    if (!result.ok) {
      showMessage(visitFeedback, result.reason, "error");
      return;
    }
    cancelForm.reset();
    populateVisitSlots(result.visit.listing_id);
    showMessage(visitFeedback, `Request ${result.visit.booking_code} cancelled; its slot is open again.`, "success");
  });
  moveInForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = new FormData(moveInForm);
    const labels = data.getAll("item_label");
    const amounts = data.getAll("item_amount");
    const items = [];
    for (let index = 0; index < labels.length; index += 1) {
      const label = String(labels[index]).trim();
      const amountText = String(amounts[index]).trim();
      if (!label && !amountText) continue;
      const amount = Number(amountText);
      if (!label || !Number.isSafeInteger(amount) || amount < 0) {
        showMessage(globalStatus, `Complete both the description and a whole-rupee amount for moving item ${index + 1}.`, "error");
        return;
      }
      items.push({ label, amount });
    }
    if (!items.length) {
      showMessage(globalStatus, "Enter at least one item from your moving quote.", "error");
      return;
    }
    const total = items.reduce((sum, item) => sum + item.amount, 0);
    if (!Number.isSafeInteger(total)) {
      showMessage(globalStatus, "The moving quote total is too large.", "error");
      return;
    }
    const listingId = data.get("listing_id");
    const apartmentUpfront = computeApartmentCostsForListing({ listing_id: listingId });
    renderMoveInComparison({
      listing_id: listingId,
      apartment_upfront: apartmentUpfront,
      moving_quote: { items, total, source: "Visitor-entered quote" }
    });
    showMessage(globalStatus, "Comparison uses the listing's curated cost inputs and the moving items you entered.", "success");
  });

  for (const dialog of [auditDialog, visitDialog]) {
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
  }

  function mount() {
    const state = store.getState();
    const localitySelect = filterForm.elements.locality;
    localitySelect.innerHTML = `<option value="">All localities</option>${[...new Set(state.listings.map((listing) => listing.locality))]
      .sort()
      .map((locality) => `<option value="${escapeHtml(locality)}">${escapeHtml(locality)}</option>`)
      .join("")}`;
    visitListing.innerHTML = state.listings.map((listing) =>
      `<option value="${escapeHtml(listing.id)}">${escapeHtml(listing.title)}</option>`
    ).join("");
    comparisonListing.innerHTML = state.listings.map((listing) =>
      `<option value="${escapeHtml(listing.id)}">${escapeHtml(listing.title)}</option>`
    ).join("");
    renderCards();
    renderVisits();
  }

  return Object.freeze({
    mount,
    getRentalsState,
    filterAndHighlightListings,
    computeApartmentCosts: computeApartmentCostsForListing,
    renderMoveInComparison,
    validateVisitRequest,
    requestApartmentVisit,
    validateVisitCancellation,
    cancelApartmentVisit
  });
}
