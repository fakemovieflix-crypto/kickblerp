import fs from 'node:fs'
import crypto from 'node:crypto'
import {fileURLToPath} from 'node:url'
import path from 'node:path'

const dir = path.dirname(fileURLToPath(import.meta.url))
const output = path.join(dir,'KickBlerp-Setup.exe')
const digest = 'd29a1b60cba4decb82878472f46dc9fe5a598e479b91226cc3a9417f98304eba'
const hash = crypto.createHash('sha256')
const tmp = output+'.tmp'
try {
  fs.writeFileSync(tmp,'')
  // Shared release parts. The first and last contain the updated desktop binaries.
  for (let i = 0; i < 36; ++i) {
    const block = fs.readFileSync(path.join(dir,'release-2.0.6',String(i).padStart(2,'0')+'.part'))
    hash.update(block)
    fs.appendFileSync(tmp,block)
  }
  if (fs.statSync(tmp).size !== 113537024 || hash.digest('hex') !== digest) throw Error('Desktop installer checksum mismatch')
  const app = Buffer.alloc(250880)
  const fd = fs.openSync(tmp,'r')
  try { fs.readSync(fd,app,0,app.length,112990940) } finally { fs.closeSync(fd) }
  if (crypto.createHash('sha256').update(app).digest('hex') !== '8974b874032dfd1f5b79e49a68594c522ce0d77251761c17405b301873450b7c') throw Error('Desktop update checksum mismatch')
  fs.writeFileSync(path.join(dir,'KickBlerp.exe'),app)
  console.log('Verified KickBlerp.exe 2.0.6 update SHA256 8974b874032dfd1f5b79e49a68594c522ce0d77251761c17405b301873450b7c')
  fs.renameSync(tmp,output)
  console.log('Verified KickBlerp-Setup.exe 2.0.6 SHA256 '+digest)
} finally {
  fs.rmSync(tmp,{force:true})
}
