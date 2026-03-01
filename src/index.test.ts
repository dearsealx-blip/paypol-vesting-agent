import { buildVestingPlan, parseNaturalLanguage, planToSummary, app } from "./index";
import request from "supertest";

describe("parseNaturalLanguage", () => {
  test("parses full vesting request", () => {
    const result = parseNaturalLanguage("Vest 10,000 TEMPO to 0xABCDEF1234567890ABCDef1234567890abcdef12 over 12 months with a 3-month cliff");
    expect(result).not.toBeNull();
    expect(result!.totalAmount).toBe(10000);
    expect(result!.beneficiary).toBe("0xABCDEF1234567890ABCDef1234567890abcdef12");
    expect(result!.vestingMonths).toBe(12);
    expect(result!.cliffMonths).toBe(3);
  });

  test("parses without cliff", () => {
    const result = parseNaturalLanguage("Vest 50000 tokens to 0x1234567890123456789012345678901234567890 over 24 months");
    expect(result).not.toBeNull();
    expect(result!.cliffMonths).toBe(0);
    expect(result!.vestingMonths).toBe(24);
  });

  test("returns null on missing address", () => {
    const result = parseNaturalLanguage("Vest 10000 tokens over 12 months");
    expect(result).toBeNull();
  });

  test("returns null on missing amount", () => {
    const result = parseNaturalLanguage("Vest to 0x1234567890123456789012345678901234567890 over 12 months");
    expect(result).toBeNull();
  });

  test("handles comma-formatted amounts", () => {
    const result = parseNaturalLanguage("Vest 1,000,000 TEMPO to 0x1234567890123456789012345678901234567890 over 6 months");
    expect(result!.totalAmount).toBe(1000000);
  });
});

describe("buildVestingPlan", () => {
  const baseReq = {
    beneficiary: "0x1234567890123456789012345678901234567890",
    totalAmount: 12000,
    vestingMonths: 12,
    cliffMonths: 3,
    startTime: 1000000,
  };

  test("produces correct vestingType for cliff-linear", () => {
    const plan = buildVestingPlan(baseReq);
    expect(plan.vestingType).toBe("cliff-linear");
  });

  test("produces linear type with no cliff", () => {
    const plan = buildVestingPlan({ ...baseReq, cliffMonths: 0 });
    expect(plan.vestingType).toBe("linear");
  });

  test("totalAmount is correct in wei", () => {
    const plan = buildVestingPlan(baseReq);
    expect(plan.totalAmount).toBe(BigInt("12000000000000000000000"));
  });

  test("cumulative at end equals totalAmount", () => {
    const plan = buildVestingPlan(baseReq);
    const last = plan.releaseSchedule[plan.releaseSchedule.length - 1];
    expect(last.cumulative).toBe(plan.totalAmount);
  });

  test("cliff event has zero amount", () => {
    const plan = buildVestingPlan(baseReq);
    const cliffEvent = plan.releaseSchedule[0];
    expect(cliffEvent.amount).toBe(BigInt(0));
  });

  test("release schedule has correct number of events", () => {
    const plan = buildVestingPlan(baseReq);
    // 1 cliff event + (12-3) = 9 monthly releases = 10 total
    expect(plan.releaseSchedule.length).toBe(10);
  });

  test("no cliff — 12 monthly releases", () => {
    const plan = buildVestingPlan({ ...baseReq, cliffMonths: 0 });
    expect(plan.releaseSchedule.length).toBe(12);
  });

  test("cliffDuration is correct", () => {
    const MONTH = 30 * 24 * 60 * 60;
    const plan = buildVestingPlan(baseReq);
    expect(plan.cliffDuration).toBe(3 * MONTH);
  });
});

describe("planToSummary", () => {
  const req = {
    beneficiary: "0x1234567890123456789012345678901234567890",
    totalAmount: 12000,
    vestingMonths: 12,
    cliffMonths: 3,
    startTime: 1700000000,
  };

  test("includes beneficiary address", () => {
    const plan = buildVestingPlan(req);
    const summary = planToSummary(plan, req);
    expect(summary).toContain(req.beneficiary);
  });

  test("includes vesting type", () => {
    const plan = buildVestingPlan(req);
    const summary = planToSummary(plan, req);
    expect(summary).toContain("cliff-linear");
  });

  test("includes confirm prompt", () => {
    const plan = buildVestingPlan(req);
    const summary = planToSummary(plan, req);
    expect(summary).toContain("confirm");
  });

  test("shows release schedule", () => {
    const plan = buildVestingPlan(req);
    const summary = planToSummary(plan, req);
    expect(summary).toContain("Release Schedule");
  });
});

describe("HTTP API", () => {
  test("GET /health returns ok", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
  });

  test("GET /agent-card returns skill definition", async () => {
    const res = await request(app).get("/agent-card");
    expect(res.status).toBe(200);
    expect(res.body.id).toBe("token-vesting");
  });

  test("POST /parse returns plan for valid input", async () => {
    const res = await request(app)
      .post("/parse")
      .send({ input: "Vest 10,000 TEMPO to 0xABCDEF1234567890ABCDef1234567890abcdef12 over 12 months with a 3-month cliff" });
    expect(res.status).toBe(200);
    expect(res.body.plan).toBeDefined();
    expect(res.body.summary).toContain("cliff-linear");
  });

  test("POST /parse returns 400 with no input", async () => {
    const res = await request(app).post("/parse").send({});
    expect(res.status).toBe(400);
  });

  test("POST /parse returns 422 for unparseable input", async () => {
    const res = await request(app).post("/parse").send({ input: "do something with tokens" });
    expect(res.status).toBe(422);
  });

  test("POST /execute returns 400 without confirm", async () => {
    const res = await request(app).post("/execute").send({ plan: {}, confirm: false });
    expect(res.status).toBe(400);
  });

  test("POST /execute simulates vesting creation", async () => {
    const plan = {
      beneficiary: "0x1234567890123456789012345678901234567890",
      totalAmount: "1000000000000000000000",
      vestingType: "linear",
      cliffDuration: 0,
      vestingDuration: 15552000,
      startTime: 1000000,
      tokenAddress: "0x0000000000000000000000000000000000000000",
      releaseSchedule: [],
    };
    const res = await request(app).post("/execute").send({ plan, confirm: true });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("simulated");
    expect(res.body.event.type).toBe("VestingScheduleCreated");
  });
});
