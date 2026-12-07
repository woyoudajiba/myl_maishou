const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { _electron } = require('playwright');
const requireDesktop = require('node:module').createRequire(path.resolve(__dirname, '../desktop/package.json'));
const { Client } = requireDesktop('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = requireDesktop('@modelcontextprotocol/sdk/client/stdio.js');

async function checkMcpStdio(runtime, profile) {
  const client = new Client({name:'packaged-buyer-qa',version:'1.0.0'});
  const command = runtime.executable;
  const args = [path.join(runtime.appPath,'desktop','buyer-mcp.cjs'),path.join(profile,'buyer-agent-connection.json')];
  try {
    await client.connect(new StdioClientTransport({command,args,env:{ELECTRON_RUN_AS_NODE:'1'}}),{timeout:8000});
    const {tools} = await client.listTools(undefined,{timeout:5000});
    assert.ok(tools.some(tool=>tool.name==='buyer_submit_link'));
    assert.ok(tools.some(tool=>tool.name==='buyer_list_memory'&&tool.annotations?.readOnlyHint===true));
    assert.ok(tools.some(tool=>tool.name==='buyer_save_memory'&&tool.annotations?.readOnlyHint===false));
    const result = await client.callTool({name:'buyer_status',arguments:{}},undefined,{timeout:5000});
    assert.equal(result.isError,true,'Startup uses a signed-out isolated profile');
    return true;
  } finally { await client.close(); }
}

async function checkPackagedStartup(executable, outputDir) {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'pc-packaged-startup-'));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  let app;
  try {
    app = await _electron.launch({ executablePath: path.resolve(executable), args: [`--user-data-dir=${profile}`], env, timeout: 25000 });
    const page = await app.firstWindow({ timeout: 15000 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.locator('#loginButton').waitFor({ state: 'visible', timeout: 15000 });
    const runtime = await app.evaluate(({ app }) => {
      const path = process.getBuiltinModule('node:path');
      const root = app.getAppPath();
      const requireApp = process.getBuiltinModule('node:module').createRequire(path.join(root, 'package.json'));
      const buyerProviders = requireApp('./desktop/buyer-providers.js').createBuyerProviders({
        bridge: { enqueueBuyerBrowser() {} }
      });
      return {
        packaged: app.isPackaged, version: app.getVersion(), executable: process.execPath, appPath: root,
        modelRetryLoaded: typeof requireApp('./desktop/model-retry.js').retryModelJson === 'function',
        modelFallbackLoaded: typeof requireApp('./desktop/model-fallback.js').runMappingModel === 'function',
        schemaCompatibilityLoaded: typeof requireApp('./desktop/models.js').compatibleOutputSchema === 'function',
        buyerProvidersLoaded: typeof requireApp('./desktop/buyer-providers.js').createBuyerProviders === 'function',
        buyerReviewLoaded: typeof requireApp('./desktop/buyer-review.js').BuyerReviews === 'function',
        candidatePolicyLoaded: requireApp('./candidate-policy.js').defaults().blockedPlatforms.includes('e3hui'),
        supplierChangeLoaded: typeof requireApp('./desktop/supplier-change.js').resetSupplier === 'function',
        sizeCropLoaded: typeof requireApp('./desktop/size-crop.js').SizeCropStore === 'function',
        mappingExceptionsLoaded: typeof requireApp('./desktop/mapping-exceptions.js').formContext === 'function',
        liningDefaultsLoaded: typeof requireApp('./desktop/buyer-mapping.js').completeLining === 'function',
        supplierColorRecoveryLoaded: typeof requireApp('./desktop/sku-intersection.js').recoverSupplierColorImages === 'function',
        formDraftsLoaded: typeof requireApp('./desktop/form-drafts.js').prepare === 'function',
        supplierRefreshLoaded: typeof requireApp('./desktop/supplier-refresh.js').applyRefresh === 'function',
        singleTaskResumeLoaded: typeof requireApp('./desktop/buyer-engine.js').BuyerEngine.prototype.continueTask === 'function',
        colorIntersectionLoaded: typeof requireApp('./desktop/sku-intersection.js').alignColors === 'function',
        supplierDetailReviewLoaded: typeof buyerProviders.reviewSupplierDetails === 'function',
        taobaoGalleryFallbackLoaded: typeof buyerProviders.collectTaobaoGallery === 'function',
        buyerMappingLoaded: typeof requireApp('./desktop/buyer-mapping.js').rankSuppliers === 'function',
        buyerDraftViewLoaded: typeof requireApp('./desktop/buyer-draft-view.js').normalizeDraftDetail === 'function'
      };
    });
    assert.equal(runtime.packaged, true);
    assert.equal(runtime.version, require('../desktop/updates').updateVersion(require('../manifest.json').version_name));
    assert.equal(runtime.modelRetryLoaded, true);
    assert.equal(runtime.modelFallbackLoaded, true);
    assert.equal(runtime.schemaCompatibilityLoaded, true);
    assert.equal(runtime.buyerProvidersLoaded, true);
    assert.equal(runtime.buyerReviewLoaded, true);
    assert.equal(runtime.candidatePolicyLoaded, true);
    assert.equal(runtime.supplierChangeLoaded, true);
    assert.equal(runtime.sizeCropLoaded,true);
    assert.equal(runtime.mappingExceptionsLoaded,true);
    assert.equal(runtime.liningDefaultsLoaded,true);
    assert.equal(runtime.supplierColorRecoveryLoaded,true);
    assert.equal(runtime.formDraftsLoaded,true);
    assert.equal(runtime.supplierRefreshLoaded,true);
    assert.equal(runtime.singleTaskResumeLoaded,true);
    assert.equal(runtime.colorIntersectionLoaded, true);
    assert.equal(runtime.supplierDetailReviewLoaded, true);
    assert.equal(runtime.taobaoGalleryFallbackLoaded, true);
    assert.equal(runtime.buyerMappingLoaded, true);
    assert.equal(runtime.buyerDraftViewLoaded, true);
    // The login form is parsed before the scripts at the end of the document.
    // Wait for those modules instead of racing their first evaluation.
    await page.waitForFunction(() => typeof window.BuyerDraftUI?.render === 'function' && typeof window.loadBuyerDrafts === 'function' && !!document.getElementById('navDrafts'), undefined, { timeout: 15000 });
    const buyerDraftUiLoaded = await page.evaluate(() => typeof window.BuyerDraftUI?.render === 'function' && typeof window.loadBuyerDrafts === 'function' && !!document.getElementById('navDrafts'));
    assert.equal(buyerDraftUiLoaded, true);
    const imageViewerLoaded=await page.evaluate(()=>typeof window.FindImageViewer?.open==='function'&&typeof window.BuyerAutoUI?.openTask==='function');
    assert.equal(imageViewerLoaded,true);
    const candidateSettingsUiLoaded=await page.evaluate(()=>typeof window.FindCandidatePolicy?.visible==='function'&&!!document.getElementById('candidateFilterForm')&&typeof window.JobRecordActions?.openDelete==='function'&&!!document.getElementById('reviewProductMenu'));
    assert.equal(candidateSettingsUiLoaded,true);
    const sizeCropUiLoaded=await page.evaluate(()=>typeof window.SizeCropUI?.open==='function'&&typeof window.desktop.openBuyerSizeCrop==='function');assert.equal(sizeCropUiLoaded,true);
    const mappingExceptionsUiLoaded=await page.evaluate(()=>typeof window.MappingExceptionsUI?.mount==='function'&&typeof window.desktop.mappingExceptions==='function'&&typeof window.desktop.analyzeMappingColors==='function');assert.equal(mappingExceptionsUiLoaded,true);
    const buyerMcpUiLoaded=await page.evaluate(()=>!!document.getElementById('buyerMcpMode')&&typeof window.desktop.setBuyerMcpMode==='function');
    assert.equal(buyerMcpUiLoaded,true);
    const buyerMemoryUiLoaded = await page.evaluate(() => typeof window.BuyerMemoryUI?.render === 'function'
      && !document.getElementById('buyerMemoryEnabled').checked && document.getElementById('buyerMemoryBody').hidden
      && typeof window.desktop.setBuyerMemoryEnabled === 'function');
    assert.equal(buyerMemoryUiLoaded, true);
    const buyerMcpStdioLoaded=await checkMcpStdio(runtime,profile);
    const mcpGuide = path.join('docs', 'mcp', '买手-MCP接入.md');
    const bundledGuide = await fs.readFile(path.join(path.dirname(runtime.appPath), mcpGuide));
    assert.deepEqual(bundledGuide, await fs.readFile(path.resolve(__dirname, '..', mcpGuide)));
    const buyerMcpGuideLoaded = await page.evaluate(() =>
      !!document.getElementById('viewBuyerMcpGuide') && !!document.getElementById('openBuyerMcpDocs')
      && typeof window.desktop.readBuyerMcpGuide === 'function' && typeof window.desktop.openBuyerMcpDocs === 'function');
    assert.equal(buyerMcpGuideLoaded, true);
    assert.deepEqual(errors, []);
    await fs.mkdir(outputDir, { recursive: true });
    await page.screenshot({ path: path.join(outputDir, 'packaged-startup.png') });
    const result = { ...runtime, buyerDraftUiLoaded, imageViewerLoaded,candidateSettingsUiLoaded,sizeCropUiLoaded,mappingExceptionsUiLoaded,buyerMcpUiLoaded,buyerMcpStdioLoaded,buyerMcpGuideLoaded,buyerMemoryUiLoaded, loginVisible: true, rendererErrors: errors, isolatedProfile: true };
    await fs.writeFile(path.join(outputDir, 'packaged-startup.json'), JSON.stringify(result, null, 2));
    return result;
  } finally {
    if (app) await app.close();
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

module.exports = { checkPackagedStartup };
if (require.main === module) {
  checkPackagedStartup(process.argv[2], process.argv[3]).then(result => console.log(JSON.stringify(result, null, 2)), error => {
    console.error(error.stack || error);
    process.exitCode = 1;
  });
}
