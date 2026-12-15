import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { computeApartmentCosts } from "../js/cost-calculator.js";
import { createListingsStore } from "../js/listings-store.js";
import { createVisitBook } from "../js/visit-book.js";

const dataset = JSON.parse(
  await readFile(new URL("../data/listings.json", import.meta.url), "utf8")
);

function createMemoryStorage() {
  const values = new Map();
  return {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, value);
    }
  };
}

test("the curated dataset has twelve complete listings across the four buckets", () => {
  assert.equal(dataset.dataset_meta.source_type, "Curated Bangalore Demo Dataset");
  assert.equal(dataset.dataset_meta.currency, "INR");
  assert.equal(dataset.listings.length, 12);
  assert.deepEqual(
    [...new Set(dataset.listings.map((listing) => listing.trap_bucket))].sort(),
    [
      "Buried Tenant-Rule Traps",
      "Heavy Deposit/Exit-Deduction Traps",
      "Hidden Monthly Fees",
      "Transparent Clean Winners"
    ].sort()
  );
  const bucketCounts = dataset.listings.reduce((counts, listing) => {
    counts[listing.trap_bucket] = (counts[listing.trap_bucket] || 0) + 1;
    return counts;
  }, {});
  assert.ok(Object.values(bucketCounts).every((count) => count === 3));
  assert.ok(dataset.listings.every((listing) =>
    Number.isInteger(listing.floor) &&
    Number.isInteger(listing.total_floors) &&
    typeof listing.has_lift === "boolean" &&
    listing.visit_slots.length > 0 &&
    listing.landlord_notes.length > 0
  ));
  assert.equal(new Set(dataset.listings.map((listing) => listing.locality)).size, 9);
});

test("apartment costs separate confirmed totals, fee ranges, refundable deposit and sunk costs", () => {
  const listing = dataset.listings[0];
  const costs = computeApartmentCosts(listing, listing.cost_inputs);
  assert.equal(costs.confirmed_monthly_total, 33500);
  assert.deepEqual(costs.estimated_monthly_range, [36500, 36900]);
  assert.equal(costs.refundable_deposit, 64000);
  assert.deepEqual(costs.sunk_upfront_costs, {
    brokerage: 32000,
    one_time_move_in_fee: 2000,
    first_month_rent: 32000,
    total: 66000
  });
  assert.equal(costs.upfront_cash_required, 130000);
  assert.equal(costs.exit_deduction_estimate, 5000);
});

test("missing optional fees default to zero and a confirmed-only listing has a point estimate", () => {
  const costs = computeApartmentCosts(
    { id: "sample", listed_rent: 20000 },
    { maintenance_confirmed: 1000, deposit_months: 2 }
  );
  assert.equal(costs.confirmed_monthly_total, 21000);
  assert.deepEqual(costs.estimated_monthly_range, [21000, 21000]);
  assert.equal(costs.refundable_deposit, 40000);
  assert.equal(costs.upfront_cash_required, 60000);
});

test("cost calculator rejects negative, fractional and incomplete fee ranges", () => {
  const listing = { id: "sample", listed_rent: 20000 };
  assert.throws(
    () => computeApartmentCosts(listing, { brokerage_amount: -1 }),
    /non-negative whole number/
  );
  assert.throws(
    () => computeApartmentCosts(listing, { parking_confirmed: 12.5 }),
    /non-negative whole number/
  );
  assert.throws(
    () => computeApartmentCosts(listing, { maintenance_min: 100 }),
    /must be provided together/
  );
  assert.throws(
    () => computeApartmentCosts(listing, {
      maintenance_min: 200,
      maintenance_max: 100
    }),
    /cannot be less than/
  );
  assert.throws(
    () => computeApartmentCosts(listing, {
      maintenance_confirmed: 100,
      maintenance_min: 50,
      maintenance_max: 150
    }),
    /cannot be combined/
  );
});

test("listings store filters, attaches audits and returns isolated snapshots", () => {
  const store = createListingsStore(dataset);
  assert.equal(store.getMatchedListings().length, 12);
  assert.deepEqual(store.setFilters({ locality: "HSR Layout", bhk: "3BHK" }), ["MW-R012"]);
  assert.deepEqual(store.setFilters({ max_listed_rent: 50000 }), ["MW-R012"]);
  store.attachAudits([{
    listing_id: "MW-R012",
    true_monthly_cost: 56000,
    upfront_cash: 200000,
    risk_flags: ["Check written charge schedule"],
    findings: [{ certainty: "confirmed", quote: "maintenance ₹4,500" }],
    landlord_questions: ["Can all charges be listed in the lease?"]
  }]);
  const state = store.getState();
  state.listings[11].landlord_notes = "mutated copy";
  state.auditsById["MW-R012"].risk_flags.push("mutated copy");
  assert.notEqual(store.getState().listings[11].landlord_notes, "mutated copy");
  assert.deepEqual(store.getState().auditsById["MW-R012"].risk_flags, [
    "Check written charge schedule"
  ]);
  assert.deepEqual(store.setFilters({ reset: true }), dataset.listings.map((listing) => listing.id));
  assert.throws(() => store.setFilters({ max_listed_rent: -10 }), /non-negative/);
  assert.throws(
    () => store.attachAudits([{ listing_id: "unknown" }]),
    /existing listing_id/
  );
  assert.throws(
    () => store.attachAudits([{ listing_id: "MW-R001", risk_flags: "not-an-array" }]),
    /must be an array/
  );
});

test("move-in comparison is stored and returned as an isolated snapshot", () => {
  const store = createListingsStore(dataset);
  store.setMoveInComparison({
    listing_id: "MW-R001",
    apartment_upfront: { upfront_cash_required: 130000 },
    moving_quote: { total: 12000 }
  });
  const comparison = store.getState().moveInComparison;
  comparison.moving_quote.total = -1;
  assert.equal(store.getState().moveInComparison.moving_quote.total, 12000);
  assert.throws(
    () => store.setMoveInComparison({ listing_id: "missing" }),
    /existing listing_id/
  );
  store.setMoveInComparison(null);
  assert.equal(store.getState().moveInComparison, null);
});

test("visit requests persist, block double booking, and cancellation restores a slot", () => {
  const storage = createMemoryStorage();
  const firstSlot = dataset.listings[0].visit_slots[0];
  let codeIndex = 0;
  const nextCode = () => ["MW-AB23", "MW-CD45"][codeIndex++];
  const book = createVisitBook(dataset.listings, { storage, codeGenerator: nextCode });
  const details = {
    listing_id: "MW-R001",
    visit_slot: firstSlot,
    visitor_name: "  Anika Rao  ",
    visitor_contact: "  anika@example.test "
  };

  assert.equal(book.validateVisitRequest(details).ok, true);
  const created = book.createVisitRequest(details);
  assert.equal(created.ok, true);
  assert.equal(created.visit.booking_code, "MW-AB23");
  assert.equal(created.visit.visitor_name, "Anika Rao");
  assert.equal(
    book.validateVisitRequest(details).reason,
    "That visit slot has already been booked."
  );

  const reloadedBook = createVisitBook(dataset.listings, { storage, codeGenerator: nextCode });
  assert.equal(reloadedBook.getVisits().length, 1);
  assert.equal(reloadedBook.validateVisitCancellation({ booking_code: "MW-AB23" }).ok, true);
  assert.equal(reloadedBook.cancelVisitRequest({ booking_code: "MW-AB23" }).ok, true);
  assert.equal(reloadedBook.getVisits()[0].status, "cancelled");
  assert.equal(reloadedBook.validateVisitRequest(details).ok, true);
  assert.equal(
    reloadedBook.validateVisitCancellation("MW-AB23").reason,
    "No active visit request was found for that code."
  );
});

test("visit validation refuses missing details and corrupt saved state explicitly", () => {
  const storage = createMemoryStorage();
  const book = createVisitBook(dataset.listings, { storage });
  assert.equal(book.validateVisitRequest(null).ok, false);
  assert.equal(book.validateVisitRequest({
    listing_id: "MW-R001",
    visit_slot: "not-a-slot",
    visitor_name: "A",
    visitor_contact: "a@example.test"
  }).ok, false);
  assert.equal(book.validateVisitCancellation("bad-code").ok, false);
  storage.setItem("movewise.rentals.visitRequests.v1", "{");
  assert.throws(() => book.getVisits(), /invalid JSON/);
});
