# 找商品工具接入 AI Loop 交接清单

盘点与实测日期为 2026 年 11 月 28 日。交接范围是当前工作区的找商品桌面程序、买手 MCP、配对浏览器扩展和相关在线服务。

## 验收摘要

| 项目 | 结果 |
| --- | --- |
| MCP 名称及传输 | `find-product`，本机 stdio |
| 工具发现 | 真实连接中台式 MCP 客户端执行 `tools/list`，返回 27 项工具，其中 10 项只读、17 项可改变任务或数据状态 |
| 样例调用 | 真实连接执行 `buyer_status({})`，耗时约 252 毫秒，返回当前 TDL 登录、浏览器插件、视觉模型、互拓连接及队列状态 |
| 代码级回归 | 买手 MCP 和在线选品表客户端定向测试 9 项全部通过 |
| 生产业务写入 | 未执行。当前没有经批准的测试商品和测试环境，互拓提交会产生正式待审核商品 |
| AI Loop 登记和钉钉回传 | 待中台负责人配置。当前没有收到 AI Loop 接入地址、账号或本地任务代理的登记入口 |

当前桌面会话真实返回如下。

```json
{
  "signedIn": true,
  "browser": {
    "state": "update_required",
    "message": "浏览器运行的插件为 26.11.25.5，客户端配套版本为 26.11.28-v3。请在使用说明中更新插件文件，再到浏览器扩展管理页对找商品点击重新加载，重新打开插件工作台连接桌面端。"
  },
  "modelReady": true,
  "erpReady": true,
  "target": "pending_approval",
  "queue": {
    "paused": true,
    "running": 0,
    "queued": 0,
    "attention": 3,
    "completed": 2
  },
  "memoryEnabled": true
}
```

浏览器插件需要更新并重新加载，当前队列有 3 项待处理且处于暂停状态。完成插件更新、重连及必要的用户确认后才能恢复平台采集。不能将这次状态探测当作商品任务或互拓写入验收。

## 工具基本信息

| 字段 | 当前证据 |
| --- | --- |
| 工具名称 | 找商品工作台及买手 MCP，发布版本 `26.11.28-v3` |
| 用途 | 从商品链接检查供应平台状态、搜集候选与图片、辅助核对供货资料，并可经用户确认提交互拓待审核 |
| 代码位置 | `D:\A_Electron\ProductComparison` |
| 当前安装实例 | Windows 安装程序 `E:\测试\shangpin\ProductComparison\ProductComparison.exe`，文件版本 `26.11.28.3` |
| 负责人 | 源码和安装程序未包含岗位责任人姓名，需由项目维护人和部门负责人补充 |
| 使用人员 | 有效 TDL 账号；每位操作人员在自己的 Windows 登录会话和 TDL 档案下连接 |
| MCP 权限 | 当前连接档案为「可查看并推进到互拓待审核」；找商品设置支持只读和可操作两档 |
| 运行依赖 | Windows 桌面端、随应用提供的 Electron/Node 运行时、配对的 Chrome 或 Edge 扩展、网络、TDL 登录、视觉模型服务；互拓步骤还需已配置的正式互拓权限 |
| 数据影响 | 只读工具查询登录状态、任务和图片。可操作工具可能改变任务及共享表状态，资料齐全后可创建正式互拓待审核商品 |

### 调用入口

AI Loop 工作端须在这台 Windows 电脑或能启动此桌面用户会话的本地任务代理中，以 stdio 启动 MCP。MCP 不是可从云端直接连接的公网 HTTP 服务，应用内部的 HTTP 接口仅监听本机回环地址。

在找商品中进入「设置 → 买手 MCP」，选择所需权限并复制 WorkBuddy 或 Codex 配置。配置会根据已安装版本和 TDL 用户档案生成可用路径。其结构如下，路径由应用自动提供。

```json
{
  "mcpServers": {
    "find_product": {
      "type": "stdio",
      "command": "<已安装的 ProductComparison.exe>",
      "args": [
        "<安装目录>\\resources\\app.asar\\desktop\\buyer-mcp.cjs",
        "<找商品用户数据目录>\\profiles\\<TDL档案标识>\\buyer-agent-connection.json"
      ],
      "env": {
        "ELECTRON_RUN_AS_NODE": "1"
      }
    }
  }
}
```

Codex 的 MCP 配置同样由界面生成，连接名为 `find_product`，启动超时 20 秒，工具调用超时 90 秒。只有在找商品已登录、买手 MCP 已启用、配对浏览器保持运行且描述文件有效时，stdio 子进程才能访问本机工具。描述文件中的会话令牌按连接轮换，不能传给 AI Loop 服务端、写入共享配置或交接文档。

MCP 子进程与桌面端之间的内部调用使用 `POST http://127.0.0.1:<随机端口>/buyer-tools`，通过当前档案的临时 Bearer 令牌校验。本机路由不提供远程调用能力。不要把该路由当成公网 API 登记。

## 独立业务动作

完整参数类型、枚举、字段约束和注释由 MCP `tools/list` 的 JSON Schema 提供。下表按实际工具注册表列出 27 个动作。只读和状态变更标记来自 MCP 工具声明，状态变更不代表每次调用都会写入 ERP。

| MCP 工具 | 权限标记 | 必填输入 | 可选输入 | 业务动作 |
| --- | --- | --- | --- | --- |
| `buyer_status` | 只读 | 无 | 无 | 查看当前买手、浏览器插件、模型和互拓连接是否就绪。 |
| `buyer_list_memory` | 只读 | 无 | `query`, `offset`, `limit` | 查询当前买手已记住的款型、风格和推荐年龄。收到任务时可按款型关键词查看。关闭时继续当前任务。 |
| `buyer_save_memory` | 有状态变化 | `confirmed` | `id`, `revision`, `productType`, `categoryName`, `style`, `ageState` | 仅在用户明确要求以后复用某条规则时保存。在任务完成时复述适用款型和填写值，确认后填写 confirmed。修改已有规则须带列表中的 id 和 revision。 |
| `buyer_check_platforms` | 只读 | 无 | `platforms` | 只查看配对浏览器里已打开的站点。提交新商品或补搜前先调用，向用户展示各平台结果与官网链接，等用户确认搜索范围。用户处理完登录或验证后再次检查。 |
| `buyer_inspect_link` | 只读 | `link` | `group`, `offset` | 只读查看一条商品链接的标题、商家、货号、价格和真实图片。可以查看低分候选的链接，也可以在建任务前调用。结果中的图片可直接展示给用户。 |
| `buyer_list_tasks` | 只读 | 无 | `offset`, `limit`, `state`, `query` | 按最新进度查看当前账号的商品任务。 |
| `buyer_get_task` | 只读 | `taskId` | `afterRevision`, `waitSeconds` | 返回当前步骤、待处理原因、可用操作及互拓回执。可以等待状态变化，适合处理可能持续数分钟的任务。 |
| `buyer_submit_link` | 有状态变化 | `link` | `preflightId`, `confirmed`, `searchMode`, `platforms` | 先用 buyer_check_platforms 检查，向用户展示结果并让其确认范围。收到确认后带检查编号启动任务。同一来源复用旧任务。 |
| `buyer_continue_task` | 有状态变化 | `taskId`, `revision` | `preflightId`, `confirmed` | 从原检查点继续。即将重新搜索供应商或重试登录受阻的平台时，先检查平台并请用户确认。已有互拓提交记录时沿用原回执查询。 |
| `buyer_query_collection` | 有状态变化 | `taskId`, `revision` | 无 | 立即查询这个商品已提交的原采集记录。查询成功后按原流程继续。 |
| `buyer_retry_platforms` | 有状态变化 | `taskId`, `revision`, `platforms` | `preflightId`, `confirmed` | 先检查登录并让用户确认，只补搜已确认的未完成供应平台，保留已取得的候选。 |
| `buyer_candidates` | 只读 | `taskId`, `kind` | `offset`, `limit` | 查看当前候选、价格、发货地、模型依据和候选标识。杭州选择和同款选择都使用这里返回的标识。 |
| `buyer_images` | 只读 | `taskId`, `kind` | `candidateRef`, `offset` | 在对话中展示返回的原图、候选主图、已取得的详情图或色图。按图片编号核对。想看候选商品页上的其他图片时，使用 buyer_inspect_link 查看其链接。 |
| `buyer_read_candidate_details` | 有状态变化 | `taskId`, `revision`, `candidateRef` | `retry` | 为已达到现有采集条件的候选读取详情图。返回排队状态，随后可以查看图片。 |
| `buyer_decide_hangzhou` | 有状态变化 | `taskId`, `revision`, `choice`, `confirmed` | `candidateRef` | 记录用户对当前供应商或某个杭州候选的决定，沿用买手原流程。 |
| `buyer_confirm_candidate` | 有状态变化 | `taskId`, `revision`, `kind`, `candidateRef`, `confirmed` | `constructionChecked` | 把用户看图确认的供应商或淘宝候选接回流程。存在工艺差异时，须由用户明确确认已核对该差异。 |
| `buyer_confirm_supplier_details` | 有状态变化 | `taskId`, `revision`, `confirmed` | `constructionChecked` | 先用 buyer_images 展示原图和已采集的供货商详情图。用户明确确认同款后继续原任务，有商品差异时还须确认已核实差异。 |
| `buyer_change_supplier` | 有状态变化 | `taskId`, `revision`, `confirmed` | 无 | 按用户决定返回原候选，归档旧供应商资料。 |
| `buyer_save_supply` | 有状态变化 | `taskId`, `revision`, `confirmed` | `articleNo`, `supplierName`, `cost`, `warehouse`, `colors`, `sizes`, `materials`, `fork`, `sizeImageIndex` | 按用户和商品页面核实的供货信息补齐缺项。先查看详情图片并选择尺码表编号。 |
| `buyer_mapping_form` | 只读 | `taskId` | `refresh` | 查看可用类别、预填值、颜色对应与剩余缺项。sizeReview 提供双方尺码和原商品链接，submittedSizes 是拟提交尺码，supplementedSizes 是淘宝断码时采用的档口尺码。 |
| `buyer_prefill_mapping` | 有状态变化 | `taskId`, `revision`, `signature` | `force` | 安排 AI 预填当前商品。等待 buyer_get_task 回到待处理，再读取实际预填及缺项，交给买手核对。 |
| `buyer_select_erp_category` | 有状态变化 | `taskId`, `revision`, `categorySignature`, `category` | 无 | 使用 buyer_mapping_form 返回的类别名称或唯一编码。按商品资料选择，依据不足时请用户确认。保存后重新读取待补项以取得对应的类别属性。 |
| `buyer_refresh_colors` | 有状态变化 | `taskId`, `revision`, `mode` | 无 | 补读原淘宝采集记录并对比色图，或只对已有色图重做匹配。 |
| `buyer_save_mapping` | 有状态变化 | `taskId`, `revision`, `signature` | `confirmed`, `categoryName`, `fields`, `attributes`, `colorPairs`, `verifiedMarketplaceSizes`, `continueWhenReady` | 可分批保存有依据的字段，查看结果中的 missing。改颜色时先展示双方色图并请用户确认，省略 colorPairs 会保留原确认结果。资料齐全默认继续当前商品。 |
| `buyer_erp_suppliers` | 只读 | `taskId` | `query`, `offset` | 按名称查询当前商品可选的真实供应商档案。 |
| `buyer_select_erp_supplier` | 有状态变化 | `taskId`, `revision`, `confirmed`, `candidateId`, `sourceSignature` | `query` | 将用户选定的已审核启用档案关联到当前商品，并继续资料整理。 |
| `buyer_open_taobao_verification` | 有状态变化 | `taskId`, `revision` | 无 | 在配对浏览器打开原淘宝验证入口，用户完成验证后再继续同一个任务。 |

## 典型调用与返回

只读连接检查不需要商品样例，也不会启动采集或改业务数据。

```json
{
  "name": "buyer_status",
  "arguments": {}
}
```

本次真实调用返回 `signedIn=true`、`modelReady=true`、`erpReady=true`，同时发现浏览器扩展需升级，队列暂停且有 3 项待处理。验收 MCP 连通以工具返回结构及进程正常退出为准。正式任务完成以 `buyer_get_task` 返回最新商品步骤和完整的 `receipt.state=pending_approval`、`productNo` 为准；仅出现排队、草稿或未确认回执都不代表提交完成。

一个需要人工确认的新买手链接任务按以下顺序调用。

1. 用 `buyer_check_platforms` 检查配对浏览器已打开页面，向用户展示登录和验证状态。
2. 用户明确确认平台范围后，调用 `buyer_submit_link`，提交单个 HTTPS 商品链接和该次检查返回的 `preflightId`，并将 `confirmed` 设为 `true`。
3. 保存返回的 `taskId` 与 `revision`，用 `buyer_get_task` 检查当前步骤、状态、缺项、最近更新时间和回执。
4. 遇到登录验证、档口选择、颜色或资料差异时，展示链接和图片并等待用户决定。仅在当前商品 revision 匹配且用户明确确认时继续。

`buyer_submit_link` 只接受一条淘宝、抖音或支持平台链接。平台预检有效期五分钟。若重复链接已有共享选品表任务，工具会返回原任务或共享行，Agent 应复用该任务。

## 进度、超时与人工依赖

| 项目 | 行为 |
| --- | --- |
| 买手任务号 | `taskId` 为 UUID；继续修改使用任务返回的最新 `revision` |
| 状态轮询 | `buyer_get_task` 支持 `afterRevision` 与 `waitSeconds`，最长等待 20 秒；返回当前步骤、队列状态、等待或失败原因、更新时间、可执行操作和原互拓采集回执 |
| 长调用等待 | MCP 桌面请求边界为 70 秒，Codex 客户端配置的工具超时为 90 秒。调用超时先用原 `taskId` 查询，不能再建重复任务或重发未知的 ERP 保存请求 |
| 视觉图片比对 API | 桌面本机桥接 API 的 `POST /v1/jobs` 接收原图 `query`、1 至 500 个候选 `items` 和选项，返回 `202`、`id`、`status=queued`。用 `GET /v1/jobs/{id}` 查看状态、完成比例、候选结论和失败原因，用 `GET /v1/jobs` 列出任务 |
| 本机 API 认证 | `Authorization: Bearer <当前桌面配对令牌>`，并限制在本机随机端口。可用 `GET /v1/candidate-policy` 读取过滤规则；`POST /v1/pair` 验证配对并返回视觉模型状态 |
| 浏览器搜图任务 | `POST /v1/taobao-image-search` 等本机入口返回 `202` 和浏览器命令。用户电脑需在线，配对扩展需连接且版本一致，之后由插件领取命令并回传结果 |
| 手动介入 | 平台未登录、验证码或安全校验、未打开对应站点、未确认同款/颜色/工艺差异时，由用户在配对浏览器处理或在 Agent 对话中明确选择 |
| 当前验收阻塞 | 现场插件 `26.11.25.5` 低于桌面 `26.11.28-v3`，应更新内置插件并在浏览器管理页重新加载后再重测平台调用 |

视觉比对调用会使用视觉模型，并可能产生服务用量。当前只验证了任务 API 参数和现有代码路径，没有用真实商品图片启动推理或消耗模型额度。

## 相关服务 API 与权限

下列 API 是买手 MCP 的现有服务依赖，适合本地故障排查。AI Loop 商品操作优先调用买手 MCP，避免绕开登录预检、用户确认、任务幂等、共享表回写和 ERP 回执核验。

| 服务 | 已验证入口 | 权限与结果 |
| --- | --- | --- |
| 买手任务网关健康检查 | `GET https://wsfile.cn/maishou/api/healthz` | 真实匿名请求 HTTP 200，响应为 `{"status":"ok"}`；不代表账号或 ERP 写权限可用 |
| 在线选品表健康检查 | `GET https://wsfile.cn/maishou/api/online-table/health` | 真实请求 HTTP 200；响应包括服务名和时间 |
| 在线选品表查询 | `GET https://wsfile.cn/maishou/api/online-table/api/tables` | 真实匿名请求 HTTP 401，需当前用户 TDL Bearer；表格增改、搜索、历史记录和回档 API 均限制在已登录账号与允许的表格范围内。写表使用行版本或表版本冲突保护 |
| 互拓账号配置 | `GET/PUT/DELETE https://wsfile.cn/maishou/api/erp-config/me` | 真实匿名 GET 返回 HTTP 401。GET 查询本账号配置，PUT/DELETE 会修改本账号配置。浏览器账号密码仅向用户设置接口提交，不能由 AI Loop 配置为共享服务端密钥 |
| 互拓供应商档案 | `GET /erp/supplier-infos/getSupplier`、`GET /erp/supplier-infos/sample-list?name=...` | 经 TDL 登录后走正式 ERP 代理只读查询 |
| 正式互拓商品提交 | `POST /erp/product-addition/add` | 正式业务写入。须符合服务端启用的待审核保存能力，MCP 工作流会核实原任务、避免重复提交并轮询原回执；本次未提交商品 |
| 视觉模型服务 | `POST https://wsfile.cn/maishou/api/v1/chat/completions`、`GET https://wsfile.cn/maishou/api/usage` | 需有效 TDL Bearer；模型服务在后端配置上游凭据，按用户统计用量。本次未发起推理 |

独立在线选品表服务源码位于 `table-server/server.mjs`，本地预览默认监听 `127.0.0.1:43900`，Node.js 需为 22 或更新版本。线上由找商品自有 HTTPS 服务提供。互拓和视觉模型代理源码位于 `maishou-service/server.js`，默认本地监听 `127.0.0.1:4600`，运行环境需提供 Node.js SQLite。

## 配置与凭据

- 找商品 TDL 会话由桌面端按当前 Windows 用户保护。AI Loop 只用用户在桌面设置中复制出的 stdio 配置，不保存 TDL 令牌或 MCP 本机令牌。
- 互拓账号、OAuth 配置和模型服务凭据由现有后台或服务器管理员维护。项目定义的服务器环境变量包含 `ERP_MAPPING_KEY`、`ERP_MAPPING_FILE`、`ERP_TENANT_ID`、`ERP_CLIENT_ID`、`ERP_CLIENT_SECRET`、`ERP_DIRECT_SAVE_CONFIRMED`、`ERP_DRAFT_API_CONFIRMED`、`ERP_DRAFT_CONVERT_CONFIRMED`、`VIAAPI_API_KEY` 和可选的 `AGENT_MEMORY_KEY`。
- 变量名及配置位置可交给中台登记，密钥和值应由系统所有者通过公司安全渠道配置。凭据未写入本清单。
- API 自动化如需调用浏览器搜图，须与原桌面进程共享同一 Windows 登录会话、已配对的浏览器和本机动态配对令牌，不适合在公有云主机直连 `127.0.0.1`。

## 暂缺条件与交接动作

| 待办 | 责任方 | 完成条件 |
| --- | --- | --- |
| 更新并重新加载浏览器扩展 | 找商品操作人员 | 桌面「使用说明」更新插件文件，在 Chrome/Edge 扩展页点击重新加载，重新打开插件工作台后运行 `buyer_status` 确认为插件版本一致 |
| 清理或继续 3 项待处理任务 | 找商品任务负责人 | 检查现场任务原因及待办，再由业务负责人决定逐项继续；本次没有替其继续或修改任务 |
| 登记 AI Loop worker | AI Loop 中台负责人 | 提供受支持的本地 stdio worker 注册方式、任务回调契约和测试租户；以生成的 WorkBuddy/Codex 配置启动 `find_product` 并将 MCP `taskId` 映射至 AI Loop 任务 ID |
| 完成中台任务闭环验收 | AI Loop 中台负责人和找商品负责人 | 使用批准的 TDL 测试账号和测试商品，验证 `buyer_submit_link`、进度查询、必要的人工确认和最终待审核回执。未提供测试样例和环境时不对正式商品执行写入 |
| 确认交付负责人及消息去向 | 提需求的员工或中台负责人 | 补充中台负责人的姓名、钉钉 ID 或指定交接群。本次环境未连接企业通讯工具，因此此文档已准备好，尚未通过钉钉发送 |
| 独立图片搜款工具的 AI Loop 接口 | 中台负责人和找商品维护人 | 若要单独调用桌面版批量视觉比对，确认通过本机 API adapter 接入并提供批准的测试图片。现有 27 个买手 MCP 工具未将通用 `/v1/jobs` 视觉比对注册成单独 MCP 动作，本次不以图搜或付费模型调用冒充已验收 |

## 代码入口

- MCP 服务及 stdio 传输：`desktop/buyer-mcp.cjs`
- 27 项业务工具的 JSON Schema 与权限标记：`desktop/buyer-agent-tools.js`
- MCP 当前账号及本机 HTTP 会话：`desktop/buyer-agent-connection.js`
- 买手任务、候选、资料、回执工作流：`desktop/buyer-agent.js`
- 在线选品表 API 客户端：`desktop/online-table-client.js`
- 在线选品表服务：`table-server/server.mjs`
- 互拓与视觉模型网关：`maishou-service/server.js`
- MCP 使用手册：`docs/mcp/买手-MCP接入.md`
- 软件运行和环境说明：`maishou-service/README.md`
