import Link from "next/link";

const hr = <hr style={{ margin: "34px 0", border: "none", borderTop: "1px solid #ddd" }} />;
const REPO_CSD = "https://github.com/intervalplace/aon-namespace-csd-usdc";

export default function About() {
  return (
    <main className="prose" style={{ maxWidth: 720, margin: "0 auto", padding: "56px 24px 24px" }}>

      <p className="prose-kicker" style={{ marginBottom: 12 }}>How it works</p>
      <h1 style={{ fontWeight: 600, lineHeight: 1.15, marginBottom: 14 }}>
        Execution no longer requires trust.
      </h1>
      <p className="muted">
        Covenant is a place to trade with no exchange behind it: no backend, no
        database and no custody. Its main market is CSD, the unit of the Compute
        Substrate network, against USDC on Ethereum. A second market, ETH/USDC,
        is an order book. Covenant is one example interface on AON: the offers
        and orders, the rules and the settlement contracts are open, and any
        other interface can use the same ones.
      </p>

      {hr}

      <h2>What it is</h2>
      <p className="muted">
        On a normal exchange you deposit funds, and the exchange keeps the book
        and the balances in its own database. On Covenant nothing is deposited.
        What you sign in your wallet is a message with exact terms: "I will pay
        20 USDC for 80 CSD, paid to this address of mine, and only for a limited
        time." That message is published to AON, a peer-to-peer network, and
        your funds stay in your own wallets.
      </p>
      <p className="muted" style={{ marginTop: 16 }}>
        A contract on Ethereum settles each trade. It moves funds only on the
        terms you signed, and only when the other side has done its part. Nobody
        in between holds anything.
      </p>

      {hr}

      <h2>Trading CSD</h2>
      <p className="muted">
        CSD lives on its own network, so it can&apos;t sit in an Ethereum wallet,
        and the two sides of a trade can&apos;t move in one transaction. You trade
        it with market makers. Each maker prices from its own pool: buying moves
        its price up, selling moves it down. The page finds every maker&apos;s
        signed offers on AON, shows them as one order book and sends your trade
        to the best price.
      </p>

      <h3 style={{ marginTop: 24 }}>Buying</h3>
      <p className="muted">
        You sign twice, both free: the trade and a USDC permit. You need no ETH.
        The market maker locks your USDC in the settlement contract and sends the
        CSD as soon as the lock is on Ethereum. The contract pays the maker only
        once it has proven, on Ethereum, that it paid you. If it never does, your
        USDC comes back to you.
      </p>

      <h3 style={{ marginTop: 24 }}>Selling</h3>
      <p className="muted">
        The market maker locks USDC for you in the contract first. The page
        checks that lock on Ethereum, then your CSD wallet pays, and the maker
        releases the USDC, usually within half a minute. If it ever doesn&apos;t,
        you take the USDC yourself with a proof of your payment. Your CSD never
        moves before the USDC is locked for you.
      </p>

      <h3 style={{ marginTop: 24 }}>Your CSD wallet</h3>
      <p className="muted">
        The page gives you a CSD wallet of your own. Its keys are made from a
        signature by your Ethereum wallet and stay in your browser, so neither
        Covenant nor a market maker can move your CSD.
      </p>

      <h3 style={{ marginTop: 24 }}>An open market</h3>
      <p className="muted">
        Anyone can be a market maker, with their own funds, by publishing signed
        offers on AON. There is no list of approved makers and nobody to ask. You
        never have to trust one: the rules above hold whoever it is. The Market
        view shows what the makers hold, counted on the two networks themselves:
        their USDC at their Ethereum addresses and the CSD at addresses they have
        signed for.{" "}
        <a href={`${REPO_CSD}/blob/main/docs/market-maker.md#quick-start-your-own-maker`} target="_blank" rel="noreferrer">Run a market maker ↗</a>
      </p>

      {hr}

      <h2>The ETH/USDC order book</h2>
      <p className="muted">
        <Link href="/eth">ETH/USDC</Link> works like the order book you know from
        any exchange, without the exchange. An order is a signed message: "I will
        sell up to 0.5 ETH at 3,010 USDC or better, for the next 24 hours." When
        two orders cross, the settlement contract checks both signatures and
        swaps the tokens directly between the two wallets in a single
        transaction. Either both sides move or neither does.
      </p>
      <ol style={{ paddingLeft: 22, color: "var(--muted)", lineHeight: 2.1, marginTop: 14 }}>
        <li>You sign two messages, with no gas: an authorization that caps what the order can spend, and the order itself.</li>
        <li>If your price crosses the book, the order fills right away, best prices first. Whatever doesn&apos;t fill waits as a limit order until it fills, you cancel it, or it expires after 24 hours.</li>
        <li>An executor, or you yourself, submits each matched fill to the settlement contract, which never fills an order past what you signed.</li>
      </ol>

      {hr}

      <h2>Security</h2>

      <h3 style={{ marginTop: 24 }}>What you sign is the limit</h3>
      <p className="muted">
        Every trade and every order is a signed message that fixes the market,
        the side, the amount, the price and an expiry. The contracts reject
        anything outside those bounds, so the worst case is exactly what you
        signed.
      </p>

      <h3 style={{ marginTop: 24 }}>No custody</h3>
      <p className="muted">
        Nothing is deposited with Covenant. In the order book, tokens move
        straight from seller to buyer at settlement, and your approval covers
        only what your open orders can use. In a CSD trade, USDC waits in the
        settlement contract for one of two things only: the proof that the CSD
        was paid, or the refund when it wasn&apos;t.
      </p>

      <h3 style={{ marginTop: 24 }}>Proof, not a bridge</h3>
      <p className="muted">
        Nothing is wrapped and nothing crosses over. The CSD you buy is paid on
        the Compute Substrate network itself, and the Ethereum contract checks
        that network&apos;s proof of work on its own, so a payment there can be
        proven to it. There is no bridge, no oracle and nobody whose word the
        contract takes.
      </p>

      <h3 style={{ marginTop: 24 }}>No operator</h3>
      <p className="muted">
        There is no company or server in the middle: nothing that holds your
        funds, approves your trades or can freeze an account. Offers and orders
        live on AON, the page does its work in your browser, and settlement is a
        public contract anyone can call. Neither settlement contract has an owner
        or admin functions, so nobody can pause, upgrade or redirect them.
      </p>
      <p className="muted" style={{ marginTop: 12 }}>
        This website is just one way in, and no interface can move your funds.
        What any interface could do is show you a bad trade to sign, which is why
        this one spells out your terms in plain words before you sign, and your
        wallet shows the exact values before you approve.
      </p>
      <p className="muted" style={{ marginTop: 12 }}>
        Every release of this site is also published on IPFS, where its
        address is a hash of the build itself, so nobody can change it or take
        it down. If this domain ever went away, the app would still be there.
        The footer shows which build you&apos;re running, and the release list in
        the source repository links each one to its IPFS address.
      </p>

      <h3 style={{ marginTop: 24 }}>Small on purpose</h3>
      <p className="muted">
        CSD trades are between 1 and 30 USDC for now. Covenant is experimental
        software and its settlement contracts have not been audited. Trade sizes
        you&apos;re comfortable losing.
      </p>

      {hr}

      <h2>What runs underneath</h2>
      <h3 style={{ marginTop: 24 }}>
        <a href="https://aon.network" target="_blank" rel="noreferrer">AON: Authorization Object Network ↗</a>
      </h3>
      <p className="muted">
        Every offer, order, trade and receipt is a signed, content-addressed
        object on AON, carried by every connected node. Anyone can run a market
        maker or an executor, and anyone can settle a trade that is ready. If
        this website disappeared tomorrow, those objects would still be on the
        network and could still be settled against the contracts.
      </p>

      {hr}

      <h2>Explore</h2>
      <div style={{ marginTop: 14 }}>
          {[
            ["AON Explorer", "https://explorer.aon.network", "View all objects on the live AON network"],
            ["AON on GitHub", "https://github.com/intervalplace/aon", "Node, SDK, namespaces"],
            ["Run a market maker", `${REPO_CSD}/blob/main/docs/market-maker.md#quick-start-your-own-maker`, "Sell or buy CSD with your own funds, in four steps"],
            ["Covenant on GitHub", "https://github.com/intervalplace/covenant-v2", "This interface, its releases, and how to check one"],
            ["@covenantmarket on X", "https://x.com/covenantmarket", "The only official account: releases, release CIDs, status"],
          ].map(([label, href, desc]) => (
            // side by side where there is room, the description under its link on a phone
            <div key={href} style={{ display: "flex", flexWrap: "wrap", gap: "2px 24px", marginBottom: 12 }}>
              <a href={href} target="_blank" rel="noreferrer" style={{ flex: "0 0 250px", whiteSpace: "nowrap" }}>{label} ↗</a>
              <span className="muted" style={{ flex: "1 1 260px" }}>{desc}</span>
            </div>
          ))}
      </div>

      <p className="prose-kicker" style={{ marginTop: 40 }}>
        <Link href="/">← Back to trading</Link>{"  "}<Link href="/docs" style={{ marginLeft: 18 }}>Docs</Link>
      </p>
    </main>
  );
}
