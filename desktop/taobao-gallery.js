const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const sharp = require('sharp');
const { atomicJson } = require('./accounts');
const { downloadTaobaoImage, taobaoImageUrl, validateQuery } = require('./images');
const { sourceLink } = require('./buyer-links');
const { submissionExists } = require('./supplier-change');
const { sortSizes } = require('./size-order');

const gallerySlot = 'taobao-gallery';
const colorRefreshSlot = 'taobao-color-refresh';
const galleryLimit = 240;
const waitLimitMs = 5 * 60000;
const isTaobaoGallery = polling => polling?.source === 'taobao_browser';
const imageKey = url => createHash('sha256').update(url).digest('hex');

function canCollectGallery(task, slot = gallerySlot) {
  const a = task?.automation;
  const marketplace = sourceLink(a?.marketplace?.url);
  const stepAllowed = slot === colorRefreshSlot ? a?.step === 'mapping'&&a.collection?.origin==='taobao_browser' : ['collection','collection_wait'].includes(a?.step);
  return !!(a?.enabled && stepAllowed && !a.inFlight && !submissionExists(a) && a.marketplace?.confirmedSame!==false
    && marketplace?.sourceType === 'taobao'
    && (!a.collectionExternalId || new URL(marketplace.sourceUrl).searchParams.get('id') === String(a.collectionExternalId)));
}

function galleryCommandMatches(task, command) {
  const slot = command?.slot || gallerySlot;
  const collectionReady = slot === colorRefreshSlot || isTaobaoGallery(task?.automation?.collectionPolling);
  return canCollectGallery(task, slot) && collectionReady
    && sourceLink(task.automation.marketplace.url)?.sourceUrl === sourceLink(command.detailUrl)?.sourceUrl
    && command.platform === 'taobao';
}

function galleryDirectory(workflow, task) {
  if (!/^[a-f0-9-]{36}$/i.test(task.id)) throw new Error('商品任务编号无效');
  return path.join(workflow.dataDir, 'buyer-taobao-gallery', task.id);
}

function imageGroups(source) {
  const group = key => {
    const urls = source.imageGroups?.[key];
    if (!Array.isArray(urls)) return [];
    const checked = urls.map(taobaoImageUrl);
    if (checked.some(url => !url)) throw new Error('淘宝图库包含无法核实的地址，请重新读取原商品');
    return [...new Set(checked)];
  };
  return { main: group('main'), colors: group('colors'), details: group('details') };
}

async function mergeColorRefresh(workflow, task, page, { download = downloadTaobaoImage, signal } = {}) {
  const link = sourceLink(task.automation.marketplace?.url);
  const actual = sourceLink(page.url);
  if (link?.sourceType !== 'taobao' || actual?.sourceType !== 'taobao'
    || new URL(link.sourceUrl).searchParams.get('id') !== new URL(actual.sourceUrl).searchParams.get('id')) {
    throw new Error('淘宝颜色回执与原商品链接不一致');
  }
  if (!page.title || page.quality?.state !== 'complete' || page.quality?.imageCoverage?.complete !== true) {
    throw new Error('淘宝颜色与商品详情核验未完整，请检查原商品页面后再补读');
  }
  const colors = Array.isArray(page.colorOptions) ? page.colorOptions.slice(0,80).map(row=>{
    const name=typeof row?.name==='string'?row.name.trim().slice(0,100):'';
    const image=taobaoImageUrl(row?.image)||'';
    return name?{name,sourceName:name,image}:null;
  }).filter(Boolean):[];
  if (!colors.length || !colors.some(row=>row.image)) throw new Error('淘宝商品页未读取到带图片的颜色SKU');
  const collection = task.automation.collection;
  if (collection?.origin !== 'taobao_browser' || collection?.sourceUrl !== link.sourceUrl) {
    throw new Error('当前商品缺少已验证的淘宝图片资料，不能安全地补入颜色图');
  }
  const gallery = imageGroups(page);
  const urls=[...new Set([...gallery.colors,...colors.map(row=>row.image)].filter(Boolean))];
  const dir=galleryDirectory(workflow,task);
  await fs.mkdir(dir,{recursive:true});
  const deadline=AbortSignal.timeout(120000),downloadSignal=signal?AbortSignal.any([signal,deadline]):deadline;
  for(const url of urls){
    downloadSignal.throwIfAborted();
    const file=path.join(dir,imageKey(url)+'.jpg');
    try{if((await fs.stat(file)).size>0)continue;}catch(error){if(error.code!=='ENOENT')throw error;}
    await saveImage(file,url,downloadSignal,download);
  }
  const images=[...new Set([...(collection.images||[]),...urls])];
  if(images.length>galleryLimit)throw new Error('淘宝图片超过 '+galleryLimit+' 张，暂不能补入当前商品');
  const imageSet=new Set(images);
  const mergedColors=new Map((collection.colors||[]).map(row=>[row.sourceName||row.name,{...row}]));
  for(const row of colors){const old=mergedColors.get(row.sourceName);mergedColors.set(row.sourceName,{...old,...row,image:row.image&&imageSet.has(row.image)?row.image:old?.image||''});}
  const colorUrls=[...new Set([...(collection.imageGroups?.colors||[]),...gallery.colors,...urls])].filter(url=>imageSet.has(url));
  const selectedColor = page.selectedColors?.length === 1 ? mergedColors.get(page.selectedColors[0].trim()) : null;
  const selectedSizes = selectedColor ? sortSizes(page.sizes) : [];
  const saved={...collection,images,colors:[...mergedColors.values()],
    ...(selectedSizes.length ? {colorSizeEvidence:{colorName:selectedColor.sourceName,sizes:selectedSizes}} : {}),imageGroups:{
    main:[...new Set((collection.imageGroups?.main||[]).filter(url=>imageSet.has(url)))],
    colors:colorUrls,
    details:[...new Set((collection.imageGroups?.details||[]).filter(url=>imageSet.has(url)))]
  }};
  const exceptions=require('./mapping-exceptions'),intersection=require('./sku-intersection');
  const correction=exceptions.currentCorrection(task),oldColors=intersection.marketplaceColors(collection),nextTask={...task,automation:{...task.automation,collection:saved}};
  const patch={collection:saved,colorAlignmentReview:null};
  if(correction){
    const oldRows=intersection.planColors([],oldColors).marketplace,newRows=intersection.planColors([],intersection.marketplaceColors(saved)).marketplace;
    patch.manualMappingCorrections={...correction,signature:exceptions.signature(nextTask),colorPairsConfirmed:exceptions.hasManualColors(correction),
      colorPairs:exceptions.retainColorPairs(correction,oldRows,newRows),
      ...(correction.verifiedMarketplaceSizes?{verifiedMarketplaceColorIds:exceptions.retainVerifiedColorIds(correction,oldRows,newRows)}:{})};
  }
  await workflow.patchAutomation(task.id,patch,'已从原淘宝商品补读 '+colors.filter(row=>row.image).length+' 张SKU颜色图，保留原采集及人工资料');
  return {state:'ready',addedColors:colors.filter(row=>row.image).length,colors:colors.map(row=>row.name),imageCount:images.length};
}

async function readFileIfExists(file) {
  try { return await fs.readFile(file); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

async function saveImage(file, url, signal, download) {
  signal.throwIfAborted();
  const bytes = await download(url, signal);
  if (!bytes?.length) throw new Error('淘宝图片内容为空');
  await fs.writeFile(file + '.tmp', bytes);
  await fs.rename(file + '.tmp', file);
  return bytes;
}

async function downloadGallery(workflow, task, page, { signal, download = downloadTaobaoImage } = {}) {
  const link = sourceLink(task.automation.marketplace?.url);
  const actual = sourceLink(page.url);
  if (link?.sourceType !== 'taobao' || actual?.sourceType !== 'taobao'
    || new URL(link.sourceUrl).searchParams.get('id') !== new URL(actual.sourceUrl).searchParams.get('id')) {
    throw new Error('淘宝图库回执与原商品链接不一致');
  }
  const groups = imageGroups(page);
  const images = [...new Set(Object.values(groups).flat())];
  if (!page.title || !groups.main.length || !groups.details.length || page.quality?.imageCoverage?.complete !== true
    || page.quality.state !== 'complete' || images.length > galleryLimit) {
    const missing = page.quality?.missingFields?.join('、');
    throw new Error('淘宝商品图库尚未读取完整' + (missing ? '：' + missing : '') + '。请核对原商品页面后继续补采。');
  }

  const dir = galleryDirectory(workflow, task);
  await fs.mkdir(dir, { recursive: true });
  const deadline = AbortSignal.timeout(120000);
  const downloadSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  for (let offset = 0; offset < images.length; offset += 3) {
    const batch = images.slice(offset, offset + 3);
    const results = await Promise.allSettled(batch.map(async url => {
      const file = path.join(dir, imageKey(url) + '.jpg');
      try { if ((await fs.stat(file)).size > 0) return; }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      await saveImage(file, url, downloadSignal, download);
    }));
    signal?.throwIfAborted();
    const failed = results.findIndex(result => result.status === 'rejected');
    if (failed !== -1) {
      const reason = deadline.aborted ? '本轮下载超时' : results[failed].reason?.message || '图片未能下载';
      const error = new Error('淘宝图库第 ' + (offset + failed + 1) + ' 张未下载：' + reason + '。继续时沿用本机已下载图片。');
      error.tag = '淘宝图库下载待继续';
      throw error;
    }
  }

  return {
    origin: 'taobao_browser',
    sourceUrl: link.sourceUrl,
    externalId: new URL(link.sourceUrl).searchParams.get('id'),
    title: page.title,
    description: page.description,
    images,
    imageGroups: groups,
    colors: (page.colorOptions || []).map(({ name, image }) => {
      const confirmedUrl = taobaoImageUrl(image);
      return { name, sourceName: name, image: groups.colors.includes(confirmedUrl) ? confirmedUrl : '' };
    }),
    sizes: page.sizes || [],
    trustedFacts: {},
    rawPrefill: {}
  };
}

async function uploadGallery(workflow, task, payload, client, signal) {
  const collection = task.automation.collection;
  const dir = galleryDirectory(workflow, task), cacheFile = path.join(dir, 'uploaded.json');
  await fs.mkdir(dir, { recursive: true });
  const previous = await readFileIfExists(cacheFile);
  const uploaded = previous ? JSON.parse(previous.toString('utf8')) : {};
  const translated = new Map(), portrait = new Set();
  const deadline = AbortSignal.timeout(120000);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const groups = collection.imageGroups;
  const mainImages = new Set(groups.main);
  for (const [index, url] of collection.images.entries()) {
    signal?.throwIfAborted();
    const name = imageKey(url);
    try {
      let value = uploaded[name];
      if (!value || mainImages.has(url)) {
        const file = path.join(dir, name + '.jpg');
        const bytes = await readFileIfExists(file) || await saveImage(file, url, requestSignal, downloadTaobaoImage);
        if (mainImages.has(url)) {
          const { width, height } = await sharp(bytes, { limitInputPixels: 100000000 }).metadata();
          if (Math.abs(width / height - 0.75) <= 0.02) portrait.add(url);
        }
        if (!value) {
          value = await client.uploadProductImage(bytes, 'taobao-' + name.slice(0, 20) + '.jpg', requestSignal);
          uploaded[name] = value;
          await atomicJson(cacheFile, uploaded);
        }
      }
      translated.set(url, value);
    } catch (error) {
      signal?.throwIfAborted();
      const reason = deadline.aborted ? '本轮上传超时' : error.message;
      const failure = new Error('淘宝图库第 ' + (index + 1) + ' 张未上传：' + reason + '。已上传的图片会保留，可继续当前商品。');
      failure.tag = '淘宝图库上传待继续';
      throw failure;
    }
  }
  const uploadedList = urls => urls.map(url => translated.get(url)).join(',');
  const replace = value => translated.get(value) || value;
  return {
    ...payload,
    suitPicInfo: payload.suitPicInfo.map(row => ({ ...row, mainPic: translated.get(groups.main[0]) })),
    colorPic: payload.colorPic.map(replace),
    sizePic: replace(payload.sizePic),
    extendedAttributes: Object.fromEntries(Object.entries(payload.extendedAttributes).map(([key,value]) =>
      [key, Array.isArray(value) ? value.map(replace) : replace(value)])),
    publicPicInfo: {
      ...payload.publicPicInfo,
      mainPic11: uploadedList(groups.main.filter(url => !portrait.has(url))),
      mainPic34: uploadedList(groups.main.filter(url => portrait.has(url))),
      detailPic: uploadedList(groups.details)
    }
  };
}

async function galleryImage(workflow, task, url) {
  const collection = task.automation.collection;
  if (collection?.origin !== 'taobao_browser' || !collection.images.includes(url)) return;
  const bytes = await readFileIfExists(path.join(galleryDirectory(workflow, task), imageKey(url) + '.jpg'));
  if (!bytes) return;
  const image = await sharp(bytes, { limitInputPixels: 100000000 })
    .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 92 }).toBuffer();
  const dataUrl = 'data:image/jpeg;base64,' + image.toString('base64');
  await validateQuery(dataUrl);
  return dataUrl;
}

module.exports = { gallerySlot, colorRefreshSlot, galleryLimit, waitLimitMs, isTaobaoGallery, canCollectGallery, galleryCommandMatches, downloadGallery, mergeColorRefresh, uploadGallery, galleryImage };
