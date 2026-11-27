const {sourceLink}=require('./buyer-links');
const platforms=Object.freeze(['wsy','zwd','qcc','e3hui']);
function selectedPlatforms(value=platforms){
  if(!Array.isArray(value)||!value.length||value.length>4||value.some(key=>!platforms.includes(key)))throw new Error('请选择有效的供应平台，不能空选或包含未知网站');
  return [...new Set(value)];
}
function incompletePlatforms(task){
  const a=task.automation||{},rows=a.platformResults?.length?a.platformResults:a.checkpoints?.search?.result?.records||[];
  return platforms.filter(key=>rows.find(row=>row.key===key)?.phase!=='complete');
}
const candidateKey=item=>item.platform+'|'+(sourceLink(item.detailUrl)?.sourceUrl||item.detailUrl);
function mergeCandidates(previous,incoming,limit=500){
  const result=[...previous],seen=new Set(previous.map(candidateKey));
  for(const item of incoming){const key=candidateKey(item);if(!seen.has(key)&&result.length<limit){seen.add(key);result.push(item);}}
  return result;
}
module.exports={platforms,selectedPlatforms,incompletePlatforms,candidateKey,mergeCandidates};
