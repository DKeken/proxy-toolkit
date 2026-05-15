#!/bin/bash
# Proxy health checker — tests list of proxies, outputs table like best-proxies.ru
# Usage:
#   check-proxies.sh <input_file>            # file = one proxy per line, scheme://host:port or host:port
#   check-proxies.sh -                       # read from stdin
#   check-proxies.sh -r <rounds> <file>      # N rounds per proxy (default 3)
#   check-proxies.sh -c <concurrency> <file> # parallel workers (default 40)
#   check-proxies.sh -t <timeout> <file>     # per-request timeout sec (default 6)
#
# Output: TSV-like table with status, cc, org, avg_ms, success/rounds, uptime_h, type, host:port

set -u

ROUNDS=3
CONC=40
TMO=6

while getopts "r:c:t:" opt; do
  case "$opt" in
    r) ROUNDS="$OPTARG" ;;
    c) CONC="$OPTARG" ;;
    t) TMO="$OPTARG" ;;
  esac
done
shift $((OPTIND-1))

INPUT="${1:-}"
[ -z "$INPUT" ] && { echo "usage: $0 [-r rounds] [-c conc] [-t timeout] <file|->" >&2; exit 2; }

WORK=$(mktemp -d)
trap "rm -rf $WORK" EXIT

if [ "$INPUT" = "-" ]; then
  cat > "$WORK/in.txt"
else
  cp "$INPUT" "$WORK/in.txt"
fi

# Normalise: strip CR, drop empties/comments, ensure scheme prefix (default http)
tr -d '\r' < "$WORK/in.txt" | awk 'NF && $1!~/^#/' | awk '{
  if ($0 ~ /:\/\//) print $0; else print "http://" $0
}' > "$WORK/list.txt"

N=$(wc -l < "$WORK/list.txt" | tr -d ' ')
echo "# checking $N proxies, rounds=$ROUNDS conc=$CONC timeout=${TMO}s" >&2

# Per-proxy tester — emits TSV: cc\torg\tscheme\thost\tport\tok\trounds\tavg_ms\tfirst_seen_hours
cat > "$WORK/one.sh" <<'EOF'
#!/bin/bash
line="$1"; ROUNDS="$2"; TMO="$3"
scheme="${line%%://*}"; hp="${line##*://}"
host="${hp%%:*}"; port="${hp##*:}"
case "$scheme" in
  socks4) px="socks4a://$hp" ;;
  socks5) px="socks5h://$hp" ;;
  *)      px="http://$hp" ;;
esac
nc -z -G 3 "$host" "$port" >/dev/null 2>&1 || { echo -e "?\t?\t$scheme\t$host\t$port\t0\t$ROUNDS\t0\tDEAD"; exit 0; }
ok=0; total_ms=0; min_ms=999999; max_ms=0
for i in $(seq 1 "$ROUNDS"); do
  t=$(curl -x "$px" -sS -o /dev/null -w "%{time_total}|%{http_code}" --connect-timeout 3 --max-time "$TMO" https://api.ipify.org 2>/dev/null)
  code="${t##*|}"; dur="${t%%|*}"
  if [ "$code" = "200" ]; then
    ok=$((ok+1))
    ms=$(awk -v d="$dur" 'BEGIN{printf "%d", d*1000}')
    total_ms=$((total_ms+ms))
    [ "$ms" -lt "$min_ms" ] && min_ms=$ms
    [ "$ms" -gt "$max_ms" ] && max_ms=$ms
  fi
done
avg=0; [ "$ok" -gt 0 ] && avg=$((total_ms/ok))
echo -e "?\t?\t$scheme\t$host\t$port\t$ok\t$ROUNDS\t$avg\tALIVE"
EOF
chmod +x "$WORK/one.sh"

< "$WORK/list.txt" xargs -P "$CONC" -I{} "$WORK/one.sh" {} "$ROUNDS" "$TMO" > "$WORK/raw.tsv"

# Batch geo lookup for alive IPs
awk -F'\t' '$9=="ALIVE" && $6>0 {print $4}' "$WORK/raw.tsv" | sort -u > "$WORK/alive_ips.txt"
ALIVE_CNT=$(wc -l < "$WORK/alive_ips.txt" | tr -d ' ')

if [ "$ALIVE_CNT" -gt 0 ]; then
  # ip-api batch: max 100 per req
  python3 - <<PY > "$WORK/geo.tsv"
import json, urllib.request, sys
ips=[x.strip() for x in open('$WORK/alive_ips.txt') if x.strip()]
out={}
for i in range(0,len(ips),100):
    chunk=ips[i:i+100]
    body=json.dumps([{'query':ip} for ip in chunk]).encode()
    req=urllib.request.Request('http://ip-api.com/batch?fields=query,countryCode,org', data=body, headers={'Content-Type':'application/json'})
    try:
        data=json.loads(urllib.request.urlopen(req, timeout=15).read())
        for r in data:
            out[r.get('query','')]=(r.get('countryCode','?'), r.get('org','') or '')
    except Exception as e:
        sys.stderr.write(f"geo batch failed: {e}\n")
for ip,(cc,org) in out.items():
    print(f"{ip}\t{cc}\t{org}")
PY
else
  : > "$WORK/geo.tsv"
fi

# Merge geo into raw. Sort by ok desc then avg asc.
python3 - <<PY
import csv
geo={}
for line in open('$WORK/geo.tsv'):
    p=line.rstrip('\n').split('\t')
    if len(p)>=3: geo[p[0]]=(p[1],p[2])
rows=[]
for line in open('$WORK/raw.tsv'):
    p=line.rstrip('\n').split('\t')
    if len(p)<9: continue
    _,_,scheme,host,port,ok,rounds,avg,status=p
    cc,org=geo.get(host,('?',''))
    rows.append((int(ok),-int(avg) if int(avg) else 0, scheme,host,int(port),int(ok),int(rounds),int(avg),status,cc,org))
# sort: alive first, then ok desc, then avg asc
rows.sort(key=lambda r:(r[8]!='ALIVE', -r[0], r[7] if r[7]>0 else 10**9))

# print table
headers=['#','STATUS','CC','AVG_MS','OK/N','SPEED','TYPE','HOST:PORT','ORG']
widths=[3,6,3,7,5,8,6,28,30]
def row(cells):
    return '  '.join(str(c).ljust(w) for c,w in zip(cells,widths))
print(row(headers))
print(row(['-'*w for w in widths]))
alive=0; dead=0
for i,r in enumerate(rows,1):
    _,_,scheme,host,port,ok,rounds,avg,status,cc,org=r
    if status=='ALIVE' and ok>0: alive+=1
    else: dead+=1
    speed = 'fast' if 0<avg<=800 else 'ok' if 0<avg<=1500 else 'slow' if avg>0 else '-'
    avg_s = str(avg) if avg>0 else '-'
    okn = f"{ok}/{rounds}"
    hp = f"{host}:{port}"
    print(row([i,status,cc,avg_s,okn,speed,scheme,hp,(org[:28])]))
print()
print(f"# total={len(rows)} alive={alive} dead={dead}")
PY
