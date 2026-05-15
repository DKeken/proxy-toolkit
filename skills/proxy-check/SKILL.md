---
name: proxy-check
description: >
  Check health, speed, geo, and stability of HTTP/HTTPS/SOCKS4/SOCKS5 proxies.
  Outputs a best-proxies.ru-style table with country, ISP, avg latency, ok/rounds,
  speed grade. Use when user says "check proxies", "test proxy list",
  "проверь прокси", "протести прокси", "прокси список с аптаймом",
  or invokes /proxy-check. Works with files, stdin, or pasted lists.
---

# Proxy Check

Bash script at `./check-proxies.sh`. Tests list of proxies via SOCKS/HTTP, measures latency N rounds, looks up geo+ISP via `ip-api.com/batch`, prints sortable table.

## Input formats

Accepts lines in any of:
- `scheme://host:port` (scheme = http | https | socks4 | socks5)
- `host:port` (defaults to `http://`)
- Blank lines and `#`-comments ignored

## Usage

```
~/.agents/skills/proxy-check/check-proxies.sh [-r rounds] [-c conc] [-t timeout] <file|->
```

Flags:
- `-r N`  rounds per proxy (default 3)
- `-c N`  parallel workers (default 40)
- `-t N`  per-request timeout seconds (default 6)

Examples:

```bash
# File
~/.agents/skills/proxy-check/check-proxies.sh proxies.txt

# Stdin (pasted list)
pbpaste | ~/.agents/skills/proxy-check/check-proxies.sh -

# Stricter: 5 rounds, tighter timeout
~/.agents/skills/proxy-check/check-proxies.sh -r 5 -t 4 proxies.txt
```

## Output

Columns: `#  STATUS  CC  AVG_MS  OK/N  SPEED  TYPE  HOST:PORT  ORG`

- `STATUS`   ALIVE = TCP reachable + ≥1 CONNECT success; DEAD = TCP unreachable
- `CC`       ISO country code via ip-api.com
- `AVG_MS`   avg latency of successful rounds (HTTPS GET api.ipify.org)
- `OK/N`     successful rounds / total rounds (stability)
- `SPEED`    fast (≤800ms) / ok (≤1500ms) / slow (>1500ms)
- `ORG`      ISP/host org (DigitalOcean, Hetzner, …)

Sort: alive first, then most stable, then fastest.

## What it does NOT do

- Not a best-proxies.ru API client — doesn't fetch lists. Pair with a fetcher.
- No uptime history (just ok/rounds in this run). For historical uptime use best-proxies.ru `uptime=N` filter upstream.
- Geo via free ip-api.com (45 req/min limit per IP; batched to minimise).

## When to suggest pairing

If user wants "fresh proxies + check", fetch first from their provider (e.g. best-proxies.ru API with `includeType=1`), pipe to this script:

```bash
curl -s "$BP_URL" | ~/.agents/skills/proxy-check/check-proxies.sh -
```
