set -eu
cd "$(dirname "$0")"
if ! command -v go >/dev/null; then
  tmp=$(mktemp -d)
  node --input-type=module - "$tmp" <<'JS'
import fs from 'node:fs'
import crypto from 'node:crypto'
const list=await (await fetch('https://go.dev/dl/?mode=json')).json()
const pkg=list.find(v=>v.stable).files.find(f=>f.os==='linux'&&f.arch==='amd64'&&f.kind==='archive')
const data=Buffer.from(await (await fetch('https://dl.google.com/go/'+pkg.filename)).arrayBuffer())
if(crypto.createHash('sha256').update(data).digest('hex')!==pkg.sha256) throw Error('Go checksum mismatch')
fs.writeFileSync(process.argv[2]+'/go.tar.gz',data)
JS
  tar -C "$tmp" -xzf "$tmp/go.tar.gz"
  export PATH="$tmp/go/bin:$PATH"
fi
node --check ../server.mjs
node --check ../public/app.js
node --check ../public/board.js
node --check ../public/overlay.js
node --test ../test/clips.test.mjs ../test/sound-global.test.mjs ../test/effects.test.mjs ../test/media-cleanup.test.mjs
go test names.go names_test.go share.go share_test.go
# Render the connected dashboard logo and compile it into both Windows agents.
icons=$(mktemp -d)
trap 'rm -rf "$icons"; rm -f kickblerp_windows_amd64.syso' EXIT
npm install --prefix "$icons" --no-audit --no-fund --ignore-scripts --include=optional @resvg/resvg-js@2.6.2
node icon.cjs "$icons"
go run github.com/akavel/rsrc@v0.10.2 -arch amd64 -ico "$icons/agent.ico" -o kickblerp_windows_amd64.syso
export GOOS=windows GOARCH=amd64 CGO_ENABLED=0 GOTOOLCHAIN=auto
go version
for slot in 01 02; do
  out="KickBlerp-Agent-$slot.exe"
  go build -mod=mod -buildvcs=false -trimpath -ldflags="-s -w -X main.slot=$slot" -o "$out" .
  node icon.cjs "$icons" "$out"
  sha256sum "$out"
done
node --input-type=module <<'JS'
import fs from 'node:fs'
for(const pc of ['01','02']){
 const b=fs.readFileSync('KickBlerp-Agent-'+pc+'.exe')
 if(b.toString('ascii',0,2)!=='MZ'||b.readUInt16LE(b.readUInt32LE(60)+4)!==0x8664) throw Error('Invalid executable')
 console.log('Verified Windows x64 PC '+pc+' bytes '+b.length)
}
JS

go build -buildvcs=false -trimpath -ldflags="-s -w" -o Get-Tools.exe ./kit/main.go
unset GOOS GOARCH
go run ./kit/main.go
ls -lh KickBlerp-PC-*.zip
