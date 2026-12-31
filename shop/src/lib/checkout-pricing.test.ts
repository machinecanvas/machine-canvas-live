import { beforeEach, it, expect, vi } from "vitest";
import { startCheckout, type CheckoutInput } from "./booking";

const mock = vi.hoisted(() => ({
  setup: vi.fn(), hold: vi.fn(), stripe: vi.fn(), returning: false, sameDay: [] as unknown[], updates: [] as unknown[], available: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/config", async (orig) => ({
  ...(await orig<typeof import("@/config")>()),
  // Legacy offer rates so these tests keep covering the new-customer discount path.
  PRICING: { SETUP: 197, PREP_PER_M2: 0, PER_M2: 97, NEW_CUSTOMER: { SETUP: 150, PER_M2: 50 } },
}));

vi.mock("./setup", () => ({ setupFor: mock.setup }));
vi.mock("./availability", () => ({ isSlotAvailable: mock.available }));
vi.mock("./dates", () => ({ addDays: (d: string, n: number) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10), isBookableDate: () => true, formatLongDate: () => "Friday", slotLabel: (_: string, fullDay?: boolean) => fullDay ? "Full day" : "AM" }));
vi.mock("./env", () => ({ shopUrl: (s: string) => "https://example.org/shop" + s }));
vi.mock("./uploads", () => ({ inspectUpload: async () => ({pxW:750,pxH:1000,mime:"image/jpeg"}), uploadDpi: () => ({verdict: "ok"}) }));
vi.mock("./gcal", () => ({}));
vi.mock("./email", () => ({}));
vi.mock("./stripe", () => ({stripe: () => ({checkout: {sessions: {create: mock.stripe}}})}));
vi.mock("./supabase/admin", () => ({
  supabaseAdmin: () => ({
    from: () => {
      const q = {
        single: () => ({data:{id:"test-id"}}), select: () => q, eq: () => q, update: (v: unknown) => { mock.updates.push(v); return q; }, in: () => q, neq: () => ({data: mock.sameDay}), lt: () => q, gte: () => q, lte: () => q, limit: () => ({data: []}),
        maybeSingle: () => ({ data: {id:"a",title:"Coast",category:"wall",size_options:[{label:"Large",width_cm:150,height_cm:200}]}}),
      };
      return q;
    },
    rpc: (name: string, args: unknown) => name === "is_returning_customer" ? {data:mock.returning} : mock.hold(args),
  }),
}));

const order: CheckoutInput = {
  item: { kind: "product", productId: "a", size: { label: "Large" } },
  customer: {name:"Test",email:"customer@example.org",phone:"07000000000",address:"1 Example Street\nManchester\nm11ae"},
  date:"2030-01-01", slot:"morning", lacquer:true, expectedStandard:56820, expectedFirst:38020,
};

beforeEach(() => {
  vi.clearAllMocks();
  mock.returning = false;
  mock.sameDay = [];
  mock.updates = [];
  mock.available.mockResolvedValue(true);
  mock.setup.mockResolvedValue({standard:23400,first:18700,lacquerRate:1440,perM2:true});
  mock.hold.mockResolvedValue({data:"test-id"});
  mock.stripe.mockResolvedValue({id:"cs_test",url:"https://example.org/test"});
});

it("holds and charges the same discounted amount including lacquer", async () => {
  await startCheckout(order);
  expect(mock.setup).toHaveBeenCalledWith("M1 1AE");
  expect(mock.hold).toHaveBeenCalledWith(expect.objectContaining({p_amount_pence:38020,p_discount_pence:18800,p_size_label:"Large · Protective lacquer"}));
  const session = mock.stripe.mock.calls[0][0];
  expect(session.line_items[0].price_data.unit_amount).toBe(38020);
  expect(session.metadata.lacquer).toBe("yes");
  expect(JSON.stringify(session)).not.toMatch(/mileage|fuel|VAT|FY8 2JE/i);
});

it("charges the standard price on an uncoated returning custom upload", async () => {
  mock.returning = true;
  await startCheckout({...order, item:{kind:"custom",category:"floor",uploadPath:"test",widthCm:150,heightCm:200,acceptLowRes:false},
    lacquer:false,expectedFirst:33700,expectedStandard:52500});
  expect(mock.hold).toHaveBeenCalledWith(expect.objectContaining({p_amount_pence:52500,p_size_label:null}));
  expect(mock.stripe.mock.calls[0][0].line_items[0].price_data.unit_amount).toBe(52500);
});

it("rejects changed prices, invalid addresses and routing outages before a hold or Stripe session", async () => {
  await expect(startCheckout({...order, expectedFirst:1})).rejects.toThrow("quote has changed");
  await expect(startCheckout({...order, customer:{...order.customer,address:"Missing postcode"}})).rejects.toThrow("full installation");
  mock.setup.mockRejectedValueOnce(new Error("offline"));
  await expect(startCheckout(order)).rejects.toThrow("verify");
  expect(mock.stripe).not.toHaveBeenCalled();
  expect(mock.hold).not.toHaveBeenCalled();
});

it("rejects a print positioned beyond the room edge before reserving",async()=>{
  await expect(startCheckout({...order,item:{kind:"custom",category:"wall",widthCm:150,heightCm:200,acceptLowRes:true,uploadPath:"a.jpg",
    placement:{surfaceWidth:200,surfaceHeight:220,left:75,top:5,proof:"b.jpg"}}})).rejects.toThrow("fit the surface");
  expect(mock.hold).not.toHaveBeenCalled();
});

it("prices the artwork area independently of the approved wall size",async()=>{
  await startCheckout({...order,item:{kind:"custom",category:"wall",widthCm:150,heightCm:200,acceptLowRes:true,uploadPath:"a.jpg",
    placement:{surfaceWidth:450,surfaceHeight:300,left:75,top:5,proof:"b.jpg"}}});
  expect(mock.hold).toHaveBeenCalledWith(expect.objectContaining({p_amount_pence:38020,p_custom_upload_path:"a.jpg"}));
});

it("adds extras after the discount: weatherproofing per m², design service free", async () => {
  await startCheckout({...order, extras:["weatherproof","design"], expectedStandard:56820+3713*3, expectedFirst:38020+3713*3});
  expect(mock.hold).toHaveBeenCalledWith(expect.objectContaining({
    p_amount_pence:38020+11139, p_discount_pence:18800,
    p_size_label:"Large · Protective lacquer · Exterior weatherproofing · Full design service"}));
  const session = mock.stripe.mock.calls[0][0];
  expect(session.metadata.extras).toBe("weatherproof,design");
  expect(session.line_items[0].price_data.product_data.description).toContain("Exterior weatherproofing included (£111.39)");
});

it("takes an 8 m × 4 m wall through to payment", async () => {
  mock.returning = true;
  const pence = 32 * 9700 + 23400;
  await startCheckout({...order, item:{kind:"custom",category:"wall",uploadPath:"test",widthCm:800,heightCm:400,acceptLowRes:true},
    lacquer:false, expectedStandard:pence, expectedFirst:32 * 5000 + 18700});
  expect(mock.stripe.mock.calls[0][0].line_items[0].price_data.unit_amount).toBe(pence);
});

const bigWall: CheckoutInput = {...order, item:{kind:"custom",category:"wall",uploadPath:"test",widthCm:800,heightCm:400,acceptLowRes:true},
  slot:"evening", lacquer:false, expectedStandard:32 * 9700 + 23400, expectedFirst:32 * 5000 + 18700};

it("books a big print for the full day", async () => {
  await startCheckout(bigWall);
  expect(mock.available).toHaveBeenCalledWith("2030-01-01", "morning", false, true);
  expect(mock.hold).toHaveBeenCalledWith(expect.objectContaining({p_slot:"morning"}));
  expect(mock.stripe.mock.calls[0][0].line_items[0].price_data.product_data.description).toContain("Full day");
});

it("releases the hold, without payment, if a full day overlaps another booking", async () => {
  mock.sameDay = [{date:"2030-01-01",slot:"evening",width_cm:100,height_cm:100}];
  await expect(startCheckout(bigWall)).rejects.toThrow("just been taken");
  mock.sameDay = [{date:"2030-01-01",slot:"morning",width_cm:800,height_cm:400}];
  await expect(startCheckout(order)).rejects.toThrow("just been taken");
  expect(mock.updates).toEqual([{status:"expired"},{status:"expired"}]);
  expect(mock.stripe).not.toHaveBeenCalled();
});

it("books a big print for one night, unless the next morning is taken", async () => {
  await startCheckout({...bigWall, slot:"night"});
  expect(mock.available).toHaveBeenCalledWith("2030-01-01", "night", false, false);
  expect(mock.hold).toHaveBeenCalledWith(expect.objectContaining({p_slot:"night"}));
  mock.sameDay = [{date:"2030-01-02",slot:"morning",width_cm:100,height_cm:100}];
  await expect(startCheckout({...bigWall, slot:"night"})).rejects.toThrow("just been taken");
});

it("lets two small jobs share a day", async () => {
  mock.sameDay = [{date:"2030-01-01",slot:"evening",width_cm:100,height_cm:100}];
  await startCheckout(order);
  expect(mock.available).toHaveBeenCalledWith("2030-01-01", "morning", false, false);
  expect(mock.stripe).toHaveBeenCalled();
});

it("rejects a quote that leaves out a chosen extra", async () => {
  await expect(startCheckout({...order, extras:["express"]})).rejects.toThrow(/quote has changed/);
});

it("only lets Express book inside the standard notice period", async () => {
  const soon = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  // The dates mock always says bookable, so check the real rule directly.
  const { isBookableDate } = await vi.importActual<typeof import("./dates")>("./dates");
  expect(isBookableDate(soon)).toBe(false);
  expect(isBookableDate(soon, new Date(), true)).toBe(true);
});
