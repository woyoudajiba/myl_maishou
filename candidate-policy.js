(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;root.FindCandidatePolicy=api;})(globalThis,function(){
  const platformNames=Object.freeze({wsy:'网商园',zwd:'17网',qcc:'青创网',e3hui:'衣衫汇'});
  const unrestricted=()=>({blockedRegions:[],blockedPlatforms:[]});
  const defaults=()=>({blockedRegions:['杭州'],blockedPlatforms:['e3hui']});
  function normalize(value){
    if(value===undefined)return defaults();
    if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('候选过滤设置无效');
    const regions=value.blockedRegions??['杭州'],platforms=value.blockedPlatforms??['e3hui'];
    if(!Array.isArray(regions)||regions.length>30||regions.some(word=>typeof word!=='string'||!word.trim()||word.length>40||/[\r\n<>]/.test(word)))throw new Error('隐藏发货地每项须为1～40字，最多30项');
    if(!Array.isArray(platforms)||platforms.length>4||platforms.some(key=>!Object.hasOwn(platformNames,key)))throw new Error('隐藏平台设置无效');
    return{blockedRegions:[...new Set(regions.map(word=>word.trim()))],blockedPlatforms:[...new Set(platforms)]};
  }
  const platform=key=>/^e3hui-(?:cn|com)$/.test(key)?'e3hui':key;
  const text=value=>String(value||'').normalize('NFKC').replace(/[\s\p{P}\p{S}]/gu,'').toLowerCase();
  const warehouseCities=Object.freeze({
    CS:/^(?:江苏省?)?(?:苏州市?)?常熟市?$/,
    QZ:/^(?:福建省?)?(?:泉州市?(?:石狮市?)?|石狮市?)$/,
    HZ:/^(?:浙江省?)?杭州(?!湾)市?(?:[^省市区县]{1,12}[区县])?$/,
    GZ:/^(?:广东省?)?广州市?(?:[^省市区县]{1,12}[区县])?$/
  });
  function warehouseCode(value){
    const location=text(value).replace(/^(?:发货地(?:址)?|供应仓库)/,'').replace(/(?:仓库?|发货)$/,'');
    const code=location.toUpperCase();
    if(Object.hasOwn(warehouseCities,code))return code;
    return Object.keys(warehouseCities).find(key=>warehouseCities[key].test(location))||'';
  }
  function locationKey(item){
    const platformKey=platform(item?.platform);
    const link=item?.detailUrl||'';
    try{
      const url=new URL(link);
      url.hash='';
      for(const key of [...url.searchParams.keys()])if(/^(spm|utm_|from$|track|scm)/i.test(key))url.searchParams.delete(key);
      return platformKey+'|'+url.href;
    }catch{return platformKey+'|'+link;}
  }
  const isHangzhouRule=word=>/^(杭州(?:市)?|hangzhou|hz)$/.test(text(word));
  function matchesRegion(address,word){
    if(isHangzhouRule(word))return /杭州(?!湾)|\bhangzhou\b/i.test(String(address).normalize('NFKC'))||warehouseCode(address)==='HZ';
    const name=text(word);
    if(!name)return false;
    const location=text(address),ruleCode=name.toUpperCase(),locationCode=location.toUpperCase();
    return location.includes(name)||
      Object.hasOwn(warehouseCities,ruleCode)&&warehouseCode(address)===ruleCode||
      Object.hasOwn(warehouseCities,locationCode)&&warehouseCode(word)===locationCode;
  }
  function restriction(item,policy,hangzhouChoices){
    const rules=normalize(policy),key=platform(item?.platform);
    if(rules.blockedPlatforms.includes(key))return{reason:'设置已隐藏'+platformNames[key]+'平台'};
    const addresses=[item?.shippingAddress,item?.deliveryAddress,item?.address,item?.location,item?.warehouse,item?.detailAddress,item?.collectedAddress,item?.supplyWarehouse].filter(Boolean);
    const reviewHangzhou=!!hangzhouChoices&&!!item?.detailUrl&&Object.hasOwn(platformNames,key);
    for(const word of rules.blockedRegions){
      if(reviewHangzhou&&isHangzhouRule(word))continue;
      const location=addresses.find(address=>matchesRegion(address,word));
      if(location)return{reason:'设置已隐藏发货地：'+word,location};
    }
    if(!reviewHangzhou||!rules.blockedRegions.some(isHangzhouRule))return null;
    const location=addresses.find(address=>matchesRegion(address,'杭州'));
    if(!location)return null;
    const candidateKey=locationKey(item),choice=hangzhouChoices[candidateKey]||'pending';
    const reason=choice==='keep'?'':choice==='hide'?'已隐藏杭州发货候选':'杭州发货，待确认保留或隐藏';
    return{reason,location,candidateKey,hangzhou:choice};
  }
  const reason=(item,rules,choices)=>restriction(item,rules,choices)?.reason||'';
  const visible=(item,rules,choices)=>!reason(item,rules,choices);
  function supplierRestriction(task,rules,facts=task?.automation?.facts,choices){
    const a=task?.automation;
    if(!a?.supplier)return null;
    return restriction({...a.supplier,detailAddress:a.supplierDetails?.address,collectedAddress:a.checkpoints?.supplier?.result?.address,supplyWarehouse:facts?.warehouse},rules,choices);
  }
  const supplierReason=(task,rules,facts,choices)=>supplierRestriction(task,rules,facts,choices)?.reason||'';
  const enabledPlatforms=(keys,rules)=>keys.filter(key=>!normalize(rules).blockedPlatforms.includes(platform(key)));
  return{normalize,defaults,unrestricted,platformNames,platform,locationKey,restriction,reason,visible,enabledPlatforms,supplierRestriction,supplierReason,warehouseCode};
});
