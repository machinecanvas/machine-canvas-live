import { prepPence, type Quote } from "./pricing";
import { EXTRAS, type ExtraId } from "@/config";

export function normalisePostcode(value: string) {
  const compact = value.trim().toUpperCase().replace(/ +/g, "");
  if (!/^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(compact)) return "";
  return compact.slice(0, -3) + " " + compact.slice(-3);
}

export type Setup = {
  standard: number;
  first: number | null;
  lacquerRate: number;
  perM2: boolean;
  town?: string; // shown next to the postcode
};

/** Chosen extras with their price for this print area. */
export function extrasFor(ids: readonly ExtraId[] = [], areaM2 = 0) {
  return EXTRAS.filter((x) => ids.includes(x.id)).map((x) => ({
    ...x,
    amount: x.perM2 ? Math.round(x.pence * areaM2) : x.pence,
  }));
}

export function installationPrice(price: Quote, setup: Setup, lacquer: boolean, extras: readonly ExtraId[] = []) {
  const coat = Math.round(setup.lacquerRate * (setup.perM2 ? price.areaM2 : 1));
  const extrasPence = extrasFor(extras, price.areaM2).reduce((sum, x) => sum + x.amount, 0);
  function total(areaPence: number, setupPence: number) {
    const lacquerPence = lacquer ? coat : 0;
    return { areaPence, setupPence, lacquerPence, extrasPence, pricePence: areaPence + setupPence + lacquerPence + extrasPence };
  }
  return {
    coat,
    extrasPence,
    standard: total(price.standard.areaPence, setup.standard + prepPence(price.areaM2)),
    first: price.newCustomer && setup.first !== null ? total(price.newCustomer.areaPence, setup.first + prepPence(price.areaM2)) : null,
  };
}

// The route includes both legs. Round only the combined cost to whole pounds.
export function roundJourney(metres: number, pencePerMile: number) {
  if (!Number.isFinite(metres) || metres < 0 || !Number.isFinite(pencePerMile) || pencePerMile <= 0)
    throw new Error("Invalid journey settings");
  return Math.round(metres * pencePerMile / 160934.4) * 100;
}
