"use client";
// CSD/USDC: trade Compute Substrate for USDC with a market maker, settled by
// CsdUsdcSettlement on Ethereum. Both directions finish in about one Ethereum
// block. Buying, the user's USDC is locked by permit (no ETH needed) and only
// reaches the market maker once it proves the CSD payment on Ethereum. Selling,
// the market maker locks USDC for the user first, the page checks the lock on
// Ethereum, and only then does the in-site CSD wallet pay.
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAccount, usePublicClient, useSignTypedData, useWriteContract } from "wagmi";
import { ConnectWallet } from "@/connect";
import { decodeEventLog, formatUnits, hashTypedData, keccak256, parseAbiItem, parseUnits, recoverTypedDataAddress, toHex, type Address, type Hex } from "viem";
import { CHAIN_ID } from "@/config";
import { MarketTabs } from "@/market-tabs";
import {
  CSD_ENABLED, CSD_SALE_EXECUTOR_FEE, CSD_MM_URL, CSD_SETTLEMENT, CSD_USDC, CSD_GENESIS, CSD_BUY_CONFIRMATIONS, CSD_EXPLORER, CSD_NODE_URL, CSD_TARGET_REF, CSD_MARKET_MAKERS, csdSettleAbi, csdRefundAbi,
  CSD_AUTH_TYPES, PERMIT_TYPES, csdDomain, csdSettlementAbi, usdcPermitAbi, mmGet, type CsdMarket,
} from "@/csd/config";
import { addr20ToBytes32, csdAddressProof, csdTxid, incomingPaymentLooksReal, txToNodeJson, txFromNodeJson, bitsToTarget, csdNode, csdSaleRequestDigest, csdSignDigest, csdSignerAddress, csdReservesDigest, paymentFee, type Hex as CHex, type CsdUtxo } from "@/csd/csd-wallet";
import { quoteBuy, quoteSell, midPrice, ladder, afterBuy, afterSell, type Pool } from "@/csd/pool";
import { aonApi, buyAuthorizationObject, saleRequestObject, salePaymentObject, objectSigner } from "@/csd/aon-client";
import { aonFetch } from "@/endpoints";
import { useCsdWallet } from "@/csd/useCsdWallet";

type Side = "buy" | "sell";
type MyTrade = { authHash: Hex; side: Side; csdAmount: string; usdcAmount: string; at: number; lockTx?: Hex; csdTxid?: Hex; releaseTx?: Hex;
  status: "pending" | "done" | "failed"; csdAddress?: Hex; authorization?: any; signature?: Hex; csdTx?: any; lockedUntil?: number; receipt?: string;
  aonAuth?: string /* the trade's authorization object on AON */; maker?: string;
  unconfirmed?: boolean /* buy: the maker's CSD payment is checked and on its way, not in a block yet */ };
type Banner = { kind: "info" | "ok" | "danger"; text: string; links?: { href: string; label: string }[] } | null;

const etherscanTx = (tx: string) => (CHAIN_ID === 1 ? `https://etherscan.io/tx/${tx}` : "#");
const EXPLORER = "https://explorer.aon.network";
const aonLink = (hash: string) => `${EXPLORER}?hash=${hash}`;
const csdTxLink = (txid: string) => (CSD_EXPLORER ? `${CSD_EXPLORER.replace(/\/$/, "")}/tx/${txid}` : "");
const group = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
function fmtUnits(x: bigint, decimals: number, dp: number) {
  const neg = x < 0n; const v = neg ? -x : x;
  const scale = 10n ** BigInt(decimals - dp), r = (v + scale / 2n) / scale;
  const s = r.toString().padStart(dp + 1, "0"), int = s.slice(0, s.length - dp), frac = s.slice(s.length - dp);
  return (neg ? "-" : "") + group(int) + (dp ? "." + frac : "");
}
// Trailing zeros go only after a decimal point: with none (dp 0) they are the number itself, and
// taking them off showed 1,000 CSD as "1," and 2,500 as "2,5"
const fmtCsd = (x: bigint, dp = 4) => { const s = fmtUnits(x, 8, dp); return (s.includes(".") ? s.replace(/\.?0+$/, "") : s) || "0"; };
const fmtUsdc = (x: bigint) => fmtUnits(x, 6, 2);
const fmtPx = (x: bigint) => fmtUnits(x, 6, 4); // USDC per CSD
const parseCsd = (s: string) => { try { return s.trim() ? parseUnits(s.trim(), 8) : 0n; } catch { return -1n; } };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const errText = (e: any) => {
  const m = String(e?.shortMessage ?? e?.message ?? e);
  if (/User rejected|denied/i.test(m)) return "You cancelled in your wallet. Nothing was traded.";
  if (m === "NO_OFFER") return "No market maker is quoting right now. Try again shortly.";
  if (m === "MARKET_FULL") return "The market is at its limit for open trades right now (all trades together are capped while they settle). Nothing was traded; try again shortly.";
  if (m === "TRY_ANOTHER_MAKER") return "That market maker couldn't take it right now, so nothing was traded. Try again in a minute or two.";
  if (m === "NO_RESPONSE") return "The market maker didn't answer. Nothing was traded.";
  if (m === "NO_RESPONSE_BUY") return "No answer from the market maker yet. If it takes the trade, it shows up in Your trades; otherwise nothing happens.";
  if (m === "SELLS_PAUSED") return "Selling is paused for a little while. Try again later.";
  if (m === "MARKET_MAKER_PAUSED") return "The market maker is paused for a moment. Nothing was traded; try again later.";
  if (m === "FINISH_YOUR_OTHER_BUY") return "Your previous buy is still being locked. Try again in a few seconds.";
  if (m === "NOT_ENOUGH_USDC") return "Your wallet doesn't have enough USDC for that.";
  if (m === "SLOW_DOWN") return "Too many requests. Wait a minute and try again.";
  if (m === "ADDRESS_FROM_A_DOUBLE_SPEND") return "This CSD address can't sell right now.";
  if (m.startsWith("COINS_") || m === "NOT_ENOUGH_COINS") return "Some of your CSD is still being confirmed or is tied up in another sale. Try again after the next CSD block.";
  if (m === "FINISH_YOUR_OTHER_SALE" || m === "TOO_MANY_UNPAID_SALES") return "Finish or wait out your other sale first.";
  if (m === "TOO_LATE_TO_PAY") return "That offer expired before your CSD was sent. Nothing was sent; try again.";
  if (m.startsWith("PRICE_MOVED")) return "The price moved while you were signing. Check the new price and try again.";
  if (m === "BUSY_TRY_AGAIN_SHORTLY") return "The market maker is busy with other trades. Try again in a minute.";
  if (m.startsWith("NOT_ENOUGH_")) return "The market maker can't fill that size right now. Try a smaller amount.";
  if (m.startsWith("CSD_MAX_TARGET") || m.startsWith("VALID_BEFORE") || m === "FEE_TOO_LOW") return "The market maker's terms just changed. Reload the page and try again.";
  if (m.startsWith("LOCK_REJECTED")) return "The USDC lock didn't go through, so nothing was traded. Try again in a minute or two.";
  return m;
};

// CSD's current difficulty target from a node the site trusts (not the market
// maker), or null when the build has none
const independentNode = CSD_NODE_URL ? csdNode(CSD_NODE_URL) : null;
// (if the build names an independent node and it can't be reached, nothing is traded)
async function trustedCsdTarget(): Promise<bigint | null> {
  if (!independentNode) return null;
  try {
    const tip = await independentNode.tip();
    return bitsToTarget(Number((await independentNode.headerAt(tip.height)).bits));
  } catch { throw new Error("Can't reach the CSD network to check its difficulty right now. Nothing was traded; try again shortly."); }
}
// The easiest difficulty a buy may sign for: the real one (live, with 10% slack),
// or twice the build's reference. Easier than that and fake CSD blocks get cheap.
async function maxBuyTarget(): Promise<bigint> {
  const live = await trustedCsdTarget();
  return live !== null ? live * 11n / 10n : CSD_TARGET_REF * 2n;
}
// The hardest difficulty a market maker's lock may demand for your sale, so that
// you could still prove your payment yourself: about the real one (live), or twice the reference.
async function minSellTarget(): Promise<bigint> {
  const live = await trustedCsdTarget();
  return live !== null ? live * 9n / 10n : CSD_TARGET_REF / 2n;
}
const work = (target: bigint) => (1n << 256n) / (target + 1n);

// Trading goes over AON (with the site's node failover): offers, requests, responses
const aon = aonApi("", ((u: any, i: any) => aonFetch(String(u), i)) as typeof fetch);
// Anyone can be a market maker: the page finds every maker's signed offers on AON, merges them
// into one book and sends each trade to the best price. No maker is trusted: the contract and the
// checks below protect the trade whoever is on the other side.
type Maker = { addr: string; sell?: any; buy?: any; proven?: boolean };
// A maker without a settled trade yet gets trades up to this size when it has the best price (so a
// new maker can get its first trade, and be proven, without anyone else stepping aside); larger
// ones go to proven makers. (A maker can't take a buyer's USDC without proving its CSD payment, and a
// seller's USDC is locked before they pay, so the most a bad new maker costs is a wait for a refund.)
const NEW_MAKER_MAX_USDC = 5_000_000n;
// `all` is every maker with an offer. `makers` is what the book, the prices and routing use: the
// makers with funds behind an offer, each with only the sides that have (see `standing`).
type Market = { all: Maker[]; makers: Maker[]; provenOn: { sell: boolean; buy: boolean } /* a proven maker quotes this offer side */; asks: { price: bigint; csd: bigint }[]; bids: { price: bigint; csd: bigint }[];
  bestAsk: bigint | null; bestBid: bigint | null; recent: CsdMarket["recent"] };
type Route = { maker: string; offer: any; usdc: bigint; fee: bigint; total: bigint };
const poolOf = (o: any): Pool => ({ usdc: BigInt(o.payload.poolUsdc), csd: BigInt(o.payload.poolCsd), spreadBps: BigInt(o.payload.spreadBps) });
// What each maker holds, counted from the two networks (`countHeld`): the USDC at its Ethereum
// address if it buys CSD, and the CSD at the addresses it has signed for if it sells it. null is
// "couldn't be read", which is never a 0. `signed`: it signed for at least one CSD address.
// `csdOnce` is the part of its CSD at addresses no maker before it signed for: the totals add
// that, so an address two makers sign for is counted once, and both can still sell from it.
type Held = { usdc?: bigint | null; csd?: bigint | null; csdOnce?: bigint | null; signed?: boolean };
const held = new Map<string, Held>(); // by maker address, lower case
// Whether there are funds behind a maker's offer, enough for the offer's own smallest trade.
// Nothing an offer merely says counts: an offer with nothing behind it showed as the best price,
// turned away every trade sent to it, and moved the price the page states.
//   backed    there are
//   empty     counted, and there aren't: the offer is left out of the book, the prices and routing
//   unknown   not counted yet, or a read failed: the offer stays (a node that doesn't answer must
//             not empty the book)
//   unsigned  an offer to sell whose maker signed for no address: it stays, and nothing is counted for it
type Standing = "backed" | "empty" | "unknown" | "unsigned";
function standing(x: Maker, side: "sell" | "buy"): Standing {
  const o = x[side], h = held.get(x.addr.toLowerCase());
  if (!o || !h) return "unknown";
  try {
    const least = BigInt(o.payload.minTradeUsdc ?? 0);
    if (side === "buy") return h.usdc == null ? "unknown" : h.usdc >= least + CSD_SALE_EXECUTOR_FEE ? "backed" : "empty"; // (its lock for a sale also holds the executor fee)
    if (h.signed === false) return "unsigned";
    if (h.csd == null) return "unknown";
    return h.csd > 0n && (h.csd * midPrice(poolOf(o))) / 100_000_000n >= least ? "backed" : "empty";
  } catch { return "unknown"; }
}
// The book and the best prices over the makers with funds behind an offer
function marketOf(all: Maker[], recent: CsdMarket["recent"]): Market {
  const makers = all.map(x => ({ ...x, sell: standing(x, "sell") === "empty" ? undefined : x.sell, buy: standing(x, "buy") === "empty" ? undefined : x.buy })).filter(x => x.sell || x.buy);
  // Proven makers take any trade; new ones small trades (see NEW_MAKER_MAX_USDC), or any, on a side
  // no proven maker quotes
  const provenOn = { sell: makers.some(x => x.sell && x.proven), buy: makers.some(x => x.buy && x.proven) };
  // The book: every maker's levels together, each maker's no deeper than what it holds (where
  // that is counted): its last level is cut to what is left
  const levels = (side: "asks" | "bids") => makers.flatMap(x => {
    const o = side === "asks" ? x.sell : x.buy; if (!o) return [];
    try {
      const rows = ladder(poolOf(o), 5_000_000n, 8)[side], h = held.get(x.addr.toLowerCase());
      let room = side === "asks" ? (h?.signed === true && h.csd != null ? h.csd : null) : h?.usdc ?? null; // CSD it can sell, USDC it can pay
      if (room === null) return rows;
      const out: typeof rows = [];
      for (const r of rows) {
        const need = side === "asks" ? r.csd : (r.price * r.csd) / 100_000_000n;
        if (need > room) { const csd = side === "asks" ? room : (room * 100_000_000n) / r.price; if (csd > 0n) out.push({ ...r, csd }); break; }
        room -= need; out.push(r);
      }
      return out;
    } catch { return []; }
  });
  const asks = levels("asks").sort((a, b) => (a.price < b.price ? -1 : 1)).slice(0, 8);
  const bids = levels("bids").sort((a, b) => (a.price > b.price ? -1 : 1)).slice(0, 8);
  const best = (f: (x: Maker) => bigint | null, lowest: boolean) => makers.map(f).filter((v): v is bigint => v !== null).reduce<bigint | null>((a, b) => a === null || (lowest ? b < a : b > a) ? b : a, null);
  const bestAsk = best(x => { try { return x.sell ? quoteBuy(poolOf(x.sell), 100_000_000n) : null; } catch { return null; } }, true);
  const bestBid = best(x => { try { return x.buy ? quoteSell(poolOf(x.buy), 100_000_000n) : null; } catch { return null; } }, false);
  return { all, makers, provenOn, asks, bids, bestAsk, bestBid, recent };
}
// Makers that declined or didn't answer are skipped for a while (remembered in this browser)
const AVOID_KEY = "covenant.csd.avoid";
const avoid = new Map<string, number>((() => { try { return Object.entries(JSON.parse(localStorage.getItem(AVOID_KEY) ?? "{}")) as [string, number][]; } catch { return []; } })());
function skipMaker(addr: string, ms = 30 * 60_000) {
  forgetProven(addr);
  avoid.set(addr.toLowerCase(), Date.now() + ms);
  try { localStorage.setItem(AVOID_KEY, JSON.stringify(Object.fromEntries([...avoid].filter(([, t]) => t > Date.now())))); } catch {}
}
// A maker is proven once a trade of its has settled on Ethereum (from its signed receipts, checked
// on chain), or if the site lists it. Trades go to proven makers; a new maker gets orders after its
// first settled trade, so a fake maker with tempting prices costs more than an address.
type Reader = (txHash: Hex) => Promise<{ logs: { address: string; data: Hex; topics: Hex[] }[] } | null>;
// Only a settlement proven with a CSD payment counts (an early release needs no CSD at all, so two
// addresses of one person could make any number of those for the price of gas)
const SETTLED_EVENTS = [
  parseAbiItem("event CsdUsdcSettled(bytes32 indexed authHash, bytes32 indexed csdTxid, address indexed buyer, address sellerUsdcRecipient, address usdc, uint256 usdcAmount, uint256 csdAmount)"),
];
const RELEASED_EARLY = parseAbiItem("event CsdUsdcReleasedEarly(bytes32 indexed authHash, bytes32 indexed csdTxid, address indexed buyer, address sellerUsdcRecipient, address usdc, uint256 usdcAmount, uint256 csdAmount)");
// A receipt is real if the transaction it names settled exactly that trade on the contract, the
// maker who signed it was a party to it, and the amounts match. (Checked once per receipt.)
const verified = new Map<string, "settled" | "released" | null>(); // receipt hash → how it really settled
// Receipts found settled are also remembered in this browser, so the full history is checked once
const VERIFIED_KEY = "covenant.csd.verified1";
try { for (const [h, k] of Object.entries(JSON.parse(localStorage.getItem(VERIFIED_KEY) ?? "{}") as Record<string, any>)) if (k === "settled" || k === "released") verified.set(h, k); } catch {}
const saveVerified = () => { try { localStorage.setItem(VERIFIED_KEY, JSON.stringify(Object.fromEntries([...verified].filter(([, k]) => k)))); } catch {} };
async function realReceipt(o: any, read: Reader): Promise<"settled" | "released" | null> {
  if (verified.has(o.objectHash)) return verified.get(o.objectHash)!;
  let ok: "settled" | "released" | null = null;
  try {
    const rc = /^0x[0-9a-fA-F]{64}$/.test(String(o.payload?.executionTx)) ? await read(o.payload.executionTx) : null;
    for (const l of rc?.logs ?? []) {
      if (l.address.toLowerCase() !== CSD_SETTLEMENT.toLowerCase()) continue;
      let ev: any = null, kind: "settled" | "released" = "settled";
      for (const abi of SETTLED_EVENTS) { try { ev = decodeEventLog({ abi: [abi], data: l.data, topics: l.topics as any }); break; } catch {} }
      if (!ev) { try { ev = decodeEventLog({ abi: [RELEASED_EARLY], data: l.data, topics: l.topics as any }); kind = "released"; } catch {} }
      if (!ev) continue;
      const x = ev.args;
      const match = String(x.authHash).toLowerCase() === String(o.payload.authHash).toLowerCase()
        && (String(x.buyer).toLowerCase() === o.signer || String(x.sellerUsdcRecipient).toLowerCase() === o.signer)
        && String(x.buyer).toLowerCase() !== String(x.sellerUsdcRecipient).toLowerCase()
        && String(x.usdcAmount) === String(o.payload.usdcAmount) && String(x.csdAmount) === String(o.payload.csdAmount)
        && String(x.buyer).toLowerCase() === String(o.payload.buyer).toLowerCase() && String(x.sellerUsdcRecipient).toLowerCase() === String(o.payload.sellerUsdcRecipient).toLowerCase();
      if (match) { ok = kind; break; }
    }
  } catch {}
  verified.set(o.objectHash, ok);
  if (ok) saveVerified();
  return ok;
}
// Makers proven before are remembered in this browser for 30 days (receipts can be pushed out of
// view by others), and forgotten as soon as one declines or doesn't answer
const PROVEN_KEY = "covenant.csd.proven2";
const provenMap = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem(PROVEN_KEY) ?? "{}"); } catch { return {}; } };
const provenBefore = (): string[] => Object.entries(provenMap()).filter(([, t]) => t > Date.now() - 30 * 86400_000).map(([a]) => a);
function rememberProven(addrs: string[]) {
  const m = provenMap(); for (const a of addrs) m[a] = Date.now();
  try { localStorage.setItem(PROVEN_KEY, JSON.stringify(Object.fromEntries(Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 200)))); } catch {}
}
function forgetProven(addr: string) { const m = provenMap(); delete m[addr.toLowerCase()]; try { localStorage.setItem(PROVEN_KEY, JSON.stringify(m)); } catch {} }
// A buy is a trade from the moment the buyer's USDC is locked on Ethereum and the maker's CSD has
// reached them in a CSD block; only the maker's own payout waits for the 20 blocks it proves. So
// Recent trades shows buys from then, at the time they happened, from the maker's signed payment
// (published on AON as it pays) checked against the buyer's signed order, Ethereum and CSD.
// (Checked once; one not in a block yet is looked at again later.)
type Chain = { read?: Reader; settled: (authHash: Hex) => Promise<boolean> };
const buyChecked = new Map<string, { at: number; trade: CsdMarket["recent"][number] & { authHash: string } | null; paid?: { authHash: string; signer: string; at: number } }>();
const toAuth = (a: any) => ({ ...a, csdAmount: BigInt(a.csdAmount), usdcAmount: BigInt(a.usdcAmount), minConfirmations: BigInt(a.minConfirmations), csdMaxTarget: BigInt(a.csdMaxTarget),
  executorFeeAmount: BigInt(a.executorFeeAmount), validAfter: BigInt(a.validAfter), validBefore: BigInt(a.validBefore) });
async function buyTrade(o: any, makers: Set<string>, chain: Chain) {
  const c = buyChecked.get(o.objectHash);
  if (c && (c.trade || Date.now() - c.at < 30_000)) return c;
  let trade: any = null, final = true, paid: { authHash: string; signer: string; at: number } | undefined; // (final: a "no" that won't change)
  try {
    const signer = (await objectSigner(o))?.toLowerCase();
    if (!signer || !makers.has(signer)) throw 0;
    const authHash = String(o.payload.authHash).toLowerCase();
    // (when the maker says it paid: the time a settled buy is shown at, once its receipt is checked)
    paid = { authHash, signer, at: Math.floor(Number(o.createdAt) / 1000) };
    // the buyer's own signed order, as published on AON: the maker is paid, it pays their address
    let auth: any = null;
    for (const r of (o.references ?? []).slice(0, 3)) {
      const x = await aon.get(r).catch(() => null);
      if (x?.objectType !== "authorization" || !x.payload?.authorization) continue;
      const a = toAuth(x.payload.authorization);
      if (hashTypedData({ domain: csdDomain(), types: CSD_AUTH_TYPES, primaryType: "CsdUsdcAuthorization", message: a }).toLowerCase() === authHash) { auth = a; break; }
    }
    if (!auth || String(auth.sellerUsdcRecipient).toLowerCase() !== signer || String(auth.usdc).toLowerCase() !== CSD_USDC.toLowerCase()) throw 0;
    const tx = txFromNodeJson(o.payload.csdTx), txid = csdTxid(tx).toLowerCase(), to = String(auth.sellerCsdScriptHash).slice(0, 42).toLowerCase();
    if (txid !== String(o.payload.csdTxid).toLowerCase()) throw 0;
    const vouts = tx.outputs.map((x, v) => [x, v] as const).filter(([x]) => x.addr20.toLowerCase() === to);
    if (vouts.reduce((s, [x]) => s + x.value, 0n) < auth.csdAmount) throw 0;
    final = false;
    // the USDC locked (or already paid out) on Ethereum, and the CSD in a block at the buyer's address
    if (!(await chain.settled(authHash as Hex))) throw 0;
    const coins = await (independentNode ?? csdNode(`${CSD_MM_URL}/api/csd`)).utxosAt(to as CHex, true);
    if (!vouts.some(([, v]) => coins.some(u => u.txid === txid && u.vout === v))) throw 0;
    trade = { authHash, side: "buy", csdAmount: String(auth.csdAmount), usdcAmount: String(auth.usdcAmount),
      price: String(auth.usdcAmount * 100_000_000n / auth.csdAmount), at: Math.floor(Number(o.createdAt) / 1000) };
  } catch {}
  const r = { at: final ? Infinity : Date.now(), trade, paid };
  buyChecked.set(o.objectHash, r);
  return r;
}
const OFFERS_KEY = "covenant.csd.offers";
const remembered = (): string[] => { try { return JSON.parse(localStorage.getItem(OFFERS_KEY) ?? "[]"); } catch { return []; } };
async function loadMarket(read?: Reader, chain?: Chain): Promise<Market> {
  // Offer hashes to start from: the ones seen last time, and the known market makers' own
  let info: CsdMarket | null = null;
  try { info = await mmGet<CsdMarket>("/market"); } catch {}
  const all = await aon.allOffers([info?.offers?.sell, info?.offers?.buy, ...remembered()].filter(Boolean) as string[]);
  const ours = (o: any) => !!o && String(o.payload.settlementContract).toLowerCase() === CSD_SETTLEMENT.toLowerCase()
    && String(o.payload.usdc).toLowerCase() === CSD_USDC.toLowerCase() && String(o.payload.csdGenesisHash).toLowerCase() === CSD_GENESIS.toLowerCase();
  const makers: Maker[] = [...all].map(([addr, x]) => ({ addr, sell: ours(x.sell) ? x.sell : undefined, buy: ours(x.buy) ? x.buy : undefined })).filter(x => x.sell || x.buy);
  if (!makers.length) throw new Error("NO_OFFER");
  // Receipts, kept only if they match a real settlement on Ethereum that their maker was part of
  const known = new Set(CSD_MARKET_MAKERS.map(x => x.toLowerCase()));
  const real: any[] = [];
  try {
    // The whole history, for the chart (each receipt is checked on Ethereum once and remembered).
    // Any signer counts: a receipt is only kept if it matches a settlement on Ethereum its signer was
    // part of, so makers that have since left still show. (If both sides signed one, the maker's wins)
    const mm = new Set([...makers.map(x => x.addr.toLowerCase()), ...known, ...provenBefore()]), rs: any[] = [];
    for (let page = 0; page < 50; page++) {
      const os = await aon.list("receipt", 100, page * 100).catch(() => []);
      for (const o of os) {
        if (String(o.payload?.settlementContract).toLowerCase() !== CSD_SETTLEMENT.toLowerCase() || !(BigInt(o.payload?.csdAmount ?? 0) > 0n)) continue;
        const signer = (await objectSigner(o))?.toLowerCase();
        if (signer) rs.push({ ...o, signer });
      }
      if (os.length < 100) break;
    }
    rs.sort((a, b) => Number(mm.has(b.signer)) - Number(mm.has(a.signer)));
    const seen = new Set<string>();
    for (let i = 0; i < rs.length; i += 8) {
      const ks = await Promise.all(rs.slice(i, i + 8).map(o => read ? realReceipt(o, read) : null));
      rs.slice(i, i + 8).forEach((o, j) => {
        const h = String(o.payload.authHash).toLowerCase();
        if (ks[j] && !seen.has(h)) { seen.add(h); real.push({ ...o, how: ks[j] }); }
      });
    }
  } catch {}
  // (proven by a trade settled in the last 8 days, as before the chart took in the whole history)
  const provenNow = real.filter(o => o.how === "settled" && makers.some(x => x.addr.toLowerCase() === o.signer) && Date.now() - Number(o.createdAt) <= 8 * 86400_000).map(o => o.signer);
  const proven = new Set([...known, ...provenBefore(), ...provenNow]);
  rememberProven(provenNow);
  for (const x of makers) x.proven = proven.has(x.addr);
  try { localStorage.setItem(OFFERS_KEY, JSON.stringify(makers.flatMap(x => [x.sell?.objectHash, x.buy?.objectHash]).filter(Boolean).slice(0, 40))); } catch {}
  // Recent trades: makers' signed receipts of trades settled on Ethereum (or the known maker's own list)
  let recent: CsdMarket["recent"] = [];
  try {
    recent = real
      .map(o => ({ side: String(o.payload.buyer).toLowerCase() === o.signer ? "sell" : "buy", csdAmount: String(o.payload.csdAmount), usdcAmount: String(o.payload.usdcAmount),
        price: String(BigInt(o.payload.usdcAmount) * 100_000_000n / BigInt(o.payload.csdAmount)), at: Math.floor(Number(o.createdAt) / 1000) })) as any;
  } catch {}
  // Buys from the moment they happened (see buyTrade), each replacing its receipt once that's out
  if (chain) try {
    const makerSet = new Set(makers.map(x => x.addr.toLowerCase()));
    const byAuth = new Map<string, any>(), paidAt = new Map<string, { signer: string; at: number }>();
    const settledAuth = new Set(real.map(o => String(o.payload.authHash).toLowerCase()));
    const pays: any[] = [];
    for (let page = 0; page < 2; page++) {
      const os = await aon.list("payment", 100, page * 100).catch(() => []);
      pays.push(...os);
      if (os.length < 100 || os.some(o => Date.now() - Number(o.createdAt) > 7 * 86400_000)) break;
    }
    for (const o of pays) {
      if (o.payload?.paymentType !== "csd_usdc_buy_payment" || Date.now() - Number(o.createdAt) > 7 * 86400_000) continue;
      const h = String(o.payload?.authHash).toLowerCase();
      // settled (its receipt is checked): only who paid and when; not settled yet: the full checks
      if (settledAuth.has(h)) {
        const signer = (await objectSigner(o))?.toLowerCase();
        if (signer && makerSet.has(signer) && (!paidAt.has(h) || paidAt.get(h)!.at > Math.floor(Number(o.createdAt) / 1000))) paidAt.set(h, { signer, at: Math.floor(Number(o.createdAt) / 1000) });
        continue;
      }
      if (Date.now() - Number(o.createdAt) > 6 * 3600_000) continue;
      const { trade: t, paid } = await buyTrade(o, makerSet, chain);
      if (paid && (!paidAt.has(paid.authHash) || paidAt.get(paid.authHash)!.at > paid.at)) paidAt.set(paid.authHash, paid);
      if (t && (!byAuth.has(t.authHash) || byAuth.get(t.authHash).at > t.at)) byAuth.set(t.authHash, t);
    }
    // A settled buy (its receipt checked on Ethereum) is shown when its maker paid, not when it was settled
    real.forEach((o, i) => {
      const h = String(o.payload.authHash).toLowerCase(), p = paidAt.get(h);
      if (recent[i]?.side === "buy" && p && p.signer === o.signer && p.at < recent[i].at) recent[i] = { ...recent[i], at: p.at };
    });
    if (byAuth.size) {
      const receiptAuth = real.map(o => String(o.payload.authHash).toLowerCase());
      recent = recent.filter((_, i) => !byAuth.has(receiptAuth[i]));
      recent = [...recent, ...[...byAuth.values()].map(({ authHash, ...t }) => t)];
    }
    recent = [...recent].sort((a, b) => b.at - a.at);
  } catch {}
  if (!recent.length) recent = info?.recent ?? [];
  return marketOf(makers, recent);
}
// Counts what every maker holds into `held`, and says whether every read answered. A read that
// fails is never a 0: each is tried three times; one that still fails is stood in for by what the
// same read gave last, and with nothing read before, that holding is unknown (null).
const lastRead = new Map<string, bigint>();
async function countHeld(all: Maker[], usdcAt: (a: Address) => Promise<bigint>, node: ReturnType<typeof csdNode>, gone: () => boolean): Promise<boolean> {
  let whole = true;
  const read = async (key: string, f: () => Promise<bigint>): Promise<bigint | null> => {
    for (let i = 0; i < 3 && !gone(); i++) {
      try { const v = await f(); lastRead.set(key, v); return v; } catch { if (i < 2) await sleep(1500 * (i + 1)); }
    }
    whole = false;
    return lastRead.get(key) ?? null;
  };
  const vals = new Map<string, bigint | null>(); // each address is read once in a count
  for (const x of all) {
    const addr = x.addr.toLowerCase(), h: Held = {};
    if (x.buy) h.usdc = await read(`usdc:${addr}`, () => usdcAt(x.addr as Address));
    if (x.sell) {
      const digest = csdReservesDigest(x.addr);
      const listed = Array.isArray(x.sell.payload?.reserves?.csd) ? x.sell.payload.reserves.csd.slice(0, 50) : [];
      let sum: bigint | null = 0n, once: bigint | null = 0n;
      const mine = new Set<string>();
      h.signed = false;
      for (const r of listed) {
        const a = String(r?.addr ?? "").toLowerCase();
        if (!/^0x[0-9a-f]{40}$/.test(a) || csdSignerAddress(digest, String(r?.sig ?? "") as CHex)?.toLowerCase() !== a) continue;
        h.signed = true;
        if (mine.has(a)) continue;
        mine.add(a);
        const first = !vals.has(a);
        // Every coin the newest block has at the address, those being spent in a waiting
        // transaction too: a maker that splits or gathers its own coins spends all of them to
        // itself, and left out, its whole inventory read as nothing until the next block
        const v = first ? await read(`csd:${a}`, async () => (await node.utxosAt(a as CHex, true)).reduce((t, c) => t + c.value, 0n)) : vals.get(a)!;
        vals.set(a, v);
        sum = sum === null || v === null ? null : sum + v;
        if (first) once = once === null || v === null ? null : once + v;
      }
      h.csd = sum; h.csdOnce = sum === null ? null : once;
    }
    if (gone()) return false;
    held.set(addr, h);
  }
  const now = new Set(all.map(x => x.addr.toLowerCase()));
  for (const k of [...held.keys()]) if (!now.has(k)) held.delete(k);
  return whole;
}
// The best maker for a trade of `csd` (buy: least USDC to pay; sell: most USDC received), within each maker's limits
function routes(mk: Market, side: Side, csd: bigint): Route[] {
  const out: Route[] = [];
  for (const x of mk.makers) {
    const o = side === "buy" ? x.sell : x.buy; if (!o || (avoid.get(x.addr) ?? 0) > Date.now()) continue;
    try {
      const fee = BigInt(o.payload.feeUsdc), p = poolOf(o);
      const usdc = side === "buy" ? quoteBuy(p, csd) : quoteSell(p, csd) - fee;
      const size = side === "buy" ? usdc + fee : usdc + CSD_SALE_EXECUTOR_FEE; // (a sale's lock also holds the executor fee)
      if (usdc <= 0n || size > BigInt(o.payload.maxTradeUsdc) || usdc < BigInt(o.payload.minTradeUsdc)) continue;
      if (!x.proven && mk.provenOn[side === "buy" ? "sell" : "buy"] && (side === "buy" ? usdc + fee : usdc) > NEW_MAKER_MAX_USDC) continue; // (a new maker: small trades)
      // (nor a trade larger than what it holds, where that is counted: it could only turn it down)
      const h = held.get(x.addr.toLowerCase());
      if (side === "buy" ? h?.signed === true && h.csd != null && csd > h.csd : h?.usdc != null && size > h.usdc) continue;
      out.push({ maker: String(o.payload.marketMaker), offer: o, usdc, fee, total: side === "buy" ? usdc + fee : usdc });
    } catch {}
  }
  return out.sort((a, b) => side === "buy" ? (a.total < b.total ? -1 : 1) : (a.total > b.total ? -1 : 1));
}
// Ordinary "not right now" answers skip a maker briefly; silence or anything odd, for longer.
// (Answers are the maker's own words, so none of them stops the page from trying another maker.)
const BRIEF = /^(PRICE_MOVED|TRADE_SIZE|NOT_ENOUGH_|BUSY|SELLS_PAUSED|MARKET_MAKER_PAUSED|COINS_|FINISH_YOUR_|TOO_MANY_UNPAID|ADDRESS_FROM|SLOW_DOWN|REQUEST_EXPIRED|NAME_YOUR_COINS|CSD_|LOCK_REJECTED|VALID_|CONFIRMATIONS_|FEE_TOO_LOW|WRONG_)/;
const skipFor = (err: string) => BRIEF.test(err) ? 2 * 60_000 : 30 * 60_000;

// The market maker's signed answer to one of our objects
async function answer(objectHash: string, marketMaker: string, timeoutMs = 45_000) {
  const r = await aon.response(objectHash, marketMaker, timeoutMs);
  if (!r.accepted) throw new Error(r.error ?? "DECLINED");
  return r;
}

// The price over time, from the makers' signed offers on AON (a step line: the price holds until the next trade)
// (one line per market maker)
// The price of real trades: makers' receipts checked against Ethereum, and buys from the moment
// they happened (see buyTrade). Over the last day or week, as a step line from trade to trade.
function PriceChart({ trades }: { trades: CsdMarket["recent"] }) {
  type Range = "24h" | "7d" | "all";
  const [range, setRange] = useState<Range>(() => { try { const r = localStorage.getItem("covenant.csd.chart"); return r === "7d" || r === "all" ? r : "24h"; } catch { return "24h"; } });
  const pick = (r: Range) => { setRange(r); try { localStorage.setItem("covenant.csd.chart", r); } catch {} };
  const all = [...trades].map(t => ({ at: t.at * 1000, price: Number(t.price) / 1e6, side: t.side, csd: Number(t.csdAmount) / 1e8 })).sort((a, b) => a.at - b.at);
  const W = 1000, H = 160, P = 8, now = Date.now(), x1 = now;
  const x0 = range === "24h" ? now - 86400_000 : range === "7d" ? now - 7 * 86400_000 : Math.min(now - 86400_000, (all[0]?.at ?? now) - (now - (all[0]?.at ?? now)) * 0.02);
  const inRange = all.filter(t => t.at >= x0);
  const before = [...all].reverse().find(t => t.at < x0); // (the line starts at the price going into the range)
  const pts = before ? [{ ...before, at: x0 }, ...inRange] : inRange;
  const ys = pts.map(p => p.price);
  let y0 = Math.min(...ys), y1 = Math.max(...ys); if (y1 - y0 < y1 * 0.02) { y0 -= y1 * 0.01; y1 += y1 * 0.01; }
  // Round prices for the axis (3 to 5 lines), and room around them so no dot sits on the edge
  const hi = Math.max(...ys), lo = Math.min(...ys); // (the real high and low, before the axis is rounded)
  const ticks: number[] = [];
  if (pts.length) {
    const rough = (y1 - y0) / 3, mag = 10 ** Math.floor(Math.log10(rough));
    const step = [1, 2, 2.5, 5, 10].map(k => k * mag).find(x => x >= rough) ?? 10 * mag;
    y0 = Math.floor(y0 / step) * step; y1 = Math.ceil(y1 / step) * step; if (y1 === y0) y1 = y0 + step;
    for (let v = y0; v <= y1 + step / 2; v += step) ticks.push(Number(v.toFixed(8)));
  }
  const dec = (v: number) => (v >= 1 ? 2 : v >= 0.1 ? 3 : 4);
  const PL = 70, PR = 90; // (room for the price axis on the left and the latest price on the right)
  const X = (t: number) => PL + ((t - x0) / (x1 - x0)) * (W - PL - PR), Y = (v: number) => H - P - ((v - y0) / Math.max(1e-12, y1 - y0)) * (H - 2 * P);
  let d = pts.length ? `M${X(pts[0].at)},${Y(pts[0].price)}` : "";
  for (let i = 1; i < pts.length; i++) d += ` H${X(pts[i].at)} V${Y(pts[i].price)}`;
  if (pts.length) d += ` H${X(x1)}`;
  const up = pts.length > 1 && pts[pts.length - 1].price >= pts[0].price;
  const when = (t: number) => new Date(t).toLocaleString(undefined, range === "24h" ? { hour: "2-digit", minute: "2-digit" } : now - x0 > 300 * 86400_000 ? { year: "numeric", month: "short", day: "numeric" } : { month: "short", day: "numeric" });
  const span = range === "24h" ? "the last 24 hours" : range === "7d" ? "the last 7 days" : "all time";
  const tab = (r: Range, label: string) => <button type="button" className={"link-btn" + (range === r ? " on" : "")} style={{ fontWeight: range === r ? 600 : 400, opacity: range === r ? 1 : 0.6 }} onClick={() => pick(r)}>{label}</button>;
  return (
    <section className="card" aria-label="Price chart" style={{ padding: "14px 18px", marginBottom: 16 }}>
      <div className="row-between" style={{ marginBottom: 6 }}>
        <span className="stat-label">Trade price (USDC per CSD)</span>
        <span style={{ display: "flex", gap: 14, alignItems: "center" }}>
          {pts.length > 0 && <span className="faint">High {hi.toFixed(4)}, low {lo.toFixed(4)}, {inRange.length} trade{inRange.length === 1 ? "" : "s"}</span>}
          {tab("24h", "24h")}{tab("7d", "7d")}{tab("all", "All")}
        </span>
      </div>
      {pts.length === 0 ? <div className="book-empty" style={{ height: 140, display: "grid", placeItems: "center" }}>No trades in {span}.</div> : (
        <div style={{ position: "relative", height: 140 }}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ width: "100%", height: 140, display: "block", position: "absolute", inset: 0 }} role="img"
          aria-label={`Trade price over ${span}, from ${pts[0].price.toFixed(4)} to ${pts[pts.length - 1].price.toFixed(4)} USDC`}>
          {ticks.map(v => <line key={v} x1={0} x2={W} y1={Y(v)} y2={Y(v)} stroke="currentColor" strokeOpacity="0.09" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
          <path d={d} fill="none" stroke={up ? "var(--buy, #2f7d5b)" : "var(--sell, #b4473c)"} strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
          {/* (a dot per trade: a zero-length round stroke, which stays round however the chart stretches) */}
          {inRange.map((t, i) => <path key={i} d={`M${X(t.at)},${Y(t.price)} h0`} stroke={t.side === "buy" ? "var(--buy, #2f7d5b)" : "var(--sell, #b4473c)"} strokeWidth="8" strokeLinecap="round" vectorEffect="non-scaling-stroke">
            <title>{`${t.side === "buy" ? "Bought" : "Sold"} ${t.csd.toLocaleString(undefined, { maximumFractionDigits: 2 })} CSD at ${t.price.toFixed(4)}, ${new Date(t.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}`}</title></path>)}
        </svg>
        {/* the price axis and the latest price, as text over the chart (so it isn't stretched with it) */}
        {ticks.map(v => <span key={v} className="faint" style={{ position: "absolute", left: 0, top: `${(Y(v) / H) * 100}%`, transform: "translateY(-50%)", fontSize: 11, lineHeight: 1, padding: "1px 4px 1px 0", background: "var(--card-bg, #fff)" }}>{v.toFixed(dec(v))}</span>)}
        <span style={{ position: "absolute", right: 0, top: `${(Y(pts[pts.length - 1].price) / H) * 100}%`, transform: "translateY(-50%)", fontSize: 12, fontWeight: 600, lineHeight: 1, padding: "3px 6px", borderRadius: 6, color: "#fff", background: up ? "var(--buy, #2f7d5b)" : "var(--sell, #b4473c)" }}>{pts[pts.length - 1].price.toFixed(4)}</span>
        </div>
      )}
      <div className="row-between faint" style={{ marginTop: 4 }}><span>{when(x0)}</span><span>now</span></div>
    </section>
  );
}

export default function CsdMarketPage() {
  const { address, isConnected, chainId } = useAccount();
  const publicClient = usePublicClient();
  const { signTypedDataAsync } = useSignTypedData();
  const { writeContractAsync } = useWriteContract();
  const csd = useCsdWallet(address);
  // the network fee of a payment from all of this wallet's coins: 0.001 CSD (csd-wallet.ts, paymentFee)
  const csdFee = paymentFee(Math.max(1, csd.coins.length), 2);
  const reader = useMemo<Reader | undefined>(() => publicClient
    ? (h) => publicClient.getTransactionReceipt({ hash: h }).then(r => r as any, () => null) : undefined, [publicClient]);
  const chain = useMemo<Chain | undefined>(() => publicClient ? { read: reader, settled: async (h: Hex) => {
    const v = (fn: "usdcLocked" | "finalizedAuthorization") => publicClient.readContract({ address: CSD_SETTLEMENT, abi: csdSettlementAbi, functionName: fn, args: [h] }) as Promise<boolean>;
    return (await v("usdcLocked")) || (await v("finalizedAuthorization"));
  } } : undefined, [publicClient, reader]);
  const [m, setM] = useState<Market | null>(null);
  const [mErr, setMErr] = useState("");
  const [side, setSide] = useState<Side>("buy");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  const [usdcBal, setUsdcBal] = useState<bigint | null>(null);
  const [remember, setRemember] = useState(true);
  const [sendTo, setSendTo] = useState(""); const [sendAmt, setSendAmt] = useState("");
  const [copied, setCopied] = useState(false);
  const tradesKey = address ? `covenant.csd.trades.${address.toLowerCase()}` : "";
  const [mine, setMine] = useState<MyTrade[]>([]);
  // The trade just made: shown on its own until "Buy more"
  const [justDone, setJustDone] = useState<Hex | null>(null);
  // Trade (the default) or Market (book, chart, recent trades), kept in the URL's #
  const [view, setView] = useState<"trade" | "market">("trade");
  useEffect(() => {
    const read = () => setView(window.location.hash === "#market" ? "market" : "trade");
    read(); window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  // market data
  useEffect(() => {
    if (!CSD_ENABLED) return;
    let live = true;
    const load = () => loadMarket(reader, chain).then(x => { if (live) { setM(x); setMErr(""); } }).catch(e => live && setMErr(e.message));
    load(); const id = setInterval(load, 10_000);
    return () => { live = false; clearInterval(id); };
  }, [reader, chain]);

  // your trades (kept in this browser)
  useEffect(() => { try { setMine(tradesKey ? JSON.parse(localStorage.getItem(tradesKey) ?? "[]") : []); } catch { setMine([]); } }, [tradesKey]);
  const saveTrade = useCallback((t: MyTrade) => setMine(prev => {
    const next = [t, ...prev.filter(x => x.authHash !== t.authHash)].slice(0, 100);
    try { localStorage.setItem(tradesKey, JSON.stringify(next)); } catch {}
    return next;
  }), [tradesKey]);

  const readUsdc = useCallback(async () => {
    if (!address || !publicClient) return;
    try { setUsdcBal(await publicClient.readContract({ address: CSD_USDC, abi: usdcPermitAbi, functionName: "balanceOf", args: [address] }) as bigint); } catch {}
  }, [address, publicClient]);
  // USDC balance: every 15 s, every 3 s for a minute after a trade
  const [fastUntil, setFastUntil] = useState(0);
  const watchUsdc = useCallback(() => { setFastUntil(Date.now() + 60_000); readUsdc(); }, [readUsdc]);
  useEffect(() => {
    readUsdc();
    const id = setInterval(readUsdc, Date.now() < fastUntil ? 3000 : 15000);
    const stop = Date.now() < fastUntil ? setTimeout(() => setFastUntil(0), fastUntil - Date.now()) : undefined;
    return () => { clearInterval(id); if (stop) clearTimeout(stop); };
  }, [readUsdc, fastUntil]);

  // Follow trades until their AON receipt is out: sells released, buys settled
  useEffect(() => {
    const open = mine.filter(t => !t.receipt && t.status !== "failed" && Date.now() - t.at < 6 * 3600_000 && (t.side === "buy" || t.csdTxid));
    // Buys that failed can still be locked by anyone until they expire (their permit was public): watched, so Refund can appear
    const maybe = mine.filter(t => t.side === "buy" && t.status === "failed" && !t.releaseTx && t.authorization && Number(t.authorization.validBefore) * 1000 > Date.now() - 6 * 3600_000);
    if (!open.length && !maybe.length) return;
    const id = setInterval(async () => {
      for (const t of maybe) {
        try {
          if (await publicClient?.readContract({ address: CSD_SETTLEMENT, abi: csdSettlementAbi, functionName: "usdcLocked", args: [t.authHash as Hex] }))
            saveTrade({ ...t, status: "pending", lockedUntil: Number(await publicClient!.readContract({ address: CSD_SETTLEMENT, abi: csdSettlementAbi, functionName: "lockedUntil", args: [t.authHash as Hex] })) });
        } catch {}
      }
      for (const t of open) {
        if (!t.aonAuth) continue;
        try {
          // The market maker's receipt references the trade's authorization
          // Sales: done once final on Ethereum (whoever released or settled it)
          if (t.side === "sell" && t.status === "pending" && publicClient
            && await publicClient.readContract({ address: CSD_SETTLEMENT, abi: csdSettlementAbi, functionName: "finalizedAuthorization", args: [t.authHash as Hex] }).catch(() => false)) {
            saveTrade({ ...t, status: "done" }); readUsdc(); continue;
          }
          const rc = await aon.receipt(t.aonAuth, t.authHash, t.maker ? [t.maker] : CSD_MARKET_MAKERS);
          if (rc && (t.side === "buy" || t.status === "done")) saveTrade({ ...t, receipt: rc.objectHash });
        } catch {}
      }
    }, 10_000);
    return () => clearInterval(id);
  }, [mine, saveTrade, readUsdc, publicClient]);

  // A buy's CSD counts at once: the maker publishes its payment on AON the moment it sends it, and
  // once the CSD network (the independent node when there is one) holds it, it's in your balance
  // as unconfirmed. It can be spent after the next CSD block.
  useEffect(() => {
    const waiting = mine.filter(t => t.side === "buy" && t.status === "pending" && !t.unconfirmed && t.aonAuth && t.csdAddress && Date.now() - t.at < 3 * 3600_000);
    if (!waiting.length) return;
    const node = independentNode ?? csdNode(`${CSD_MM_URL}/api/csd`);
    let stop = false;
    const look = async () => {
      for (const t of waiting) {
        try {
          const p = await aon.buyPayment(t.aonAuth!, t.authHash, t.maker ? [t.maker] : CSD_MARKET_MAKERS);
          if (!stop && p && await incomingPaymentLooksReal(node, p.csdTx, p.csdTxid, t.csdAddress! as CHex, BigInt(t.csdAmount)))
            saveTrade({ ...t, csdTxid: p.csdTxid as Hex, unconfirmed: true });
        } catch {}
      }
    };
    look(); const id = setInterval(look, 3000);
    return () => { stop = true; clearInterval(id); };
  }, [mine, saveTrade]);
  // (if it isn't in a block after 30 minutes, it's back to "arriving" rather than counted)
  const unconfirmedIn = mine.filter(t => t.side === "buy" && t.status === "pending" && t.unconfirmed && Date.now() - t.at < 30 * 60_000);
  const unconfirmed = unconfirmedIn.reduce((s, t) => s + BigInt(t.csdAmount), 0n);
  // pending buys: CSD is on its way until a coin shows up at the trade's address
  const incoming = mine.filter(t => t.side === "buy" && t.status === "pending" && !unconfirmedIn.includes(t)).reduce((s, t) => s + BigInt(t.csdAmount), 0n);
  // pending sales: paid, the USDC is being released
  const usdcIncoming = mine.filter(t => t.side === "sell" && t.status === "pending" && t.csdTxid && Date.now() - t.at < 6 * 3600_000).reduce((s, t) => s + BigInt(t.usdcAmount), 0n);
  useEffect(() => {
    for (const t of mine) if (t.side === "buy" && t.status === "pending" && t.csdAddress
      && csd.coins.filter(c => c.key.addr20 === t.csdAddress).reduce((s, c) => s + c.value, 0n) >= BigInt(t.csdAmount)) saveTrade({ ...t, status: "done" });
  }, [csd.coins, mine, saveTrade]);

  const csdAmt = parseCsd(amount);
  const best = useMemo(() => (m && csdAmt > 0n ? routes(m, side, csdAmt)[0] ?? null : null), [m, csdAmt, side]);
  const fee = best?.fee ?? 0n;
  const preview = best ? { usdc: best.usdc, total: best.total } : null;
  // What the trade does: the average price you get per CSD (fee included), and the maker's price after it
  const execution = useMemo(() => {
    if (!best || csdAmt <= 0n) return null;
    try {
      const p = poolOf(best.offer);
      const avg = (best.total * 100_000_000n) / csdAmt;
      const after = side === "buy" ? midPrice(afterBuy(p, csdAmt, best.usdc)) : midPrice(afterSell(p, csdAmt, best.usdc + best.fee));
      return { avg, after };
    } catch { return null; }
  }, [best, csdAmt, side]);

  const problem = (() => {
    if (!m || csdAmt === 0n) return "";
    if (csdAmt < 0n) return "Enter an amount like 25 or 12.5.";
    if (!preview) {
      // Why not: below every maker's smallest trade, above every maker's largest, or none quoting
      const offers = m.makers.map(x => side === "buy" ? x.sell : x.buy).filter(Boolean);
      // (as routes() measures them: the USDC amount, and the lock size including fees)
      const raw = offers.map(o => { try { const p = poolOf(o), f = BigInt(o.payload.feeUsdc);
        return side === "buy" ? quoteBuy(p, csdAmt) : quoteSell(p, csdAmt) - f; } catch { return null; } });
      const locks = offers.map((o, i) => raw[i] === null ? null : side === "buy" ? raw[i]! + BigInt(o.payload.feeUsdc) : raw[i]! + CSD_SALE_EXECUTOR_FEE);
      const minT = offers.reduce<bigint | null>((a, o) => { const v = BigInt(o.payload.minTradeUsdc); return a === null || v < a ? v : a; }, null);
      const maxT = offers.reduce<bigint | null>((a, o) => { const v = BigInt(o.payload.maxTradeUsdc); return a === null || v > a ? v : a; }, null);
      const best = side === "buy" ? m.bestAsk : m.bestBid;
      if (!offers.length) return side === "buy" ? "Nobody is selling CSD right now." : "Nobody is buying CSD right now.";
      if (offers.every(o => (avoid.get(String(o.payload.marketMaker).toLowerCase()) ?? 0) > Date.now()))
        return "The market maker couldn't take your last trade. Try again in a minute or two.";
      if (minT !== null && raw.every(v => v !== null && v < minT)) {
        // (a sale's fee comes out of what you receive, so it takes a little more CSD)
        const need = side === "sell" ? minT + BigInt(offers[0]!.payload.feeUsdc) : minT;
        const csdMin = best ? (need * 100_000_000n) / best + 100_000_000n : null;
        return `The smallest trade is ${fmtUsdc(minT)} USDC${csdMin ? ` (about ${fmtCsd(csdMin - (csdMin % 100_000_000n))} CSD)` : ""}.`;
      }
      if (maxT !== null && locks.every(v => v === null || v > maxT)) return `Trades are limited to ${fmtUsdc(maxT)} USDC each for now.`;
      return "No market maker can take that size right now. Try a smaller amount.";
    }
    // A better price was passed over only because the trade is under that maker's smallest size: say
    // so, rather than quietly sending a tiny trade to a much dearer maker
    if (best) {
      for (const x of m.makers) {
        const o = side === "buy" ? x.sell : x.buy; if (!o || o === best.offer) continue;
        try {
          const p = poolOf(o), f = BigInt(o.payload.feeUsdc), minT = BigInt(o.payload.minTradeUsdc);
          const u = side === "buy" ? quoteBuy(p, csdAmt) : quoteSell(p, csdAmt) - f, tot = side === "buy" ? u + f : u;
          if (u < minT && (side === "buy" ? tot < best.total : tot > best.total)) {
            const px = side === "buy" ? m.bestAsk : m.bestBid, need = side === "sell" ? minT + f : minT;
            const csdMin = px ? (need * 100_000_000n) / px + 100_000_000n : null;
            return `The smallest trade is ${fmtUsdc(minT)} USDC${csdMin ? ` (about ${fmtCsd(csdMin - (csdMin % 100_000_000n))} CSD)` : ""}.`;
          }
        } catch {}
      }
    }
    if (side === "buy" && usdcBal !== null && preview.total > usdcBal) return `You have ${fmtUsdc(usdcBal)} USDC.`;
    if (side === "sell" && csd.ready && csd.loaded && csdAmt + csdFee > csd.balance) return `Your CSD wallet has ${fmtCsd(csd.balance)} CSD ready to spend.`;
    return "";
  })();

  // The contract caps all open locks together (shared by every maker); a trade that wouldn't fit fails
  async function marketFull(amount: bigint) {
    try {
      const [tl, max] = await Promise.all([
        publicClient!.readContract({ address: CSD_SETTLEMENT, abi: csdSettlementAbi, functionName: "totalLocked" }),
        publicClient!.readContract({ address: CSD_SETTLEMENT, abi: csdSettlementAbi, functionName: "maxTotalLocked" }),
      ]) as [bigint, bigint];
      return tl + amount > max;
    } catch { return false; }
  }

  async function buy() {
    if (!address || !publicClient || !m || !preview) return;
    setBanner(null);
    try {
      let w = csd.wallet;
      if (!w) { setBusy("Confirm in your wallet…"); w = await csd.setup(remember); }
      setBusy("Confirm in your wallet (1/2)…");
      const fresh = await loadMarket(reader, chain); setM(fresh);
      const rt = routes(fresh, "buy", csdAmt)[0]; if (!rt) throw new Error("NO_OFFER");
      if (await marketFull(rt.total)) throw new Error("MARKET_FULL");
      const usdcAmount = rt.usdc, feeAmt = rt.fee, maker = rt.maker;
      if (usdcAmount + feeAmt > preview.total * 1005n / 1000n) throw new Error(`PRICE_MOVED`);
      // The difficulty comes from the site's own bound, not from the market maker
      const csdMaxTarget = await maxBuyTarget();
      const key = csd.freshKey(w);
      const t = Math.floor(Date.now() / 1000);
      const auth = { buyer: address, sellerUsdcRecipient: maker as Hex, sellerCsdScriptHash: addr20ToBytes32(key.addr20) as Hex, csdGenesisHash: CSD_GENESIS,
        // Names the market maker's published offer, so the authorization links to it on AON
        tradeIntentHash: rt.offer.objectHash as Hex, csdAmount: csdAmt, usdc: CSD_USDC, usdcAmount, minConfirmations: CSD_BUY_CONFIRMATIONS,
        csdMaxTarget, executorFeeAmount: feeAmt, validAfter: BigInt(t - 120), validBefore: BigInt(t + 3 * 3600),
        nonce: toHex(crypto.getRandomValues(new Uint8Array(32))) };
      const signature = await signTypedDataAsync({ domain: csdDomain(), types: CSD_AUTH_TYPES, primaryType: "CsdUsdcAuthorization", message: auth });
      const authHash = hashTypedData({ domain: csdDomain(), types: CSD_AUTH_TYPES, primaryType: "CsdUsdcAuthorization", message: auth });
      setBusy("Confirm in your wallet (2/2)…");
      const [name, version, nonce] = await Promise.all([
        publicClient.readContract({ address: CSD_USDC, abi: usdcPermitAbi, functionName: "name" }),
        publicClient.readContract({ address: CSD_USDC, abi: usdcPermitAbi, functionName: "version" }),
        publicClient.readContract({ address: CSD_USDC, abi: usdcPermitAbi, functionName: "nonces", args: [address] }),
      ]) as [string, string, bigint];
      const deadline = BigInt(t + 300); // short: if this trade doesn't happen now, the permit can't be used later
      const ps = await signTypedDataAsync({ domain: { name, version, chainId: CHAIN_ID, verifyingContract: CSD_USDC }, types: PERMIT_TYPES, primaryType: "Permit",
        message: { owner: address, spender: CSD_SETTLEMENT, value: usdcAmount + feeAmt, nonce, deadline } });
      setBusy("Sending your order…");
      // Published on AON, referencing the offer; the market maker answers there
      const obj = buyAuthorizationObject({ offerHash: rt.offer.objectHash, authorization: auth, signature, domain: csdDomain(), types: CSD_AUTH_TYPES,
        addressProof: csdAddressProof(key, authHash as CHex), permit: { deadline, r: ps.slice(0, 66) as Hex, s: ("0x" + ps.slice(66, 130)) as Hex, v: parseInt(ps.slice(130, 132), 16) } });
      const trade: MyTrade = { authHash, side: "buy", csdAmount: String(csdAmt), usdcAmount: String(usdcAmount + feeAmt), at: Date.now(), status: "pending", csdAddress: key.addr20 as Hex,
        authorization: Object.fromEntries(Object.entries(auth).map(([k, v]) => [k, String(v)])), signature, aonAuth: obj.objectHash, maker };
      await aon.put(obj);
      saveTrade(trade); // (so it's followed even if the answer is slow)
      let r: any;
      try { r = await answer(obj.objectHash!, maker); }
      catch (e: any) {
        // Silent or declining: this maker is skipped for a while, so the next try goes elsewhere.
        // (The trade stays followed: if anyone locks it anyway, Refund appears once the lock expires.)
        skipMaker(maker, skipFor(e.message));
        if (e.message === "NO_RESPONSE") throw new Error("NO_RESPONSE_BUY");
        saveTrade({ ...trade, status: "failed" });
        if (routes(fresh, "buy", csdAmt).length > 0) throw new Error("TRY_ANOTHER_MAKER");
        throw e;
      }
      saveTrade({ ...trade, lockTx: r.lockTx });
      setBusy("Locking your USDC on Ethereum…");
      // From a maker this site doesn't know, "Bought" only once the lock is really on Ethereum
      // (its word isn't enough; either way the contract keeps the USDC safe)
      let locked = CSD_MARKET_MAKERS.some(x => x.toLowerCase() === maker.toLowerCase());
      for (let i = 0; i < 40 && !locked; i++) {
        locked = await publicClient.readContract({ address: CSD_SETTLEMENT, abi: csdSettlementAbi, functionName: "usdcLocked", args: [authHash] }).catch(() => false) as boolean;
        if (!locked) await sleep(1500);
      }
      setAmount("");
      if (locked) setJustDone(authHash);
      else setBanner({ kind: "info", text: "The market maker accepted, but its USDC lock isn't on Ethereum yet. If it never appears, nothing is taken from you; the trade shows in Your trades." });
      watchUsdc();
    } catch (e) { setBanner({ kind: "danger", text: errText(e) }); }
    finally { setBusy(null); }
  }

  async function sell() {
    if (!address || !publicClient || !m || !preview) return;
    setBanner(null);
    try {
      if (!csd.wallet) { setBusy("Confirm in your wallet…"); await csd.setup(remember); setBusy(null); return; }
      setBusy("Sending your order…");
      const minOut = preview.usdc * 995n / 1000n;
      const fresh = await loadMarket(reader, chain); setM(fresh);
      if (await marketFull(preview.usdc + CSD_SALE_EXECUTOR_FEE)) throw new Error("MARKET_FULL");
      const candidates = routes(fresh, "sell", csdAmt).filter(x => x.usdc >= minOut).slice(0, 3);
      if (!candidates.length) throw new Error("PRICE_MOVED");
      // Name the exact coins this sale will be paid with, signed by their keys
      const pick = csd.pay([{ value: csdAmt, addr20: ("0x" + "00".repeat(20)) as Hex }]);
      const coins = pick.spent.map(sp => csd.coins.find(c => c.txid === sp.txid && c.vout === sp.vout)!) as CsdUtxo[];
      const req = { csdAmount: csdAmt, usdcRecipient: address, validUntil: Math.floor(Date.now() / 1000) + 300, coins: coins.map(c => ({ txid: c.txid, vout: c.vout })) };
      const digest = csdSaleRequestDigest(req);
      const signers = [...new Map(coins.map(c => [c.key.addr20, c.key])).values()];
      // The best maker first; if it can't take it right now, the next (no wallet prompts: the request is signed here)
      let o: any = null, maker = "";
      for (const c of candidates) {
        const reqObj = saleRequestObject({ offerHash: c.offer.objectHash, csdAmount: csdAmt, usdcRecipient: address, minUsdcOut: minOut, validUntil: req.validUntil,
          coins: req.coins as any, proofs: signers.map(k => csdSignDigest(k, digest)), owners: signers.map(k => k.addr20) });
        await aon.put(reqObj);
        try { o = await answer(reqObj.objectHash!, c.maker, 20_000); maker = c.maker; break; }
        catch (e: any) {
          skipMaker(c.maker, skipFor(e.message));
          if (c === candidates[candidates.length - 1]) throw e;
        }
      }
      // Check everything ourselves before any CSD leaves the wallet
      const a = o.authorization ?? {};
      const auth = { ...a, csdAmount: BigInt(a.csdAmount), usdcAmount: BigInt(a.usdcAmount), minConfirmations: BigInt(a.minConfirmations), csdMaxTarget: BigInt(a.csdMaxTarget),
        executorFeeAmount: BigInt(a.executorFeeAmount), validAfter: BigInt(a.validAfter), validBefore: BigInt(a.validBefore) };
      const authHash = hashTypedData({ domain: csdDomain(), types: CSD_AUTH_TYPES, primaryType: "CsdUsdcAuthorization", message: auth });
      // ...including that you could prove the payment yourself if the market maker never released:
      // a difficulty real blocks meet, and enough time on the lock for its confirmations
      // The maker's own signature over it (without it you couldn't claim the USDC yourself), and an
      // executor fee in the lock, so that anyone can settle it for you if the maker never releases
      const signer = await recoverTypedDataAddress({ domain: csdDomain(), types: CSD_AUTH_TYPES, primaryType: "CsdUsdcAuthorization", message: auth as any, signature: o.signature }).catch(() => null);
      const ok = authHash === o.authHash && auth.sellerUsdcRecipient?.toLowerCase() === address.toLowerCase() && auth.csdAmount === csdAmt
        && String(auth.buyer).toLowerCase() === maker.toLowerCase() && signer?.toLowerCase() === maker.toLowerCase()
        && auth.executorFeeAmount >= CSD_SALE_EXECUTOR_FEE
        && auth.usdcAmount >= minOut && auth.usdc?.toLowerCase() === CSD_USDC.toLowerCase() && auth.csdGenesisHash?.toLowerCase() === CSD_GENESIS.toLowerCase()
        && auth.minConfirmations <= 20n && auth.csdMaxTarget >= await minSellTarget()
        && auth.sellerCsdScriptHash?.toLowerCase() === addr20ToBytes32(o.csdAddress).toLowerCase();
      if (!ok) throw new Error("The market maker's offer didn't match what you asked for. Nothing was sent.");
      saveTrade({ authHash, side: "sell", csdAmount: String(csdAmt), usdcAmount: String(auth.usdcAmount), at: Date.now(), lockTx: o.lockTx, status: "pending", authorization: a, signature: o.signature, aonAuth: o.aon?.auth, maker });
      setBusy("Waiting for the USDC lock on Ethereum…");
      for (let i = 0; ; i++) {
        const [locked, until] = await Promise.all([
          publicClient.readContract({ address: CSD_SETTLEMENT, abi: csdSettlementAbi, functionName: "usdcLocked", args: [authHash] }),
          publicClient.readContract({ address: CSD_SETTLEMENT, abi: csdSettlementAbi, functionName: "lockedUntil", args: [authHash] }),
        ]) as [boolean, bigint];
        if (locked && Number(until) - Date.now() / 1000 > Number(auth.minConfirmations) * 240 + 300) break;
        if (i > 60) throw new Error("The USDC lock didn't appear on Ethereum. Nothing was sent; you can try again.");
        await sleep(2000);
      }
      // Locked by a direct call to the settlement contract carrying the maker's signature, so that
      // anyone (a watchtower) can read the sale from Ethereum and settle it for you if needed
      {
        const tx = o.lockTx ? await publicClient.getTransaction({ hash: o.lockTx }).catch(() => null) : null;
        const rc = o.lockTx ? await publicClient.getTransactionReceipt({ hash: o.lockTx }).catch(() => null) : null;
        const direct = !!tx && !!rc && rc.status === "success" && tx.to?.toLowerCase() === CSD_SETTLEMENT.toLowerCase()
          && tx.input.toLowerCase().includes(String(o.signature).slice(2, 132).toLowerCase())
          && rc.logs.some(l => l.address.toLowerCase() === CSD_SETTLEMENT.toLowerCase() && l.topics[1]?.toLowerCase() === authHash.toLowerCase());
        if (!direct) throw new Error("The market maker's lock isn't one anyone could settle for you. Nothing was sent.");
      }
      setBusy("Paying your CSD…");
      const p = csd.pay([{ value: csdAmt, addr20: o.csdAddress }], coins);
      // Saved before it's handed over, so the sale can always be claimed with a proof
      saveTrade({ authHash, side: "sell", csdAmount: String(csdAmt), usdcAmount: String(auth.usdcAmount), at: Date.now(), lockTx: o.lockTx, csdTxid: p.txid, status: "pending", authorization: a, signature: o.signature, csdTx: txToNodeJson(p.tx), aonAuth: o.aon?.auth, maker });
      // Handed to the maker on AON, then broadcast by us too, whatever the maker does (answer or
      // not, within 20 s): once it's public the payment goes through either way, so the maker can't
      // hold it back, and with it in a block the USDC can always be claimed with a proof
      const payObj = salePaymentObject({ authorizationObjectHash: o.aon?.auth, authHash, authorization: a, authorizationSignature: o.signature, csdTxid: p.txid, csdTx: txToNodeJson(p.tx) });
      let r: any = {};
      try { await aon.put(payObj); r = await answer(payObj.objectHash!, maker, 20_000); } catch { r = {}; }
      finally {
        await csdNode(CSD_NODE_URL || `${CSD_MM_URL}/api/csd`).submit(p.tx).catch(() => {});
        independentNode?.submit(p.tx).catch(() => {});
        csd.spentLocally(new Set(p.spent.map(s => s.txid)));
      }
      saveTrade({ authHash, side: "sell", csdAmount: String(csdAmt), usdcAmount: String(auth.usdcAmount), at: Date.now(), lockTx: o.lockTx, csdTxid: p.txid, releaseTx: r.releaseTx, status: "pending", authorization: a, signature: o.signature, csdTx: txToNodeJson(p.tx), aonAuth: o.aon?.auth, maker });
      setAmount("");
      // Done only when Ethereum says so (the maker's word isn't enough)
      let done = false;
      if (r.releaseTx) { setBusy("Releasing your USDC on Ethereum…"); await publicClient.waitForTransactionReceipt({ hash: r.releaseTx }).catch(() => {}); }
      // (a few tries: the node answering may be a block behind the one that confirmed the release)
      for (let i = 0; i < (r.releaseTx ? 10 : 1) && !done; i++) {
        done = await publicClient.readContract({ address: CSD_SETTLEMENT, abi: csdSettlementAbi, functionName: "finalizedAuthorization", args: [authHash] }).catch(() => false) as boolean;
        if (!done && r.releaseTx) await sleep(3000);
      }
      if (done) {
        saveTrade({ authHash, side: "sell", csdAmount: String(csdAmt), usdcAmount: String(auth.usdcAmount), at: Date.now(), lockTx: o.lockTx, csdTxid: p.txid, releaseTx: r.releaseTx, status: "done", authorization: a, signature: o.signature, csdTx: txToNodeJson(p.tx), aonAuth: o.aon?.auth, maker });
      }
      setJustDone(authHash);
      watchUsdc(); setTimeout(csd.refresh, 3000);
    } catch (e) { setBanner({ kind: "danger", text: errText(e) }); }
    finally { setBusy(null); }
  }

  // If the market maker never releases a sale you paid for, claim it yourself
  // with a proof of your CSD payment (you pay the Ethereum gas)
  async function claim(t: MyTrade) {
    if (!t.authorization || !t.signature || !t.csdTxid || !publicClient) return;
    setBanner(null); setBusy("Claiming…");
    try {
      const a = t.authorization, conf = Number(a.minConfirmations);
      const base = CSD_NODE_URL || `${CSD_MM_URL}/api/csd`;
      if (t.csdTx) { const n = csdNode(base); await n.submit(txFromNodeJson(t.csdTx)).catch(() => {}); }
      // The proof is the same whoever serves it (the contract checks it): the market maker's proxy first, then the node
      let proof: any = null;
      for (const src of [`${CSD_MM_URL}/api/csd`, CSD_NODE_URL].filter(Boolean)) {
        try { proof = await (await fetch(`${src}/proof/tx/${t.csdTxid}`)).json(); if (proof?.ok) break; } catch {}
      }
      if (!proof?.ok) throw new Error("Your CSD payment isn't in a block yet. Try again in a few minutes.");
      const need = BigInt(conf) * work(BigInt(a.csdMaxTarget)); let have = work(bitsToTarget(Number(proof.header.bits)));
      const chain: any[] = []; const n = csdNode(base);
      for (let h = Number(proof.height) + 1; (have < need || chain.length + 1 < conf) && chain.length < 120; h++) {
        const hd = await n.headerAt(h); if (!hd?.bits) throw new Error(`Not enough CSD blocks yet: the proof needs about ${conf} after your payment. Try again later.`);
        chain.push(hd); have += work(bitsToTarget(Number(hd.bits)));
      }
      const hdr = (h: any) => ({ version: Number(h.version), prev: h.prev, merkle: h.merkle, time: BigInt(h.time), bits: Number(h.bits), nonce: Number(h.nonce) });
      const auth = { ...a, csdAmount: BigInt(a.csdAmount), usdcAmount: BigInt(a.usdcAmount), minConfirmations: BigInt(a.minConfirmations), csdMaxTarget: BigInt(a.csdMaxTarget),
        executorFeeAmount: BigInt(a.executorFeeAmount), validAfter: BigInt(a.validAfter), validBefore: BigInt(a.validBefore) };
      setBusy("Confirm the claim in your wallet…");
      const tx = await writeContractAsync({ address: CSD_SETTLEMENT, abi: csdSettleAbi, functionName: "settleCsdUsdc", args: [auth, t.signature, {
        txRaw: proof.tx_raw, merkleBranch: (proof.merkle_branch ?? []).map((s: any) => ({ hash: s.hash, isLeft: s.position === "left" })),
        header: hdr(proof.header), confirmationChain: chain.map(hdr) }] });
      await publicClient.waitForTransactionReceipt({ hash: tx });
      saveTrade({ ...t, releaseTx: tx, status: "done" }); readUsdc();
      setBanner({ kind: "ok", text: `Claimed ${fmtUsdc(BigInt(t.usdcAmount))} USDC with a proof of your CSD payment.`, links: [{ href: etherscanTx(tx), label: "Transaction" }] });
    } catch (e) { setBanner({ kind: "danger", text: errText(e) }); }
    finally { setBusy(null); }
  }

  // A buy the market maker never settled: once its lock has expired, take your USDC back (you pay the gas)
  async function refund(t: MyTrade) {
    if (!t.authorization) return;
    setBanner(null); setBusy("Confirm the refund in your wallet…");
    try {
      const a = t.authorization;
      const auth = { ...a, csdAmount: BigInt(a.csdAmount), usdcAmount: BigInt(a.usdcAmount), minConfirmations: BigInt(a.minConfirmations), csdMaxTarget: BigInt(a.csdMaxTarget),
        executorFeeAmount: BigInt(a.executorFeeAmount), validAfter: BigInt(a.validAfter), validBefore: BigInt(a.validBefore) };
      const tx = await writeContractAsync({ address: CSD_SETTLEMENT, abi: csdRefundAbi, functionName: "refundExpiredLock", args: [auth] });
      await publicClient!.waitForTransactionReceipt({ hash: tx });
      saveTrade({ ...t, releaseTx: tx, status: "failed" }); readUsdc();
      setBanner({ kind: "ok", text: `Refunded ${fmtUsdc(BigInt(t.usdcAmount))} USDC.`, links: [{ href: etherscanTx(tx), label: "Transaction" }] });
    } catch (e) { setBanner({ kind: "danger", text: errText(e) }); }
    finally { setBusy(null); }
  }

  async function sendCsd() {
    const to = sendTo.trim().replace(/^0x/, "").toLowerCase(), v = parseCsd(sendAmt);
    if (!/^[0-9a-f]{40}$/.test(to)) { setBanner({ kind: "danger", text: "A CSD address is 40 hexadecimal characters." }); return; }
    if (v <= 0n) { setBanner({ kind: "danger", text: "Enter an amount to send." }); return; }
    setBusy("Sending…");
    try {
      const txid = await csd.send(("0x" + to) as Hex, v);
      setSendTo(""); setSendAmt("");
      setBanner({ kind: "ok", text: `Sent ${fmtCsd(v)} CSD.`, links: csdTxLink(txid) ? [{ href: csdTxLink(txid), label: "CSD transaction" }] : [] });
    } catch (e) { setBanner({ kind: "danger", text: errText(e) }); }
    finally { setBusy(null); }
  }

  const asks = m ? m.asks : [];
  const bids = m ? m.bids : [];
  const cum = (rows: { csd: bigint }[], i: number) => rows.slice(0, i + 1).reduce((s, r) => s + r.csd, 0n);
  const maxCum = [cum(asks, asks.length - 1), cum(bids, bids.length - 1)].reduce((a, b) => (a > b ? a : b), 1n);
  const row = (l: { price: bigint; csd: bigint }, i: number, s: Side, rows: typeof asks) => {
    const c = cum(rows, i);
    return (
      <button key={`${s}-${i}`} className="book-row" data-side={s === "buy" ? "buy" : "sell"} style={{ ["--depth" as any]: `${Number((c * 1000n) / maxCum) / 10}%` }}
        onClick={() => { setSide(s === "sell" ? "buy" : "sell"); setAmount(formatUnits(c, 8)); setJustDone(null); window.location.hash = "trade"; }}
        title={s === "sell" ? `Buy ${fmtCsd(c)} CSD` : `Sell ${fmtCsd(c)} CSD`}>
        <span className={s}>{fmtPx(l.price)}</span>
        <span>{fmtCsd(l.csd, 2)}</span>
        <span className="muted">{fmtUsdc((l.price * l.csd) / 100_000_000n)}</span>
      </button>
    );
  };

  const wrongChain = isConnected && chainId !== CHAIN_ID;
  const mid = m?.bestAsk != null && m?.bestBid != null ? (m.bestAsk + m.bestBid) / 2n : m?.bestAsk ?? m?.bestBid ?? null;
  // Depth: how much can be traded before the price moves 2% or 10%, over every maker. A pool's price
  // after buying x of its C CSD is P·(C/(C−x))², after selling x is P·(C/(C+x))², so each pool's
  // share has a closed form; a pool already past the mark adds nothing. (Sells are counted in the
  // USDC they bring.)
  const depth = useMemo(() => {
    if (!m || !mid || mid <= 0n) return null;
    const M = Number(mid) / 1e6, at = (pct: number) => {
      let buyCsd = 0, sellUsdc = 0;
      for (const x of m.makers) {
        try {
          if (x.sell && (x.proven || !m.provenOn.sell)) {
            const p = poolOf(x.sell), C = Number(p.csd) / 1e8, P = Number(midPrice(p)) / 1e6, T = M * (1 + pct);
            const h = held.get(x.addr.toLowerCase()), has = h?.signed === true && h.csd != null ? Number(h.csd) / 1e8 : Infinity; // (nor more than the maker holds)
            if (P < T) buyCsd += Math.min(C * (1 - Math.sqrt(P / T)), C / 2, has); // (a pool sells at most half its CSD in one go)
          }
          if (x.buy && (x.proven || !m.provenOn.buy)) {
            const p = poolOf(x.buy), C = Number(p.csd) / 1e8, P = Number(midPrice(p)) / 1e6, T = M * (1 - pct);
            const has = held.get(x.addr.toLowerCase())?.usdc;
            if (P > T) { const q = C * (Math.sqrt(P / T) - 1); sellUsdc += Math.min(Number(quoteSell(p, BigInt(Math.round(q * 1e8)))) / 1e6, has != null ? Number(has) / 1e6 : Infinity); }
          }
        } catch {}
      }
      return { buyCsd, sellUsdc };
    };
    return { two: at(0.02), ten: at(0.10) };
  }, [m, mid]);
  // The last 24 hours, from the same verified trades as the chart: volume in USDC, and the change
  // from the price going into the day to the latest trade
  const day = useMemo(() => {
    if (!m) return null;
    const since = Date.now() / 1000 - 86400, ts = [...m.recent].sort((a, b) => a.at - b.at);
    const inDay = ts.filter(t => t.at >= since);
    const volume = inDay.reduce((s, t) => s + BigInt(t.usdcAmount), 0n);
    const before = [...ts].reverse().find(t => t.at < since) ?? inDay[0];
    const last = inDay[inDay.length - 1];
    const change = before && last && before !== last && BigInt(before.price) > 0n ? Number((BigInt(last.price) - BigInt(before.price)) * 10_000n / BigInt(before.price)) / 100 : null;
    return { volume, change, trades: inDay.length };
  }, [m]);
  // A trade that moves the price a lot (a big one against a thin pool) is said plainly before it's
  // made: how far it moves the price, and what you pay on average against the price now
  const impact = (() => {
    if (!execution || !mid || mid <= 0n) return null;
    const moved = Number(((side === "buy" ? execution.after - mid : mid - execution.after) * 10_000n) / mid) / 100;
    const vsNow = Number(((side === "buy" ? execution.avg - mid : mid - execution.avg) * 10_000n) / mid) / 100;
    return moved >= 10 ? { moved, vsNow } : null;
  })();

  // Liquidity, counted from the chains: each maker's USDC at its Ethereum address (if it buys CSD) and
  // the CSD at the addresses it has signed for (if it sells it). Nothing an offer merely says counts.
  // The count (`countHeld`) fills `held`; the book and the prices follow it at once, and so do the
  // figures here, which are the funds behind the offers that count. After a count with a failed
  // read the next one comes in 20 seconds, not two minutes.
  const [counted, setCounted] = useState(false);
  const marketRef = useRef(m); marketRef.current = m;
  const makersKey = m?.all.map(x => `${x.addr}:${x.sell?.objectHash ?? ""}:${x.buy?.objectHash ?? ""}`).join() ?? "";
  useEffect(() => {
    if (!makersKey || !publicClient) return;
    let gone = false, timer: ReturnType<typeof setTimeout> | undefined;
    const node = independentNode ?? csdNode(`${CSD_MM_URL}/api/csd`);
    const again = async () => {
      const mk = marketRef.current;
      const whole = mk ? await countHeld(mk.all, a => publicClient.readContract({ address: CSD_USDC, abi: usdcPermitAbi, functionName: "balanceOf", args: [a] }) as Promise<bigint>, node, () => gone).catch(() => false) : true;
      if (gone) return;
      setM(prev => prev ? marketOf(prev.all, prev.recent) : prev);
      setCounted(true);
      timer = setTimeout(again, whole ? 120_000 : 20_000);
    };
    again();
    return () => { gone = true; clearTimeout(timer); };
  }, [makersKey, publicClient]);
  // `sellers` and `buyers` are the makers each figure is counted at. A side is null while a read
  // behind it has failed with nothing read before: unknown, and shown as that.
  const liq = useMemo(() => {
    if (!m || !counted) return null;
    let usdc: bigint | null = 0n, csd: bigint | null = 0n, sellers = 0, buyers = 0, maxTrade: bigint | null = null;
    for (const x of m.all) {
      const h = held.get(x.addr.toLowerCase()); if (!h) continue; // (a maker seen since the last count: the next one has it)
      for (const side of ["sell", "buy"] as const) {
        const o = x[side], st = standing(x, side);
        if (!o || st === "empty" || st === "unsigned") continue;
        try { const t = BigInt(o.payload?.maxTradeUsdc ?? 0); if (t > 0n && (maxTrade === null || t > maxTrade)) maxTrade = t; } catch {}
        if (side === "sell") { sellers++; csd = st === "unknown" || csd === null || h.csdOnce == null ? null : csd + h.csdOnce; }
        else { buyers++; usdc = st === "unknown" || usdc === null ? null : usdc + (h.usdc ?? 0n); }
      }
    }
    return { usdc, csd, sellers, buyers, maxTrade };
  }, [m, counted]);
  const liqValue = liq && liq.usdc !== null && liq.csd !== null && mid !== null ? liq.usdc + liq.csd * mid / 100_000_000n : null; // in USDC (6 decimals)
  const atMakers = (n: number) => `at ${n} market maker${n === 1 ? "" : "s"}`;
  const compact = (v: bigint) => { const n = Number(v) / 1e6; return n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : n.toFixed(0); };

  const done = justDone ? mine.find(t => t.authHash === justDone) ?? null : null;
  const arrived = done ? (done.side === "buy" ? done.status === "done" || !!done.unconfirmed : done.status === "done") : false;
  const balanceLine = !isConnected ? null : side === "buy"
    ? (usdcBal === null ? null : `You have ${fmtUsdc(usdcBal)} USDC`)
    : csd.ready && csd.loaded ? `You have ${fmtCsd(csd.balance)} CSD` : null;

  const notices = (
    <>
      {!CSD_ENABLED && (
        <div className="banner banner-warn"><strong className="warn">Coming soon</strong><span className="muted">The CSD/USDC market isn't live yet.</span></div>
      )}
      {mErr && <div className="banner banner-danger"><strong className="danger">Offline</strong><span className="muted">Retrying…</span></div>}
      {banner && (
        <div className={`banner banner-${banner.kind === "danger" ? "danger" : banner.kind}`} role="status">
          <span>{banner.text}{banner.links?.map(l => <span key={l.href}>{" "}<a href={l.href} target="_blank" rel="noreferrer">{l.label}</a></span>)}</span>
          <button className="link-btn" style={{ marginLeft: "auto" }} onClick={() => setBanner(null)}>Dismiss</button>
        </div>
      )}
    </>
  );

  const trade = done ? (
    <section className="cv-main cv-done" aria-live="polite">
      <span className={arrived ? "cv-status cv-status-ok" : "cv-status"}>
        {arrived && <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 8.5l3 3 7-7" /></svg>}
        {arrived ? "Received" : "On its way"}
      </span>
      <h1 className="cv-sentence">You {done.side === "buy" ? "bought" : "sold"} <strong>{fmtCsd(BigInt(done.csdAmount))} CSD</strong> for <strong>{fmtUsdc(BigInt(done.usdcAmount))} USDC</strong>.</h1>
      <div className="cv-act">
        <button className="btn cv-go cv-go-dark" onClick={() => { setJustDone(null); setSide(done.side); }}>{done.side === "buy" ? "Buy more" : "Sell more"}</button>
        {/* the final receipt once it's out; until then the trade's signed order, whose record on AON
            already links the offer, the maker's answer and the payment, and gains the receipt */}
        {(done.receipt ?? done.aonAuth) && <a className="cv-receipt" href={aonLink((done.receipt ?? done.aonAuth)!)} target="_blank" rel="noreferrer">Receipt</a>}
      </div>
    </section>
  ) : (
    <section className="cv-main" aria-label="Trade">
      <div className="cv-pills" role="radiogroup" aria-label="Buy or sell">
        <button role="radio" aria-checked={side === "buy"} className={side === "buy" ? "on" : ""} onClick={() => setSide("buy")}>Buy CSD</button>
        <button role="radio" aria-checked={side === "sell"} className={side === "sell" ? "on" : ""} onClick={() => setSide("sell")}>Sell CSD</button>
      </div>
      <label htmlFor="csd-amount" className="cv-sentence">
        <span>{side === "buy" ? "I want" : "I want to sell"}</span>{" "}
        <span className="cv-amount-wrap" data-value={amount || "0"}>
          <input id="csd-amount" className="cv-amount" inputMode="decimal" autoComplete="off" value={amount} placeholder="0" size={1}
            onChange={e => setAmount(e.target.value.replace(",", "."))} />
        </span>{" "}
        <span>CSD.</span>
      </label>
      <p className="cv-quote" aria-live="polite">{preview ? `for ${fmtUsdc(side === "buy" ? preview.total : preview.usdc)} USDC.` : "\u00a0"}</p>
      {problem && <p className="cv-problem danger" role="alert">{problem}</p>}
      {!problem && impact && execution && mid && (
        <p className="cv-problem warn" role="alert">
          This moves the price {impact.moved.toFixed(0)}%. You {side === "buy" ? "pay" : "get"} {fmtPx(execution.avg)} per CSD on average, against {fmtPx(mid)} now.
        </p>
      )}
      <div className="cv-act">
        {!isConnected ? (
          <ConnectWallet className="btn cv-go" label="Connect wallet" />
        ) : (
          <button className="btn cv-go" onClick={side === "buy" ? buy : sell}
            disabled={!!busy || !CSD_ENABLED || wrongChain || (csd.ready && (!preview || !!problem))}>
            {busy ?? (wrongChain ? "Switch to Ethereum" : !csd.ready ? "Open your CSD wallet" : (side === "buy" ? "Buy" : "Sell") + (impact ? " anyway" : ""))}
          </button>
        )}
        <span className="cv-trust">{side === "buy" ? "The seller is paid only once your CSD arrives." : "Your CSD only leaves once your USDC is held for you."}</span>
      </div>
      {balanceLine && (
        <p className="cv-balance">{balanceLine}
          {side === "sell" && csd.ready && csd.balance > csdFee && <>{" "}<button className="link-btn" onClick={() => setAmount(formatUnits(csd.balance - csdFee, 8))}>Sell all</button></>}
        </p>
      )}
    </section>
  );

  const wallet = (
    <aside className="card cv-wallet" aria-label="Your wallet">
      <h2 className="cv-label">Your wallet</h2>
      {!isConnected ? (
        <p className="muted">Connect a wallet to see it.</p>
      ) : !csd.ready ? (
        <div className="col" style={{ gap: 12 }}>
          <p className="muted">Your CSD wallet is created from your Ethereum wallet, so it's yours on any device.</p>
          <label className="check"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} /><span>Remember on this device</span></label>
          <button className="btn" onClick={() => csd.setup(remember).catch(e => setBanner({ kind: "danger", text: errText(e) }))} disabled={!!busy}>Open CSD wallet</button>
        </div>
      ) : (
        <div className="col" style={{ gap: 14 }}>
          <div className="row-between cv-bal"><span className="muted">CSD</span><span>{csd.loaded ? fmtCsd(csd.balance + unconfirmed) : "…"}</span></div>
          {unconfirmed > 0n && <div className="faint" style={{ marginTop: -8 }}>{fmtCsd(unconfirmed)} spendable after the next CSD block</div>}
          {incoming > 0n && <div className="faint" style={{ marginTop: -8 }}>+{fmtCsd(incoming)} CSD arriving</div>}
          <div className="row-between cv-bal"><span className="muted">USDC</span><span>{usdcBal === null ? "…" : fmtUsdc(usdcBal)}</span></div>
          {usdcIncoming > 0n && <div className="faint" style={{ marginTop: -8 }}>+{fmtUsdc(usdcIncoming)} USDC arriving</div>}
          <details>
            <summary className="link-btn" style={{ cursor: "pointer" }}>Receive CSD</summary>
            <div className="col" style={{ gap: 6, marginTop: 10 }}>
              <button className="link-btn mono" style={{ fontSize: 13, wordBreak: "break-all", textAlign: "left" }} title="Copy"
                onClick={() => { navigator.clipboard?.writeText(csd.main!.addr20.slice(2)); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
                {csd.main!.addr20.slice(2)}
              </button>
              <span className="faint">{copied ? "Copied" : "Your CSD address. Tap to copy."}</span>
            </div>
          </details>
          <details>
            <summary className="link-btn" style={{ cursor: "pointer" }}>Send CSD</summary>
            <div className="col" style={{ gap: 8, marginTop: 10 }}>
              <input value={sendTo} onChange={e => setSendTo(e.target.value)} placeholder="CSD address (40 characters)" autoComplete="off" spellCheck={false} />
              <div className="field-unit"><input inputMode="decimal" value={sendAmt} onChange={e => setSendAmt(e.target.value.replace(",", "."))} placeholder="0.00" /><span className="unit">CSD</span></div>
              {/* Max: all of it that can be sent now, less the network fee (0.001 CSD) */}
              <div className="row-between faint" style={{ fontSize: 13 }}>
                <span>{fmtCsd(csd.balance > csdFee ? csd.balance - csdFee : 0n)} CSD can be sent now</span>
                <button type="button" className="link-btn" disabled={csd.balance <= csdFee} onClick={() => setSendAmt(formatUnits(csd.balance - csdFee, 8))}>Max</button>
              </div>
              <button className="btn-secondary" onClick={sendCsd} disabled={!!busy}>Send</button>
            </div>
          </details>
          <p className="faint">Your keys, in this browser. Only you can move it. <Link href="/docs/#csd-wallet">How it works</Link></p>
          <button className="link-btn faint" style={{ justifySelf: "start" }} onClick={csd.forget}>Forget on this device</button>
          {csd.error && <div className="danger" style={{ fontSize: 14 }}>CSD network unreachable</div>}
        </div>
      )}
    </aside>
  );

  const yourTrades = mine.length > 0 && (
    <section className="card cv-trades" aria-label="Your trades">
      <h2 className="cv-label">Your trades</h2>
      <table className="tbl"><tbody>
        {mine.slice(0, 15).map(t => (
          <tr key={t.authHash}>
            <td className={t.status === "failed" && !t.releaseTx ? "muted" : t.side}>{t.status === "failed" && !t.releaseTx ? "Not traded" : t.side === "buy" ? "Bought" : "Sold"}</td>
            <td>{fmtCsd(BigInt(t.csdAmount))} CSD</td>
            <td>{fmtUsdc(BigInt(t.usdcAmount))} USDC</td>
            <td className="muted">{t.status === "pending" ? "Pending" : new Date(t.at).toLocaleDateString()}</td>
            <td>{t.side === "buy" && t.status === "pending" && t.authorization && (t.lockedUntil ? Date.now() / 1000 > t.lockedUntil + 60 : Date.now() - t.at > (10 + 5 * Number(t.authorization.minConfirmations) + 2) * 60_000)
              ? <button className="link-btn" onClick={() => refund(t)} disabled={!!busy} title="The market maker didn't deliver in time. Take your USDC back (costs a little ETH).">Refund</button>
              : t.side === "sell" && t.status === "pending" && t.csdTxid && Date.now() - t.at > 10 * 60_000
              ? <button className="link-btn" onClick={() => claim(t)} disabled={!!busy} title="The market maker hasn't released it. Claim the USDC yourself with a proof of your CSD payment (costs a little ETH).">Claim</button>
              : t.status !== "failed" && (t.receipt ?? t.aonAuth) ? <a href={aonLink((t.receipt ?? t.aonAuth)!)} target="_blank" rel="noreferrer">Receipt</a>
              : (t.releaseTx ?? t.lockTx) && <a href={etherscanTx((t.releaseTx ?? t.lockTx)!)} target="_blank" rel="noreferrer">Transaction</a>}</td>
          </tr>
        ))}
      </tbody></table>
    </section>
  );

  const market = (
    <>
      {liq && (liq.sellers > 0 || liq.buyers > 0) && (
        <section className="cv-liquidity" aria-label="Liquidity">
          <div className="cv-label">Liquidity, counted on chain</div>
          {liqValue !== null && <div className="cv-liq-total">{fmtUsdc(liqValue)} USDC</div>}
          <dl className="cv-liq-sides">
            <div>
              <dt className="stat-label">CSD for sale</dt>
              <dd className="stat num">{liq.sellers === 0 ? "None" : liq.csd === null ? "—" : <>{fmtCsd(liq.csd, 0)} CSD</>}</dd>
              <dd className="cv-liq-who">{liq.sellers === 0 ? "No market maker is selling right now" : liq.csd === null ? "Couldn't be read just now. Trying again." : atMakers(liq.sellers)}</dd>
            </div>
            <div>
              <dt className="stat-label">USDC to buy CSD</dt>
              <dd className="stat num">{liq.buyers === 0 ? "None" : liq.usdc === null ? "—" : <>{fmtUsdc(liq.usdc)} USDC</>}</dd>
              <dd className="cv-liq-who">{liq.buyers === 0 ? "No market maker is buying right now" : liq.usdc === null ? "Couldn't be read just now. Trying again." : atMakers(liq.buyers)}</dd>
            </div>
            {liq.maxTrade !== null && (
              <div>
                <dt className="stat-label">Largest single trade</dt>
                <dd className="stat num">{fmtUnits(liq.maxTrade, 6, 0)} USDC</dd>
              </div>
            )}
          </dl>
          <p className="cv-liq-parts">Held at the market makers&apos; own addresses.</p>
        </section>
      )}
      <div className="market-bar">
        <MarketTabs active="CSD-USDC" />
        <div className="market-stats">
          <div><div className="stat-label">Price</div><div className="stat">{mid !== null ? fmtPx(mid) : "—"}</div></div>
          <div><div className="stat-label">Best bid</div><div className="stat buy">{m?.bestBid != null ? fmtPx(m.bestBid) : "—"}</div></div>
          <div><div className="stat-label">Best ask</div><div className="stat sell">{m?.bestAsk != null ? fmtPx(m.bestAsk) : "—"}</div></div>
          <div><div className="stat-label">24h change</div><div className={"stat" + (day?.change != null ? (day.change >= 0 ? " buy" : " sell") : "")}>{day?.change != null ? `${day.change >= 0 ? "+" : ""}${day.change.toFixed(1)}%` : "—"}</div></div>
          <div title={day ? `${day.trades} trade${day.trades === 1 ? "" : "s"} in the last 24 hours` : undefined}><div className="stat-label">24h volume</div><div className="stat">{day ? `${fmtUsdc(day.volume)} USDC` : "—"}</div></div>
          <div><div className="stat-label">Market makers</div><div className="stat">{m ? m.makers.length : "—"}</div></div>
        </div>
      </div>

      {m && <PriceChart trades={m.recent} />}

      <div className="exchange-grid two-col">
        <section className="card" aria-label="Order book" style={{ padding: "18px 14px" }}>
          <h2 className="cv-label" style={{ margin: "0 6px 12px" }}>Order book</h2>
          <div className="book-head"><span>Price (USDC)</span><span>Size (CSD)</span><span>Total (USDC)</span></div>
          {!m ? <div className="book-empty">{mErr ? "Unavailable right now." : "Loading the book…"}</div> : (
            <>
              <div className="book-side book-asks">{[...asks].map((l, i) => ({ l, i })).reverse().map(({ l, i }) => row(l, i, "sell", asks))}</div>
              <div className="book-spread">
                <span className="last">{mid !== null ? fmtPx(mid) : "—"}</span>
              </div>
              <div className="book-side">{bids.map((l, i) => row(l, i, "buy", bids))}</div>
              {depth && (
                <table className="tbl cv-depth" title="How much can be traded, across all market makers, before the price moves this far">
                  <thead><tr><th>Moves the price</th><th>Buying</th><th>Selling</th></tr></thead>
                  <tbody>
                    <tr><td>2%</td><td>{fmtCsd(BigInt(Math.floor(depth.two.buyCsd * 1e8)), 0)} CSD</td><td>{fmtUsdc(BigInt(Math.floor(depth.two.sellUsdc * 1e6)))} USDC</td></tr>
                    <tr><td>10%</td><td>{fmtCsd(BigInt(Math.floor(depth.ten.buyCsd * 1e8)), 0)} CSD</td><td>{fmtUsdc(BigInt(Math.floor(depth.ten.sellUsdc * 1e6)))} USDC</td></tr>
                  </tbody>
                </table>
              )}
            </>
          )}
        </section>
        <section className="card" aria-label="Recent trades" style={{ padding: "18px 14px" }}>
          <h2 className="cv-label" style={{ margin: "0 6px 12px" }}>Recent trades</h2>
          <div className="book-head"><span>Price</span><span>Size (CSD)</span><span>Time</span></div>
          {!m || m.recent.length === 0 ? <div className="book-empty">No trades yet.</div> : m.recent.slice(0, 20).map((t, i) => (
            <div key={i} className="trade-row">
              <span className={t.side === "buy" ? "buy" : "sell"}>{fmtPx(BigInt(t.price))}</span>
              <span>{fmtCsd(BigInt(t.csdAmount), 2)}</span>
              <span className="muted">{new Date(t.at * 1000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</span>
            </div>
          ))}
        </section>
      </div>
    </>
  );

  return (
    <main className="cv-page">
      <div className="cv-views" role="tablist" aria-label="View">
        <a href="#trade" role="tab" aria-selected={view === "trade"} className={view === "trade" ? "on" : ""}>Trade</a>
        <a href="#market" role="tab" aria-selected={view === "market"} className={view === "market" ? "on" : ""}>Market{liqValue !== null && liqValue > 0n && <span className="cv-views-sub" title="Liquidity, counted on chain">{compact(liqValue)} USDC</span>}</a>
      </div>
      {notices}
      {view === "market" ? market : (
        <>
          <div className="cv-grid">
            {trade}
            {wallet}
          </div>
          {yourTrades}
        </>
      )}
    </main>
  );
}
