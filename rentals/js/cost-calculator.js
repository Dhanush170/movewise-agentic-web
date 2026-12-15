const MONTHLY_FEE_FIELDS = [
  ["maintenance_confirmed", "maintenance_min", "maintenance_max"],
  ["parking_confirmed", "parking_min", "parking_max"]
];

function assertMoney(value, field) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${field} must be a non-negative whole number of rupees.`);
  }
}

function optionalMoney(input, field) {
  const value = input[field];
  if (value === undefined || value === null || value === "") return null;
  assertMoney(value, field);
  return value;
}

function optionalMonths(input, field) {
  const value = input[field];
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`${field} must be a non-negative number.`);
  }
  const amount = value * 100;
  if (!Number.isSafeInteger(amount)) {
    throw new RangeError(`${field} produces an invalid deposit amount.`);
  }
  return value;
}

function readMonthlyFee(input, confirmedField, minField, maxField) {
  const confirmed = optionalMoney(input, confirmedField);
  const min = optionalMoney(input, minField);
  const max = optionalMoney(input, maxField);

  if (confirmed !== null && (min !== null || max !== null)) {
    throw new TypeError(`${confirmedField} cannot be combined with its estimated range.`);
  }
  if ((min === null) !== (max === null)) {
    throw new TypeError(`${minField} and ${maxField} must be provided together.`);
  }
  if (min !== null && max < min) {
    throw new RangeError(`${maxField} cannot be less than ${minField}.`);
  }

  return confirmed !== null
    ? { confirmed, min: confirmed, max: confirmed }
    : { confirmed: 0, min: min ?? 0, max: max ?? 0 };
}

export function computeApartmentCosts(listing, feeInputs = {}) {
  if (!listing || typeof listing !== "object") {
    throw new TypeError("A listing is required.");
  }
  if (!Number.isSafeInteger(listing.listed_rent) || listing.listed_rent < 0) {
    throw new RangeError("listing.listed_rent must be a non-negative whole number of rupees.");
  }
  if (!feeInputs || typeof feeInputs !== "object" || Array.isArray(feeInputs)) {
    throw new TypeError("feeInputs must be an object.");
  }

  const maintenance = readMonthlyFee(
    feeInputs,
    ...MONTHLY_FEE_FIELDS[0]
  );
  const parking = readMonthlyFee(
    feeInputs,
    ...MONTHLY_FEE_FIELDS[1]
  );
  const backup = optionalMoney(feeInputs, "backup_monthly") ?? 0;
  const depositMonths = optionalMonths(feeInputs, "deposit_months") ?? 0;
  const brokerage = optionalMoney(feeInputs, "brokerage_amount") ?? 0;
  const moveInFee = optionalMoney(feeInputs, "one_time_move_in_fee") ?? 0;
  const exitDeduction = optionalMoney(feeInputs, "exit_deduction_estimate") ?? 0;
  const refundableDeposit = listing.listed_rent * depositMonths;

  if (!Number.isSafeInteger(refundableDeposit)) {
    throw new RangeError("The refundable deposit exceeds the safe integer range.");
  }

  const confirmedMonthlyTotal =
    listing.listed_rent + maintenance.confirmed + parking.confirmed + backup;
  const estimatedMonthlyRange = [
    confirmedMonthlyTotal + maintenance.min - maintenance.confirmed +
      parking.min - parking.confirmed,
    confirmedMonthlyTotal + maintenance.max - maintenance.confirmed +
      parking.max - parking.confirmed
  ];

  for (const value of [confirmedMonthlyTotal, ...estimatedMonthlyRange]) {
    if (!Number.isSafeInteger(value)) {
      throw new RangeError("The monthly total exceeds the safe integer range.");
    }
  }

  const sunkUpfrontCosts = {
    brokerage,
    one_time_move_in_fee: moveInFee,
    first_month_rent: listing.listed_rent,
    total: brokerage + moveInFee + listing.listed_rent
  };
  const upfrontCashRequired = refundableDeposit + sunkUpfrontCosts.total;
  if (!Number.isSafeInteger(upfrontCashRequired)) {
    throw new RangeError("The upfront cash total exceeds the safe integer range.");
  }

  return {
    listing_id: listing.id,
    currency: "INR",
    confirmed_monthly_total: confirmedMonthlyTotal,
    estimated_monthly_range: estimatedMonthlyRange,
    monthly_breakdown: {
      listed_rent: listing.listed_rent,
      maintenance_confirmed: maintenance.confirmed,
      maintenance_estimated_range:
        maintenance.min !== maintenance.max ? [maintenance.min, maintenance.max] : null,
      parking_confirmed: parking.confirmed,
      parking_estimated_range:
        parking.min !== parking.max ? [parking.min, parking.max] : null,
      backup_monthly: backup
    },
    refundable_deposit: refundableDeposit,
    sunk_upfront_costs: sunkUpfrontCosts,
    upfront_cash_required: upfrontCashRequired,
    exit_deduction_estimate: exitDeduction
  };
}
