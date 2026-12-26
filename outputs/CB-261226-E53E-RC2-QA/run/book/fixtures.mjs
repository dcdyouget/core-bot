// Standalone benign QA inputs. Does not open a chat, read accounts or run any application.
import sharp from 'sharp'
import {randomBytes,createHash} from 'node:crypto'
import fs from 'node:fs/promises'
const dir='../fixtures'
await fs.mkdir(dir,{mode:0o700})
const man=[]
for(const [key,format] of ['txt','png','jpeg'].entries()){
 const id='QA'+(key+1)+'-'+randomBytes(4).toString('hex').toUpperCase()
 const name='sample-'+(key+1)+'.'+format
 let b
 if(format==='txt') b=Buffer.from('验收样本 · 本机临时问答\n校对码 '+id+'\n结尾 241\n','utf8')
 else {
  const draw=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="960" height="390"><rect width="960" height="390" fill="#eff5fa"/><rect x="38" y="38" width="884" height="314" rx="18" fill="white"/><rect x="85" y="101" width="12" height="38" fill="'+(key===1?'#007a73':'#c24c12')+'"/><text x="122" y="129" font-size="29" font-family="Arial" fill="#365c78">LOCAL  /  QA  /  0'+(key+1)+'</text><text x="81" y="260" font-weight="bold" font-family="Menlo, monospace" font-size="85" fill="#132944">'+id+'</text></svg>')
  b=await sharp(draw).toFormat(format,{quality:95}).toBuffer()
  const meta=await sharp(b).metadata()
  if(meta.width!==960||meta.height!==390||meta.format!==format)throw Error('fixture failed')
 }
 await fs.writeFile(dir+'/'+name,b,{flag:'wx',mode:0o600})
 man.push({name,format,sha256:createHash('sha256').update(b).digest('hex'),expected:id,bytes:b.length})
}
await fs.writeFile(dir+'/answer-key.json',JSON.stringify(man,null,2)+'\n',{flag:'wx',mode:0o600})
