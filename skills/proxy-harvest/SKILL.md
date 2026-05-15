---
name: proxy-harvest
description: >
  Harvest fresh auto-updated proxy lists from GitHub/CDN sources, dedupe, run proxy-check,
  keep fastest/stable rich-country proxies, optionally import to 9router. Use when user asks
  "найди прокси", "автообнов списки", "подкинь новые прокси", "обнови 9router прокси",
  "harvest proxies", or wants best current public proxies without best-proxies.ru key.
---

# Proxy Harvest

Scripts:
- `~/.agents/skills/proxy-harvest/harvest-proxies.ts` — Bun implementation, fast default.
- `~/.agents/skills/proxy-harvest/harvest-proxies.sh` — wrapper: `bun harvest-proxies.ts`.

Fetches curated fresh public sources, then validates locally with Bun orchestrating TCP + curl proxy checks.

## Sources researched 2026-05-14

High-value auto-updated GitHub/CDN lists:

- `proxygenerator1/ProxyGenerator` — MostStable/Stable, deep verified, JSON metadata claimed.
- `nguywnben/daily-proxy-updates` — updated every 6h.
- `proxifly/free-proxy-list` — updated every 5m via jsDelivr.
- `ErcinDedeoglu/proxies` — hourly.
- `iplocate/free-proxy-list` — updated every 30m, includes country/protocol folders.
- `Mohammedcha/ProxRipper` — updated every 15m.
- `Ian-Lusule/Proxies` — updated every 30m.
- `noarche/proxylist-socks5-sock4-exported-updates` — online socks lists.
- `hookzof/socks5_list` — Telegram/SOCKS5 list.

Useful checker APIs found (not used by default; local checker avoids keys/rate limits):

- `https://freeproxydb.com/api/proxy/proxy_checker` — POST checker, filters list API.
- `https://proxy-tools.com/api/v1/proxies` — filters: type=2 SOCKS5, response, stability, speed; Bearer for Pro.
- `https://socks5proxies.com/docs/api` — REST/WebSocket checker, public rate limits.
- `https://api.clearproxy.io/check` — very fast checker, API key.
- `https://api.proxiesapi.io/v2/check-proxy` — checker endpoint.

## Usage

```bash
# Just harvest + table, top 10
~/.agents/skills/proxy-harvest/harvest-proxies.sh

# More candidates kept
~/.agents/skills/proxy-harvest/harvest-proxies.sh -n 20

# Stricter/faster checks
~/.agents/skills/proxy-harvest/harvest-proxies.sh -n 10 -r 5 -t 4 -c 100

# Import top into 9router, keep existing pools
~/.agents/skills/proxy-harvest/harvest-proxies.sh --import-9router

# Replace existing best-proxies/harvest pools in 9router
~/.agents/skills/proxy-harvest/harvest-proxies.sh --replace-9router
```

Env:

```bash
NINEROUTER_URL=http://localhost:20128
```

Outputs:

- `~/proxy-work/harvest/top.txt` — raw top proxies.
- `~/proxy-work/harvest/top.tsv` — avg_ms, ok/n, country, URL, org.
- `~/proxy-work/harvest/checked.tsv` — full checked results.
- `~/proxy-work/harvest/all.txt` — deduped candidate pool.

## Quality policy

Default keeps only:

- rich countries: US, CA, GB, DE, FR, IT, JP, NL, CH, SE, NO, DK, FI, IE, BE, AT, AU, SG, LU
- OK ratio >= 80% (`4/5` or `5/5` default)
- avg latency <= 1600ms
- alive through local `curl` CONNECT to `https://api.ipify.org`

Caveat: public proxies die fast. For production, run every few hours or buy private datacenter/ISP proxies.
