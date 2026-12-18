import fs from 'node:fs'
import crypto from 'node:crypto'
import {fileURLToPath} from 'node:url'
import path from 'node:path'

const dir = path.dirname(fileURLToPath(import.meta.url))
const output = path.join(dir,'KickBlerp-Setup.exe')
const digest = '93d954ec9bae6023e8215c05917cad4d2b1b42fcc8e93f9e2f6c652a2995aeb5'
const hash = crypto.createHash('sha256')
const tmp = output+'.tmp'
try {
  fs.writeFileSync(tmp,'')
  for (let i = 0; i < 36; ++i) {
    const block = fs.readFileSync(path.join(dir,'release-2.0.0',String(i).padStart(2,'0')+'.part'))
    hash.update(block)
    fs.appendFileSync(tmp,block)
  }
  if (fs.statSync(tmp).size !== 113119744 || hash.digest('hex') !== digest) throw Error('Desktop installer checksum mismatch')
  fs.renameSync(tmp,output)
  console.log('Verified KickBlerp-Setup.exe 2.0.0 SHA256 '+digest)
} finally {
  fs.rmSync(tmp,{force:true})
}
