import fs from 'node:fs'
import crypto from 'node:crypto'
import {fileURLToPath} from 'node:url'
import path from 'node:path'

const dir = path.dirname(fileURLToPath(import.meta.url))
const output = path.join(dir,'KickBlerp-Setup.exe')
const digest = '868fb2f123058e0227322fdc10f15f707a8a8aab08b7f2a5405c497ffb311265'
const hash = crypto.createHash('sha256')
const tmp = output+'.tmp'
try {
  fs.writeFileSync(tmp,'')
  // Shared release parts. The first and last contain the updated desktop binaries.
  for (let i = 0; i < 36; ++i) {
    const block = fs.readFileSync(path.join(dir,'release-2.0.5',String(i).padStart(2,'0')+'.part'))
    hash.update(block)
    fs.appendFileSync(tmp,block)
  }
  if (fs.statSync(tmp).size !== 113536000 || hash.digest('hex') !== digest) throw Error('Desktop installer checksum mismatch')
  const app = Buffer.alloc(249856)
  const fd = fs.openSync(tmp,'r')
  try { fs.readSync(fd,app,0,app.length,112990940) } finally { fs.closeSync(fd) }
  if (crypto.createHash('sha256').update(app).digest('hex') !== '78ea94fd95738281b027b920934298d6a38e43f4b647ab38ae568bb13932e9da') throw Error('Desktop update checksum mismatch')
  fs.writeFileSync(path.join(dir,'KickBlerp.exe'),app)
  console.log('Verified KickBlerp.exe 2.0.5 update SHA256 78ea94fd95738281b027b920934298d6a38e43f4b647ab38ae568bb13932e9da')
  fs.renameSync(tmp,output)
  console.log('Verified KickBlerp-Setup.exe 2.0.5 SHA256 '+digest)
} finally {
  fs.rmSync(tmp,{force:true})
}
