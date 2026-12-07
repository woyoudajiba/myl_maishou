const {z} = require('zod');
const { maxLabel, maxAges } = require('../maishou-service/agent-memory-contract');

const taskId = z.string().uuid();
const revision = z.string().regex(/^[a-f0-9]{64}$/);
const index = z.number().int().min(0).max(499);
const page = {offset: index.optional(), limit: z.number().int().min(1).max(30).optional()};
const text = max => z.string().trim().max(max);
const confirmed = z.literal(true).describe('用户已在当前对话明确确认本项决定');
const supplierPlatform = z.enum(['wsy', 'zwd', 'qcc', 'e3hui']);
const supplierPlatforms = z.array(supplierPlatform).min(1).max(4);
const preflight = {
  preflightId: taskId.optional().describe('最近一次 buyer_check_platforms 返回的检查编号'),
  confirmed: confirmed.optional()
};
const fieldValue = z.union([text(500), z.array(text(500)).max(60)]);
const colorPair = z.strictObject({
  supplierId: z.string().regex(/^supplier_\d{1,3}$/),
  marketplaceId: z.string().regex(/^taobao_\d{1,3}$/),
  nameSource: z.literal('marketplace').optional().describe('选淘宝原色名时填写，其他情况使用供应商色名'),
  supplierImageIndex:index.optional().describe('没有单独供应商色图时，从 buyer_images 的 supplier_details 选用户已核对的图片序号')
});

function tool(title, description, shape, readOnly) {
  return {title, description, input: z.strictObject(shape), readOnly};
}

module.exports = Object.freeze({
  buyer_status: tool('查看买手连接状态', '查看当前买手、浏览器插件、模型和互拓连接是否就绪。', {}, true),
  buyer_list_memory: tool('查看商品填写记忆', '查询当前买手已记住的款型、风格和推荐年龄。收到任务时可按款型关键词查看。关闭时继续当前任务。', {
    query: text(maxLabel).optional(), ...page
  }, true),
  buyer_save_memory: tool('记住商品填写偏好', '仅在用户明确要求以后复用某条规则时保存。在任务完成时复述适用款型和填写值，确认后填写 confirmed。修改已有规则须带列表中的 id 和 revision。', {
    id: taskId.optional(), revision: z.number().int().min(1).optional(),
    productType: text(maxLabel).optional().describe('商品标题中会出现的款型关键词，例如工装裤'),
    categoryName: text(maxLabel).optional().describe('确切的互拓类目名称，可与款型关键词一起使用'),
    style: text(maxLabel).optional(),
    ageState: z.array(text(maxLabel).min(1)).max(maxAges).optional(),
    confirmed
  }, false),
  buyer_check_platforms: tool('检查供应平台登录和验证状态', '只查看配对浏览器里已打开的站点。提交新商品或补搜前先调用，向用户展示各平台结果与官网链接，等用户确认搜索范围。用户处理完登录或验证后再次检查。', {
    platforms: z.array(z.enum(['wsy', 'zwd', 'qcc', 'e3hui', 'taobao'])).min(1).max(5).optional()
  }, true),
  buyer_inspect_link: tool('查看指定商品页和图片', '只读查看一条商品链接的标题、商家、货号、价格和真实图片。可以查看低分候选的链接，也可以在建任务前调用。结果中的图片可直接展示给用户。', {
    link: text(10000).min(1),
    group: z.enum(['all', 'main', 'details']).optional(),
    offset: index.optional()
  }, true),
  buyer_list_tasks: tool('列出买手任务', '按最新进度查看当前账号的商品任务。', {
    ...page,
    state: z.enum(['queued', 'running', 'waiting', 'attention', 'stopped', 'completed']).optional(),
    query: text(200).optional().describe('可按标题、货号、商品链接或互拓编码搜索')
  }, true),
  buyer_get_task: tool('查看商品状态', '返回当前步骤、待处理原因、可用操作及互拓回执。可以等待状态变化，适合处理可能持续数分钟的任务。', {
    taskId, afterRevision: revision.optional(), waitSeconds: z.number().int().min(0).max(20).optional()
  }, true),
  buyer_submit_link: tool('提交商品链接到互拓待审核', '先用 buyer_check_platforms 检查，向用户展示结果并让其确认范围。收到确认后带检查编号启动任务。同一来源复用旧任务。', {
    ...preflight,
    link: text(10000).min(1).describe('一条商品链接或包含一条商品链接的分享文案'),
    searchMode: z.enum(['top', 'detail']).optional(),
    platforms: supplierPlatforms.optional().describe('用户选定的供应平台。省略时检查并搜索所有已启用的平台')
  }, false),
  buyer_continue_task: tool('继续当前商品', '从原检查点继续。即将重新搜索供应商或重试登录受阻的平台时，先检查平台并请用户确认。已有互拓提交记录时沿用原回执查询。', {taskId, revision,...preflight}, false),
  buyer_query_collection: tool('查询原互拓采集记录', '立即查询这个商品已提交的原采集记录。查询成功后按原流程继续。', {taskId, revision}, false),
  buyer_retry_platforms: tool('补搜指定平台', '先检查登录并让用户确认，只补搜已确认的未完成供应平台，保留已取得的候选。', {
    taskId, revision, platforms: supplierPlatforms,...preflight
  }, false),
  buyer_candidates: tool('查看供应商或淘宝候选', '查看当前候选、价格、发货地、模型依据和候选标识。杭州选择和同款选择都使用这里返回的标识。', {
    taskId, kind: z.enum(['supplier', 'taobao']), ...page
  }, true),
  buyer_images: tool('查看商品核对图片', '在对话中展示返回的原图、候选主图、已取得的详情图或色图。按图片编号核对。想看候选商品页上的其他图片时，使用 buyer_inspect_link 查看其链接。', {
    taskId, kind: z.enum(['supplier_candidate', 'taobao_candidate', 'supplier_details', 'supplier_colors', 'taobao_colors', 'source']),
    candidateRef: revision.optional(), offset: index.optional()
  }, true),
  buyer_read_candidate_details: tool('读取供应商候选详情图', '为已达到现有采集条件的候选读取详情图。返回排队状态，随后可以查看图片。', {
    taskId, revision, candidateRef: revision, retry:z.boolean().optional()
  }, false),
  buyer_decide_hangzhou: tool('确认保留或隐藏杭州款', '记录用户对当前供应商或某个杭州候选的决定，沿用买手原流程。', {
    taskId, revision, candidateRef: revision.optional().describe('指定候选；省略时为当前已选供应商'),
    choice: z.enum(['keep', 'hide']), confirmed
  }, false),
  buyer_confirm_candidate: tool('确认同款候选并继续', '把用户看图确认的供应商或淘宝候选接回流程。存在工艺差异时，须由用户明确确认已核对该差异。', {
    taskId, revision, kind: z.enum(['supplier', 'taobao']), candidateRef: revision, confirmed,
    constructionChecked: z.boolean().optional()
  }, false),
  buyer_confirm_supplier_details: tool('确认当前供货商详情图', '先用 buyer_images 展示原图和已采集的供货商详情图。用户明确确认同款后继续原任务，有商品差异时还须确认已核实差异。', {
    taskId, revision, confirmed, constructionChecked:z.boolean().optional()
  }, false),
  buyer_change_supplier: tool('返回原供应商候选', '按用户决定返回原候选，归档旧供应商资料。', {taskId, revision, confirmed}, false),
  buyer_save_supply: tool('保存核实后的供货资料', '按用户和商品页面核实的供货信息补齐缺项。先查看详情图片并选择尺码表编号。', {
    taskId, revision, confirmed, articleNo: text(120).optional(), supplierName: text(300).optional(),
    cost: z.number().finite().positive().max(1000).optional(), warehouse: text(500).optional(),
    colors: z.array(text(100).min(1)).max(60).optional(), sizes: z.array(text(100).min(1)).max(60).optional(),
    materials: z.array(z.strictObject({name:text(120).min(1), rate:z.number().min(0).max(100)})).max(30).optional(),
    fork: z.union([z.literal(0), z.literal(1)]).optional(), sizeImageIndex: index.optional()
  }, false),
  buyer_mapping_form: tool('查看互拓待补资料', '查看可用类别、预填值、颜色对应与剩余缺项。sizeReview 提供双方尺码和原商品链接，submittedSizes 是拟提交尺码，supplementedSizes 是淘宝断码时采用的档口尺码。', {taskId,refresh:z.boolean().optional()}, true),
  buyer_prefill_mapping: tool('用 AI 预填互拓资料', '安排 AI 预填当前商品。等待 buyer_get_task 回到待处理，再读取实际预填及缺项，交给买手核对。', {
    taskId,revision,signature:revision,force:z.boolean().optional().describe('用户要求重试 AI 预填时设为 true')
  }, false),
  buyer_select_erp_category: tool('选择互拓商品类别', '使用 buyer_mapping_form 返回的类别名称或唯一编码。按商品资料选择，依据不足时请用户确认。保存后重新读取待补项以取得对应的类别属性。', {
    taskId, revision, categorySignature:revision, category:text(120).min(1)
  }, false),
  buyer_refresh_colors: tool('补读淘宝色图或重新匹配', '可从同一淘宝原商品链接补读颜色SKU图片、补读互拓原采集记录，或对已有色图重做匹配。原淘宝颜色回补返回 waiting 后，稍后以 browser_check 读取结果。', {
    taskId, revision, mode: z.enum(['refresh', 'match', 'browser', 'browser_check'])
  }, false),
  buyer_save_mapping: tool('保存互拓待补资料', '可分批保存有依据的字段，查看结果中的 missing。改颜色时先展示双方色图并请用户确认，省略 colorPairs 会保留原确认结果。资料齐全默认继续当前商品。', {
    taskId, revision, confirmed:confirmed.optional().describe('调整颜色配对时，用户已看图确认'), signature: revision, categoryName:text(120).optional(),
    fields: z.record(text(100).min(1), fieldValue).optional(),
    attributes: z.record(text(100).min(1), fieldValue).optional(),
    colorPairs: z.array(colorPair).max(80).optional(),
    verifiedMarketplaceSizes: z.array(text(100).min(1)).max(60).optional().describe('从当前原淘宝或天猫商品下单区核对已配对颜色共同可选的尺码。空数组清除本次核对，省略沿用已保存值'),
    continueWhenReady:z.boolean().optional().describe('为 false 时仅保存')
  }, false),
  buyer_erp_suppliers: tool('查看互拓供应商档案', '按名称查询当前商品可选的真实供应商档案。', {
    taskId, query:text(200).optional(), offset:z.number().int().min(0).max(50000).optional()
  }, true),
  buyer_select_erp_supplier: tool('确认互拓供应商档案', '将用户选定的已审核启用档案关联到当前商品，并继续资料整理。', {
    taskId, revision, confirmed, candidateId:z.string().regex(/^s[a-f0-9]{12}$/),
    sourceSignature: revision, query:text(200).optional()
  }, false),
  buyer_open_taobao_verification: tool('打开淘宝验证页', '在配对浏览器打开原淘宝验证入口，用户完成验证后再继续同一个任务。', {taskId, revision}, false)
});
