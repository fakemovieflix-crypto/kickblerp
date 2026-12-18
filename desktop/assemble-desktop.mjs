import fs from 'node:fs'
import crypto from 'node:crypto'
import {fileURLToPath} from 'node:url'
import path from 'node:path'

const dir = path.dirname(fileURLToPath(import.meta.url))
const output = path.join(dir,'KickBlerp-Setup.exe')
const digest = 'b44f10fb286f8928115ccacd732e6823ab85440a40f819606b351e129f99a21e'
const hash = crypto.createHash('sha256')
const tmp = output+'.tmp'
try {
  fs.writeFileSync(tmp,'')
  // Shared release parts. The first and last contain the updated desktop binaries.
  for (let i = 0; i < 36; ++i) {
    const block = fs.readFileSync(path.join(dir,'release-2.0.3',String(i).padStart(2,'0')+'.part'))
    hash.update(block)
    fs.appendFileSync(tmp,block)
  }
  if (fs.statSync(tmp).size !== 113522176 || hash.digest('hex') !== digest) throw Error('Desktop installer checksum mismatch')
  fs.renameSync(tmp,output)
  console.log('Verified KickBlerp-Setup.exe 2.0.3 SHA256 '+digest)
} finally {
  fs.rmSync(tmp,{force:true})
}
