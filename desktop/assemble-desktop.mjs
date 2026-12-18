import fs from 'node:fs'
import crypto from 'node:crypto'
import {fileURLToPath} from 'node:url'
import path from 'node:path'

const dir = path.dirname(fileURLToPath(import.meta.url))
const output = path.join(dir,'KickBlerp-Setup.exe')
const digest = '2558c62f60c3b4b09ac0f8bb44381f1f0b29770e0a2ede50b9f7705717bdfc32'
const hash = crypto.createHash('sha256')
const tmp = output+'.tmp'
try {
  fs.writeFileSync(tmp,'')
  // Shared release parts. The first and last contain the updated desktop binaries.
  for (let i = 0; i < 36; ++i) {
    const block = fs.readFileSync(path.join(dir,'release-2.0.0',String(i).padStart(2,'0')+'.part'))
    hash.update(block)
    fs.appendFileSync(tmp,block)
  }
  if (fs.statSync(tmp).size !== 113519616 || hash.digest('hex') !== digest) throw Error('Desktop installer checksum mismatch')
  fs.renameSync(tmp,output)
  console.log('Verified KickBlerp-Setup.exe 2.0.1 SHA256 '+digest)
} finally {
  fs.rmSync(tmp,{force:true})
}
