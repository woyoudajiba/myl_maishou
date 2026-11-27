(function (root) {
  const platformPages = {
    wsy: ['https://www.wsy.com/*', 'https://wsy.com/*'],
    zwd: ['https://stu.17zwd.com/*'],
    qcc: ['https://www.17qcc.com/*', 'http://www.17qcc.com/*'],
    e3hui: ['https://www.e3hui.cn/*', 'https://www.e3hui.com/*', 'https://sso.e3hui.cn/*'],
    taobao: ['https://*.taobao.com/*', 'https://*.tmall.com/*']
  };
  const loginPage = url => url.hostname === 'sso.e3hui.cn'
    || /(?:^|[/.\-_])(?:login|signin|passport)(?:[/.\-_]|$)/i.test(url.hostname + url.pathname);
  const verificationPage = url => /(?:^|[/.\-_])(?:captcha|verify|punish)(?:[/.\-_]|$)/i.test(url.hostname + url.pathname);

  function inspectAccess(platform) {
    const visible = node => node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden';
    const body = (document.body?.innerText || '').trim();
    if ([...document.querySelectorAll('iframe[src]')].some(node => visible(node) && /captcha|verify|punish/i.test(node.src))
      || (body.length < 2500 && /请完成安全验证|访问过于频繁|拖动滑块|访问受限/.test(body))) return 'verification_required';
    if ([...document.querySelectorAll('input[type=password]')].some(visible)) return 'login_required';
    if (platform === 'e3hui') {
      const controls = [...document.querySelectorAll('.file-input,.icon-imgseek')];
      if (controls.some(node => /^(1|true)$/i.test(node.getAttribute('data-forbidden') || ''))) return 'permission_required';
      if (controls.some(node => node.matches('.file-input') && node.getAttribute('data-url')?.trim())) return 'available';
    }
    for (const anchor of document.querySelectorAll('header a,nav a,a[href*="logout" i],a[href*="loginout" i],a[href*="signout" i]')) {
      if (!visible(anchor)) continue;
      if (/^(退出|退出登录|安全退出|注销登录|sign out|log out)$/i.test(anchor.innerText.trim())
        || /\/(?:logout|loginout|signout)(?:[/?#.]|$)/i.test(anchor.getAttribute('href') || '')) return 'signed_in';
    }
    const loginLinks = [...document.querySelectorAll('header a,nav a,a[href*="login" i]')].filter(visible);
    if (loginLinks.some(node => /^(登录|请登录|立即登录|亲，请登录|sign in|log in)$/i.test(node.innerText.trim()))) return 'login_required';
    return 'unverified';
  }

  async function checkPlatform(platform) {
    if (!Object.hasOwn(platformPages,platform)) return {platform,status:'unverified'};
    const tabs = (await chrome.tabs.query({url:platformPages[platform]})).filter(tab=>!tab.incognito);
    if (!tabs.length) return {platform,status:'not_open'};
    const candidates = tabs.sort((a,b)=>Number(b.active)-Number(a.active)).slice(0,4);
    // The QCC search adapter needs this exact session cookie. Return only the status.
    const qccSession = platform === 'qcc'
      ? await chrome.cookies.get({url:'https://www.17qcc.com/imagesearch.html',name:'token'}).then(cookie=>!!cookie?.value,()=>null)
      : null;
    const results = [];
    for (const tab of candidates) {
      if (tab.pendingUrl) continue;
      let url;
      try { url = new URL(tab.url); } catch { continue; }
      const page = url.origin + url.pathname;
      if (verificationPage(url)) {
        results.push({platform,status:'verification_required',page});
        continue;
      }
      if (loginPage(url)) {
        results.push({platform,status:'login_required',page});
        continue;
      }
      if (!tabHasLoaded(tab) || tab.discarded || tab.frozen || !isCollectionPage(url,platform)) continue;
      try {
        const [probe] = await chrome.scripting.executeScript({target:{tabId:tab.id},func:inspectAccess,args:[platform]});
        let status = probe?.result || 'unverified';
        if (platform === 'qcc' && !['login_required','verification_required'].includes(status)) {
          if (qccSession === false) status = 'login_required';
          else if (qccSession && status === 'unverified') status = 'available';
        }
        results.push({platform,status,page});
      } catch { results.push({platform,status:'unverified',page}); }
    }
    for (const status of ['signed_in','available','verification_required','permission_required','login_required','unverified']) {
      const found = results.find(result=>result.status===status);
      if (found) return found;
    }
    return {platform,status:'unverified'};
  }

  function productKey(url) {
    const id = ['id','goodsId','goods_id','productId'].map(key=>url.searchParams.get(key)).find(Boolean);
    if (id) return id;
    const path = url.pathname.replace(/\/$/,'');
    return /^\/(?:item|goods|product)\//i.test(path) ? path.split('/').at(-1).replace(/\.html?$/i,'') : '';
  }

  const accessError = result => result.tag==='需要平台登录'?'login_required'
    : result.tag==='需要平台验证'?'verification_required':'unverified';

  async function inspectProduct(platform, detailUrl, group) {
    const target = new URL(detailUrl);
    if (!isCollectionPage(target,platform)) return {status:'unsupported_url'};
    const sourceKey = productKey(target);
    const isDouyinShare = platform === 'douyin' && target.hostname === 'v.douyin.com';
    if (!sourceKey && !isDouyinShare) return {status:'unsupported_url'};
    let ownedTab;
    try {
      const tabs = await chrome.tabs.query({url:target.origin + target.pathname + '*'});
      const existing = tabs.find(tab=>{
        if (tab.incognito || tab.discarded || tab.frozen || !tabHasLoaded(tab)) return false;
        const current = new URL(tab.url);
        return current.pathname === target.pathname && (sourceKey ? productKey(current) === sourceKey : current.search === target.search);
      });
      const tab = existing || await chrome.tabs.create({url:target.href,active:false});
      if (!existing) ownedTab = tab.id;
      const current = new URL((await waitForLoadedTab(tab.id,32,250,'preview_timeout')).url);
      const platformHost=collectionDomains[platform].some(domain=>current.hostname===domain||current.hostname.endsWith('.'+domain));
      if (platformHost && verificationPage(current)) return {status:'verification_required'};
      if (platformHost && loginPage(current)) {
        return {status:'login_required'};
      }
      if (!isCollectionPage(current,platform)) return {status:'redirected'};
      if (sourceKey && sourceKey !== productKey(current)) return {status:'different_product'};

      const request = {platform, pageRole:Object.hasOwn(loginHosts,platform)?'supplier':'source', preview:true};
      const read = async () => (await chrome.scripting.executeScript({target:{tabId:tab.id},func:FindBuyerPage.scrapeBuyerPage,args:[request]}))[0]?.result;
      for (let attempt=0;attempt<5;attempt++) {
        const result = await read();
        if (result?.error) return {status:accessError(result)};
        if ((result?.images?.length && result.title) || attempt===4) {
          if (!result?.url) return {status:'unverified'};
          const actual = new URL(result.url);
          if (!isCollectionPage(actual,platform)) return {status:'redirected'};
          if (sourceKey && productKey(actual)!==sourceKey) return {status:'different_product'};
          if (isDouyinShare && !productKey(actual)) return {status:'unverified'};
          if (group !== 'main' && Object.hasOwn(loginHosts,platform) && (!result.detailImagesLoaded || !result.imageGroups?.details?.length)) {
            await chrome.scripting.executeScript({target:{tabId:tab.id},func:FindBuyerPage.expandBuyerPage,args:[{platform}]});
            const expanded = await read();
            if (expanded?.error) return {status:accessError(expanded)};
            if (expanded?.url && expanded.url !== result.url) return {status:'unverified'};
            if (expanded?.images?.length) return {...expanded,status:'viewed'};
          }
          return {...result,status:result.images.length?'viewed':'images_unavailable'};
        }
        await sleep(400);
      }
    } catch (error) {
      return {status:error.message==='preview_timeout'?'timeout':'unverified'};
    } finally {
      if (Number.isInteger(ownedTab)) await chrome.tabs.remove(ownedTab).catch(()=>{});
    }
  }

  root.FindBuyerBrowserInspect = {
    async run(command) {
      if (command.mode === 'product') return inspectProduct(command.platform,command.detailUrl,command.group);
      if (command.mode !== 'platforms') throw new Error('网址检查类型无效');
      const platforms = await Promise.all(command.platforms.map(async platform=>{
        let timer;
        try {
          return await Promise.race([
            checkPlatform(platform),
            new Promise(resolve=>{timer=setTimeout(()=>resolve({platform,status:'unverified'}),5000);})
          ]);
        } catch { return {platform,status:'unverified'}; }
        finally { clearTimeout(timer); }
      }));
      return {platforms};
    }
  };
})(globalThis);
