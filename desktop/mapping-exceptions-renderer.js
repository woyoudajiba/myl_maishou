window.MappingExceptionsUI=(()=>{
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const filled=v=>v!=null&&v!==''&&(!Array.isArray(v)||v.length>0),multi=row=>['multi_select','checkbox','material_select'].includes(row.type);
 const requests=new Map();
 async function mount(task,host,onContinue,onSaved=async()=>{}){
  host.innerHTML='<h3>待补互拓资料</h3><p role="status">正在读取互拓选项…</p>';
  let data,analyzing=false,refreshing=false,working=false,edits=new Map(),referenceImages=new Map(),notice='',useSuggestions=false,firstColor=null,referenceDialog,showMissing=false,sizesEdited=false;
  const loadedImages=new Set();
  host.mappingBusy=()=>working||analyzing||!!referenceDialog?.open;
  const referenceIndex=id=>referenceImages.get(id)?.index??(!useSuggestions?data.manualPairs.find(pair=>pair.supplierId===id&&pair.supplierImageIndex!==undefined)?.supplierImageIndex:undefined);
  const supplierImage=row=>row&&(data.colors.supplierGallery?.[referenceIndex(row.id)]||row.image);
  const selection=row=>edits.has(row.id)?edits.get(row.id):(!useSuggestions&&data.manualColors?data.manualPairs:data.suggestedPairs).find(p=>p.marketplaceId===row.id);
  const pairs=()=>data.colors.marketplace.flatMap(row=>{
   const selected=selection(row);
   if(!selected?.supplierId)return [];
   const supplierImageIndex=referenceIndex(selected.supplierId);
   return [{marketplaceId:row.id,supplierId:selected.supplierId,...(selected.nameSource==='marketplace'?{nameSource:'marketplace'}:{}),
    ...(supplierImageIndex===undefined?{}:{supplierImageIndex})}];
  });
  function read(root){return Object.fromEntries([...(root?.querySelectorAll('[data-exception-name]:not(:disabled)')||[])].map(n=>[n.dataset.exceptionName,n.multiple?[...n.selectedOptions].map(o=>o.value).filter(Boolean):n.dataset.exceptionMultiple==='true'?n.value.split(/[、，,;；\n]+/).map(v=>v.trim()).filter(Boolean):n.tagName==='SELECT'?n.value:n.value.trim()]));}
  const changed=(values,previous)=>Object.fromEntries(Object.entries(values).filter(([key,value])=>JSON.stringify(value)!==JSON.stringify(previous?.[key]??(Array.isArray(value)?[]:''))));
  const readMarketplaceSizes=()=>{
   const input=host.querySelector('.mapping-marketplace-sizes');
   return input?SizeOrder.sortSizes(input.value.split(/[\s、，,；;]+/)):data.sizeReview.verifiedMarketplaceSizes;
  };
  function draft(){
   return {categoryName:data.categoryName,
    attributes:changed(read(host.querySelector('.mapping-dynamic')),data.values?.extendedAttributes),
    fields:changed(read(host.querySelector('.mapping-basic')),data.values),
    ...(sizesEdited?{verifiedMarketplaceSizes:readMarketplaceSizes()}:{}),
    edits:[...edits],referenceImages:[...referenceImages],useSuggestions,colorPairs:pairs()};
  }
  host.mappingDraft=()=>data?{kind:'mapping',binding:data.signature,data:draft()}:null;
  function validate(){
   const attributes=read(host.querySelector('.mapping-dynamic')),fields=read(host.querySelector('.mapping-basic'));
   const missingFields=(rules,values)=>rules.filter(row=>row.required&&!filled(values[row.name])).map(row=>({
    name:row.name,message:row.optionsUnavailable?'待刷新「'+(row.label||row.name)+'」的选项':'请填写'+(row.label||row.name)
   }));
   const selected=pairs();
   const reviewedSizes=sizesEdited?readMarketplaceSizes():SizeOrder.verifiedSizesForPairs(data.sizeReview,selected);
   const {supplierSizes,collectedMarketplaceSizes}=data.sizeReview;
   const intersection=SizeOrder.intersectSizes(supplierSizes,reviewedSizes.length?reviewedSizes:collectedMarketplaceSizes);
   const sizeIssue=SizeOrder.missingSizeIntersection(intersection);
   const {sizes:submittedSizes,supplementedSizes}=SizeOrder.submissionSizes(intersection,fields.sizeType,data.sizeReview.dictionaries);
   const sizePanel=host.querySelector('.mapping-size-review');
   const sizeResult=sizePanel.querySelector('.mapping-size-result');
   sizeResult.textContent=sizeIssue||'本次可提交尺码 '+submittedSizes.join('、');
   const sizeSupplement=sizePanel.querySelector('.mapping-size-supplement');
   sizeSupplement.textContent=supplementedSizes.length?'淘宝断码，按档口可供尺码补入 '+supplementedSizes.join('、'):'';
   sizeSupplement.hidden=!supplementedSizes.length;
   const sizeInput=host.querySelector('.mapping-marketplace-sizes');
   if(!sizesEdited)sizeInput.value=reviewedSizes.join(' ');
   sizeResult.classList.toggle('mapping-error',!!sizeIssue);
   if(sizeIssue||supplementedSizes.length)sizePanel.open=true;
   const missing=[
    ...(!data.categoryName?[{name:'category',message:data.categoryPrompt||'请选择互拓商品类别'}]:[]),
    ...missingFields(data.dynamic,attributes),
    ...missingFields(data.basic.filter(row=>data.categoryName||showMissing||row.name.startsWith('material_')),fields),
    ...(!selected.length?[{name:'colors',message:'请确认至少一组图片颜色对应'}]:[]),
    ...(sizeIssue?[{name:'sizes',message:sizeIssue}]:[]),
    ...(data.supplierPending?[{name:'supplier',message:'请选择当前商品的互拓供应商档案'}]:[])
   ];
   const list=host.querySelector('.mapping-missing');
   const listed=missing.filter(row=>row.name!=='sizes');
   list.innerHTML=listed.map(row=>`<li>${esc(row.message)}</li>`).join('');
   list.hidden=!listed.length;
   for(const input of host.querySelectorAll('[data-exception-name]')){
    const invalid=showMissing&&missing.some(row=>row.name===input.dataset.exceptionName);
    input.closest('label').classList.toggle('mapping-invalid',invalid);
    input.setAttribute('aria-invalid',String(invalid));
   }
   host.querySelector('[type=submit]').textContent=missing.length||data.optionsMessage?'保存已填资料':'确认颜色与资料并继续';
   return missing;
  }
  function bindImages(root){
   for(const img of root.querySelectorAll('img')){
    const markLoaded=()=>{if(img.naturalWidth)loadedImages.add(img.getAttribute('src'));};
    if(img.complete)markLoaded();
    img.addEventListener('load',markLoaded,{once:true});
    img.onclick=()=>FindImageViewer.open({src:img.src,alt:img.alt});
   }
  }
  function remember(row,supplierId,nameSource){
   const supplier=data.colors.suppliers.find(color=>color.id===supplierId);
   edits.set(row.id,{
    marketplaceId:row.id,supplierId:supplier?.id||'',
    marketplaceName:row.name,marketplaceImage:row.image,
    supplierName:supplier?.name||'',supplierImage:supplier?supplierImage(supplier)||'':'',
    ...(nameSource==='marketplace'?{nameSource}:{}),reason:'人工调整的对应关系'
   });
  }
  function editColors(focusId){
   colors(focusId);
   validate();
   host.dispatchEvent(new CustomEvent('buyer-form-dirty',{bubbles:true}));
  }
  function pickColor(side,id){
   const row=data.colors[side].find(color=>color.id===id);
   if(!row)return;
   const image=side==='suppliers'?supplierImage(row):row.image;
   if(!image){
    if(side==='suppliers'&&data.colors.supplierGallery?.length)openReferences(id,true);
    return;
   }
   if(!firstColor||firstColor.side===side){
    firstColor=firstColor?.row.id===id?null:{side,row:{...row,image}};
    colors(id);
    return;
   }
   const marketplace=side==='marketplace'?row:firstColor.row;
   const supplier=side==='suppliers'?row:firstColor.row;
   const previous=selection(marketplace);
   remember(marketplace,supplier.id,previous?.supplierId===supplier.id?previous.nameSource:undefined);
   notice=`已配对供应商「${supplier.name}」和淘宝「${marketplace.name}」。`;
   firstColor=null;
   editColors(id);
  }
  function openReferences(id,forPair=false){
   if(referenceDialog?.open)return;
   const supplier=data.colors.suppliers.find(row=>row.id===id),gallery=data.colors.supplierGallery||[];
   if(!supplier||!gallery.length)return;
   const dialog=document.createElement('dialog');
   referenceDialog=dialog;
   dialog.className='mapping-reference-dialog';
   dialog.setAttribute('aria-label','为'+supplier.name+'选择参考图');
   dialog.innerHTML=`<div class="section-heading"><h3>为「${esc(supplier.name)}」选择参考图</h3>
    <button type="button" class="secondary mapping-reference-cancel">取消</button></div>
    <p class="mapping-reference-status" role="status">请选择能核实这个颜色的供应商商品图。</p>
    <div class="mapping-supplier-colors">${gallery.map((image,index)=>`<figure>
      <img src="${esc(image)}" alt="供应商商品图 ${index+1}" loading="lazy" referrerpolicy="no-referrer">
      <figcaption>商品图 ${index+1}${image===supplierImage(supplier)?' · 当前参考图':''}
        <button type="button" class="secondary mapping-reference-pick" data-reference-index="${index}" aria-label="用商品图 ${index+1} 作为参考图">用作参考图</button>
      </figcaption></figure>`).join('')}</div>`;
   const status=dialog.querySelector('.mapping-reference-status');
   dialog.querySelector('.mapping-reference-cancel').onclick=()=>dialog.close();
   dialog.addEventListener('close',()=>{
    dialog.remove();
    if(referenceDialog===dialog)referenceDialog=null;
   });
   for(const button of dialog.querySelectorAll('[data-reference-index]')){
    button.onclick=()=>{
     const index=Number(button.dataset.referenceIndex),image=gallery[index],img=button.closest('figure').querySelector('img');
     if(!img.complete||!img.naturalWidth){
      status.textContent=img.complete?'商品图 '+(index+1)+' 加载失败，请选择其他可核对的图片。':'商品图 '+(index+1)+' 正在加载，请稍候。';
      return;
     }
     if(data.colors.suppliers.some(row=>row.id!==id&&supplierImage(row)===image)){
      status.textContent='这张图已关联其他供应商颜色，请选择能核实当前颜色的图片。';
      return;
     }
     dialog.close();
     chooseReference(supplier,index,forPair);
    };
   }
   bindImages(dialog);
   host.append(dialog);
   dialog.showModal();
  }
  function chooseReference(supplier,index,forPair){
   const image=data.colors.supplierGallery[index];
   loadedImages.add(image);
   const existing=pairs().filter(pair=>pair.supplierId===supplier.id);
   referenceImages.set(supplier.id,{index,image,name:supplier.name});
   for(const pair of existing){
    const marketplace=data.colors.marketplace.find(row=>row.id===pair.marketplaceId);
    remember(marketplace,supplier.id,pair.nameSource);
   }
   notice=`已为「${supplier.name}」选择商品图 ${index+1}。`;
   if(forPair&&firstColor?.side==='marketplace'){pickColor('suppliers',supplier.id);return;}
   if(forPair||firstColor?.row.id===supplier.id)firstColor={side:'suppliers',row:{...supplier,image}};
   editColors(supplier.id);
  }
  function chooseOutputName(supplierId,marketplaceId){
   const active=pairs().filter(pair=>pair.supplierId===supplierId);
   for(const pair of active){
    if(pair.marketplaceId!==marketplaceId&&pair.nameSource!=='marketplace')continue;
    const row=data.colors.marketplace.find(color=>color.id===pair.marketplaceId);
    remember(row,supplierId,pair.marketplaceId===marketplaceId?'marketplace':undefined);
   }
   const output=marketplaceId?data.colors.marketplace.find(color=>color.id===marketplaceId):data.colors.suppliers.find(color=>color.id===supplierId);
   notice=`最终色名已选「${output.name}」。`;
   editColors();
   const button=[...host.querySelectorAll('[data-name-supplier]')].find(node=>node.dataset.nameSupplier===supplierId&&node.dataset.nameMarketplace===marketplaceId);
   button?.focus({preventScroll:true});
  }
  function colors(focusId){
   const c=data.colors,selected=pairs(),count=selected.length;
   const section=host.querySelector('.mapping-color-review');
   const galleryOpen=section.querySelector('.mapping-supplier-gallery')?.open;
   const status=analyzing?(refreshing?'正在补读原淘宝记录并核对图片…':'AI正在对比颜色图片…')
     :data.colorAnalysis?.error?'颜色核对未完成：'+data.colorAnalysis.error
     :count?'已配对 '+count+' 组'+(edits.size?'（含人工调整）':data.manualColors&&!useSuggestions?'（已人工确认）':'（AI预填）')+'。'
     :'待配对。';
   const sourceCard=(row,side)=>{
    const isSupplier=side==='suppliers',sideName=isSupplier?'供应商':'淘宝';
    const image=isSupplier?supplierImage(row):row.image;
    const fromGallery=isSupplier&&referenceIndex(row.id)!==undefined;
    const hasGallery=isSupplier&&!!c.supplierGallery?.length;
    const paired=isSupplier?selected.some(pair=>pair.supplierId===row.id):selected.some(pair=>pair.marketplaceId===row.id);
    const active=firstColor?.row.id===row.id;
    return `<figure data-color-id="${esc(row.id)}" class="mapping-source-color ${active?'mapping-color-active':''}">
      ${image?`<img src="${esc(image)}" alt="${esc(sideName+' '+row.name+'，点击放大')}" referrerpolicy="no-referrer">`:'<span class="mapping-color-no-image">未取得此颜色图片</span>'}
      <figcaption><button type="button" class="secondary mapping-color-pick" data-color-side="${side}" data-pick-color="${esc(row.id)}" aria-label="${esc(sideName+' '+row.name)}" aria-pressed="${active}" ${image||(hasGallery&&!analyzing)?'':'disabled'}>${esc(row.name)}</button>
      ${image?`<small>${fromGallery?'人工选图 · ':''}${active?'已选，点另一侧':paired?'已配对':'待配对'}</small>`:hasGallery?'<small>点击色名后选择参考图</small>':''}
      ${image&&hasGallery?`<button type="button" class="secondary mapping-reference-edit" data-reference-for="${esc(row.id)}" aria-label="${esc('为'+row.name+'更换参考图')}" ${analyzing?'disabled':''}>更换参考图</button>`:''}</figcaption></figure>`;
   };
   const groups=c.suppliers.flatMap(supplier=>{
    const matched=selected.filter(pair=>pair.supplierId===supplier.id).map(pair=>({pair,row:c.marketplace.find(color=>color.id===pair.marketplaceId)})).filter(entry=>entry.row);
    if(!matched.length)return [];
    const named=matched.find(entry=>entry.pair.nameSource==='marketplace');
    const outputName=named?.row.name||supplier.name;
    const picture=named?.row||matched.find(entry=>entry.row.image)?.row;
    const nameButton=(name,id,active,source)=>`<button type="button" class="secondary mapping-output-name" data-name-supplier="${esc(supplier.id)}" data-name-marketplace="${esc(id)}" aria-pressed="${active}" aria-label="${esc('采用'+source+'色名 '+name)}">${esc(name)}</button>`;
    const aliases=matched.filter(entry=>entry.row.name!==supplier.name);
    const names=aliases.length?`<div class="mapping-color-names" role="group" aria-label="最终色名">${nameButton(supplier.name,'',!named,'供应商')}${aliases.map(({row})=>nameButton(row.name,row.id,row===named?.row,'淘宝')).join('')}</div>`:'';
    return [`<article class="mapping-color-pair" data-output-color="${esc(supplier.id)}">
      <div class="mapping-output-picture">${picture?`<img src="${esc(picture.image)}" alt="${esc(picture.name+'，提交色图')}" referrerpolicy="no-referrer">`:''}</div>
      <div class="mapping-pair-decision"><strong>最终色名 ${esc(outputName)}</strong>${names}
      ${data.unmatchedColorNames?.includes(outputName)?`<p class="mapping-error" role="status">互拓颜色库未匹配到「${esc(outputName)}」，请选择可用名称。</p>`:''}
      <div class="mapping-matched-colors">${matched.map(entry=>`<span class="mapping-matched-color">淘宝 ${esc(entry.row.name)}${entry.row===picture?' · 采用色图':''}${entry.pair.nameSource==='marketplace'?' · 采用此名称':''}<button type="button" class="secondary mapping-unpair" data-unpair="${esc(entry.row.id)}" aria-label="${esc('取消淘宝 '+entry.row.name+' 的配对')}">取消配对</button></span>`).join('')}</div></div></article>`];
   });
   const picked=firstColor
     ?`已选${firstColor.side==='suppliers'?'供应商':'淘宝'}「${firstColor.row.name}」，请点${firstColor.side==='suppliers'?'淘宝':'供应商'}对应的颜色。`
     :'先点一侧色名，再点另一侧的同色名称。供应商缺色图时可从图库选图。';
   const gallery=(c.supplierGallery||[]).map((image,index)=>`<figure><img src="${esc(image)}" alt="供应商商品图 ${index+1}" loading="lazy" referrerpolicy="no-referrer"><figcaption>商品图 ${index+1}</figcaption></figure>`).join('');
   section.innerHTML=`<div class="section-heading"><div><h4>供应商与淘宝颜色对照</h4></div><div class="buyer-task-actions"><button type="button" class="secondary mapping-analyze">重新用AI匹配</button><button type="button" class="secondary mapping-refresh-colors">补读淘宝颜色图片</button>${data.browserColorRefresh?'<button type="button" class="secondary mapping-refresh-browser-colors">从原淘宝链接读取色图</button>':''}${edits.size||data.manualColors?'<button type="button" class="secondary mapping-use-ai">改用最新AI建议</button>':''}</div></div>
     <p class="mapping-color-status" role="status">${esc([data.refreshMessage,notice,status].filter(Boolean).join(' '))}</p>
     <div class="mapping-color-instruction ${firstColor?'mapping-color-instruction-active':''}"><span role="status">${esc(picked)}</span>${firstColor?'<button type="button" class="secondary mapping-cancel-pick">取消选择</button>':''}</div>
     <div class="mapping-color-sources"><section><h5>供应商颜色（${c.suppliers.length}）</h5><div class="mapping-supplier-colors">${c.suppliers.map(row=>sourceCard(row,'suppliers')).join('')||'<p>未取得供应商颜色</p>'}</div>${gallery?`<details class="mapping-supplier-gallery" ${galleryOpen?'open':''}><summary>供应商已采集图片</summary><div class="mapping-supplier-colors">${gallery}</div></details>`:''}</section>
     <section><h5>淘宝颜色（${c.marketplace.length}）</h5><div class="mapping-marketplace-colors">${c.marketplace.map(row=>sourceCard(row,'marketplace')).join('')||'<p>尚未取得淘宝颜色图片，请补读原采集记录。</p>'}</div></section></div>
     <h5>本次提交颜色（${groups.length}）</h5>${groups.join('')||'<p class="muted">配对后在这里核对最终色名和色图。</p>'}`;
   const analyzeButton=section.querySelector('.mapping-analyze'),refreshButton=section.querySelector('.mapping-refresh-colors');
   analyzeButton.disabled=working||analyzing||!data.colorAnalysis?.canAnalyze;
   refreshButton.disabled=working||analyzing;
   analyzeButton.onclick=()=>analyze({retry:true});
   refreshButton.onclick=()=>analyze({refresh:true});
   const browserRefreshButton=section.querySelector('.mapping-refresh-browser-colors');
   if(browserRefreshButton){
     browserRefreshButton.disabled=working||analyzing||data.browserColorRefresh?.state==='waiting';
     browserRefreshButton.textContent=data.browserColorRefresh?.state==='waiting'?'正在等待浏览器补读…':data.browserColorRefresh?.state==='ready'?'整理已读取的淘宝色图':data.browserColorRefresh?.state==='failed'?'重试淘宝颜色图读取':'从原淘宝链接读取色图';
    browserRefreshButton.onclick=()=>perform(async()=>{
      if(data.browserColorRefresh?.state==='ready'){
       const updated=await window.desktop.analyzeMappingColors(task.id,{signature:data.signature,browserRefreshCheck:true});
       receive(updated,data,null);message(updated.refreshMessage||'颜色图片已补入，请核对配对。');await onSaved();return;
      }
      if(data.browserColorRefresh?.state==='failed')message(data.browserColorRefresh.error||'上次颜色图采集失败，正在重新安排。',true);
      const saved=await save(true);if(!saved?.saved)return;
      const result=await window.desktop.refreshTaobaoColorImages(task.id,{signature:data.signature});
      await onSaved();
      if(result?.colorRefreshState==='complete'){
       receive(result,data,null);message(result.refreshMessage||'淘宝颜色图片已补入，请核对配对。');return;
      }
      if(!result?.queued){
       if(result?.colorRefreshState==='ready'){
        const updated=await window.desktop.analyzeMappingColors(task.id,{signature:result.signature||data.signature,browserRefreshCheck:true});
        receive(updated,data,null);message(updated.refreshMessage||'淘宝颜色图已补入，请核对配对。');await onSaved();return;
       }
       message(result?.refreshMessage||'淘宝颜色图片已准备整理。');return;
      }
      message('已安排补读淘宝SKU颜色图，保持配对浏览器在线…');
      for(let attempt=0;attempt<150&&host.isConnected;attempt++){
       if(attempt)await new Promise(resolve=>setTimeout(resolve,1000));
       const snapshot=await window.desktop.snapshot(),refreshState=snapshot.buyerTasks?.find(row=>row.id===task.id)?.taobaoColorRefresh;
       if(refreshState?.state==='waiting'||!refreshState)continue;
       if(refreshState.state==='failed'){
        const before=data,updated=await window.desktop.mappingExceptions(task.id);receive(updated,before,null);
        message(refreshState.error||'淘宝颜色图补读失败，请检查商品页面后重试。',true);await onSaved();return;
       }
       if(refreshState.state==='ready'){
        const analyzed=await window.desktop.analyzeMappingColors(task.id,{signature:data.signature,browserRefreshCheck:true});
        receive(analyzed,data,null);message(analyzed.refreshMessage||'淘宝颜色图已补入，请核对配对。');await onSaved();return;
       }
       const before=data,updated=await window.desktop.mappingExceptions(task.id);receive(updated,before,null);
       message('浏览器颜色图读取已结束，请检查待办提示。',true);await onSaved();return;
      }
      message('淘宝页面还未返回颜色图，请确认配对浏览器在线后重试。',true);
    });
   }
   const useAI=section.querySelector('.mapping-use-ai');
   if(useAI){useAI.disabled=analyzing;useAI.onclick=()=>{edits.clear();referenceImages.clear();firstColor=null;useSuggestions=true;notice='已采用最新AI建议，请核对。';editColors();};}
   const cancel=section.querySelector('.mapping-cancel-pick');
   if(cancel)cancel.onclick=()=>{const id=firstColor.row.id;firstColor=null;colors(id);};
   const pickButtons=[...section.querySelectorAll('[data-pick-color]')];
   for(const button of pickButtons)button.onclick=()=>pickColor(button.dataset.colorSide,button.dataset.pickColor);
   for(const button of section.querySelectorAll('[data-reference-for]'))button.onclick=()=>openReferences(button.dataset.referenceFor);
   for(const button of section.querySelectorAll('[data-name-supplier]'))button.onclick=()=>chooseOutputName(button.dataset.nameSupplier,button.dataset.nameMarketplace);
   for(const button of section.querySelectorAll('[data-unpair]'))button.onclick=()=>{
    const row=c.marketplace.find(color=>color.id===button.dataset.unpair);
    remember(row,'');
    firstColor=null;
    notice=`已取消淘宝「${row.name}」的配对。`;
    editColors(row.id);
   };
   bindImages(section);
   if(focusId)pickButtons.find(button=>button.dataset.pickColor===focusId)?.focus({preventScroll:true});
  }
  function control(row,value){
   const values=Array.isArray(value)?value:[value];
   if(row.optionsUnavailable)return `<select data-exception-name="${esc(row.name)}" disabled><option>选项暂不可用</option></select>`;
   if(row.options.length)return `<select data-exception-name="${esc(row.name)}" ${multi(row)?'multiple':''}><option value="">请选择</option>${row.options.map(o=>`<option value="${esc(o.value)}" ${values.includes(o.value)?'selected':''}>${esc(o.label)}</option>`).join('')}</select>`;
   return `<input data-exception-name="${esc(row.name)}" data-exception-multiple="${multi(row)}" value="${esc(Array.isArray(value)?value.join('、'):value||'')}" maxlength="500">`;
  }
  function restore(saved){if(!saved)return;for(const [group,root]of [['attributes','.mapping-dynamic'],['fields','.mapping-basic']])for(const n of host.querySelector(root).querySelectorAll('[data-exception-name]')){const value=saved[group]?.[n.dataset.exceptionName];if(value===undefined)continue;if(n.multiple)[...n.options].forEach(o=>o.selected=Array.isArray(value)&&value.includes(o.value));else n.value=Array.isArray(value)?value.join('、'):value;}}
  function updateButtons(){
   const blocked=working||analyzing;
   for(const button of host.querySelectorAll('.mapping-reload,.mapping-prefill,.mapping-save-draft,.mapping-refresh-colors,.mapping-retry-images,[type=submit]'))button.disabled=blocked;
   const analyzeButton=host.querySelector('.mapping-analyze');
   if(analyzeButton)analyzeButton.disabled=blocked||!data.colorAnalysis?.canAnalyze;
   const form=host.querySelector('form');
   if(form)form.inert=working;
   const button=host.querySelector('.mapping-apply-category'),picker=host.querySelector('.mapping-category-select');
   if(button)button.disabled=blocked||!picker.value||picker.value===data.categoryCode;
  }
  function message(value,warning=false){
   const status=host.querySelector('.mapping-save-status');
   if(status){status.textContent=value;status.classList.toggle('mapping-error',warning);}
  }
  async function perform(work){
   if(working||analyzing)return;
   working=true;
   updateButtons();
   try{await work();}
   catch(error){message(String(error.message||error).replace(/^Error invoking remote method '[^']+': Error: /,''),true);}
   finally{working=false;if(host.isConnected)updateButtons();}
  }
  function draw(saved){
   if(!host.isConnected)return;
   const basicOpen=host.querySelector('.mapping-basic')?.open, attributesOpen=host.querySelector('.mapping-attributes-more')?.open;
   const sizeOpen=host.querySelector('.mapping-size-review')?.open;
   const sizeReview=data.sizeReview,verifiedSizes=saved?.verifiedMarketplaceSizes??sizeReview.verifiedMarketplaceSizes;
   sizesEdited=saved?.verifiedMarketplaceSizes!==undefined;
   const values=data.values||{}, attr=data.dynamic.filter(row=>row.required&&!filled(values.extendedAttributes?.[row.name]));
   const other=data.dynamic.filter(row=>!attr.includes(row));
   const field=row=>`<label>${esc(row.name)}${row.required?' *':''}${control(row,values.extendedAttributes?.[row.name])}</label>`;
   const prefillAvailable=data.prefill?.available&&!!window.desktop.prefillBuyerMapping;
   const prefillReady=data.prefill?.state==='ready';
   const options=data.categoryOptions||[];
   const categoryPicker=options.length?`<div class="mapping-category"><label>互拓商品类别 *<select class="mapping-category-select"><option value="">请选择类别</option>${options.map(row=>`<option value="${esc(row.code)}" ${row.code===data.categoryCode?'selected':''}>${esc(row.name)}（${esc(row.code)}）</option>`).join('')}</select></label><button type="button" class="secondary mapping-apply-category">保存类别</button></div>`:data.categoryName?`<p>互拓商品类别：${esc(data.categoryName)}</p>`:'';
   host.innerHTML=`<div class="section-heading"><h3>核对互拓资料</h3><div class="buyer-task-actions">
    ${prefillAvailable?`<button type="button" class="secondary mapping-prefill">${prefillReady?'让 AI 重新整理':'用 AI 预填'}</button>`:''}
    <button type="button" class="secondary mapping-reload">刷新选项</button></div></div>
    <p class="mapping-prefill-status muted" role="status">${prefillReady?'已载入预填资料，请修改或确认。':data.prefill?.state==='error'?'已保留可用资料，可以重试 AI 预填。':''}</p>
    <form class="mapping-exception-form">
     ${categoryPicker}
     ${data.optionsMessage?`<p class="muted" role="status">${esc(data.optionsMessage)}</p>`:''}
     ${(data.reviewNotes||[]).map(note=>`<p class="muted">${esc(note)}</p>`).join('')}
     <ul class="mapping-missing"></ul>
     <details class="mapping-size-review" ${sizeOpen||verifiedSizes.length?'open':''}>
      <summary>核对尺码 <span class="mapping-size-result" role="status"></span></summary>
      <p>供应商可供尺码 ${esc(sizeReview.supplierSizes.join('、')||'待取得')}</p>
      <p>原采集的淘宝尺码 ${esc(sizeReview.collectedMarketplaceSizes.join('、')||'未取得')}</p>
      <p class="mapping-size-supplement" hidden></p>
      <div class="buyer-task-actions">
       ${sizeReview.marketplaceUrl?'<button type="button" class="secondary" data-size-source="marketplaceUrl">打开原淘宝商品</button>':''}
       ${sizeReview.supplierUrl?'<button type="button" class="secondary" data-size-source="supplierUrl">查看供应商下单尺码</button>':''}
      </div>
      <label>从原商品核对的淘宝尺码<input class="mapping-marketplace-sizes" value="${esc(verifiedSizes.join(' '))}" maxlength="6000" aria-describedby="mappingSizeHint"></label>
      <small id="mappingSizeHint">采集尺码不完整时，填写原商品下单区内已配对颜色共同可选的尺码，用空格分隔。留空沿用采集值。</small>
     </details>
     ${data.liningDefaults?.length?`<p class="mapping-default-note">里料已补填：${data.liningDefaults.map(row=>esc(row.field+' '+(Array.isArray(row.value)?row.value.join('、'):row.value))).join('；')}。${esc(data.liningDefaults[0].reason)}</p>`:''}
     <div class="mapping-dynamic"><div class="form-grid">${attr.map(field).join('')}</div>
      ${other.length?`<details class="mapping-attributes-more" ${(attributesOpen??prefillReady)?'open':''}><summary>已填写及可调整的类别属性（${other.length}）</summary><div class="form-grid">${other.map(field).join('')}</div></details>`:''}
     </div>
     <details class="mapping-basic"><summary>通用字段与材质</summary><div class="form-grid">${data.basic.map(row=>`<label>${esc(row.label)}${row.required?' *':''}${control(row,values[row.name])}</label>`).join('')}</div></details>
     <section class="mapping-color-review"></section>
     <p class="mapping-save-status" role="status"></p>
     <div class="buyer-task-actions"><button type="button" class="secondary mapping-save-draft">暂存，不继续</button><button type="submit">保存已填资料</button><button type="button" class="secondary mapping-retry-images" hidden>重试加载色图</button></div>
    </form>`;
   restore(saved&&saved.categoryName!==undefined&&saved.categoryName!==data.categoryName?{...saved,attributes:{}}:saved);
   colors();
   validate();
   host.querySelector('.mapping-basic').open=basicOpen??(prefillReady||data.basic.some(row=>row.required&&!filled(values[row.name])));
   host.querySelectorAll('[data-exception-name]').forEach(input=>{input.onchange=validate;input.oninput=validate;});
   host.querySelector('.mapping-marketplace-sizes').oninput=()=>{sizesEdited=true;validate();};
   for(const button of host.querySelectorAll('[data-size-source]')){
    button.onclick=()=>void window.desktop.openProductDetail(sizeReview[button.dataset.sizeSource]).catch(error=>message(String(error.message||error),true));
   }
   const picker=host.querySelector('.mapping-category-select');
   if(picker){
    picker.onchange=updateButtons;
    host.querySelector('.mapping-apply-category').onclick=()=>perform(async()=>{
     const result=await window.desktop.selectMappingCategory(task.id,{signature:data.categorySignature,category:picker.value});
     if(!result.saved){message(result.message);return;}
     showMissing=false;
     await refreshOptions();
     await onSaved();
     const current=draft();
     if(!Object.keys(current.attributes).length&&!Object.keys(current.fields).length&&current.verifiedMarketplaceSizes===undefined&&!edits.size&&!referenceImages.size&&!useSuggestions)host.dispatchEvent(new CustomEvent('buyer-form-saved',{bubbles:true}));
     if(shouldPrefill()&&await startPrefill())return;
     message('已保存类别「'+result.categoryName+'」。');
    });
   }
   const prefillButton=host.querySelector('.mapping-prefill');
   if(prefillButton)prefillButton.onclick=()=>perform(()=>startPrefill(true));
   host.querySelector('.mapping-reload').onclick=()=>perform(async()=>{
    await refreshOptions({refresh:true});
    if(host.isConnected&&shouldPrefill())await startPrefill();
   });
   host.querySelector('.mapping-save-draft').onclick=()=>perform(async()=>{
    await window.desktop.saveBuyerFormDraft(task.id,host.mappingDraft());
    message('已暂存当前输入。');
    host.dispatchEvent(new CustomEvent('buyer-form-saved',{bubbles:true}));
   });
   host.querySelector('.mapping-retry-images').onclick=()=>{
    colors();
    message('已重新加载配对色图，图片显示后可再次确认。');
   };
   host.querySelector('form').onsubmit=event=>{event.preventDefault();void perform(save);};
   updateButtons();
  }
  const shouldPrefill=()=>!!window.desktop.prefillBuyerMapping&&data.prefill?.available&&data.prefill.state==='idle';
  async function startPrefill(force=false){
   const status=host.querySelector('.mapping-prefill-status');
   if(status)status.textContent='正在安排 AI 预填互拓资料…';
   const result=await window.desktop.prefillBuyerMapping(task.id,{signature:data.signature,force});
   if(!result.started){if(status)status.textContent=result.message||'';return false;}
   if(host.isConnected)await onContinue(result);
   return true;
  }
  async function refreshOptions(options){
   const before=data,result=await window.desktop.mappingExceptions(task.id,options);
   if(host.isConnected)receive(result,before,draft());
  }
   async function save(forcePartial=false){
   showMissing=true;
   const issues=validate();
   const value=draft(), selected=value.colorPairs;
   const unread=new Set();
   for(const pair of selected){
    const marketplace=data.colors.marketplace.find(row=>row.id===pair.marketplaceId);
    const supplier=data.colors.suppliers.find(row=>row.id===pair.supplierId);
    if(!loadedImages.has(marketplace.image))unread.add('淘宝「'+marketplace.name+'」');
    if(!loadedImages.has(supplierImage(supplier)))unread.add('供应商「'+supplier.name+'」');
   }
   const imageWarning=unread.size?[...unread].join('、')+'的色图尚未加载成功，请重试加载或重新配对。':'';
   const ready=!issues.length&&!data.optionsMessage;
   host.querySelector('.mapping-retry-images').hidden=!unread.size;
    if(ready&&imageWarning&&!forcePartial){
    message('当前商品等待核对色图。'+imageWarning,true);
    return;
   }
   message('正在保存互拓资料…');
   const submitted=(selector,edited)=>Object.fromEntries(Object.entries(read(host.querySelector(selector))).filter(([key,current])=>filled(current)||Object.hasOwn(edited,key)));
   const result=await window.desktop.saveMappingExceptions(task.id,{
    signature:data.signature,categoryName:data.categoryName,
    attributes:submitted('.mapping-dynamic',value.attributes),fields:submitted('.mapping-basic',value.fields),
    verifiedMarketplaceSizes:value.verifiedMarketplaceSizes,
    ...(!imageWarning&&(selected.length||edits.size||useSuggestions)?{colorPairs:selected,colorsConfirmed:true}:{}),
     continueWhenReady:ready&&!forcePartial
   });
   if(!host.isConnected)return;
   if(!result?.saved){message(result?.message||'当前资料待重新核对后保存。',true);return;}
   if(result.continued){host.dispatchEvent(new CustomEvent('buyer-form-saved',{bubbles:true}));await onContinue(result);return;}
   const missing=result.missing||[];
   const status=result.message||(missing.length?'已保存资料，当前商品仍有待补项。'+missing.join('。'):'资料已保存。');
   const feedback=[status,imageWarning].filter(Boolean).join(' ');
   message(feedback,!!(result.message||imageWarning));
   await onSaved();
   if(!imageWarning){
    for(const {supplierId} of selected)referenceImages.delete(supplierId);
    edits.clear();useSuggestions=false;firstColor=null;
    if(!referenceImages.size)host.dispatchEvent(new CustomEvent('buyer-form-saved',{bubbles:true}));
   }
   const before=data, updated=await window.desktop.mappingExceptions(task.id);
   if(!host.isConnected)return;
   receive(updated,before,null);
   message(feedback,!!(result.message||imageWarning));
   host.querySelector('.mapping-retry-images').hidden=!imageWarning;
   if(result.message&&!missing.length&&!imageWarning){
    const retry=document.createElement('button');
    retry.type='button';
    retry.className='secondary mapping-retry-continue';
    retry.textContent='继续当前商品';
    retry.onclick=()=>perform(async()=>{
     message('资料已保存，正在继续处理当前商品…');
     await window.desktop.retryBuyerAuto(task.id);
     await onContinue({saved:true,continued:true});
    });
    host.querySelector('form > .buyer-task-actions').append(retry);
   }
    return result;
  }
  function retainColorEdits(){
   let dropped=0;
   for(const [id,picture] of referenceImages){
    if(data.colors.suppliers.find(row=>row.id===id)?.name!==picture.name||data.colors.supplierGallery?.[picture.index]!==picture.image){
     referenceImages.delete(id);dropped++;
    }
   }
   for(const [id,edit] of edits){
    const marketplace=data.colors.marketplace.find(row=>row.id===id),supplier=data.colors.suppliers.find(row=>row.id===edit.supplierId);
    if(!marketplace||marketplace.name!==edit.marketplaceName||marketplace.image!==edit.marketplaceImage||edit.supplierId&&(!supplier||supplierImage(supplier)!==edit.supplierImage||supplier.name!==edit.supplierName)){
     edits.delete(id);dropped++;
    }
   }
   if(dropped)notice='部分色图已更新，请重新核对对应颜色。';
  }
  function receive(result,before,saved){
   const sameSource=before.attributeSignature===result.attributeSignature||before.signature===result.signature;
   data=result;
   if(!sameSource){edits.clear();referenceImages.clear();saved=null;notice='供货资料已变化，请重新核对。';}
   if(saved&&before.sizeReview.marketplaceUrl!==result.sizeReview.marketplaceUrl){
    saved={...saved,verifiedMarketplaceSizes:undefined};
   }
   retainColorEdits();
   if(firstColor){
    const current=data.colors[firstColor.side].find(row=>row.id===firstColor.row.id);
    if(!sameSource||!current||current.name!==firstColor.row.name||(firstColor.side==='suppliers'?supplierImage(current):current.image)!==firstColor.row.image)firstColor=null;
   }
   draw(saved);
  }
  async function analyze(options={}){
   if(analyzing||working)return;
   analyzing=true;refreshing=options.refresh===true;
   const before=data,signature=data.signature,key=task.id+signature;
   colors();updateButtons();
   try{
    if(!requests.has(key))requests.set(key,window.desktop.analyzeMappingColors(task.id,{signature,...options}).finally(()=>requests.delete(key)));
    const result=await requests.get(key);
    if(host.isConnected)receive(result,before,draft());
   }catch(error){
    if(host.isConnected)data.colorAnalysis={...data.colorAnalysis,error:String(error.message||error)};
   }finally{
    analyzing=false;
    if(host.isConnected){colors();updateButtons();}
   }
  }
  try{
   data=await window.desktop.mappingExceptions(task.id);
   if(!host.isConnected)return;
   const saved=(host.pendingLocalDraft?.binding===data.signature?host.pendingLocalDraft:data.localDraft)?.data;
   if(saved?.edits)edits=new Map(saved.edits);
   if(saved?.referenceImages)referenceImages=new Map(saved.referenceImages);
   useSuggestions=saved?.useSuggestions===true;
   retainColorEdits();
   if(!saved&&shouldPrefill()){
    host.querySelector('[role=status]').textContent='AI 正在预填互拓资料…';
    working=true;
    try{if(await startPrefill())return;}
    catch(error){if(!host.isConnected)return;draw();message(String(error.message||error));return;}
    finally{working=false;if(host.isConnected&&host.querySelector('form'))updateButtons();}
   }
   draw(saved);
   if(saved)message('已恢复本机暂存输入。');
   if(data.categoryName&&data.colorAnalysis?.state==='idle'&&data.colorAnalysis.canAnalyze&&data.colors.suppliers.length&&window.desktop.analyzeMappingColors)void analyze();
  }catch{
   host.innerHTML='<h3>待补互拓资料</h3><p role="status">暂时无法读取当前待办。</p><button type="button" class="secondary mapping-retry-options">重新读取</button>';
   host.querySelector('button').onclick=()=>mount(task,host,onContinue,onSaved);
  }
 }
 return{mount,capture:host=>host?.mappingDraft?.()};
})();
