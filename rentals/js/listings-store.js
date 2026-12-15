const DEFAULT_FILTERS = Object.freeze({
  locality: "",
  bhk: "",
  furnishing: "",
  max_listed_rent: null
});

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

function validateMaxRent(value) {
  if (value === null || value === undefined || value === "") return null;
  const amount = Number(value);
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new RangeError("max_listed_rent must be a non-negative whole number.");
  }
  return amount;
}

export function createListingsStore(dataset) {
  if (!dataset || !Array.isArray(dataset.listings) || !dataset.dataset_meta) {
    throw new TypeError("A dataset with dataset_meta and listings is required.");
  }
  const catalog = deepFreeze(clone(dataset.listings));
  const listingIds = new Set();
  for (const listing of catalog) {
    if (!listing.id || listingIds.has(listing.id)) {
      throw new TypeError("Every listing must have a unique id.");
    }
    listingIds.add(listing.id);
  }

  let filters = { ...DEFAULT_FILTERS };
  let auditsById = {};
  let moveInComparison = null;

  function getListing(id) {
    const listing = catalog.find((item) => item.id === id);
    return listing ? clone(listing) : null;
  }

  function setFilters(options = {}) {
    if (!options || typeof options !== "object" || Array.isArray(options)) {
      throw new TypeError("Filter options must be an object.");
    }
    filters = options.reset
      ? { ...DEFAULT_FILTERS }
      : {
          locality: options.locality ?? filters.locality,
          bhk: options.bhk ?? filters.bhk,
          furnishing: options.furnishing ?? filters.furnishing,
          max_listed_rent:
            options.max_listed_rent === undefined
              ? filters.max_listed_rent
              : validateMaxRent(options.max_listed_rent)
        };
    return getMatchedListings().map((listing) => listing.id);
  }

  function attachAudits(audits = []) {
    if (!Array.isArray(audits)) throw new TypeError("audits must be an array.");
    const next = { ...auditsById };
    for (const audit of audits) {
      if (!audit || typeof audit !== "object" || !listingIds.has(audit.listing_id)) {
        throw new TypeError("Each audit must reference an existing listing_id.");
      }
      for (const field of ["true_monthly_cost", "upfront_cash"]) {
        if (audit[field] !== undefined &&
            (!Number.isSafeInteger(audit[field]) || audit[field] < 0)) {
          throw new RangeError(`${field} must be a non-negative whole number of rupees.`);
        }
      }
      for (const field of ["risk_flags", "findings", "landlord_questions"]) {
        if (audit[field] !== undefined && !Array.isArray(audit[field])) {
          throw new TypeError(`${field} must be an array when provided.`);
        }
      }
      if (audit.risk_flags?.some((flag) => typeof flag !== "string") ||
          audit.landlord_questions?.some((question) => typeof question !== "string") ||
          audit.findings?.some((finding) => !finding || typeof finding !== "object" || Array.isArray(finding))) {
        throw new TypeError("Audit flags and questions must be text; findings must be objects.");
      }
      next[audit.listing_id] = clone(audit);
    }
    auditsById = next;
  }

  function setMoveInComparison(payload) {
    if (payload === null) {
      moveInComparison = null;
      return null;
    }
    if (!payload || typeof payload !== "object" || !listingIds.has(payload.listing_id)) {
      throw new TypeError("A move-in comparison must reference an existing listing_id.");
    }
    moveInComparison = clone(payload);
    return clone(moveInComparison);
  }

  function getMatchedListings() {
    return catalog
      .filter((listing) =>
        (!filters.locality || listing.locality === filters.locality) &&
        (!filters.bhk || listing.bhk === filters.bhk) &&
        (!filters.furnishing || listing.furnishing === filters.furnishing) &&
        (filters.max_listed_rent === null || listing.listed_rent <= filters.max_listed_rent)
      )
      .map((listing) => ({
        ...clone(listing),
        audit: auditsById[listing.id] ? clone(auditsById[listing.id]) : null
      }));
  }

  function getState() {
    return {
      dataset_meta: clone(dataset.dataset_meta),
      listings: catalog.map((listing) => ({
        ...clone(listing),
        audit: auditsById[listing.id] ? clone(auditsById[listing.id]) : null
      })),
      filters: clone(filters),
      auditsById: clone(auditsById),
      moveInComparison: moveInComparison ? clone(moveInComparison) : null
    };
  }

  return Object.freeze({
    getListing,
    getMatchedListings,
    getState,
    setFilters,
    attachAudits,
    setMoveInComparison
  });
}
