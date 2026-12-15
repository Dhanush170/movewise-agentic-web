import { computeApartmentCosts } from "./cost-calculator.js";
import { createListingsStore } from "./listings-store.js";
import { createRentalsPage } from "./rentals-page.js";
import { createVisitBook } from "./visit-book.js";

async function start() {
  const status = document.getElementById("page-status");
  try {
    const response = await fetch("./data/listings.json");
    if (!response.ok) throw new Error(`Could not load listings (${response.status}).`);
    const dataset = await response.json();
    const store = createListingsStore(dataset);
    const visitBook = createVisitBook(dataset.listings);
    const page = createRentalsPage({
      document,
      store,
      visitBook,
      computeCosts: computeApartmentCosts
    });
    page.mount();
    window.App = Object.freeze({ page });
    status.textContent = `${dataset.listings.length} curated demo listings loaded.`;
  } catch (error) {
    status.textContent = `MoveWise Rentals could not start: ${error.message}`;
    status.className = "form-message error";
    console.error("MoveWise Rentals initialization failed.", error);
  }
}

start();
