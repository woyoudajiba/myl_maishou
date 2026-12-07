(function(root){
  function scrapeBuyerPage(input={}){
    const supplierPlatforms=new Set(['wsy','zwd','qcc','e3hui']);
    const imageHosts=['wsy.com','17qcc.com','17zwd.com','e3hui.com','e3hui.cn','ximgs.net','alicdn.com','taobaocdn.com','tbcdn.cn','ecombdimg.com','byteimg.com','douyinpic.com'];
    const hostMap={taobao:['taobao.com','tmall.com'],douyin:['douyin.com','jinritemai.com'],wsy:['wsy.com'],zwd:['17zwd.com'],qcc:['17qcc.com'],e3hui:['e3hui.com','e3hui.cn']};
    const clean=value=>String(value||'').replace(/\s+/g,' ').trim();
    const unique=values=>[...new Set(values.map(clean).filter(Boolean))];
    const visible=node=>!!node&&(node.offsetWidth||node.offsetHeight||node.getClientRects().length)>0&&getComputedStyle(node).visibility!=='hidden';
    const read=node=>clean(node?.innerText||node?.textContent);
    const readProperty=node=>{
      const displayed=read(node),field=displayed.match(/^([^:：]{1,40})\s*[:：]\s*(.*)$/);
      if(!field)return displayed;
      const candidates=[node,...node.querySelectorAll('[title]')];
      for(const candidate of candidates){
        const full=clean(candidate.getAttribute('title')),shown=read(candidate);
        if(!full||!shown||!displayed.includes(shown)||/(?:\.\.\.|…)\s*$/.test(full))continue;
        const labeled=full.match(/^([^:：]{1,40})\s*[:：]\s*(.*)$/);
        if(labeled&&labeled[1].trim()!==field[1].trim())continue;
        const value=labeled?labeled[2]:full;
        const prefix=field[2].replace(/(?:\.\.\.|…)\s*$/,'').trim();
        if(prefix&&value.startsWith(prefix)&&value.length>=prefix.length)return field[1].trim()+':'+value;
      }
      return displayed;
    };
    const firstText=selectors=>{for(const selector of selectors){const value=read(document.querySelector(selector));if(value)return value;}return '';};
    const validHost=(host,domains)=>(domains||[]).some(domain=>host===domain||host.endsWith('.'+domain));
    const safeImage=(value,platform)=>{
      if(typeof value!=='string'||!value||value.length>4096)return'';
      try{const url=new URL(value,location.href);if(platform==='e3hui'&&url.protocol==='http:'&&url.hostname.endsWith('.ximgs.net'))url.protocol='https:';if(url.protocol!=='https:'||url.username||url.password||url.port||url.href===location.href||!validHost(url.hostname,imageHosts))return'';if(/(?:qrcode|qr_code|preview_100_100|loading(?:\.s)?\.(?:gif|png)|banner_manage)/i.test(url.href))return'';if(!/\.(?:jpe?g|png|webp|gif|avif)(?:$|[?#])/i.test(url.pathname+url.search)&&!/\/(?:img|image|pic|photo)\//i.test(url.pathname))return'';if(platform==='qcc'&&/^(?:pics|g\d+)\.17qcc\.com$/.test(url.hostname))url.searchParams.delete('x-oss-process');return url.href;}catch{return'';}
    };
    const imageList=(selector,attributes,platform)=>{const output=[];for(const node of document.querySelectorAll(selector))for(const attribute of attributes){const image=safeImage(node.getAttribute(attribute),platform);if(image&&!output.includes(image))output.push(image);}return output;};
    const rowsToAttributes=rows=>{const output={};for(const row of rows){const match=clean(row).match(/^([^:：]{1,40})\s*[:：]\s*(.{1,300})$/);if(match&&!output[match[1]])output[match[1]]=match[2];}return output;};
    const splitValues=value=>unique(String(value||'').split(/[,，、\s]+/));
    const detailsResult=(platform,base)=>{
      const attributes=[...(Array.isArray(base.attributes)?base.attributes:[])];let title=base.title,sku=base.sku,shopName=base.shopName,boothName='',address=base.address||'',price=base.price,priceType='supply',priceTiers=[],resaleFloor=null,colors=[],sizes=[],mainImages=base.images||[],colorImages=[],detailImages=[],detailImageNodes=0,placeholders=0;
      const productImageNode=node=>!node.closest('[class*="recommend"],[class*="Recommend"],[class*="related"],[class*="Related"]')&&!/(?:qrcode|qr_code|banner_manage)/i.test(Array.from(node.attributes).map(attribute=>attribute.value).join(' '));
      if(platform==='wsy'){
        const itemAttributes=Array.from(document.querySelectorAll('.item_sx .li a')).filter(node=>!node.closest('[class*="recommend"],[class*="Recommend"],[class*="related"]')).map(readProperty).filter(Boolean);attributes.unshift(...itemAttributes);title=firstText(['.item-mb a','[class*="item-mb"] a','h1'])||title;
        const article=firstText(['.item-mb .item-no','.item-sku','.item-sale'])||read(document.querySelector('.item-mb'));sku=article.match(/货号\s*[:：]?\s*([\w\u3400-\u9fff-]+)/)?.[1]||itemAttributes.map(value=>value.match(/^货号\s*[:：]\s*(.+)$/)?.[1]).find(Boolean)||sku;
        const booth=firstText(['.shop-info .name']),storeNode=document.querySelector('.shop-info .subname span[title]'),store=clean(storeNode?.getAttribute('title'))||firstText(['.shop-info .subname span']);
        shopName=store||booth||shopName;boothName=store&&store!==booth?booth:'';
        if(boothName)attributes.push('档口位置:'+boothName);if(store)attributes.push('店铺名称:'+store);
        const wsyText=clean(document.body?.innerText||'');
        const wsyAddress=wsyText.match(/发货地\s*[:：]?\s*([^\n\r]{2,50}?)(?=\s*(?:全国|运费|上架时间|浏览量|$))/)?.[1]?.trim();
        address=wsyAddress||firstText(['[class*="delivery"] [class*="address"]','.item-delivery .address','[class*="ship"] [class*="address"]'])||address;
        price=Number(read(document.querySelector('.J_p_price')).replace(/[^\d.]/g,''))||price;
        colors=unique(Array.from(document.querySelectorAll('#J_TSaleProp a')).map(read));sizes=unique(Array.from(document.querySelectorAll('.table-sku tr')).map(row=>read(row.querySelector('td:first-child'))));
        const detailRoot=document.querySelector('#J_DivItemDesc'),hero=imageList('.wsy-booth img.J_ImgBooth',['data-zoom-image','src'],'wsy');mainImages=unique([...mainImages,...hero,...imageList('.wsy-gallery .J_pic_open[href]',['href'],'wsy')]);
        const detailNodes=detailRoot?Array.from(detailRoot.querySelectorAll('img')).filter(productImageNode):[];detailImageNodes=detailNodes.length;detailImages=unique(detailNodes.flatMap(node=>['data-original','data-src','data-zoom-image','src'].map(key=>safeImage(node.getAttribute(key),'wsy')).filter(Boolean)));
        const variants=Array.from(document.querySelectorAll('.table-sku tr')).map(row=>({size:read(row.querySelector('td:first-child')),sku:(read(row.querySelector('.sku'))||read(row.querySelector('td:nth-child(2)'))).replace(/^sku\s*[:：]?\s*/i,''),price:Number(read(row.querySelector('.price')).replace(/[^\d.]/g,''))||null})).filter(row=>row.size);
        if(variants.length)attributes.push('SKU规格：'+variants.map(row=>[row.size,row.sku,row.price].filter(Boolean).join('/')).join('、'));priceTiers=variants.some(row=>row.price&&row.price!==price)?variants.map(row=>({price:row.price,quantity:row.size})):[];if(priceTiers.length)priceType='tiered';
      }else if(platform==='zwd'){
        const root=document.querySelector('[class*="index-goodsParamsWrapper-"]'),rows=root?Array.from(root.children).map(read):[],labels=['颜色分类','尺寸','尺码','货号','适用年龄','腰型','工艺','年份季节','厚薄','颜色'],map=Object.fromEntries(rows.map(row=>{const label=labels.find(value=>row.startsWith(value));return[label||'',label?row.slice(label.length).replace(/^\s*[:：]?\s*/,'').trim():''];}).filter(row=>row[0]&&row[1]));attributes.push(...rows);
        title=firstText(['[class*="index-titleBox-"]','[class*="index-titleWrapper-"]'])||title;sku=firstText(['[class*="index-itemNoPanel-"] span'])||map['货号']||sku;shopName=firstText(['[class*="index-shopName-"] h2 a','[class*="index-shopName-"]'])||shopName;
        price=Number(firstText(['[class*="index-pifaPriceWrapper-"] b','[class*="index-pifaPriceWrapper-"]']).replace(/[^\d.]/g,''))||price;colors=splitValues(map['颜色分类']||map['颜色']);sizes=unique(Array.from(document.querySelectorAll('[class*="index-detailSizeSelectorLabel-"]')).map(read));
        try{const similar=document.querySelector('a[href*="SearchSimilar"]')?.getAttribute('href'),main=new URL(similar,location.href).searchParams.get('img_url'),image=safeImage(main,'zwd');if(image)mainImages.push(image);}catch{}
        const rootImages=document.querySelector('[class*="index-detailWrapper-"]'),nodes=rootImages?Array.from(rootImages.querySelectorAll('img')).filter(productImageNode):[];detailImageNodes=nodes.length;
        for(const node of nodes){const candidates=['data-original','data-src','lazyload','data-url','src'].map(key=>node.getAttribute(key)).filter(Boolean),found=candidates.map(value=>safeImage(value,'zwd')).find(Boolean);if(found)detailImages.push(found);else if(candidates.some(value=>/preview_100_100|loading/i.test(value)))placeholders++;}
        detailImages=unique(detailImages);colorImages=imageList('[class*="index-introSkuWrapper-"] img',['data-original','data-src','src'],'zwd');
      }else if(platform==='qcc'){
        const rows=Array.from(document.querySelectorAll('.pro_att li')).map(readProperty).filter(Boolean),map=rowsToAttributes(rows);attributes.push(...rows);title=firstText(['.toptitle','[class*="toptitle"]'])||title;sku=map['产品货号']||map['货号']||sku;shopName=firstText(['.shop-info a.link','.shop-info .link'])||shopName;
        priceTiers=Array.from(document.querySelectorAll('.price_detail dd')).map(row=>({price:Number(read(row.querySelector('.pri_de_price')).replace(/[^\d.]/g,''))||null,quantity:read(row.querySelector('.pri_de_num'))})).filter(row=>row.price);price=priceTiers[0]?.price||price;priceType=priceTiers.length>1?'tiered':'supply';
        colors=unique(Array.from(document.querySelectorAll('.pro_color li a,.J_clr a')).map(node=>node.getAttribute('title')||read(node)));if(!colors.length)colors=splitValues(map['颜色分类']||map['颜色']);sizes=unique([...Array.from(document.querySelectorAll('.pro_size_item .size_name')).map(read),...splitValues(map['尺码']||map['尺寸'])]);
        address=read(document.querySelector('#logistics .addrs')).replace(/^发货地\s*[:：]?\s*/,'')||address;
        mainImages=unique([...mainImages,...imageList('.picsize a[data-big]',['data-big'],'qcc')]);const rootImages=document.querySelector('.pro_att_img')||document.querySelector('.pro_detail'),nodes=rootImages?Array.from(rootImages.querySelectorAll('.pro_img img, img')).filter(productImageNode):[];detailImageNodes=nodes.length;
        for(const node of nodes){const values=['lazyload','data-original','data-src','data-lazyload','src'].map(key=>node.getAttribute(key)).filter(Boolean),image=values.map(value=>safeImage(value,'qcc')).find(Boolean);if(image)detailImages.push(image);else placeholders++;}detailImages=unique(detailImages);
      }else if(platform==='e3hui'){
        const rows=Array.from(document.querySelectorAll('.details-attribute-list .details-attribute-item')).map(read).filter(Boolean),map=rowsToAttributes(rows);attributes.push(...rows);title=firstText(['.art-title','.product-title','h1'])||base.title;
        const article=firstText(['.art-num-text']);sku=article.includes('&')?article.slice(article.indexOf('&')+1).split(/[\s-]/,1)[0]:sku;shopName=firstText(['.supplier-name a','.supplier-name'])||shopName;
        price=Number(firstText(['.product-price-info .price strong i']).replace(/[^\d.]/g,''))||price;resaleFloor=Number(firstText(['.product-price-info .min-limit-price .p']).replace(/[^\d.]/g,''))||null;
        colors=unique(Array.from(document.querySelectorAll('.sku-wrap .sku-warp-li[data-color]')).map(node=>node.getAttribute('data-color')));sizes=splitValues(firstText(['.all-size'])||map['尺码']);mainImages=unique([...mainImages,...imageList('.small-img-item a[href]',['href'],'e3hui')]);
        const rootImages=document.querySelector('.product-details-content'),nodes=rootImages?Array.from(rootImages.querySelectorAll('img')).filter(productImageNode):[];detailImageNodes=nodes.length;
        for(const node of nodes){const value=node.getAttribute('data-url')||node.getAttribute('data-original')||node.getAttribute('data-src')||node.getAttribute('src'),image=safeImage(value,'e3hui');if(image)detailImages.push(image);else if(/loading/i.test(value||''))placeholders++;}detailImages=unique(detailImages);
      }
      // Associate a swatch only with its own SKU label, never with gallery order.
      const swatchSelectors={wsy:'#J_TSaleProp a',qcc:'.pro_color li a,.J_clr a',zwd:'[class*="index-introSkuWrapper-"] [title]',e3hui:'.sku-wrap .sku-warp-li[data-color]'};
      const colorOptions=[];
      for(const node of document.querySelectorAll(swatchSelectors[platform]||':not(*)')){
        if(!productImageNode(node))continue;
        const name=clean(node.getAttribute('data-color')||node.getAttribute('title')||read(node));if(!colors.includes(name))continue;
        const img=node.querySelector('img'),style=node.getAttribute('style')||node.querySelector('[style*="background"]')?.getAttribute('style')||'',background=style.match(/url\(["']?([^"')]+)["']?\)/i)?.[1];
        const image=[node.getAttribute('data-big'),node.getAttribute('data-img'),...['data-zoom-image','data-original','data-src','data-id','src'].map(key=>img?.getAttribute(key)),background].map(value=>safeImage(value,platform)).find(Boolean)||'';
        colorOptions.push({name,image});if(image)colorImages.push(image);
      }
      colorImages=unique(colorImages);
      const allImages=unique([...mainImages,...colorImages,...detailImages]).slice(0,60),missingFields=[];
      if(!title)missingFields.push('title');if(!sku)missingFields.push('sku');if(!shopName)missingFields.push('shopName');if(!(price>0))missingFields.push('price');if(!colors.length)missingFields.push('colors');if(!sizes.length)missingFields.push('sizes');if(!mainImages.length)missingFields.push('mainImage');
      const imageCoverage={detailNodes:detailImageNodes,detailImages:detailImages.length,placeholders,complete:platform==='qcc'?detailImageNodes>0&&placeholders===0:detailImageNodes===0||placeholders===0&&detailImages.length>=detailImageNodes};if(!imageCoverage.complete)missingFields.push('detailImages');
      if(platform==='qcc'&&!document.querySelector('.pro_att li'))missingFields.push('attributes');
      const pageRole=base.pageRole==='supplier'?'supplier':'source',required=pageRole==='supplier'?['title','sku','shopName','price','colors','sizes','mainImage']:['title','mainImage'];
      const quality={state:required.every(field=>!missingFields.includes(field))&&imageCoverage.complete&&!missingFields.includes('attributes')?'complete':'partial',pageRole,missingFields,imageCoverage};
      return{...base,url:location.href,title,sku:clean(sku).slice(0,200),shopName:clean(shopName).slice(0,300),boothName:clean(boothName).slice(0,300),address:clean(address).slice(0,200),price:Number.isFinite(price)&&price>0?price:null,priceType,resaleFloor,priceTiers,colors,colorOptions:colorOptions.slice(0,80),sizes,attributes:unique(attributes).slice(0,80),images:allImages,imageGroups:{main:mainImages.slice(0,20),colors:colorImages.slice(0,20),details:detailImages.slice(0,40)},quality,visibleText:clean(document.body?.innerText).slice(0,40000)};
    };
    if(location.protocol!=='https:'||location.port||!validHost(location.hostname,hostMap[input.platform]))return{error:'商品页面跳转到其他站点或不支持的地址，请检查插件打开的页面'};
    const body=clean(document.body?.innerText).slice(0,40000);
    const loginPage=/(?:^|[/.\-_])(?:login|signin|passport)(?:[/.\-_]|$)/i.test(location.hostname+location.pathname)||location.hostname==='sso.e3hui.cn';
    if(loginPage||[...document.querySelectorAll('input[type=password]')].some(visible))return{error:'平台需要登录，请在插件打开的页面完成登录后重试',tag:'需要平台登录'};
    if([...document.querySelectorAll('iframe')].some(node=>visible(node)&&/captcha|verify|punish/i.test(node.src))||(/访问受限|请完成安全验证|拖动滑块|访问过于频繁/.test(body)&&body.length<2000))return{error:'平台要求安全验证，请在插件打开的页面完成验证后重试',tag:'需要平台验证'};
    const products=[];
    function visit(value,depth=0){if(!value||depth>10)return;if(Array.isArray(value)){for(const row of value)visit(row,depth+1);return;}if(typeof value!=='object')return;if([value['@type']].flat().some(type=>/^(Product|ProductGroup)$/i.test(String(type))))products.push(value);if(value['@graph'])visit(value['@graph'],depth+1);}
    for(const script of document.querySelectorAll('script[type="application/ld+json"]'))if((script.textContent||'').length<500000)try{visit(JSON.parse(script.textContent));}catch{}
    const product=products[0]||{},offer=Array.isArray(product.offers)?product.offers[0]||{}:product.offers||{};
    const meta=selector=>document.querySelector(selector)?.content||'';
    const productImages=[];
    const addProductImage=value=>{const image=safeImage(value,input.platform);if(image&&!productImages.includes(image))productImages.push(image);};
    for(const item of [product.image].flat())addProductImage(typeof item==='string'?item:item?.url);
    addProductImage(meta('meta[property="og:image"]'));
    if(input.platform==='douyin')for(const node of document.querySelectorAll('.head-figure .head-figure__media-view__content')){
      if(!visible(node))continue;
      const style=getComputedStyle(node).backgroundImage;
      for(const match of style.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi))addProductImage(match[1]||match[2]||match[3]?.trim());
    }
    const taobaoImages=[];
    if(input.platform==='taobao'){
      const gallerySelector='#ice-container img,[class*="PicGallery"] img,[class*="picGallery"] img,[class*="MainPic"] img,[class*="mainPic"] img,[class*="PicList"] img,[class*="pic-list"] img,[class*="picList"] img,[class*="imageViewer"] img,[class*="ImageViewer"] img,[class*="carousel"] img,[class*="Carousel"] img';
      const nodes=new Set([...document.querySelectorAll(gallerySelector),...Array.from(document.images)]);
      const itemImage=/\/(?:imgextra|bao\/uploaded)\//i;
      const thumbnail=/(?:[._-])\d{2,3}x\d{2,3}(?:q\d+)?(?:[._-]|$)/i;
      for(const node of nodes){
        if(!visible(node)||node.closest('header,footer,nav,[class*="recommend"],[class*="Recommend"],[class*="related"],[class*="Related"],[class*="shop"],[class*="Shop"],[class*="comment"],[class*="Comment"]'))continue;
        const rect=node.getBoundingClientRect(),gallery=!!node.closest('#ice-container,[class*="PicGallery"],[class*="picGallery"],[class*="MainPic"],[class*="mainPic"],[class*="PicList"],[class*="pic-list"],[class*="picList"],[class*="imageViewer"],[class*="ImageViewer"],[class*="carousel"],[class*="Carousel"]');
        const values=[];
        for(const key of ['data-zoom-image','data-big','data-src','data-original','data-ks-lazyload','data-lazyload','src','currentSrc']){
          const value=key==='currentSrc'?node.currentSrc:node.getAttribute(key);
          if(value)values.push({value,priority:/zoom|big|original|ks-lazyload|lazyload/i.test(key)?2:1});
        }
        for(const value of [node.getAttribute('srcset'),node.getAttribute('data-srcset')].filter(Boolean)){
          for(const entry of value.split(',')){
            const [url,descriptor]=entry.trim().split(/\s+/),width=Number(descriptor?.replace(/w$/,''))||0;
            if(url)values.push({value:url,priority:2+Math.min(width,10000)/10000});
          }
        }
        values.sort((a,b)=>b.priority-a.priority);
        for(const candidate of values){
          const image=safeImage(candidate.value,'taobao');
          if(!image||!itemImage.test(new URL(image).pathname))continue;
          if(thumbnail.test(new URL(image).pathname))continue;
          if(rect.width<180&&rect.height<180&&candidate.priority<2.5)continue;
          if(!taobaoImages.includes(image))taobaoImages.push(image);
        }
      }
    }
    if(input.platform==='wsy')productImages.push(...imageList('.wsy-booth img.J_ImgBooth',['data-zoom-image','src'],'wsy'),...imageList('.wsy-gallery .J_pic_open[href]',['href'],'wsy'));
    if(input.platform==='zwd'){
      try{const similar=document.querySelector('a[href*="SearchSimilar"]')?.getAttribute('href');const value=new URL(similar,location.href).searchParams.get('img_url');addProductImage(value);}catch{}
      productImages.push(...imageList('[class*="index-introSkuWrapper-"] img',['data-original','data-src','src'],'zwd'));
    }
    if(input.platform==='qcc')productImages.push(...imageList('.picsize a[data-big]',['data-big'],'qcc'));
    if(input.platform==='e3hui')productImages.push(...imageList('.small-img-item a[href]',['href'],'e3hui'));
    const description=clean(product.description||meta('meta[name="description"]')).slice(0,6000);
    const attributes=Array.from(document.querySelectorAll('tr,[class*="param"],[class*="attribute"],[class*="specification"]')).filter(node=>visible(node)&&!node.closest('[class*="recommend"],[class*="related"],header,footer,nav')).map(read).filter(value=>value.length>1&&value.length<500);
    const genericTitle=input.platform==='douyin'?firstText(['.title-info__text']):'';
    const title=clean(product.name||firstText(['h1'])||genericTitle||meta('meta[property="og:title"]')||document.title).slice(0,1000);
    const shopName=clean(offer.seller?.name||firstText(['[class*="shopName"],[class*="shop-name"],[class*="store-name"]'])||(input.platform==='douyin'?firstText(['.shop-component__shop-content__basic-info__title-area__name']):'')).slice(0,300);
    const price=Number(offer.price);
    const address=clean(body.match(/发货地\s*[:：]?\s*([^\n\r]{2,50}?)(?=\s*(?:全国|运费|上架时间|浏览量|$))/)?.[1]||'').slice(0,200);
    const base={url:location.href,title,sku:clean(product.sku||product.mpn||'').slice(0,200),shopName,address,price:Number.isFinite(price)&&price>0?price:null,description,attributes:unique(attributes),images:unique(input.platform==='taobao'?[...taobaoImages,...productImages]:productImages).slice(0,60),visibleText:body,salesText:(body.match(/(?:已售|总销量|销量|月售)\s*[\d.,万千+]+\s*(?:件|笔)?|[\d.,万千+]+\s*人(?:付款|购买)/)||[])[0]||'',productId:new URL(location.href).searchParams.get('id')||'',collectedAt:new Date().toISOString(),pageRole:input.pageRole};
    const result=supplierPlatforms.has(input.platform)?detailsResult(input.platform,base)
      :{...base,quality:{state:base.title&&base.images.length?'complete':'partial',pageRole:input.pageRole||'source',missingFields:[!base.title?'title':'',!base.images.length?'mainImage':''].filter(Boolean),imageCoverage:{detailNodes:0,detailImages:0,placeholders:0,complete:true}}};
    if(input.preview){
      const {url,title,sku,shopName,price,priceType,address,images,imageGroups,salesText}=result;
      return {url,title,sku,shopName,price,priceType,address,images,imageGroups,salesText,
        detailImagesLoaded:result.quality.imageCoverage.complete};
    }
    return result;
  }
  async function collectTaobaoGallery(expectedId) {
    const page = new URL(location.href);
    if (page.protocol !== 'https:' || !['item.taobao.com','detail.tmall.com'].includes(page.hostname)
      || page.pathname !== '/item.htm' || expectedId && page.searchParams.get('id') !== expectedId) {
      return { error: '淘宝页面已切换，未取得原商品的图库' };
    }
    const detailSelector = '#description,#J_DivItemDesc,#productDescription,#detail,#imageTextInfo-container,#imageTextInfo-content,[class*="tabDetailItem" i],[class*="detailDesc" i],[class*="descriptionContent" i],[class*="descV8" i],[class*="desc-content" i]';
    const mainSelector = '[class*="PicGallery" i],[class*="MainPic" i],[class*="PicList" i],[class*="ImageViewer" i],[class*="carousel" i],#J_UlThumb,#J_ImgBooth';
    const excluded = 'header,footer,nav,[class*="recommend" i],[class*="related" i],[class*="comment" i],[class*="review" i],[class*="shop" i],[class*="logo" i],[class*="qrcode" i]';
    const skuGroups = '[data-property-name],[data-prop-name],[class*="skuItem" i],dl.tb-prop,dl.tm-sale-prop';
    const photoAttributes = ['data-zoom-image','data-big','data-original','data-ks-lazyload','data-lazyload','data-src','data-url','data-img'];
    const photoNodes = 'img,[role="img"],[style*="background-image"]';
    const unique = values => [...new Set(values.filter(Boolean))];
    const label = node => (node?.innerText || node?.textContent || '').trim();
    const visible = node => node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden';
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const imageUrl = raw => {
      try {
        const url = new URL(raw, location.href);
        if (url.protocol !== 'https:' || url.username || url.password || url.port
          || !/(^|\.)(alicdn\.com|taobaocdn\.com|tbcdn\.cn)$/i.test(url.hostname)
          || !/\.(jpe?g|png|webp|gif|avif)(?:$|[_.])/i.test(url.pathname)
          || /qrcode|loading|placeholder|spacer/i.test(url.pathname) || url.href.includes(',')) return '';
        url.hash = '';
        return url.href;
      } catch { return ''; }
    };
    const photo = node => {
      const candidates = [node, ...(node.closest('picture')?.querySelectorAll('source') || [])];
      const alternatives = candidates.flatMap(candidate => ['data-srcset','srcset'].flatMap(attr => (candidate.getAttribute(attr) || '').split(','))).map(entry => {
        const [url, descriptor] = entry.trim().split(/\s+/);
        return { url, size: parseFloat(descriptor) || 0 };
      }).sort((a,b) => b.size - a.size);
      const style = getComputedStyle(node).backgroundImage;
      const background = [...style.matchAll(/url\(["']?([^"')]+)["']?\)/g)].map(match => match[1]);
      return [...photoAttributes.map(attr => node.getAttribute(attr)), ...alternatives.map(entry => entry.url),
        node.currentSrc, node.getAttribute('src'), ...background].filter(Boolean).map(imageUrl).find(Boolean) || '';
    };
    const imagesIn = (selector, omit = '') => {
      const nodes = new Set([...document.querySelectorAll(selector)].flatMap(root => [
        ...(root.matches(photoNodes) ? [root] : []), ...root.querySelectorAll(photoNodes)
      ]));
      return [...nodes].filter(node => visible(node) && !node.closest(excluded) && (!omit || !node.closest(omit)));
    };
    const detailTab = [...document.querySelectorAll('[class*="tabTitleItem" i],[role="tab"]')]
      .find(node => visible(node) && label(node) === '图文详情');
    const detailImagesPresent = () => [...document.querySelectorAll(detailSelector)].some(root => root.querySelector('img'));
    if (detailTab && (!detailImagesPresent() || !/isActive/i.test(String(detailTab.className)))) {
      detailTab.click();
      await sleep(350);
    }
    const groupLabel = node => node.getAttribute('data-property-name') || node.getAttribute('data-prop-name')
      || label(node.querySelector(':scope > dt,:scope > [class*="label" i],:scope > [class*="title" i],[class*="labelWrapTitle" i] [title]'));
    const group = pattern => [...document.querySelectorAll(skuGroups)].find(node => visible(node) && pattern.test(groupLabel(node)));
    const options = node => node ? [...node.querySelectorAll('[data-value-name],[role="option"],dd li,[class*="skuValue" i],[class*="skuItemValue" i],[class*="valueItem--" i]')]
      .filter(option => visible(option) && !option.matches('[class*="wrap" i],[class*="content" i],[class*="clip" i]') && !option.closest(excluded)) : [];
    const optionLabel = node => (node.getAttribute('data-value-name') || node.getAttribute('title') || node.getAttribute('aria-label') || label(node)).trim();
    const originalScroll = window.scrollY;
    const detailPhotos = new Map();
    let previous = '', stable = 0, unresolved = 0, detailFrames = 0, tooMany = false, lastChangeAt = Date.now();
    const inspected = new Set();
    try {
      const loadTarget = document.querySelector(detailSelector);
      if (loadTarget) loadTarget.scrollIntoView({block:'start',behavior:'instant'});
      else window.scrollTo({top:Math.min(innerHeight,document.documentElement.scrollHeight),behavior:'instant'});
      const deadline = Date.now() + 30000;
      do {
        await sleep(200);
        const nodes = imagesIn(detailSelector, mainSelector);
        const found = nodes.map(photo);
        nodes.forEach((node,index) => {
          if (node.tagName === 'IMG' || found[index]) detailPhotos.set(node, found[index] || detailPhotos.get(node) || '');
        });
        unresolved = [...detailPhotos.values()].filter(url => !url).length;
        detailFrames = [...document.querySelectorAll(detailSelector)].flatMap(root => [...root.querySelectorAll('iframe')])
          .filter(node => !node.closest(excluded) && visible(node)).length;
        const signature = JSON.stringify([found, detailFrames, document.documentElement.scrollHeight]);
        const changed = signature !== previous;
        stable = changed ? 0 : stable + 1;
        if (changed) lastChangeAt = Date.now();
        previous = signature;
        if (detailPhotos.size > 240) { tooMany = true; break; }
        const batch = nodes.filter(node => !inspected.has(node)).slice(0,8);
        const stableAfterQuiet = stable >= 3 && !batch.length && Date.now() - lastChangeAt >= 6000;
        if (stable >= 3 && !batch.length && ((!unresolved && !detailFrames && detailPhotos.size) || stableAfterQuiet)) break;
        for (const node of batch) {
          if (Date.now() >= deadline) break;
          inspected.add(node);
          const rect = node.getBoundingClientRect();
          if (rect.top < 0 || rect.bottom > innerHeight) {
            node.scrollIntoView({block:'center',behavior:'instant'});
            await sleep(75);
          }
        }
        if (!nodes.length) {
          const root = document.querySelector(detailSelector);
          if (root) root.scrollIntoView({block:'start',behavior:'instant'});
          else window.scrollBy({top:innerHeight * 0.65,behavior:'instant'});
        }
      } while (Date.now() < deadline);
    } finally { window.scrollTo({top:originalScroll,behavior:'instant'}); }
    const schemaImages = [];
    for (const node of document.querySelectorAll('script[type="application/ld+json"]')) {
      if (node.textContent.length > 500000) continue;
      try {
        const data = JSON.parse(node.textContent);
        for (const item of [...[data].flat(), ...[data?.['@graph'] || []].flat()]) {
          if (![item?.['@type']].flat().some(type => /^(Product|ProductGroup)$/i.test(type))) continue;
          for (const value of [item.image].flat()) schemaImages.push(imageUrl(typeof value === 'string' ? value : value?.url));
        }
      } catch { /* Other sources can still identify the main gallery. */ }
    }
    const main = unique([imageUrl(document.querySelector('meta[property="og:image"]')?.content),
      ...imagesIn(mainSelector, detailSelector).map(photo), ...schemaImages]);
    const colorGroup = group(/^(颜色分类|颜色|色彩|色系|花色|color)\s*[:：]?$/i);
    const colors = new Map();
    for (const option of options(colorGroup)) {
      const name = optionLabel(option);
      if (!name || name.length > 100) continue;
      const image = [...option.querySelectorAll(photoNodes),option].map(photo).find(Boolean) || '';
      if (!colors.get(name) || image) colors.set(name, image);
    }
    const selectedColors = unique(options(colorGroup)
      .filter(node => String(node.className||'').split(/\s+/).some(name=>/isSelected/i.test(name))
        || node.getAttribute('aria-checked') === 'true' || node.getAttribute('data-selected') === 'true'
        || !!node.querySelector('[aria-checked="true"],[class*="isSelected" i]'))
      .map(optionLabel).filter(value => value.length <= 100));
    // The size selector reflects the selected color. Only use it directly
    // when there is a single color, and let the existing size review handle
    // products whose sellable sizes depend on several color selections.
    const sizes = colors.size === 1 ? unique(options(group(/^(尺码|尺寸|size)\s*[:：]?$/i))
      .filter(node => !node.closest('[disabled],[aria-disabled="true"],[class*="disabled" i],[class*="soldout" i]'))
      .map(optionLabel).filter(value => value.length <= 100)) : [];
    const details = unique([...detailPhotos.values()]);
    const imageGroups = { main, colors: unique([...colors.values()]), details };
    const images = unique(Object.values(imageGroups).flat());
    const missingFields = [];
    if (!main.length) missingFields.push('商品主图');
    if (!details.length || unresolved || detailFrames || stable < 3
      || imagesIn(detailSelector, mainSelector).some(node => !inspected.has(node))) missingFields.push('完整详情图');
    if (tooMany || images.length > 240) missingFields.push('商品图片超过 240 张');
    return { url: location.href, images, imageGroups, colors: [...colors.keys()], colorOptions: [...colors].map(([name,image])=>({name,image})), selectedColors, sizes,
      quality:{state:missingFields.length?'partial':'complete',pageRole:'source',missingFields,
        imageCoverage:{detailImages:details.length,placeholders:unresolved+detailFrames,complete:missingFields.length===0}} };
  }
  async function collectTaobaoColors(expectedId) {
    const page=new URL(location.href);
    if(page.protocol!=='https:'||!['item.taobao.com','detail.tmall.com'].includes(page.hostname)
      ||page.pathname!=='/item.htm'||expectedId&&page.searchParams.get('id')!==expectedId){
      return {error:'淘宝页面已切换，未读取原商品颜色SKU'};
    }
    const label=node=>(node?.getAttribute('title')||node?.getAttribute('data-value-name')||node?.getAttribute('aria-label')||node?.innerText||node?.textContent||'').trim();
    const visible=node=>node.getClientRects().length>0&&getComputedStyle(node).visibility!=='hidden';
    const url=raw=>{
      try{
        const parsed=new URL(raw,page.href);
        if(parsed.protocol!=='https:'||parsed.username||parsed.password||parsed.port
          ||!/(^|\.)(alicdn\.com|taobaocdn\.com|tbcdn\.cn)$/i.test(parsed.hostname)
          ||!/\.(jpe?g|png|webp|gif|avif)(?:$|[_.])/i.test(parsed.pathname)
          ||/qrcode|loading|placeholder|spacer/i.test(parsed.pathname))return '';
        parsed.hash='';return parsed.href;
      }catch{return '';}
    };
    const groups=[...document.querySelectorAll('[data-property-name],[data-prop-name],[class*="skuItem" i],dl.tb-prop,dl.tm-sale-prop')];
    const findGroup=pattern=>groups.find(node=>{
      if(!visible(node))return false;
      const title=node.getAttribute('data-property-name')||node.getAttribute('data-prop-name')
        ||label(node.querySelector(':scope > dt,:scope > [class*="label" i],:scope > [class*="title" i],[class*="labelWrapTitle" i] [title]'));
      return pattern.test(title);
    });
    const optionList=node=>node?[...node.querySelectorAll('[data-value-name],[role="option"],dd li,[class*="skuValue" i],[class*="skuItemValue" i],[class*="valueItem--" i]')]
      .filter(option=>visible(option)&&!option.matches('[class*="wrap" i],[class*="content" i],[class*="clip" i]')):[];
    const colorGroup=findGroup(/^(颜色分类|颜色|色彩|色系|花色|color)\s*[:：]?$/i);
    const colors=new Map();
    for(const option of optionList(colorGroup)){
      const name=label(option);if(!name||name.length>100)continue;
      const image=[...option.querySelectorAll('img,[role="img"],[style*="background-image"]'),option].flatMap(node=>{
        const style=getComputedStyle(node).backgroundImage;
        const backgrounds=[...style.matchAll(/url\(["']?([^"')]+)["']?\)/g)].map(match=>match[1]);
        return [...['data-zoom-image','data-big','data-original','data-ks-lazyload','data-lazyload','data-src','data-url','data-img','src'].map(attr=>node.getAttribute(attr)),...backgrounds];
      }).filter(Boolean).map(url).find(Boolean)||'';
      if(!colors.get(name)||image)colors.set(name,image);
    }
    const selectedColors=optionList(colorGroup).filter(node=>String(node.className||'').split(/\s+/).some(name=>/isSelected/i.test(name))
      ||node.getAttribute('aria-checked')==='true'||node.getAttribute('data-selected')==='true'
      ||!!node.querySelector('[aria-checked="true"],[class*="isSelected" i]')).map(label).filter(Boolean);
    const sizes=selectedColors.length===1?optionList(findGroup(/^(尺码|尺寸|size)\s*[:：]?$/i))
      .filter(node=>!node.closest('[disabled],[aria-disabled="true"],[class*="disabled" i],[class*="soldout" i]')).map(label).filter(Boolean):[];
    const imageGroups={main:[],colors:[...new Set([...colors.values()].filter(Boolean))],details:[]};
    const images=imageGroups.colors;
    const missingFields=!colors.size?['颜色SKU']:colors.size!==images.length?['完整颜色SKU图片']:[];
    return {url:location.href,title:(document.querySelector('h1')?.innerText||document.title||'').trim().slice(0,1000),images,imageGroups,
      colors:[...colors.keys()],colorOptions:[...colors].map(([name,image])=>({name,image})),selectedColors,sizes,
      quality:{state:missingFields.length?'partial':'complete',pageRole:'source',missingFields,imageCoverage:{detailImages:0,placeholders:0,complete:missingFields.length===0}}};
  }
  async function expandBuyerPage(input={}){
    const supplierPlatforms=new Set(['wsy','zwd','qcc','e3hui']),hostMap={wsy:['wsy.com'],zwd:['17zwd.com'],qcc:['17qcc.com'],e3hui:['e3hui.com','e3hui.cn']};
    const validHost=(host,domains)=>(domains||[]).some(domain=>host===domain||host.endsWith('.'+domain));
    if(!supplierPlatforms.has(input.platform)||location.protocol!=='https:'||!validHost(location.hostname,hostMap[input.platform]))return{visited:0};
    const selector={wsy:'#J_DivItemDesc img',zwd:'[class*="index-detailWrapper-"] img',qcc:'.pro_att_img .pro_img img',e3hui:'.product-details-content img'}[input.platform];
    let nodes=Array.from(document.querySelectorAll(selector)).slice(0,120);
    const original=window.scrollY;
    let visited=0;const seen=new Set();
    try{
      const started=Date.now();let stable=0,previous='';
      do{
        nodes=Array.from(document.querySelectorAll(selector)).slice(0,120);
        if(input.platform==='qcc'&&!nodes.length)document.querySelector('.pro_att_img,.pro_detail')?.scrollIntoView({block:'start',behavior:'instant'});
        for(const node of nodes){
          if(seen.has(node))continue;seen.add(node);
          const state=node.getBoundingClientRect();
          if(state.top<0||state.top>innerHeight)node.scrollIntoView({block:'center',behavior:'instant'});
          visited++;await new Promise(resolve=>setTimeout(resolve,80));
        }
        if(input.platform!=='qcc')break;
        const signature=nodes.map(node=>['src','lazyload','data-original','data-src'].map(key=>node.getAttribute(key)||'').join('|')).join('\n')+'|'+(document.querySelector('.pro_att')?.textContent||'');
        stable=nodes.length&&signature===previous?stable+1:0;previous=signature;
        if(stable>=3&&Date.now()-started>=1800)break;
        await new Promise(resolve=>setTimeout(resolve,300));
      }while(Date.now()-started<7000);
    }finally{window.scrollTo(0,original);}
    return{visited,discovered:nodes.length};
  }
  async function waitForBuyerPage({read,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),attempts=40,interval=500,pageRole='source'}){
    let result;
    for(let i=0;i<attempts;i++){
      if(i)await sleep(interval);
      result=await read();
      if(result?.error)throw new Error(result.error);
      const required=pageRole==='supplier'?result?.quality?.state==='complete':!!result?.title&&!!result?.images?.length;
      if(required)return result;
    }
    if(pageRole==='supplier'&&result?.title&&result?.images?.length)return result;
    if(!result?.images?.length)throw new Error('商品页面已打开，但未识别到商品主图；可能页面仍未加载完成或图片布局暂不支持，请确认页面已显示商品图后继续原任务');
    if(!result?.title)throw new Error('商品主图已读取，但未识别到商品标题；请确认商品详情已加载完成后继续原任务');
    return result;
  }
  root.FindBuyerPage={scrapeBuyerPage,collectTaobaoGallery,collectTaobaoColors,expandBuyerPage,waitForBuyerPage};if(typeof module==='object'&&module.exports)module.exports=root.FindBuyerPage;
})(globalThis);
