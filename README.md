# Solana Washout Rider

![make.fun](https://make.fun/badge/u-vinzsenzo-solana-1h-bars-sprint-7b8f6397.svg)
![rank](https://make.fun/badge/u-vinzsenzo-solana-1h-bars-sprint-7b8f6397/testheroku000012-hub/solana-washout-frey/rank.svg)
![reward](https://make.fun/badge/u-vinzsenzo-solana-1h-bars-sprint-7b8f6397/testheroku000012-hub/solana-washout-frey/reward.svg)

Entry for the [Solana 1H Bars Sprint](https://make.fun/bounty/u-vinzsenzo-solana-1h-bars-sprint-7b8f6397) on make.fun.

A deterministic breadth-washout bot for the hourly Solana bars replay
harness: it holds cash until at least 3 of 7 symbols are down 5% or more
over 24 bars, buys the deepest dips at 25% of equity each (max 4), and
exits on +3% take profit, -4% stop, or 24 bars held, with a 12-bar
cooldown per symbol. A small late-window fallback keeps the entry above
the 8-trade guardrail in a calm window. `main.ts` is the entrypoint;
`vendor/makefun-bars.ts` is the kit SDK shim.
