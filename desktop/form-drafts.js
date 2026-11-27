const crypto=require('node:crypto'),{signature}=require('./mapping-exceptions');
const binding=(task,kind)=>kind==='mapping'?signature(task):crypto.createHash('sha256').update(JSON.stringify([task.id,task.automation?.supplierChangeRevision||0,task.automation?.supplier?.detailUrl,task.automation?.supplierDetails?.url,task.automation?.supplierDetails?.images])).digest('hex');
function read(task,kind){const draft=task.automation?.formDrafts?.[kind];return draft?.binding===binding(task,kind)?draft:null;}
function prepare(task,input){
 const a=task.automation,kind=input?.kind;
 if(!['mapping','supply'].includes(kind)||!a||a.state!=='attention'||a.inFlight||a.productAttempt||a.productSubmission||a.draftAttempt||a.draftId||a.result?.productId)throw Error('当前商品不可暂存编辑；请先核对正在执行或已提交的结果');
 if(kind==='mapping'&&a.step!=='mapping'||kind==='supply'&&!a.supplierDetails)throw Error('当前步骤没有可暂存的表单');
 if(input.binding!==binding(task,kind))throw Error('商品资料已变化，请重新打开表单后暂存');
 const data=input.data;if(!data||typeof data!=='object'||Array.isArray(data)||Buffer.byteLength(JSON.stringify(data))>64000)throw Error('表单草稿格式无效');
 const clean=(value,depth=0)=>{if(depth>5)throw Error('表单草稿层级无效');if(typeof value==='string'){if(value.length>12000)throw Error('表单内容过长');return value;}if(value===null||typeof value==='boolean'||Number.isSafeInteger(value))return value;if(Array.isArray(value)){if(value.length>200)throw Error('表单选项过多');return value.map(v=>clean(v,depth+1));}if(value&&typeof value==='object'){const output={};for(const [key,v]of Object.entries(value)){if(['__proto__','prototype','constructor'].includes(key)||key.length>200)throw Error('表单字段无效');output[key]=clean(v,depth+1);}return output;}throw Error('表单草稿字段格式无效');};
 return{kind,binding:input.binding,data:clean(data),at:new Date().toISOString()};
}
const clear=(task,kind)=>Object.fromEntries(Object.entries(task.automation?.formDrafts||{}).filter(([key])=>key!==kind));
module.exports={binding,read,prepare,clear};
