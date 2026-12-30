#!/bin/bash
# E2E verification: PMI Step 2 — one default table, dynamic Add/Remove tables.
# Verifies the normalizer (one-table default, empty old-default leftovers
# dropped, saved data kept), the save/reopen round-trip and the PDF output.
set -u
BASE="http://localhost:13400"
JAR="/tmp/pmi-e2e-cookies.txt"
PASS=0; FAIL=0
ok() { PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { FAIL=$((FAIL+1)); echo "  ✗ $1"; }

echo "=== 0. Login ==="
LOGIN=$(curl -s -c "$JAR" -X POST "$BASE/api/auth" -H 'Content-Type: application/json' \
  -d '{"email":"admin@inspections.demo","password":"ArunTech@123"}')
SID=$(echo "$LOGIN" | python3 -c "import json,sys;print(json.load(sys.stdin).get('id',''))" 2>/dev/null)
if [ -n "$SID" ]; then ok "login"; else bad "login — aborting"; exit 1; fi
AUTH="Authorization: Bearer $SID"
CLIENTS=$(curl -s -H "$AUTH" "$BASE/api/clients" | python3 -c "import json,sys;d=json.load(sys.stdin);i=d if isinstance(d,list) else d.get('clients',d.get('items',[]));print(i[0]['id'])" 2>/dev/null)
TS=$(date +%s)

echo "=== 1. Create PMI report — Step 2 default must be exactly ONE table ==="
CREATE=$(curl -s -H "$AUTH" -X POST "$BASE/api/pmi" -H 'Content-Type: application/json' \
  -d "{\"clientId\":\"$CLIENTS\",\"location\":\"PMI E2E Test Area\",\"reportNumber\":\"ATL/PMI/E2E/ONE-$TS\",\"inspectorName\":\"E2E Tester\"}")
RID=$(echo "$CREATE" | python3 -c "import json,sys;print(json.load(sys.stdin).get('id',''))" 2>/dev/null)
[ -n "$RID" ] && ok "created $RID" || { bad "create failed: $(echo $CREATE | head -c 150)"; exit 1; }
curl -s -H "$AUTH" "$BASE/api/pmi/$RID" | python3 -c "
import json,sys
g=json.loads(json.load(sys.stdin)['formState'])['groups']
print(('  ✓ ' if len(g)==1 else '  ✗ ') + f'default table count = {len(g)} (expected 1)')
print(('  ✓ ' if g[0]['key']=='workshop' else '  ✗ ') + 'default table is a location table (workshop key)')
print(('  ✓ ' if len(g[0]['rows'])==1 else '  ✗ ') + 'default table has its one blank starter row')
"

echo "=== 2. Old 3-empty-group blob reopens as ONE table (leftovers dropped) ==="
curl -s -H "$AUTH" -X PUT "$BASE/api/pmi/$RID" -H 'Content-Type: application/json' -d @- >/dev/null <<'JSON'
{"formState": {"groups": [
  {"key":"workshop","label":"Location: Work Shop","location":"","activeElements":["Cr","Ni","Mo","Mn","Fe","V","Cu","Co"],"hiddenColumns":[],"rows":[]},
  {"key":"bearing","label":"Bearing White Metal","location":"","activeElements":["Sn","Sb","Mo","Pb","Fe","V","Cu","Co"],"hiddenColumns":[],"rows":[]},
  {"key":"stores","label":"Location: Stores","location":"","activeElements":["Cr","Ni","Mo","Mn","Fe","V","Cu","Co"],"hiddenColumns":[],"rows":[]}
]}}
JSON
curl -s -H "$AUTH" "$BASE/api/pmi/$RID" | python3 -c "
import json,sys
g=json.loads(json.load(sys.stdin)['formState'])['groups']
print(('  ✓ ' if len(g)==1 else '  ✗ ') + f'empty old trio collapsed to {len(g)} table(s) (expected 1)')
"

echo "=== 3. Old trio with data ONLY in Bearing — Bearing kept, empties dropped ==="
curl -s -H "$AUTH" -X PUT "$BASE/api/pmi/$RID" -H 'Content-Type: application/json' -d @- >/dev/null <<'JSON'
{"formState": {"groups": [
  {"key":"workshop","label":"Location: Work Shop","location":"","activeElements":["Cr","Ni","Mo","Mn","Fe","V","Cu","Co"],"hiddenColumns":[],"rows":[]},
  {"key":"bearing","label":"Bearing White Metal","location":"","activeElements":["Sn","Sb","Mo","Pb","Fe","V","Cu","Co"],"hiddenColumns":[],"rows":[
    {"id":"br1","jobNo":"J-BEAR","heatNo":"H1","description":"Bearing shell","values":{"Sn":"88","Sb":"7"},"alloy":"Babbitt"}]},
  {"key":"stores","label":"Location: Stores","location":"","activeElements":["Cr","Ni","Mo","Mn","Fe","V","Cu","Co"],"hiddenColumns":[],"rows":[]}
]}}
JSON
curl -s -H "$AUTH" "$BASE/api/pmi/$RID" | python3 -c "
import json,sys
g=json.loads(json.load(sys.stdin)['formState'])['groups']
ok = len(g)==1 and g[0]['key']=='bearing' and g[0]['rows'][0]['jobNo']=='J-BEAR'
print(('  ✓ ' if ok else '  ✗ ') + 'bearing data kept alone: ' + json.dumps([{k: g[0][k]} for k in ('key','rows')])[0:0] + f\"key={g[0]['key'] if g else '?'} rows={len(g[0]['rows']) if g else 0}\")
"

echo "=== 4. Dynamic tables round-trip 1:1 (location + data independent per table) ==="
curl -s -H "$AUTH" -X PUT "$BASE/api/pmi/$RID" -H 'Content-Type: application/json' -d @- >/dev/null <<'JSON'
{"formState": {"groups": [
  {"key":"workshop","label":"Location: Work Shop","location":"Workshop Bay 1","activeElements":["Cr","Ni","Mo","Mn","Fe","V","Cu","Co"],"hiddenColumns":[],"rows":[
    {"id":"w1","jobNo":"J-100","heatNo":"HH1","description":"Pipe spool","values":{"Cr":"18","Ni":"8"},"alloy":"SS304"}]},
  {"key":"table-e2e-alpha","label":"Location","location":"Pump House","activeElements":["Cr","Ni","Mo","Mn","Fe","V","Cu","Co"],"hiddenColumns":[],"rows":[
    {"id":"a1","jobNo":"J-200","heatNo":"HH2","description":"Impeller","values":{"Ni":"60"},"alloy":"AlBr"}]},
  {"key":"table-e2e-beta","label":"Location","location":"","activeElements":["Cr","Ni","Mo","Mn","Fe","V","Cu","Co"],"hiddenColumns":[],"rows":[]}
]}}
JSON
curl -s -H "$AUTH" "$BASE/api/pmi/$RID" | python3 -c "
import json,sys
g=json.loads(json.load(sys.stdin)['formState'])['groups']
def c(n,v): print(('  ✓ ' if v else '  ✗ ')+n)
c('three tables round-tripped', len(g)==3)
c('table keys/order 1:1', [x['key'] for x in g]==['workshop','table-e2e-alpha','table-e2e-beta'])
c('location of table 1 kept', g[0]['location']=='Workshop Bay 1')
c('location of table 2 kept', g[1]['location']=='Pump House')
c('table 1 data kept', g[0]['rows'][0]['jobNo']=='J-100' and g[0]['rows'][0]['values'].get('Cr')=='18')
c('table 2 data independent', g[1]['rows'][0]['jobNo']=='J-200' and g[1]['rows'][0]['values'].get('Cr') in (None,''))
c('empty added table preserved', g[2]['key']=='table-e2e-beta')
"

echo "=== 5. PDF shows every table's location + data ==="
PDF="/tmp/pmi-e2e.pdf"
curl -s -H "$AUTH" "$BASE/api/pmi/$RID/pdf" -o "$PDF"
if file "$PDF" | grep -q "PDF document"; then ok "PDF generated ($(pdfinfo "$PDF" | grep Pages))"; else bad "PDF failed: $(head -c 150 "$PDF")"; fi
pdftotext -layout "$PDF" /tmp/pmi-e2e.txt 2>/dev/null
for v in "Workshop Bay 1" "Pump House" "J-100" "J-200" "SS304" "Impeller"; do
  grep -qF "$v" /tmp/pmi-e2e.txt && ok "PDF contains $v" || bad "PDF missing $v"
done

echo "=== 6. Cleanup ==="
curl -s -H "$AUTH" -X DELETE "$BASE/api/pmi/$RID" | grep -q '"ok"' && ok "test report deleted" || echo "  (delete response: $(curl -s -H "$AUTH" -X DELETE "$BASE/api/pmi/$RID" | head -c 80))"

echo ""
echo "═══ RESULT: $PASS passed · $FAIL failed ═══"
[ "$FAIL" -eq 0 ]
