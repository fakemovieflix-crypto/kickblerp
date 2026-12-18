// Run from desktop. Use the same vector artwork as the online dashboard.
const fs = require('node:fs')
const path = require('node:path')
const [, , dir, executable] = process.argv
const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
const file = path.join(dir, 'agent.ico')
if (executable) {
  const ico = fs.readFileSync(file)
  const binary = fs.readFileSync(executable)
  for (let i = 0; i < sizes.length; i++) {
    const pos = 6 + 16*i
    const offset = ico.readUInt32LE(pos+12)
    const length = ico.readUInt32LE(pos+8)
    if (!binary.includes(ico.subarray(offset,offset+length))) {
      throw Error('Missing icon at '+sizes[i]+'px in '+executable)
    }
  }
  console.log('Verified KickBlerp orb in '+executable+' at '+sizes.length+' sizes')
} else {
  const { Resvg } = require(path.resolve(dir,'node_modules/@resvg/resvg-js'))
  const svg = fs.readFileSync('../public/logo.svg','utf8')
  const header = Buffer.alloc(6 + sizes.length*16)
  header.writeUInt16LE(1,2)
  header.writeUInt16LE(sizes.length,4)
  let offset = header.length
  const images = sizes.map((size,i) => {
    const image = new Resvg(svg,{fitTo:{mode:'width',value:size}}).render()
    if (image.width !== size || image.height !== size) throw Error('Expected a square logo')
    const png = image.asPng()
    const pos = 6+16*i
    header[pos] = header[pos+1] = size % 256
    header.writeUInt16LE(1,pos+4)
    header.writeUInt16LE(32,pos+6)
    header.writeUInt32LE(png.length,pos+8)
    header.writeUInt32LE(offset,pos+12)
    offset += png.length
    return png
  })
  fs.writeFileSync(file,Buffer.concat([header,...images]))
}
