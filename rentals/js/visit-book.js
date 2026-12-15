const STORAGE_KEY = "movewise.rentals.visitRequests.v1";
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function defaultStorage() {
  return {
    getItem(key) {
      if (!globalThis.localStorage) {
        throw new Error("localStorage is unavailable; provide a visit-book storage adapter.");
      }
      return globalThis.localStorage.getItem(key);
    },
    setItem(key, value) {
      if (!globalThis.localStorage) {
        throw new Error("localStorage is unavailable; provide a visit-book storage adapter.");
      }
      globalThis.localStorage.setItem(key, value);
    }
  };
}

function normalizeBookingCode(value) {
  const code = typeof value === "object" && value !== null
    ? value.booking_code
    : value;
  return typeof code === "string" ? code.trim().toUpperCase() : "";
}

function createCode() {
  let suffix = "";
  for (let index = 0; index < 4; index += 1) {
    suffix += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return `MW-${suffix}`;
}

export function createVisitBook(listings, options = {}) {
  if (!Array.isArray(listings)) throw new TypeError("listings must be an array.");
  const listingById = new Map(listings.map((listing) => [listing.id, listing]));
  const storage = options.storage ?? defaultStorage();
  const storageKey = options.storageKey ?? STORAGE_KEY;
  const codeGenerator = options.codeGenerator ?? createCode;
  if (typeof storage.getItem !== "function" || typeof storage.setItem !== "function") {
    throw new TypeError("storage must provide getItem and setItem methods.");
  }

  function readVisits() {
    const raw = storage.getItem(storageKey);
    if (raw === null || raw === undefined || raw === "") return [];
    let visits;
    try {
      visits = JSON.parse(raw);
    } catch (error) {
      throw new Error(`Saved visit requests are invalid JSON: ${error.message}`);
    }
    if (!Array.isArray(visits)) {
      throw new TypeError("Saved visit requests must be an array.");
    }
    return visits;
  }

  function writeVisits(visits) {
    storage.setItem(storageKey, JSON.stringify(visits));
  }

  function validateVisitRequest(details) {
    if (!details || typeof details !== "object") {
      return { ok: false, reason: "Visit request details are required." };
    }
    const listing = listingById.get(details.listing_id);
    if (!listing) return { ok: false, reason: "That listing could not be found." };
    if (!Array.isArray(listing.visit_slots) || !listing.visit_slots.includes(details.visit_slot)) {
      return { ok: false, reason: "That visit slot is not offered for this listing." };
    }
    const visitorName = typeof details.visitor_name === "string" ? details.visitor_name.trim() : "";
    const visitorContact =
      typeof details.visitor_contact === "string" ? details.visitor_contact.trim() : "";
    if (!visitorName) return { ok: false, reason: "Enter the visitor's name." };
    if (!visitorContact) return { ok: false, reason: "Enter a phone number or email address." };
    const visits = readVisits();
    const occupied = visits.some((visit) =>
      visit.status === "confirmed" &&
      visit.listing_id === details.listing_id &&
      visit.visit_slot === details.visit_slot
    );
    if (occupied) return { ok: false, reason: "That visit slot has already been booked." };
    return {
      ok: true,
      details: {
        listing_id: details.listing_id,
        visit_slot: details.visit_slot,
        visitor_name: visitorName,
        visitor_contact: visitorContact,
        notes: typeof details.notes === "string" ? details.notes.trim() : ""
      }
    };
  }

  function validateVisitCancellation(codeOrDetails) {
    const code = normalizeBookingCode(codeOrDetails);
    if (!/^MW-[A-Z0-9]{4}$/.test(code)) {
      return { ok: false, reason: "Enter a valid booking code in the format MW-XXXX." };
    }
    const visit = readVisits().find((item) => item.booking_code === code);
    if (!visit || visit.status !== "confirmed") {
      return { ok: false, reason: "No active visit request was found for that code." };
    }
    return { ok: true, booking_code: code, visit: clone(visit) };
  }

  function createVisitRequest(details) {
    const validation = validateVisitRequest(details);
    if (!validation.ok) return validation;
    const visits = readVisits();
    const confirmedCodes = new Set(visits.map((visit) => visit.booking_code));
    let bookingCode = "";
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const candidate = codeGenerator();
      if (typeof candidate === "string" && /^MW-[A-Z0-9]{4}$/.test(candidate) &&
          !confirmedCodes.has(candidate)) {
        bookingCode = candidate;
        break;
      }
    }
    if (!bookingCode) throw new Error("Could not generate a unique visit booking code.");
    const visit = {
      ...validation.details,
      booking_code: bookingCode,
      status: "confirmed"
    };
    visits.push(visit);
    writeVisits(visits);
    return { ok: true, visit: clone(visit) };
  }

  function cancelVisitRequest(codeOrDetails) {
    const validation = validateVisitCancellation(codeOrDetails);
    if (!validation.ok) return validation;
    const visits = readVisits();
    const index = visits.findIndex((visit) =>
      visit.booking_code === validation.booking_code && visit.status === "confirmed"
    );
    if (index < 0) {
      return { ok: false, reason: "That visit request is no longer active." };
    }
    visits[index] = { ...visits[index], status: "cancelled" };
    writeVisits(visits);
    return { ok: true, visit: clone(visits[index]) };
  }

  return Object.freeze({
    getVisits: () => clone(readVisits()),
    validateVisitRequest,
    validateVisitCancellation,
    createVisitRequest,
    cancelVisitRequest
  });
}
