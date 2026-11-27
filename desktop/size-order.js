(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.SizeOrder=api;
})(globalThis,function(){
  const sizeDictionaryTypes=Object.freeze({'国际码':'international_code','通用码':'universal_code','数值码':'numerical_code'});
  function sizeKey(value){
    const key=String(value??'').trim().normalize('NFKC').toUpperCase().replace(/\s+/g,'');
    if(/^(?:XXS|2XS)(?:\((?:XXS|2XS)\))?$/.test(key))return 'XXS';
    if(/^X{2,8}L$/.test(key))return `${key.length-1}XL`;
    return key;
  }
  function sizeRank(value){
    const key=sizeKey(value),basic=['XXS','XS','S','M','L','XL'].indexOf(key);
    if(basic>=0)return basic;
    const large=key.match(/^([2-9]|[1-9]\d)XL$/);
    return large?Number(large[1])+4:Infinity;
  }
  function sortSizes(values){
    const seen=new Set();
    return(Array.isArray(values)?values:[]).map((value,index)=>({value:String(value??'').trim(),index})).filter(row=>{
      const key=sizeKey(row.value);if(!key||seen.has(key))return false;seen.add(key);return true;
    }).sort((a,b)=>{const left=sizeRank(a.value),right=sizeRank(b.value);return left===right?a.index-b.index:left<right?-1:1;}).map(row=>row.value);
  }
  function intersectSizes(supplierSizes,marketplaceSizes){
    const supplier=sortSizes(supplierSizes);
    const marketplace=sortSizes((Array.isArray(marketplaceSizes)?marketplaceSizes:[]).map(size=>typeof size==='string'?size:size?.name||size?.size));
    const supplierKeys=new Set(supplier.map(sizeKey)),marketplaceKeys=new Set(marketplace.map(sizeKey));
    return {
      sizes:supplier.filter(size=>marketplaceKeys.has(sizeKey(size))),
      supplierOnlySizes:supplier.filter(size=>!marketplaceKeys.has(sizeKey(size))),
      marketplaceOnlySizes:marketplace.filter(size=>!supplierKeys.has(sizeKey(size))),
      marketplaceSizesPresent:marketplace.length>0
    };
  }
  function missingSizeIntersection(intersection){
    if(intersection.sizes.length)return '';
    return intersection.marketplaceSizesPresent?'供应商与淘宝尺码没有交集':'淘宝采集尺码缺失，请补齐采集资料';
  }
  function numericSizeRank(value){
    const key=sizeKey(value);
    return /^\d+(?:\.\d+)?$/.test(key)?Number(key):Infinity;
  }
  const orderedSizeRanks={'国际码':sizeRank,'数值码':numericSizeRank};
  function submissionSizes(intersection,sizeType,dictionaries=[]){
    const dictionaryType=sizeDictionaryTypes[sizeType];
    const rows=dictionaries.filter(row=>row?.dictType===dictionaryType&&typeof row?.label==='string'&&row.label.trim());
    const entry=size=>{
      const exact=rows.filter(row=>row.label===size||String(row.value)===size);
      const key=sizeKey(size);
      const matches=exact.length?exact:rows.filter(row=>sizeKey(row.label)===key||sizeKey(row.value)===key);
      return {size,label:matches.length===1?matches[0].label.trim():''};
    };
    const common=intersection.sizes.map(entry);
    // Only fill gaps bounded by sizes confirmed on both platforms.
    const rank=Object.hasOwn(orderedSizeRanks,sizeType)?orderedSizeRanks[sizeType]:()=>Infinity;
    const anchors=intersection.sizes.map(rank).filter(Number.isFinite);
    const lowest=Math.min(...anchors),highest=Math.max(...anchors);
    const supplements=lowest<highest?intersection.supplierOnlySizes
      .filter(size=>rank(size)>lowest&&rank(size)<highest)
      .map(entry).filter(row=>row.label):[];
    const selected=[...common,...supplements];
    const sortEntries=(a,b)=>{
      const left=rank(a.size),right=rank(b.size);
      return left===right?0:left-right;
    };
    if(supplements.length)selected.sort(sortEntries);
    return {
      sizes:sortSizes(selected.map(row=>row.label||row.size)),
      supplementedSizes:supplements.sort(sortEntries).map(row=>row.size),
      missingDictionarySizes:common.filter(row=>!row.label).map(row=>row.size)
    };
  }
  function verifiedSizesForPairs(review,pairs=[]){
    const verifiedColors=new Set(review?.verifiedMarketplaceColorIds||[]);
    return pairs.every(pair=>verifiedColors.has(pair.marketplaceId))?review?.verifiedMarketplaceSizes||[]:[];
  }
  return{sizeKey,sizeRank,sortSizes,intersectSizes,missingSizeIntersection,submissionSizes,sizeDictionaryTypes,verifiedSizesForPairs};
});
