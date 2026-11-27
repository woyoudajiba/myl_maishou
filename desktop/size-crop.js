const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto'),sharp=require('sharp');
const {submissionExists}=require('./supplier-change');
const hash=buffer=>crypto.createHash('sha256').update(buffer).digest('hex');
const binding=task=>JSON.stringify([task.id,task.automation?.supplierChangeRevision||0,task.automation?.supplier?.platform,task.automation?.supplier?.detailUrl,task.automation?.supplierDetails?.url]);
const validCrop=(task,crop)=>!!crop&&/^[a-f0-9]{64}$/.test(crop.id)&&crop.binding===binding(task)&&task.automation?.supplierDetails?.images?.[crop.sourceIndex]===crop.sourceUrl;
function assertEditable(task){
 const a=task?.automation;if(!a?.supplierDetails||a.state!=='attention'||!['supplier_facts','mapping'].includes(a.step)||a.inFlight||submissionExists(a))throw Error('当前商品不在可裁切尺码图的步骤，请等待处理结束；已提交商品不能修改');
}
class SizeCropStore{
 constructor({workflow,downloadSource}){this.workflow=workflow;this.downloadSource=downloadSource;this.dir=path.join(workflow.dataDir,'buyer-size-crops');this.sources=new Map();}
 async open(id,index){
  const task=this.workflow.task(id);assertEditable(task);const url=task.automation.supplierDetails.images?.[index];if(!Number.isInteger(index)||!url)throw Error('尺码图来源已变化，请重新选择');
  const expected=binding(task),source=await this.downloadSource(url);assertEditable(this.workflow.task(id));if(expected!==binding(task)||task.automation.supplierDetails.images?.[index]!==url)throw Error('供应商资料已变化，请重新打开裁切');
  const token=crypto.randomUUID(),entry={...source,taskId:id,index,url,binding:expected,hash:hash(source.buffer),at:Date.now()};
  for(const[key,row]of this.sources)if(row.taskId===id||Date.now()-row.at>15*60000)this.sources.delete(key);
  if(this.sources.size>=8)this.sources.delete(this.sources.keys().next().value);this.sources.set(token,entry);
  return{token,image:'data:image/png;base64,'+source.buffer.toString('base64'),width:source.width,height:source.height};
 }
 async save(id,token,rect){
  const task=this.workflow.task(id);assertEditable(task);const source=this.sources.get(token);
  if(!source||source.taskId!==id||source.binding!==binding(task)||task.automation.supplierDetails.images?.[source.index]!==source.url||Date.now()-source.at>15*60000)throw Error('裁切原图已过期或供应商已变化，请重新打开');
  if(!rect||!['left','top','width','height'].every(key=>Number.isInteger(rect[key]))||rect.left<0||rect.top<0||rect.width<32||rect.height<32||rect.left+rect.width>source.width||rect.top+rect.height>source.height)throw Error('请框选至少32×32像素的尺码表，裁切范围不能超出原图');
  const buffer=await sharp(source.buffer).extract({left:rect.left,top:rect.top,width:rect.width,height:rect.height}).png().toBuffer();if(buffer.length>8*1024*1024)throw Error('裁切结果超过8MB，请缩小范围');
  const crop={id:hash(buffer),binding:source.binding,sourceIndex:source.index,sourceUrl:source.url,sourceHash:source.hash,sourceWidth:source.width,sourceHeight:source.height,rect:{...rect},width:rect.width,height:rect.height,createdAt:new Date().toISOString()};
  await fs.mkdir(this.dir,{recursive:true});const target=path.join(this.dir,crop.id+'.png');try{await fs.writeFile(target,buffer,{flag:'wx'});}catch(error){if(error.code!=='EEXIST')throw error;}
  assertEditable(task);if(binding(task)!==source.binding||task.automation.supplierDetails.images?.[source.index]!==source.url)throw Error('供应商已变化，裁切未应用');
  await this.workflow.patchAutomation(id,{sizeCrop:crop,facts:{...task.automation.facts,sizePic:'local-size-crop:'+crop.id,sizePicCropId:crop.id},mapped:null},'已裁切并选择供应商尺码表，原图保留',task.automation.supplierChangeRevision||0);
  return this.preview(id);
 }
 async read(task,cropId){
  const crop=task.automation?.sizeCrop;if(!validCrop(task,crop)||crop.id!==cropId)throw Error('尺码裁切与当前供应商不一致，请重新裁切或选择原图');
  const bytes=await fs.readFile(path.join(this.dir,crop.id+'.png')).catch(()=>{throw Error('本机尺码裁切文件缺失，请重新裁切');});if(hash(bytes)!==crop.id)throw Error('尺码裁切文件校验失败，请重新裁切');return bytes;
 }
 async preview(id){const task=this.workflow.task(id),crop=task?.automation?.sizeCrop;const bytes=await this.read(task,crop?.id);return{...crop,image:'data:image/png;base64,'+bytes.toString('base64')};}
 async ensureUploaded(task,client,signal){
  const id=task.automation?.facts?.sizePicCropId;if(!id)return;
  const bytes=await this.read(task,id),crop=task.automation.sizeCrop;
  if(crop.uploadedUrl&&task.automation.facts.sizePic===crop.uploadedUrl)return;
  const url=crop.uploadedUrl||await client.uploadSizeImage(bytes,'size-chart-'+id.slice(0,16)+'.png',signal);
  try{const target=new URL(url);if(!['https:','http:'].includes(target.protocol)||target.username||target.password)throw Error();}catch{throw Error('尺码裁切上传地址无效，未继续提交');}
  if(!validCrop(task,task.automation.sizeCrop)||task.automation.facts?.sizePicCropId!==id)throw Error('尺码图已变化，本次上传未应用');
  await this.workflow.patchAutomation(task.id,{sizeCrop:{...crop,uploadedUrl:url},facts:{...task.automation.facts,sizePic:url}},'裁切尺码图已上传，继续使用裁切后的图片整理互拓资料',task.automation.supplierChangeRevision||0);
 }
}
module.exports={SizeCropStore,validCrop,assertEditable};
