# Releases

Every release is the same build in two places: [covenant.market](https://covenant.market)
and IPFS. Open a release by its CID through any IPFS gateway, e.g.
`https://<CID>.ipfs.dweb.link`, or a local IPFS node: `ipfs://<CID>`.
A CID can only ever serve that exact build. See [TRUST.md](TRUST.md) for how
to check one.

**CSD/USDC settlement contract (Ethereum mainnet, from v1.1.0):** `0x8863f0c477a30bb5a2077c813f42250d7fbefcb9` ([Etherscan](https://etherscan.io/address/0x8863f0c477a30bb5a2077c813f42250d7fbefcb9)), no owner; source in [aon-namespace-csd-usdc](https://github.com/intervalplace/aon-namespace-csd-usdc).

**Settlement contract (Ethereum mainnet):** `0x2b563632192BD8Ccace85aEF14a33607C3a0193D` ([Etherscan](https://etherscan.io/address/0x2b563632192BD8Ccace85aEF14a33607C3a0193D)). Deployed in tx `0x66e21e58af57729393cf60bf7cd8efca50e8fd94d382382c8fdc3e34c5fb2bf3`.

| Version | CID | Commit | Date | Notes |
|---|---|---|---|---|
| v1.1.24 | `bafybeif2s7hojbf5scdzsk2jagd7cpfauxwd6nwpk7tbldfsa47magvs5y` | `f5e5f13a6076` | 2026-12-14 | CSD/USDC: the CSD wallet pays 0.001 CSD a payment, what a node asks by default under the network's new rules (and fine before them), and leaves change under 0.0001 to the fee; Sell all and Max count the same fee. |
| v1.1.23 | `bafybeicr25yqxuhh2x5wajy2wecas2vfvpogahlqermvnvwme6hx4l37pi` | `43af95622ffa` | 2026-12-10 | CSD/USDC: an offer counts only with funds behind it. Offers from a maker that does not hold the CSD or USDC for its own smallest trade are left out of the book, the prices, the count of market makers and routing; a trade larger than what a maker holds is not sent to it. Where holdings can't be read, offers stay. How it works is rewritten with CSD/USDC first. |
| v1.1.22 | `bafybeig7j6uqm2zsebk6ytpewqoffubtn2tpufclntoaxoua2tpmrhnyji` | `90e40924d1c4` | 2026-12-10 | Liquidity, counted on chain: whole CSD amounts show whole (1,000 CSD showed as "1,"); a maker's CSD counts while it splits its own coins; a read that fails says so instead of counting as 0; labelled figures for each side, with how many market makers each is counted at. |
| v1.1.21 | `bafybeib2v4p5qbtpehiir2n2nggelj5j6sfksakjemacipqa76ymvbvo5q` | `f6298807cab3` | 2026-11-08 | CSD/USDC: the chart has an All range, from every trade checked on Ethereum; a trade under the best maker's smallest size says so instead of going to a dearer maker. |
| v1.1.20 | `bafybeihj3w2foy7ufmspgyz5a3yxlnzwu76rc5ma7vdecqauqjh52j62gu` | `29efe6b72e39` | 2026-11-07 | Liquidity, counted on chain: makers' USDC on Ethereum and the CSD at addresses they've signed for, on the Market page and beside its tab. |
| v1.1.19 | `bafybeiaagkx444xtehi4lsdegnjjydnlpsuqiwcetc4u4qqoigsqwez2pe` | `f5ee9d4979bf` | 2026-11-05 | Receipt on a finished trade from the first second: the trade's signed order on AON, then the final receipt once it's out. |
| v1.1.18 | `bafybeihwvlbxlyigx7j5ycz3xp6qdcbqhbkixsjqsds2voo4grabvcvyr4` | `c48f97c7a950` | 2026-11-05 | CSD/USDC is the front page; ETH/USDC moves to /eth/. |
| v1.1.17 | `bafybeie35quhixieqnv4d5yx7j3mtxj2ubpkp4g4bqfzofwxj5owmevqgi` | `8e9a1163fb3b` | 2026-11-05 | CSD trading as one sentence and one button; after a trade, only what happened. Book, chart and recent trades move to Market. |
| v1.1.16 | `bafybeiax4lzrdgv4s7c3vlpqysoyzf2uitqmza2fdurug6r4tpco5ufdcq` | `0027f056ff56` | 2026-11-04 | Connect wallet works with several wallet extensions installed (each announces itself; with more than one you pick), and a click never silently does nothing: without a wallet the menu says what to do, and errors show. |
| v1.1.15 | `bafybeih4bhn4vwzuu6yarmfpf5e6rs7k3ya4sptr6yzhitqfselgldbdea` | `53b664b6f44c` | 2026-11-01 | CSD/USDC: a new market maker gets trades up to 5 USDC when it has the best price, and shows in the book, so it can be proven without other makers stepping aside. |
| v1.1.14 | `bafybeihxfrnvbh2hq3hwbhqafiavrede72oq7b3vdia7ndqtntos74bjhy` | `8fa0478d10ef` | 2026-11-01 | CSD/USDC: market depth under the order book (2% and 10%, over every maker); the CSD wallet falls back to the independent CSD node if the market maker's proxy is down. |
| v1.1.13 | `bafybeihrv45km2jbkauwwh2mqlyooolnrteuhmzs4j36f22fwryqhhppry` | `0fe6c6c83301` | 2026-11-01 | CSD/USDC: 24h volume and 24h change, from verified trades; the stats wrap into two rows on phones. |
| v1.1.12 | `bafybeicu2vixhozuapp4e3mphvfff2vkjv6zoqesxevdcidxgfjxy73lwq` | `16e89f4baa28` | 2026-11-01 | CSD/USDC: the chart has a price axis, the latest price, and each trade's details on hover. |
| v1.1.11 | `bafybeigrt2twfvd3kz22pdzbgn55a3n7poa5ec2modyivm7bjbcmkxwdqq` | `370ba91bec18` | 2026-11-01 | Works with Brave's built-in wallet on Android (the site crashed on load there). |
| v1.1.10 | `bafybeifftwebnrs6dq27abrosmwi6gp7knjwgotxf3j3u2tpyufl3nm7ci` | `2486e2fd26dd` | 2026-11-01 | CSD wallet: Send has a Max button (all that can be sent now, less the network fee). |
| v1.1.9 | `bafybeib43dtbyzh242makyjlel77t2gqj26bmqp4buzwevkyksquztzgii` | `8d6193cf12f5` | 2026-11-01 | CSD/USDC: a trade that moves the price 10% or more says so before it's made (how far, and your average against the price now). |
| v1.1.8 | `bafybeig35dox66fcescsnqzdbymciaseulmuzkfnx4vtstna2xbvnyqwai` | `ccbb9bb05eff` | 2026-11-01 | A page cached from an earlier release no longer crashes (earlier releases' scripts stay available, and it reloads once if needed); other errors show what failed. |
| v1.1.7 | `bafybeiej4momb56cpntbowxrydiqtatmpi4qofdjcx5zpv4jlwcekk7goq` | `7c8b276d72f7` | 2026-10-31 | CSD/USDC: the chart shows real trades (checked on Ethereum) over 24 hours or 7 days, instead of makers' quoted prices. |
| v1.1.6 | `bafybeidwnbtpug3ebjovcjtwx2tyk2zktaca5b73upw4wdcqkh7idtisvy` | `06503b869e11` | 2026-10-31 | CSD/USDC: buys show in Recent trades when they happen (USDC locked on Ethereum, the maker's signed CSD payment in a CSD block), not when the maker settles. |
| v1.1.5 | `bafybeihebx5kf53ri5ayob7f63fqzqqveakvdy5l4gc3ylxhbsdhpfbzpe` | `e18e72f697b9` | 2026-10-31 | CSD/USDC: opening your CSD wallet on a new device finds all your CSD, also past addresses left unused by buys that didn't happen. |
| v1.1.4 | `bafybeibvldv7fohqbyxcxxredp52eclchjb2nvkcdj3us4fbqjigco4a6e` | `1811720c8e92` | 2026-10-31 | CSD/USDC: a buy's CSD shows in your balance within seconds, as unconfirmed (the market maker's published payment, checked against an independent CSD node); a sale's USDC shows as arriving; a seller's own claim includes enough blocks for the contract. |
| v1.1.3 | `bafybeidscppbevpjri4cmjncsdc2ubu3ujmiwde3buucefvqxu7fmubjzu` | `a7bf8191ac73` | 2026-10-31 | CSD/USDC: a sale shows as sold as soon as Ethereum has it final (the page checks a few times); plainer wording if a market maker doesn't release. |
| v1.1.2 | `bafybeibnmsjuxxb2xfxbjj2vw3qlb72tvonakfzgujgfirudvbjtp3u3hy` | `9112021a4175` | 2026-10-31 | CSD/USDC: a price chart from the market makers' signed offers, the average price and the price after your trade, step-by-step progress, and declined trades shown as "Not traded". |
| v1.1.1 | `bafybeif7d3cgt3jkjorfamfff6wdyypgolk3vh7whhlz7xi2udbgzisble` | `de3b7c5fa7a0` | 2026-10-31 | CSD/USDC: says when a trade is below the smallest or above the largest size; a rejected lock only skips the market maker for two minutes. |
| v1.1.0 | `bafybeiafwya5ikenzl5hypkvqxw5p5c67q5q7wq7w262blgqtsw6mc2z7a` | `fc4202eb849d` | 2026-10-30 | CSD/USDC: trade Compute Substrate (its own chain, no smart contracts) for USDC on Ethereum, wallet to wallet, through an open market of makers on AON. The ETH pair now trades against USDC. |
| v1.0.4 | `bafybeie27whot7pc6r2r4t6jeia6zx5vby6ckttzc3wjjp5hkmjoqxx3ga` | `b9cd061764b2` | 2026-10-25 | Approves exact amounts (the order plus your other open orders), never unlimited. Trades older than a week stay in Recent trades and Trade history. |
| v1.0.3 | `bafybeihgyrttb6duurrh6iksp7no4yz2mea3ubfprdb4olf4jvwlmn7dbq` | `dbe49f006582` | 2026-10-16 | Links the official @covenantmarket account in the footer and on the About page. |
| v1.0.2 | `bafybeihmbe3qm36sdmtp3t4qmbahrtiqzffkimnfq3gm4npghjvg45c5ya` | `180a5fb41481` | 2026-10-16 | After a trade settles, the message says so and links the Ethereum transaction and the AON receipt. |
| v1.0.1 | `bafybeiev75crxbykzvjzhoesblehpl54yqkkrcrlbpp3iah5pngv75arpq` | `a675dee4ce01` | 2026-10-16 | Accepts decimal commas in price and amount; keeps 0.002 ETH for gas when selling (was 0.01). |
| v1.0.0 | `bafybeifbmybmztbqkkolzfchwq432jbjpzjjtvkx3oiqiexejtxbkizywe` | `56891a85072c` | 2026-10-16 | First release. ETH/USDT on Ethereum mainnet. |
