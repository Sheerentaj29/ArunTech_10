#!/bin/bash
# E2E verification: standard equipment + probe options across report modules.
# Creates test reports (pipeline VESSEL_UTM / TANK_UTM / PIPELINE_THICKNESS,
# metro METRO_UT, ut-gov PIPING_UT), PUTs the equipment/probe values,
# verifies the round-trip and the generated PDFs, and cleans up after.
set -u
BASE="http://localhost:13400"
JAR="/tmp/eq-api-cookies.txt"
PASS=0; FAIL=0
ok() { PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { FAIL=$((FAIL+1)); echo "  ✗ $1"; }
CREATED_PIPE=(); CREATED_METRO=""; CREATED_UTG=""

echo "=== 0. Login ==="
LOGIN=$(curl -s -c "$JAR" -X POST "$BASE/api/auth" -H 'Content-Type: application/json' \
  -d '{"email":"admin@inspections.demo","password":"LocalDev#2026"}')
SID=$(echo "$LOGIN" | python3 -c "import json,sys;print(json.load(sys.stdin).get('id',''))" 2>/dev/null)
if [ -n "$SID" ]; then ok "login"; else bad "login — aborting"; exit 1; fi
AUTH="Authorization: Bearer $SID"

# A client WITH at least one plant (the pipeline create route requires both).
read -r CLIENTS PLANT <<<"$(curl -s -H "$AUTH" "$BASE/api/plants" | python3 -c "
import json,sys
d=json.load(sys.stdin)
items=d if isinstance(d,list) else d.get('plants',d.get('items',[]))
print(items[0]['clientId'], items[0]['id'])" 2>/dev/null)"
[ -n "$PLANT" ] && ok "got client + plant" || { bad "no plant found"; exit 1; }
TS=$(date +%s)

mkpipe() { # $1 = reportType, $2 = report number suffix
  curl -s -H "$AUTH" -X POST "$BASE/api/pipeline-inspections" -H 'Content-Type: application/json' \
    -d "{\"clientId\":\"$CLIENTS\",\"plantId\":\"$PLANT\",\"reportNumber\":\"$2\",\"reportType\":\"$1\",\"location\":\"EQ E2E Test Area\",\"equipmentType\":\"PIPE\"}" \
    | python3 -c "import json,sys;print(json.load(sys.stdin).get('id',''))" 2>/dev/null
}

pdfhas() { # $1 = url, $2 = pdf path, $3 = value, $4 = label
  curl -s -H "$AUTH" "$1" -o "$2"
  pdftotext -layout "$2" "${2%.pdf}.txt" 2>/dev/null
  grep -qF "$3" "${2%.pdf}.txt" && ok "PDF: $4" || bad "PDF: $4 — missing '$3'"
}

echo "=== 1. VESSEL_UTM equipment make/model/serial round-trip ==="
RID=$(mkpipe "VESSEL_UTM" "ATL/EQ/E2E/VUTM-$TS")
[ -n "$RID" ] && ok "created VESSEL_UTM $RID" && CREATED_PIPE+=("$RID") || { bad "create VESSEL_UTM failed"; }
PUT=$(curl -s -H "$AUTH" -X PUT "$BASE/api/pipeline-inspections/$RID" -H 'Content-Type: application/json' \
  -d '{"vutmEquipmentMake":"Cygnus","vutmEquipmentModel":"4+","vutmEquipmentSerialNo":"TEST-4X-9"}')
echo "$PUT" | grep -q '"id"' && ok "PUT saved" || bad "PUT failed"
GET=$(curl -s -H "$AUTH" "$BASE/api/pipeline-inspections/$RID")
echo "$GET" | python3 -c "
import json,sys
r=json.load(sys.stdin)
def c(n,v): print(('  ✓ ' if v else '  ✗ ')+n)
c('Cygnus make saved', r.get('vutmEquipmentMake')=='Cygnus')
c('4+ model saved', r.get('vutmEquipmentModel')=='4+')
c('custom serial saved', r.get('vutmEquipmentSerialNo')=='TEST-4X-9')
"
pdfhas "$BASE/api/pipeline-inspections/$RID/pdf" /tmp/eq-vutm.pdf "Cygnus" "VESSEL_UTM shows Cygnus"
pdfhas "$BASE/api/pipeline-inspections/$RID/pdf" /tmp/eq-vutm.pdf "TEST-4X-9" "VESSEL_UTM shows custom serial"

echo "=== 2. TANK_UTM model/serial round-trip ==="
RID=$(mkpipe "TANK_UTM" "ATL/EQ/E2E/TUTM-$TS")
[ -n "$RID" ] && ok "created TANK_UTM $RID" && CREATED_PIPE+=("$RID") || bad "create TANK_UTM failed"
curl -s -H "$AUTH" -X PUT "$BASE/api/pipeline-inspections/$RID" -H 'Content-Type: application/json' \
  -d '{"tutmEquipmentMake":"Olympus","tutmEquipmentModel":"EPOCH 600","tutmEquipmentSerialNo":"130491862"}' >/dev/null
curl -s -H "$AUTH" "$BASE/api/pipeline-inspections/$RID" | python3 -c "
import json,sys
r=json.load(sys.stdin)
def c(n,v): print(('  ✓ ' if v else '  ✗ ')+n)
c('EPOCH 600 model saved', r.get('tutmEquipmentModel')=='EPOCH 600')
c('mapped serial saved', r.get('tutmEquipmentSerialNo')=='130491862')
"
pdfhas "$BASE/api/pipeline-inspections/$RID/pdf" /tmp/eq-tutm.pdf "130491862" "TANK_UTM PDF shows serial"

echo "=== 3. PIPELINE_THICKNESS (Piping UT) equipment + probe rows ==="
RID=$(mkpipe "PIPELINE_THICKNESS" "ATL/EQ/E2E/PTM-$TS")
[ -n "$RID" ] && ok "created PIPELINE_THICKNESS $RID" && CREATED_PIPE+=("$RID") || bad "create PIPELINE_THICKNESS failed"
PROBES='[{"probeType":"Shear Wave","probeAngle":"70°","frequency":"4","probeSize":"10 mm","serialNo":"01806828"},{"probeType":"Longitudinal Wave","probeAngle":"0°","frequency":"5","probeSize":"10 mm","serialNo":"726482018"}]'
curl -s -H "$AUTH" -X PUT "$BASE/api/pipeline-inspections/$RID" -H 'Content-Type: application/json' \
  -d "{\"ptmEquipmentMake\":\"Modsonic\",\"ptmEquipmentModel\":\"Arjun 30\",\"ptmEquipmentSerialNo\":\"AJ30229-0118\",\"ptmProbeRows\":$(python3 -c "import json,sys;print(json.dumps(sys.argv[1]))" "$PROBES")}" >/dev/null
curl -s -H "$AUTH" "$BASE/api/pipeline-inspections/$RID" | python3 -c "
import json,sys
r=json.load(sys.stdin)
def c(n,v): print(('  ✓ ' if v else '  ✗ ')+n)
c('Arjun 30 model saved', r.get('ptmEquipmentModel')=='Arjun 30')
c('corrected serial saved', r.get('ptmEquipmentSerialNo')=='AJ30229-0118')
probes=json.loads(r.get('ptmProbeRows') or '[]')
c('probe rows saved (2)', len(probes)==2)
c('70° probe serial', probes[0].get('serialNo')=='01806828')
c('0° probe serial', probes[1].get('serialNo')=='726482018')
"
pdfhas "$BASE/api/pipeline-inspections/$RID/pdf" /tmp/eq-ptm.pdf "AJ30229-0118" "Piping UT PDF shows corrected Arjun serial"
pdfhas "$BASE/api/pipeline-inspections/$RID/pdf" /tmp/eq-ptm.pdf "01806828" "Piping UT PDF shows 70° probe serial"

echo "=== 4. METRO_UT UFD + probe details round-trip ==="
MCREATE=$(curl -s -H "$AUTH" -X POST "$BASE/api/metro-inspections" -H 'Content-Type: application/json' \
  -d "{\"clientId\":\"$CLIENTS\",\"location\":\"EQ E2E Metro Area\",\"reportNumber\":\"ATL/EQ/E2E/MUT-$TS\",\"reportType\":\"METRO_UT\"}")
MID=$(echo "$MCREATE" | python3 -c "import json,sys;print(json.load(sys.stdin).get('id',''))" 2>/dev/null)
[ -n "$MID" ] && ok "created METRO_UT $MID" && CREATED_METRO="$MID" || bad "create METRO_UT failed: $(echo $MCREATE | head -c 120)"
if [ -n "$MID" ]; then
  curl -s -H "$AUTH" "$BASE/api/metro-inspections/$MID" | python3 -c "import json,sys;json.dump(json.loads(json.load(sys.stdin)['formState']),open('/tmp/eq-metro-fs.json','w'))"
  python3 - <<'PY'
import json
fs = json.load(open('/tmp/eq-metro-fs.json'))
fs['ufd'] = {"equipmentType":"UFD","machineMake":"Cygnus","model":"4+","machineSrNo":"TEST-MC-77","calibrationDueDate":"2027-01-01"}
fs['probes'] = [
  {"id":"p1","probeType":"Shear Wave","probeAngle":"45°","frequency":"4","size":"10 mm","probeNo":"2401246","range":"","referenceDb":"","scanningDb":""},
  {"id":"p2","probeType":"Shear Wave","probeAngle":"60°","frequency":"2","size":"12 mm","probeNo":"69837201","range":"","referenceDb":"","scanningDb":""},
]
json.dump({"formState": fs}, open('/tmp/eq-metro-put.json','w'))
PY
  PUTM=$(curl -s -H "$AUTH" -X PUT "$BASE/api/metro-inspections/$MID" -H 'Content-Type: application/json' --data-binary @/tmp/eq-metro-put.json)
  echo "$PUTM" | grep -q '"id"' && ok "metro formState saved" || bad "metro PUT failed: $(echo $PUTM | head -c 150)"
  curl -s -H "$AUTH" "$BASE/api/metro-inspections/$MID" | python3 -c "
import json,sys
fs=json.loads(json.load(sys.stdin)['formState'])
def c(n,v): print(('  ✓ ' if v else '  ✗ ')+n)
c('UFD Cygnus make saved', fs['ufd']['machineMake']=='Cygnus')
c('UFD 4+ model saved', fs['ufd']['model']=='4+')
c('UFD custom serial saved', fs['ufd']['machineSrNo']=='TEST-MC-77')
c('45° probe number saved', fs['probes'][0]['probeNo']=='2401246')
c('60° probe number saved', fs['probes'][1]['probeNo']=='69837201')
"
  pdfhas "$BASE/api/metro-inspections/$MID/pdf" /tmp/eq-metro.pdf "2401246" "Metro UT PDF shows 45° probe number"
  pdfhas "$BASE/api/metro-inspections/$MID/pdf" /tmp/eq-metro.pdf "TEST-MC-77" "Metro UT PDF shows machine serial"
fi

echo "=== 5. UT-GOV (Piping UT) parameters make/model/serial round-trip ==="
UCREATE=$(curl -s -H "$AUTH" -X POST "$BASE/api/ut-gov" -H 'Content-Type: application/json' \
  -d "{\"clientId\":\"$CLIENTS\",\"location\":\"EQ E2E UtGov Area\",\"reportNumber\":\"ATL/EQ/E2E/UTG-$TS\",\"inspectorName\":\"E2E Tester\",\"reportType\":\"PIPING_UT\"}")
UID2=$(echo "$UCREATE" | python3 -c "import json,sys;print(json.load(sys.stdin).get('id',''))" 2>/dev/null)
[ -n "$UID2" ] && ok "created PIPING_UT $UID2" && CREATED_UTG="$UID2" || bad "create PIPING_UT failed"
if [ -n "$UID2" ]; then
  curl -s -H "$AUTH" "$BASE/api/ut-gov/$UID2" | python3 -c "import json,sys;json.dump(json.loads(json.load(sys.stdin)['formState']),open('/tmp/eq-utg-fs.json','w'))"
  python3 - <<'PY'
import json
fs = json.load(open('/tmp/eq-utg-fs.json'))
fs['parameters']['equipmentMake'] = 'Cygnus'
fs['parameters']['equipmentModel'] = '45MG'
fs['parameters']['equipmentSerialNo'] = 'TEST-45MG-1'
fs['parameters']['equipmentCalibrationDue'] = '2027-03-01'
json.dump({"formState": fs}, open('/tmp/eq-utg-put.json','w'))
PY
  PUTU=$(curl -s -H "$AUTH" -X PUT "$BASE/api/ut-gov/$UID2" -H 'Content-Type: application/json' --data-binary @/tmp/eq-utg-put.json)
  echo "$PUTU" | grep -q '"id"' && ok "ut-gov formState saved" || bad "ut-gov PUT failed"
  curl -s -H "$AUTH" "$BASE/api/ut-gov/$UID2" | python3 -c "
import json,sys
p=json.loads(json.load(sys.stdin)['formState'])['parameters']
def c(n,v): print(('  ✓ ' if v else '  ✗ ')+n)
c('Cygnus make saved', p['equipmentMake']=='Cygnus')
c('45MG model saved', p['equipmentModel']=='45MG')
c('custom serial saved', p['equipmentSerialNo']=='TEST-45MG-1')
"
  pdfhas "$BASE/api/ut-gov/$UID2/pdf" /tmp/eq-utg.pdf "Cygnus 45MG" "UT-GOV PDF shows Cygnus 45MG combo"
  pdfhas "$BASE/api/ut-gov/$UID2/pdf" /tmp/eq-utg.pdf "TEST-45MG-1" "UT-GOV PDF shows custom serial"
fi

echo "=== 6. Cleanup ==="
for id in "${CREATED_PIPE[@]}"; do
  curl -s -H "$AUTH" -X DELETE "$BASE/api/pipeline-inspections/$id" | grep -q '"ok"' && ok "deleted $id" || echo "  (delete $id: $(curl -s -H "$AUTH" -X DELETE "$BASE/api/pipeline-inspections/$id" | head -c 80))"
done
[ -n "$CREATED_METRO" ] && curl -s -H "$AUTH" -X DELETE "$BASE/api/metro-inspections/$CREATED_METRO" | grep -q '"ok"' && ok "metro deleted"
[ -n "$CREATED_UTG" ] && curl -s -H "$AUTH" -X DELETE "$BASE/api/ut-gov/$CREATED_UTG" | grep -q '"ok"' && ok "ut-gov deleted"

echo ""
echo "═══ RESULT: $PASS passed · $FAIL failed ═══"
[ "$FAIL" -eq 0 ]
