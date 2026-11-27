globalThis.FindImageViewer = (() => {
  const viewers=new Map();let active=null;
  function create(id){
    const dialog=document.createElement('dialog');dialog.id=id;dialog.className='product-image-viewer';dialog.setAttribute('aria-label','商品图片放大预览');
    dialog.innerHTML='<div class="image-viewer-heading"><strong></strong><button type="button" class="image-viewer-close" aria-label="关闭图片预览">关闭</button></div><div class="image-viewer-tools" role="toolbar" aria-label="图片缩放"><button type="button" data-zoom="out" aria-label="缩小图片">缩小</button><output aria-label="当前图片比例">—</output><button type="button" data-zoom="in" aria-label="放大图片">放大</button><button type="button" data-zoom="fit">适应窗口</button><button type="button" data-zoom="actual">原尺寸 100%</button><span>滚轮缩放 · 拖动查看 · Esc 关闭</span></div><div class="image-viewer-stage" tabindex="0" aria-label="图片区域，可滚轮缩放和拖动"><div class="image-viewer-canvas"><img alt="商品图片" draggable="false" referrerpolicy="no-referrer"></div></div><p class="image-viewer-status" role="status"></p>';
    document.body.append(dialog);
    const stage=dialog.querySelector('.image-viewer-stage'),canvas=dialog.querySelector('.image-viewer-canvas'),img=canvas.querySelector('img'),status=dialog.querySelector('.image-viewer-status'),output=dialog.querySelector('output');
    const state={dialog,stage,img,scale:1,mode:'fit',width:0,height:0,epoch:0,note:'',drag:null};
    const layout=()=>{
      const width=state.width*state.scale,height=state.height*state.scale,cw=Math.max(stage.clientWidth,width+24),ch=Math.max(stage.clientHeight,height+24);
      canvas.style.width=cw+'px';canvas.style.height=ch+'px';img.style.width=width+'px';img.style.height=height+'px';img.style.left=(cw-width)/2+'px';img.style.top=(ch-height)/2+'px';
      output.value=Math.round(state.scale*100)+'%';
      for(const button of dialog.querySelectorAll('[data-zoom]'))button.disabled=!state.width||button.dataset.zoom==='out'&&state.scale<=0.01||button.dataset.zoom==='in'&&state.scale>=8;
      status.textContent=state.note|| (state.width?`图片 ${state.width} × ${state.height}，可放大查看细节`:'正在加载图片…');
    };
    const setScale=(scale,x=stage.clientWidth/2,y=stage.clientHeight/2)=>{
      if(!state.width)return;
      const ix=(stage.scrollLeft+x-(canvas.offsetWidth-state.width*state.scale)/2)/state.scale,iy=(stage.scrollTop+y-(canvas.offsetHeight-state.height*state.scale)/2)/state.scale;
      state.scale=Math.max(0.01,Math.min(8,scale));layout();
      stage.scrollLeft=ix*state.scale+(canvas.offsetWidth-state.width*state.scale)/2-x;stage.scrollTop=iy*state.scale+(canvas.offsetHeight-state.height*state.scale)/2-y;
    };
    const fit=()=>{if(!state.width)return;state.mode='fit';state.scale=Math.min(8,Math.max(0.01,Math.min((stage.clientWidth-24)/state.width,(stage.clientHeight-24)/state.height)));layout();stage.scrollLeft=0;stage.scrollTop=0;};
    const zoom=(factor,x,y)=>{state.mode='custom';setScale(state.scale*factor,x,y);};
    state.layout=layout;state.fit=fit;
    const ready=()=>{if(!dialog.open||!img.naturalWidth)return;const previousWidth=state.width*state.scale;state.width=img.naturalWidth;state.height=img.naturalHeight;if(state.mode==='fit')fit();else{if(previousWidth)state.scale=previousWidth/state.width;layout();}};
    state.setImage=src=>{img.src=src;if(img.complete&&img.naturalWidth)ready();};
    img.onload=ready;
    img.onerror=()=>{if(!dialog.open||!img.getAttribute('src')||img.naturalWidth)return;state.note='图片暂时无法加载，请关闭后重试';state.width=0;state.height=0;layout();};
    dialog.querySelector('.image-viewer-close').onclick=()=>dialog.close();
    dialog.querySelector('.image-viewer-tools').onclick=event=>{const action=event.target.closest('[data-zoom]')?.dataset.zoom;if(action==='fit')fit();else if(action==='actual'){state.mode='custom';setScale(1);}else if(action)zoom(action==='in'?1.25:0.8);};
    stage.addEventListener('wheel',event=>{event.preventDefault();const rect=stage.getBoundingClientRect();zoom(event.deltaY<0?1.15:1/1.15,event.clientX-rect.left,event.clientY-rect.top);},{passive:false});
    stage.addEventListener('dblclick',()=>{if(state.mode==='fit'){state.mode='custom';setScale(Math.max(1,state.scale*2));}else fit();});
    stage.addEventListener('pointerdown',event=>{if(event.button!==0||!state.width)return;state.drag={id:event.pointerId,x:event.clientX,y:event.clientY,left:stage.scrollLeft,top:stage.scrollTop};stage.setPointerCapture(event.pointerId);stage.classList.add('dragging');event.preventDefault();});
    stage.addEventListener('pointermove',event=>{const drag=state.drag;if(drag?.id===event.pointerId){stage.scrollLeft=drag.left+drag.x-event.clientX;stage.scrollTop=drag.top+drag.y-event.clientY;}});
    const stopDrag=()=>{state.drag=null;stage.classList.remove('dragging');};
    stage.addEventListener('pointerup',stopDrag);stage.addEventListener('pointercancel',stopDrag);stage.addEventListener('lostpointercapture',stopDrag);
    dialog.addEventListener('keydown',event=>{if(['+','=','-','0','1'].includes(event.key)){event.preventDefault();if(event.key==='0')fit();else if(event.key==='1'){state.mode='custom';setScale(1);}else zoom(event.key==='-'?0.8:1.25);}});
    dialog.addEventListener('click',event=>{if(event.target===dialog)dialog.close();});
    dialog.addEventListener('close',()=>{if(dialog.open)return;state.epoch++;stopDrag();img.removeAttribute('src');state.width=0;state.height=0;if(active===state)active=null;});
    new ResizeObserver(()=>{if(dialog.open){if(state.mode==='fit')fit();else layout();}}).observe(stage);
    viewers.set(id,state);return state;
  }
  function open({src,alt='商品图片',loadFull,onCrop,id='reviewImageDialog'}){
    if(!src&&!loadFull)return;
    const state=viewers.get(id)||create(id);if(active&&active!==state)active.dialog.close();
    const epoch=++state.epoch;active=state;state.mode='fit';state.width=0;state.height=0;state.scale=1;state.note=loadFull?'正在读取高清图片，可先查看当前图片…':'';
    state.dialog.querySelector('.image-viewer-heading strong').textContent=alt;state.img.alt=alt;
    let crop=state.dialog.querySelector('.image-viewer-crop');if(!crop){crop=document.createElement('button');crop.type='button';crop.className='image-viewer-crop';crop.textContent='裁切尺码表';state.dialog.querySelector('.image-viewer-tools').append(crop);}
    crop.hidden=typeof onCrop!=='function';crop.onclick=onCrop?()=>onCrop():null;
    if(!state.dialog.open)state.dialog.showModal();state.layout();if(src)state.setImage(src);
    if(loadFull)void Promise.resolve().then(loadFull).then(result=>{
      if(!state.dialog.open||state.epoch!==epoch)return;
      const full=typeof result==='string'?result:result?.image;if(!full)throw Error('empty image');state.note='';state.setImage(full);state.layout();
    }).catch(()=>{if(state.dialog.open&&state.epoch===epoch){state.note='高清图片读取失败，当前显示预览图；请关闭后重试';state.layout();}});
    return state.dialog;
  }
  return{open,close:()=>active?.dialog.close()};
})();

globalThis.FindReviewUI = (() => {
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  let dialog,epoch=0;
  function open({ item, query, candidateImage, onSave, loadEvidence, fullEvidenceImage, constructionItem, isBuyerSupplier = false, isBuyerMarketplace = false }) {
    if (!FindReview.comparison(item)) return;
    if (!dialog) {
      dialog = document.createElement('dialog'); dialog.id = 'reviewDialog'; dialog.className = 'review-dialog';
      dialog.setAttribute('aria-labelledby', 'reviewTitle'); document.body.append(dialog);
    }
    if (dialog.open) return;
    const human = FindReview.decision(item), model = item.visualComparison;
    const conflicts=[...new Set([...FindReview.constructionDifferences(item),...(constructionItem?.visualComparison?.differences||[])])];
    dialog.innerHTML = `<div class="review-heading"><h2 id="reviewTitle">核对商品款式</h2><button type="button" id="closeReview">关闭</button></div>
      <p>${esc(item.platform==='taobao'?(item.title||item.id):(item.goodsId || item.title || item.id))} · ${esc(FindReview.status(item, 'manual'))}</p>
      ${item.platform==='taobao'?`<p>销量：${esc(globalThis.TaobaoSales?.label(item)||'未采集')} · 价格：${item.price==null?'未采集':'¥'+esc(item.price)}。销量仅用于候选排序，同款结论以图片为准。</p>`:''}
      ${conflicts.length?`<section class="review-construction-warning" role="alert"><strong>存在针织 / 面料工艺差异</strong>${conflicts.map(value=>`<p>${esc(value)}</p>`).join('')}<p>领型、拉链相似不能抵消织法差异。若详情仍无法排除差异，请排除候选或选择无法判断。</p><label><input id="constructionChecked" type="checkbox">已对照详情与高清图，确认上述工艺差异并非真实商品差异</label></section>`:''}
      <div class="review-images"><figure><figcaption>原图</figcaption><img class="review-source" alt="原始商品图"></figure><figure><figcaption>候选商品图</figcaption><img class="review-candidate" alt="候选商品图" referrerpolicy="no-referrer"></figure></div>
      ${loadEvidence?'<section class="review-detail-evidence"><h3>详情图片对照</h3><p class="review-gallery-status" role="status">正在自动读取来源图集和供应商详情图…</p><div class="review-detail-columns"><div><strong>需要的商品</strong><div class="review-source-gallery"></div></div><div><strong>供应商商品</strong><div class="review-candidate-gallery"></div></div></div><p class="review-hint">点击详情图读取高清原图。请对照领片、衣身、袖口的织纹方向、粗细和凹凸结构，不凭一张主图确认。</p></section>':''}
      <p class="review-hint">${item.imageEvidence ? `送模图片 ${esc(item.imageEvidence.width)}×${esc(item.imageEvidence.height)}，来源 ${esc(item.imageEvidence.sourceWidth)}×${esc(item.imageEvidence.sourceHeight)}。` : '旧任务未保存送模图片，建议用高清图重新比对。'}点击图片展开查看；无法看清时选择“无法判断”。</p>
      <section class="review-evidence"><div class="review-score"><strong>模型匹配分：${esc(FindReview.scoreText(FindReview.modelScore(item)))}</strong><span>模型原始建议：${esc(FindReview.labels[model.verdict])}</span></div>${['matches', 'differences', 'uncertainties'].map((key, index) => `<p>${['吻合', '差异', '待核实'][index]}：${esc((model[key] || []).join('；') || '无')}</p>`).join('')}</section>
      <p class="review-hint">优先核对针织组织、纹路密度、面料表面结构，再核对品类、廓形、领口、门襟、袖型、口袋、下摆、拼接、图案位置和装饰。颜色、光线或拍摄背景不同通常不影响同款判断；匹配分只用于排序参考，不代表同款概率。</p>
      <p class="review-hint buyer-review-next-step">${isBuyerSupplier ? '确认同款后，将继续供应商资料采集。' : isBuyerMarketplace ? '确认同款后，将使用这款淘宝商品作为套图来源，继续互拓采集。' : item.platform === 'taobao' ? '确认同款后，可回到买手任务选择套图来源。' : '确认同款后，将进入供应商资料采集。'}</p>
      <label class="review-note-label">补充说明（可选）<textarea id="reviewNote" maxlength="500" rows="2" placeholder="可记录款式细节或判断依据"></textarea></label>
      <details class="review-advanced"><summary>补充审核选项（可选）</summary><label>人工结论<select id="humanVerdict">${Object.entries(FindReview.labels).map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select></label><label>调整参考分（可留空）<input id="humanScore" type="number" min="0" max="100" step="any"></label><button type="button" id="saveReview">保存补充审核</button><button type="button" id="agreeReview">采纳模型建议</button></details>
      <p id="reviewError" role="alert"></p><div class="review-actions"><button type="button" class="confirm-same" data-verdict="likely_same">确认同款并继续</button><button type="button" class="exclude-candidate" data-verdict="different">排除候选</button><button type="button" class="cannot-decide" data-verdict="uncertain">无法判断</button>${human ? '<button type="button" id="clearReview">撤销本条审核</button>' : ''}</div>`;
    dialog.querySelector('.review-source').src = query || '';
    dialog.querySelector('.review-candidate').src = candidateImage || item.imageEvidence?.sourceUrl || item.imageUrl;
    dialog.querySelector('#reviewNote').value = human?.note || '';
    if(isBuyerSupplier){dialog.querySelector('.confirm-same').textContent='确认该供应商并继续';dialog.querySelector('.cannot-decide').textContent='暂不判断';}
    dialog.querySelector('#humanVerdict').value = human?.verdict || model.verdict;
    dialog.querySelector('#humanScore').value = (human ? FindReview.effectiveScore(item) : FindReview.modelScore(item)) ?? '';
    dialog.querySelector('#humanScore').disabled = model.verdict === 'uncertain';
    dialog.querySelector('#humanVerdict').onchange = () => { dialog.querySelector('#humanScore').disabled = dialog.querySelector('#humanVerdict').value === 'uncertain'; };
    dialog.querySelector('#closeReview').onclick = () => dialog.close();
    const imagesReady=()=>[...dialog.querySelectorAll('.review-images img')].every(img=>img.complete&&img.naturalWidth>0);
    let saving = false,evidenceReady=!loadEvidence,evidenceContext=null;
    const checked=()=>!conflicts.length||dialog.querySelector('#constructionChecked')?.checked===true;
    const belowAutoThreshold=isBuyerSupplier&&!FindReview.canCollectSupplierDetails(item);
    if(belowAutoThreshold){dialog.querySelector('.buyer-review-next-step').textContent='此候选未达92分，不自动采集详情。若你已看图确认同款，可明确选择这家供应商后继续采集；模型分数和原判断保留。';dialog.querySelector('.confirm-same').textContent='人工确认同款，选择这家并继续';}
    const updateConfirm=()=>{dialog.querySelector('.confirm-same').disabled=saving||!imagesReady()||!checked()||(conflicts.length&&!evidenceReady);};
    dialog.querySelector('#constructionChecked')?.addEventListener('change',updateConfirm);
    dialog.querySelectorAll('img').forEach(img => {
      img.onclick = () => FindImageViewer.open({src:img.currentSrc||img.src,alt:img.alt});
      img.onload=updateConfirm;
      img.onerror = () => { dialog.querySelector('.review-hint').textContent = '图片加载失败，请关闭后打开商品详情核实；不要凭空确认。';updateConfirm(); };
    });
    updateConfirm();
    const save = async input => {
      if (saving) return;
      if(input?.verdict==='likely_same'&&(!checked()||conflicts.length&&!evidenceReady)){dialog.querySelector('#reviewError').textContent='请先读取详情图核对针织及面料工艺；有真实差异时请排除候选。';return;}
      if(input?.verdict==='likely_same'&&!imagesReady()){dialog.querySelector('#reviewError').textContent='请等待原图和候选图片加载成功，再确认同款。';return;}
      if(input?.verdict==='likely_same'&&conflicts.length)input={...input,constructionChecked:true};
      saving = true;
      dialog.querySelectorAll('button').forEach(button => { button.disabled = true; });
      try { await onSave(input); dialog.close(); }
      catch (error) { dialog.querySelector('#reviewError').textContent = error.message || '审核保存失败'; }
      finally { saving = false; dialog.querySelectorAll('button').forEach(button => { button.disabled = false; });updateConfirm(); }
    };
    dialog.querySelectorAll('[data-verdict]').forEach(button => button.addEventListener('click', () => {
      const verdict = button.dataset.verdict, note = dialog.querySelector('#reviewNote').value.trim();
      const defaults = { likely_same: '人工确认同款', different: '人工排除候选', uncertain: '人工判断为无法判断' };
      void save({ verdict, note: note || defaults[verdict], ...((isBuyerSupplier || isBuyerMarketplace) && verdict === 'likely_same' ? { continueBuyer: true } : {}) });
    }));
    const compatSave = () => {
      const verdict = dialog.querySelector('#humanVerdict').value, rawScore = dialog.querySelector('#humanScore').value.trim();
      void save({ verdict, ...(verdict === 'uncertain' ? { score: null } : rawScore === '' ? {} : { score: Number(rawScore) }), note: dialog.querySelector('#reviewNote').value });
    };
    dialog.querySelector('#saveReview').onclick = compatSave;
    dialog.querySelector('#agreeReview').onclick = () => save({ verdict: model.verdict, score: FindReview.modelScore(item), note: dialog.querySelector('#reviewNote').value });
    const clear = dialog.querySelector('#clearReview');
    if (clear) clear.onclick = () => save(null);
    dialog.querySelector('#reviewNote').oninput = () => { dialog.querySelector('#reviewError').textContent = ''; };
    dialog.oncancel = event => { if (saving) event.preventDefault(); };
    dialog.showModal();
    if(loadEvidence){
      const activeDialog=dialog,identity=FindReview.signature(item)+':'+(++epoch);let tries=0;
      const load=async()=>{
        if(!activeDialog.open||activeDialog.dataset.evidenceIdentity!==identity)return;
        try{
          const result=await loadEvidence(),candidate=result.candidates?.[0];
          if(!activeDialog.open||activeDialog.dataset.evidenceIdentity!==identity)return;
          evidenceContext=result;
          const render=(images,side)=>images.map((image,index)=>`<img src="${esc(image.image)}" alt="${side==='source'?'来源':'供应商'}详情图 ${index+1}" data-evidence-side="${side}" data-evidence-index="${image.imageIndex??index}" loading="lazy">`).join('');
          activeDialog.querySelector('.review-source-gallery').innerHTML=render(result.sourceGallery||[],'source');
          activeDialog.querySelector('.review-candidate-gallery').innerHTML=render(candidate?.galleryImages||[],'candidate');
          evidenceReady=candidate?.galleryState==='ready'&&(candidate?.galleryImages?.length||0)>=2;
          activeDialog.querySelector('.review-gallery-status').textContent=candidate?.galleryState==='ready'?`来源 ${result.sourceGalleryCount||1} 张，供应商 ${candidate.galleryCount||0} 张；${evidenceReady?'可放大核对细节':'图片不足，请打开商品页补充核对'}${candidate.galleryFailed?`，${candidate.galleryFailed} 张未加载`:''}`:candidate?.galleryState==='failed'?`详情图读取失败：${candidate.galleryError||'请检查平台登录后重试'}`:candidate?.galleryState==='blocked'?'未达92分，未请求供应商详情图。可核对已有图片，人工确认并选择后才采集这家供应商。':'已请求配对浏览器读取供应商详情图，正在等待…';
          updateConfirm();
          if(candidate?.galleryState==='waiting'&&++tries<90)setTimeout(()=>void load(),1500);
        }catch(error){if(activeDialog.open&&activeDialog.dataset.evidenceIdentity===identity)activeDialog.querySelector('.review-gallery-status').textContent='详情图暂不可用：'+(error.message||error);}
      };
      activeDialog.dataset.evidenceIdentity=identity;void load();
      activeDialog.querySelector('.review-detail-evidence').onclick=event=>{
        const image=event.target.closest('[data-evidence-side]');if(!image||!fullEvidenceImage||!evidenceContext)return;
        FindImageViewer.open({src:image.currentSrc||image.src,alt:image.alt,loadFull:()=>fullEvidenceImage(evidenceContext,image.dataset.evidenceSide,Number(image.dataset.evidenceIndex))});
      };
    }else delete dialog.dataset.evidenceIdentity;
  }
  return { open, close: () => dialog?.close() };
})();
