// Navigate existing recognition records without recreating or filtering them.
window.ReviewProductNav=(()=>{
  const bar=document.getElementById('reviewProductNav'),list=document.getElementById('reviewProductList'),count=document.getElementById('reviewProductTotal');
  let user='',page='buyer',jobs=[],selectedId='',signature='',frame=0,epoch=0;
  const previews=new Map();
  const menu=document.createElement('div');menu.id='reviewProductMenu';menu.className='review-product-menu';menu.hidden=true;menu.setAttribute('role','menu');menu.setAttribute('aria-label','商品任务操作');
  const menuTitle=document.createElement('strong'),remove=document.createElement('button'),menuHint=document.createElement('small');
  remove.type='button';remove.setAttribute('role','menuitem');remove.textContent='删除这条任务记录…';menu.append(menuTitle,remove,menuHint);document.body.append(menu);
  let menuId='',menuUser='',menuOrigin=null;
  function closeMenu(restoreFocus=false){
    const origin=menuOrigin;menu.hidden=true;menuId='';menuUser='';menuOrigin=null;
    if(restoreFocus&&origin?.isConnected)origin.focus({preventScroll:true});
  }
  function syncMenu(){
    const job=jobs.find(row=>row.id===menuId);if(!job||menuUser!==user||!visible()){closeMenu();return;}
    const reason=window.JobRecordActions?.deleteReason(job.id)||'';
    remove.disabled=!!reason;menuHint.textContent=reason||'仅删除当前账号的这批本机记录';
  }
  function openMenu(button,x,y){
    const job=jobs.find(row=>row.id===button.dataset.reviewProduct);if(!job||!visible())return;
    closeMenu();menuId=job.id;menuUser=user;menuOrigin=button;menuTitle.textContent=name(job);menu.hidden=false;syncMenu();
    menu.style.left=Math.max(8,Math.min(x,innerWidth-menu.offsetWidth-8))+'px';menu.style.top=Math.max(8,Math.min(y,innerHeight-menu.offsetHeight-8))+'px';
    menu.tabIndex=-1;if(remove.disabled)menu.focus({preventScroll:true});else remove.focus({preventScroll:true});
  }
  const articles=()=>[...document.querySelectorAll('#jobs > article[data-job]')];
  const buttonFor=id=>[...list.querySelectorAll('[data-review-product]')].find(node=>node.dataset.reviewProduct===id);
  const articleFor=id=>articles().find(node=>node.dataset.job===id);
  const kind=job=>(job.items||[]).length&&(job.items||[]).every(item=>item.platform==='taobao')?'淘宝套图':'供应商比对';
  const name=job=>String(job.queryName||job.goodsId||'未命名商品').replace(/\s*[·•]\s*(?:供应商同款|淘宝套图)\s*$/,'').trim();
  const visible=()=>!!user&&page==='work'&&jobs.length>0;
  function keepButtonVisible(button){
    if(!button)return;const item=button.getBoundingClientRect(),row=list.getBoundingClientRect();
    if(item.left<row.left)list.scrollLeft-=row.left-item.left+4;
    else if(item.right>row.right)list.scrollLeft+=item.right-row.right+4;
  }
  function select(id,reveal=false){
    selectedId=id;
    for(const button of list.querySelectorAll('[data-review-product]'))button.setAttribute('aria-current',button.dataset.reviewProduct===id?'location':'false');
    if(reveal)keepButtonVisible(buttonFor(id));
  }
  function syncFromScroll(){
    if(!visible())return;
    const nodes=articles();if(!nodes.length)return;
    const edge=bar.getBoundingClientRect().bottom+20;
    const current=nodes.find(node=>node.getBoundingClientRect().bottom>edge)||nodes.at(-1);
    if(current&&current.dataset.job!==selectedId)select(current.dataset.job);
  }
  const scheduleSync=()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;syncFromScroll();});};
  function jump(id){
    const article=articleFor(id);if(!article||!visible())return false;
    select(id,true);
    const top=window.scrollY+article.getBoundingClientRect().top-bar.offsetHeight-12;
    window.scrollTo({top:Math.max(0,top),behavior:'instant'});
    // Pure navigation: leave each batch's review filters and expanded state intact.
    article.classList.add('review-product-target');
    setTimeout(()=>article.classList.remove('review-product-target'),1200);
    return true;
  }
  async function thumbnail(job,button){
    const currentEpoch=epoch,id=job.id;
    if(!previews.has(id)){
      previews.set(id,window.desktop.queryImage(id).then(source=>new Promise(resolve=>{
        const image=new Image();
        image.onload=()=>{try{const canvas=document.createElement('canvas');canvas.width=72;canvas.height=80;const ctx=canvas.getContext('2d');ctx.fillStyle='#f3f6f5';ctx.fillRect(0,0,72,80);const scale=Math.min(72/image.naturalWidth,80/image.naturalHeight);ctx.drawImage(image,(72-image.naturalWidth*scale)/2,(80-image.naturalHeight*scale)/2,image.naturalWidth*scale,image.naturalHeight*scale);resolve(canvas.toDataURL('image/jpeg',.8));}catch{resolve('');}};
        image.onerror=()=>resolve('');image.src=source;
      })).catch(()=>''));
    }
    const source=await previews.get(id);
    if(!source||currentEpoch!==epoch||!button.isConnected)return;
    const image=button.querySelector('img');image.src=source;image.hidden=false;button.querySelector('.review-product-index').hidden=true;
  }
  function render(current){
    const nextUser=current?.authenticated?String(current.user?.id||''):'';
    if(user!==nextUser){closeMenu();user=nextUser;epoch++;signature='';selectedId='';previews.clear();list.replaceChildren();}
    jobs=current?.authenticated?[...(current.jobs||[])].reverse():[];
    bar.hidden=!visible();count.textContent=String(jobs.length);
    if(!user)return;
    const next=JSON.stringify(jobs.map(job=>[job.id,name(job),kind(job)]));
    if(signature!==next){
      signature=next;const oldFocus=document.activeElement?.dataset?.reviewProduct,oldScroll=list.scrollLeft;
      list.replaceChildren(...jobs.map((job,index)=>{
        const button=document.createElement('button');button.type='button';button.className='review-product-button';button.dataset.reviewProduct=job.id;button.title=name(job)+' · '+kind(job)+'（右键可删除任务记录）';button.setAttribute('aria-controls','jobs');button.setAttribute('aria-haspopup','menu');
        const number=document.createElement('span');number.className='review-product-index';number.textContent=String(index+1);
        const image=document.createElement('img');image.alt='';image.hidden=true;
        const copy=document.createElement('span');copy.className='review-product-copy';
        const title=document.createElement('strong');title.textContent=name(job);
        const meta=document.createElement('small');meta.className='review-product-count';
        copy.append(title,meta);button.append(number,image,copy);return button;
      }));
      list.scrollLeft=oldScroll;
      if(oldFocus)buttonFor(oldFocus)?.focus({preventScroll:true});
      for(const job of jobs){const button=buttonFor(job.id);if(button)void thumbnail(job,button);}
      const ids=new Set(jobs.map(job=>job.id));for(const id of previews.keys())if(!ids.has(id))previews.delete(id);
    }
    for(const job of jobs){
      const button=buttonFor(job.id);if(!button)continue;
      const summary=job.reviewSummary||{},status=['queued','processing'].includes(job.status)?'识别中':summary.pending?'待审核 '+summary.pending+' 条':job.status==='partial'||job.status==='failed'?'需重试':'已处理';
      button.querySelector('.review-product-count').textContent=kind(job)+' · '+status;
      button.setAttribute('aria-label',name(job)+'，'+kind(job)+'，'+status);
    }
    if(!jobs.some(job=>job.id===selectedId))select(jobs[0]?.id||'');
    else select(selectedId);
    if(!menu.hidden)syncMenu();
  }
  function capturePosition(){
    if(!visible())return null;
    const edge=bar.getBoundingClientRect().bottom+20,node=articles().find(article=>{const rect=article.getBoundingClientRect();return rect.top<=edge&&rect.bottom>edge;});
    return node?{user,id:node.dataset.job,top:node.getBoundingClientRect().top}:null;
  }
  function restorePosition(anchor){
    if(anchor?.user===user&&visible()){
      const node=articleFor(anchor.id);if(node){const delta=node.getBoundingClientRect().top-anchor.top;if(Math.abs(delta)>1)window.scrollBy({top:delta,behavior:'instant'});}
    }
    scheduleSync();
  }
  list.addEventListener('click',event=>{const button=event.target.closest('[data-review-product]');if(button)jump(button.dataset.reviewProduct);});
  list.addEventListener('contextmenu',event=>{const button=event.target.closest('[data-review-product]');if(!button)return;event.preventDefault();openMenu(button,event.clientX,event.clientY);});
  remove.addEventListener('click',()=>{const id=menuId,owner=menuUser;closeMenu();if(owner===user)window.JobRecordActions?.openDelete(id);});
  document.addEventListener('pointerdown',event=>{if(!menu.hidden&&!menu.contains(event.target))closeMenu();},true);
  document.addEventListener('keydown',event=>{if(!menu.hidden&&['Escape','Tab'].includes(event.key)){if(event.key==='Escape')event.preventDefault();closeMenu(event.key==='Escape');}});
  // Programmatic tab/anchor restoration can dispatch a late scroll event after
  // right-click. Dismiss on intentional wheel input, not that navigation event.
  window.addEventListener('wheel',()=>closeMenu(),{passive:true});window.addEventListener('resize',()=>closeMenu());
  list.addEventListener('keydown',event=>{
    const button=event.target.closest('[data-review-product]');if(!button)return;
    if(event.key==='ContextMenu'||event.key==='F10'&&event.shiftKey){event.preventDefault();const rect=button.getBoundingClientRect();openMenu(button,rect.left,rect.bottom);return;}
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
    const buttons=[...list.querySelectorAll('[data-review-product]')],index=buttons.indexOf(button);
    const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:Math.max(0,Math.min(buttons.length-1,index+(event.key==='ArrowRight'?1:-1)));
    event.preventDefault();buttons[next]?.focus({preventScroll:true});jump(buttons[next]?.dataset.reviewProduct);
  });
  window.addEventListener('scroll',scheduleSync,{passive:true});
  new ResizeObserver(()=>{document.documentElement.style.setProperty('--review-product-nav-height',bar.hidden?'0px':bar.offsetHeight+'px');scheduleSync();}).observe(bar);
  return{render,capturePosition,restorePosition,setPage(value){closeMenu();page=value;bar.hidden=!visible();scheduleSync();},jump};
})();
