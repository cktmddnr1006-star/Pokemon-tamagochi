#!/bin/bash
# ============================================================
#  포켓몬 다마고치 — 로컬 실행 스크립트 (macOS)
#  더블클릭하면 작은 웹 서버가 뜨고 브라우저에서 앱이 열립니다.
#  (처음 한 번은 Finder에서 우클릭 → 열기 로 실행)
# ============================================================
cd "$(dirname "$0")" || exit 1

clear
echo "┌────────────────────────────────────────────┐"
echo "│        포켓몬 다마고치 · 로컬 서버          │"
echo "└────────────────────────────────────────────┘"
echo ""

# ---- 파이썬 찾기 ----
PY=""
for c in python3 /usr/bin/python3 /opt/homebrew/bin/python3 /usr/local/bin/python3; do
  if command -v "$c" >/dev/null 2>&1; then PY="$c"; break; fi
done
if [ -z "$PY" ]; then
  echo "❌ python3 를 찾지 못했습니다."
  echo "   터미널에서  xcode-select --install  을 실행해 개발자 도구를 설치한 뒤 다시 시도해 주세요."
  echo ""
  read -n 1 -s -r -p "엔터를 누르면 닫힙니다…"
  exit 1
fi

# ---- 사용 가능한 포트 찾기 ----
PORT=8000
while lsof -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; do
  PORT=$((PORT+1))
  if [ "$PORT" -gt 8050 ]; then echo "❌ 사용 가능한 포트를 찾지 못했습니다."; exit 1; fi
done

# ---- 맥의 같은 Wi-Fi IP ----
IP=""
for i in en0 en1 en2; do
  TMPIP=$(ipconfig getifaddr $i 2>/dev/null)
  if [ -n "$TMPIP" ]; then IP="$TMPIP"; break; fi
done

URL="http://127.0.0.1:$PORT/"
echo "  ✅ 서버 주소 (이 맥):      $URL"
if [ -n "$IP" ]; then
  echo "  📱 아이폰(같은 Wi-Fi):     http://$IP:$PORT/"
  echo ""
  echo "  · 아이폰 사파리에서 위 주소를 연 뒤"
  echo "    공유 → '홈 화면에 추가' 하면 앱처럼 설치됩니다."
else
  echo "  (Wi-Fi 주소를 찾지 못했습니다 · 이 맥에서만 접속 가능)"
fi
echo ""
echo "  · 창을 닫거나  Control+C  를 누르면 서버가 꺼집니다."
echo "  · 앱을 끄고 다시 실행해도 저장된 친구는 그대로 남아 있어요."
echo ""
echo "────────────────────────────────────────────"
echo "  서버 로그"
echo "────────────────────────────────────────────"

# ---- 브라우저 열기 (서버가 뜬 뒤) ----
( sleep 1.2; open "$URL" ) &

# ---- 서버 실행 ----
# tools/coop_server.py = 정적 파일 + 2인 협동 레이드 방 API (같은 Wi-Fi)
#   · 아이폰 사파리가 옛날 JS/CSS를 캐시하지 못하도록 Cache-Control: no-store 를 내려준다.
#   · 두 폰이 같은 코드로 방을 만들어 함께 보스를 때리는 협동 레이드도 이 서버가 맡는다.
if [ -f "$(dirname "$0")/tools/coop_server.py" ]; then
  exec "$PY" "$(dirname "$0")/tools/coop_server.py" "$PORT"
fi

# (예전 방식 · tools 폴더가 없을 때만)
exec "$PY" -c '
import http.server, socketserver, sys

class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        http.server.SimpleHTTPRequestHandler.end_headers(self)

    def log_message(self, fmt, *args):
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

socketserver.TCPServer.allow_reuse_address = True
port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
with socketserver.ThreadingTCPServer(("0.0.0.0", port), Handler) as httpd:
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
' "$PORT"
