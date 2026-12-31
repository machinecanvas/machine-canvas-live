import { describe, expect, it } from "vitest";
import { areaM2, dpiVerdict, effectiveDpi, formatGBP, formatM2, newCustomerDiscount, quote, validDimensions } from "./pricing";

describe("quote", () => {
  it("charges £50 per m² plus a £99 setup and £8 per m² image prep, the same for everyone", () => {
    const q = quote(100, 150); // 1.5 m²
    expect(q.areaM2).toBeCloseTo(1.5);
    expect(q.standard.areaPence).toBe(7500);
    expect(q.standard.setupPence).toBe(9900 + 1200);
    expect(q.standard.pricePence).toBe(18600);
    expect(q.newCustomer).toBeNull();
    expect(newCustomerDiscount(q)).toBe(0);
  });

  it("prices to the exact penny", () => {
    // 1.23 m × 4.56 m = 5.6088 m² → 5.6088 × (50 + 8) + 99 = £424.31
    expect(quote(123, 456).standard.pricePence).toBe(42431);
  });

  it("prices large walls with no area limit", () => {
    // 8 m × 4 m = 32 m² → 32 × £50 + 32 × £8 + £99 = £1,955
    expect(validDimensions(800, 400)).toBe(true);
    expect(quote(800, 400).areaM2).toBe(32);
    expect(quote(800, 400).standard.pricePence).toBe(195500);
  });
});

describe("helpers", () => {
  it("computes area in m²", () => {
    expect(areaM2(250, 200)).toBeCloseTo(5);
    expect(formatM2(1.5)).toBe("1.5 m²");
    expect(formatM2(5.60881)).toBe("5.61 m²");
  });

  it("validates dimensions", () => {
    expect(validDimensions(100, 100)).toBe(true);
    expect(validDimensions(5, 100)).toBe(false);
    expect(validDimensions(Number.NaN, 100)).toBe(false);
  });

  it("computes effective DPI from the limiting side", () => {
    // 3000 px across 254 cm = 100 in -> 30 dpi; 6000 px across 127 cm = 50 in -> 120 dpi
    expect(effectiveDpi(3000, 6000, 254, 127)).toBeCloseTo(30);
    expect(dpiVerdict(30)).toBe("block");
    expect(dpiVerdict(75)).toBe("warn");
    expect(dpiVerdict(150)).toBe("ok");
  });

  it("formats GBP", () => {
    expect(formatGBP(42900)).toBe("£429");
    expect(formatGBP(42950)).toBe("£429.50");
  });
});

import { installationPrice } from "./installation";
describe("setup fee", () => {
  it("adds image prep for the printed area on top of the base and fuel", () => {
    const t = installationPrice(quote(100, 150), { standard: 12000 + 1300, first: null, lacquerRate: 1440, perM2: true }, false);
    expect(t.standard.setupPence).toBe(12000 + 1300 + 1200); // base + Preston fuel + 1.5 m² prep
    expect(t.standard.pricePence).toBe(7500 + 14500);
    expect(t.first).toBeNull();
  });
});
