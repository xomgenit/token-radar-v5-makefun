# token-radar-v5-makefun

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/xomgenit/token-radar-v5-makefun/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/xomgenit/token-radar-v5-makefun/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Launch Radar v5 — a token launch radar for make.fun's token-radar-01 bounty ($1,325 in USDC). It reads the sealed DefiLlama snapshot, prices every pre-token protocol off the tokens that already trade, and prints each rank with its bootstrap range. A value or odds term is kept only when two of three held-out tests improve (leave-one-out, walk-forward, ten-fold); control terms that must not help are run through the same ladder and refused in public. Implied value = launch value × launch odds, with P25–P75 bands whose out-of-sample cover is published. Farm plans split the drop over the whole TVL by counted dollar-days, so most are honest SKIPs, and every plan is also netted at the band's low end. The dashboard refits the value curve in the browser from the embedded peer table and shows it agrees with the board.

Measured on the sealed snapshot (92 traded peers, 446 dated odds peers, 198 board rows): value model log10 cap = 4.405 + 0.352·log TVL − 0.396·log years listed (ridge λ=1) — leave-one-out miss ×2.93, walk-forward ×1.97, ten-fold ×3.25, 51.1% within ×3 held out; P25–P75 cover 51.1% LOO / 60.0% walk-forward against a stated 50%. Odds model Brier 0.188 LOO / 0.217 walk-forward against a 0.248 base-rate Brier. Farm verdicts at the default $5K ticket, 10% drop share, 12-week horizon: 24 FARM / 84 MARGINAL / 90 SKIP. Two runs of the program write the same bytes.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=x90fkarn&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
