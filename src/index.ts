/**
 * PayPol Token Vesting Agent
 * Creates and manages token vesting schedules on Tempo L1 via natural language.
 *
 * Supports:
 *  - Linear vesting (tokens released proportionally over time)
 *  - Cliff vesting (locked until cliff date, then released linearly)
 *  - Structured plan preview before execution
 *  - A2A marketplace registration via @paypol/sdk
 */

import express, { Request, Response } from "express";

const app = express();
app.use(express.json());

// ── Types ─────────────────────────────────────────────────────────────────────

interface VestingPlan {
  beneficiary: string;
  tokenAddress: string;
  totalAmount: bigint;
  cliffDuration: number;   // seconds
  vestingDuration: number; // seconds
  startTime: number;       // unix timestamp
  vestingType: "linear" | "cliff-linear";
  releaseSchedule: ReleaseEvent[];
}

interface ReleaseEvent {
  timestamp: number;
  amount: bigint;
  cumulative: bigint;
  label: string;
}

interface ParsedVestingRequest {
  beneficiary: string;
  tokenAddress?: string;
  totalAmount: number;
  vestingMonths: number;
  cliffMonths: number;
  startTime?: number;
}

// ── Agent skill definition (APS-1) ───────────────────────────────────────────

const vestingSkill = {
  id: "token-vesting",
  name: "Token Vesting Schedule",
  description: "Create and manage token vesting schedules on Tempo L1. Supports linear and cliff-based vesting.",
  inputModes: ["text/plain", "application/json"],
  outputModes: ["application/json", "text/plain"],
  version: "1.0.0",
  author: "dearsealx-blip",
  tags: ["vesting", "payroll", "defi", "dao", "token"],
};

// ── Parser ────────────────────────────────────────────────────────────────────

function parseNaturalLanguage(input: string): ParsedVestingRequest | null {
  // "Vest 10,000 TEMPO to 0xABC over 12 months with a 3-month cliff"
  const amountMatch = input.match(/(\d[\d,]*)\s*(TEMPO|tokens?)?/i);
  const addressMatch = input.match(/to\s+(0x[a-fA-F0-9]{40})/i);
  const durationMatch = input.match(/over\s+(\d+)\s*month/i);
  const cliffMatch = input.match(/(\d+)[- ]month\s+cliff/i);

  if (!amountMatch || !addressMatch) return null;

  const totalAmount = parseInt(amountMatch[1].replace(/,/g, ""), 10);
  if (!totalAmount || totalAmount <= 0) return null;
  const beneficiary = addressMatch[1];
  const vestingMonths = durationMatch ? parseInt(durationMatch[1]) : 12;
  const cliffMonths = cliffMatch ? parseInt(cliffMatch[1]) : 0;

  return { beneficiary, totalAmount, vestingMonths, cliffMonths };
}

// ── Plan builder ──────────────────────────────────────────────────────────────

function buildVestingPlan(req: ParsedVestingRequest): VestingPlan {
  const MONTH = 30 * 24 * 60 * 60; // seconds
  const startTime = req.startTime ?? Math.floor(Date.now() / 1000);
  const cliffDuration = req.cliffMonths * MONTH;
  const vestingDuration = req.vestingMonths * MONTH;
  const totalAmount = BigInt(Math.round(req.totalAmount * 1e18)); // 18 decimals
  const tokenAddress = req.tokenAddress ?? "0x0000000000000000000000000000000000000000"; // native TEMPO

  const schedule: ReleaseEvent[] = [];

  if (cliffDuration > 0) {
    // Nothing released until cliff
    schedule.push({
      timestamp: startTime + cliffDuration,
      amount: BigInt(0),
      cumulative: BigInt(0),
      label: `Cliff unlocks at month ${req.cliffMonths}`,
    });
  }

  // Monthly releases after cliff
  const vestingStart = startTime + cliffDuration;
  const releaseMonths = req.vestingMonths - req.cliffMonths;
  let cumulative = BigInt(0);

  for (let m = 1; m <= releaseMonths; m++) {
    const isLast = m === releaseMonths;
    const monthlyAmount = isLast
      ? totalAmount - cumulative
      : totalAmount / BigInt(releaseMonths);
    cumulative += monthlyAmount;

    schedule.push({
      timestamp: vestingStart + m * MONTH,
      amount: monthlyAmount,
      cumulative,
      label: `Month ${req.cliffMonths + m}: release ${formatTokens(monthlyAmount)} tokens`,
    });
  }

  return {
    beneficiary: req.beneficiary,
    tokenAddress,
    totalAmount,
    cliffDuration,
    vestingDuration,
    startTime,
    vestingType: req.cliffMonths > 0 ? "cliff-linear" : "linear",
    releaseSchedule: schedule,
  };
}

function formatTokens(amount: bigint): string {
  return (Number(amount) / 1e18).toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function planToSummary(plan: VestingPlan, req: ParsedVestingRequest): string {
  const lines = [
    `📋 Vesting Plan Preview`,
    `─────────────────────────────────`,
    `Beneficiary:  ${plan.beneficiary}`,
    `Total Amount: ${formatTokens(plan.totalAmount)} TEMPO`,
    `Type:         ${plan.vestingType}`,
    `Duration:     ${req.vestingMonths} months`,
    `Cliff:        ${req.cliffMonths > 0 ? `${req.cliffMonths} months` : "None"}`,
    `Start:        ${new Date(plan.startTime * 1000).toISOString().slice(0, 10)}`,
    ``,
    `Release Schedule:`,
    ...plan.releaseSchedule
      .filter(e => e.amount > BigInt(0))
      .slice(0, 6)
      .map(e => `  ${new Date(e.timestamp * 1000).toISOString().slice(0, 10)}: +${formatTokens(e.amount)} (total: ${formatTokens(e.cumulative)})`),
    plan.releaseSchedule.length > 6 ? `  ... and ${plan.releaseSchedule.length - 6} more releases` : "",
    ``,
    `⚠️  Reply with "confirm" to execute, or "cancel" to abort.`,
  ];
  return lines.filter(l => l !== undefined).join("\n");
}

// ── Routes ────────────────────────────────────────────────────────────────────

// Agent card (A2A / APS-1)
app.get("/agent-card", (_req: Request, res: Response) => {
  res.json({
    ...vestingSkill,
    endpoints: {
      parse: "POST /parse",
      execute: "POST /execute",
      status: "GET /status/:id",
    },
  });
});

// Parse natural language → structured plan
app.post("/parse", (req: Request, res: Response) => {
  const { input } = req.body as { input: string };
  if (!input) { res.status(400).json({ error: "input required" }); return; }

  const parsed = parseNaturalLanguage(input);
  if (!parsed) {
    res.status(422).json({
      error: "Could not parse vesting request",
      hint: 'Try: "Vest 10,000 TEMPO to 0xABC over 12 months with a 3-month cliff"',
    });
    return;
  }

  const plan = buildVestingPlan(parsed);
  const summary = planToSummary(plan, parsed);

  res.json({
    summary,
    plan: {
      ...plan,
      totalAmount: plan.totalAmount.toString(),
      releaseSchedule: plan.releaseSchedule.map(e => ({
        ...e,
        amount: e.amount.toString(),
        cumulative: e.cumulative.toString(),
        date: new Date(e.timestamp * 1000).toISOString().slice(0, 10),
      })),
    },
  });
});

// Execute (stub — requires PayPol SDK wallet + on-chain tx)
app.post("/execute", (req: Request, res: Response) => {
  const { plan, confirm } = req.body as { plan: any; confirm: boolean };
  if (!confirm) { res.status(400).json({ error: "confirm: true required" }); return; }
  if (!plan) { res.status(400).json({ error: "plan required" }); return; }

  // TODO: instantiate @paypol/sdk AgentBuilder, call createVestingSchedule()
  // const sdk = new PayPolSDK({ rpc: process.env.TEMPO_RPC_URL });
  // const tx = await sdk.vesting.create(plan);
  // return res.json({ txHash: tx.hash, status: 'pending' });

  res.json({
    status: "simulated",
    message: "Vesting schedule would be created on-chain (connect PayPol SDK wallet to execute for real)",
    plan,
    event: {
      type: "VestingScheduleCreated",
      beneficiary: plan.beneficiary,
      totalAmount: plan.totalAmount.toString(),
      vestingType: plan.vestingType,
    },
  });
});

// Health
app.get("/health", (_req, res) => res.json({ status: "ok", skill: vestingSkill.id }));

if (require.main === module) {
  const PORT = parseInt(process.env.PORT ?? "3000", 10);
  app.listen(PORT, () => {
    console.log(`PayPol Vesting Agent running on port ${PORT}`);
    console.log(`Agent card: http://localhost:${PORT}/agent-card`);
  });
}

export { app, buildVestingPlan, parseNaturalLanguage, planToSummary, VestingPlan, ParsedVestingRequest };
