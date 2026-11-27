const test=require('node:test');
const assert=require('node:assert/strict');
const {runMappingModel,retryLimit}=require('../desktop/model-fallback');
const {isDeepSeekFlash,invokeJson}=require('../desktop/models');
const {retryableModelError}=require('../desktop/model-retry');

const primary={model:'gpt-6.1-sol',endpoint:'https://wsfile.cn/maishou/api/v1/chat/completions',managed:true,authToken:'session'};
const fallback={model:'deepseek-flash',endpoint:'https://api.deepseek.com/chat/completions',apiKey:'sk-test-secret'};

test('互拓资料 GPT 累计失败6次后才切 DeepSeek；同款比较模型不由此流程切换',async()=>{
  let previousRetries=0,primaryCalls=0,fallbackCalls=0;const trace=[];
  const run=async config=>{if(config===primary){primaryCalls++;throw new Error('HTTP 502：模型网关连接上游失败');}fallbackCalls++;trace.push(['deepseek','called']);return{fields:{sizeType:'国际码'}};};
  const first=await runMappingModel({primary,fallback,previousRetries,run,onPrimaryRetry:async(count,info={})=>{previousRetries=info.reset?0:count;trace.push(['gpt',count]);},onFallbackRetry:async count=>trace.push(['deepseek',count]),sleep:async()=>{}}).catch(error=>error);
  assert.match(first.message,/累计重试 3\/6/);assert.equal(primaryCalls,4);assert.equal(fallbackCalls,0);
  const second=await runMappingModel({primary,fallback,previousRetries,run,onPrimaryRetry:async(count,info={})=>{previousRetries=info.reset?0:count;trace.push(['gpt',count]);},onFallbackRetry:async count=>trace.push(['deepseek',count]),sleep:async()=>{}});
  assert.equal(second.provider,'fallback');assert.deepEqual(second.value,{fields:{sizeType:'国际码'}});assert.equal(primaryCalls,8);assert.equal(fallbackCalls,1);assert.equal(retryLimit,6);assert.equal(previousRetries,6);assert.ok(trace.some(row=>row[0]==='deepseek'));
});

test('终态400不在同一次点击中重复发送，但跨人工重试累计到6次后切备用模型',async()=>{
  let previousRetries=0,primaryCalls=0,fallbackCalls=0;const run=async config=>{if(config===primary){primaryCalls++;throw new Error('HTTP 400：DeepSeek 不接受 json_schema');}fallbackCalls++;return{ok:true};};
  for(let attempt=1;attempt<=5;attempt++){
    const result=await runMappingModel({primary,fallback,previousRetries,run,onPrimaryRetry:async(count,info={})=>{previousRetries=info.reset?0:count;},sleep:async()=>{}}).catch(error=>error);
    assert.match(result.message,/累计重试/);assert.equal(previousRetries,attempt);assert.equal(fallbackCalls,0);
  }
  const result=await runMappingModel({primary,fallback,previousRetries,run,onPrimaryRetry:async(count,info={})=>{previousRetries=info.reset?0:count;},sleep:async()=>{}});
  assert.equal(result.provider,'fallback');assert.equal(primaryCalls,6);assert.equal(fallbackCalls,1);
});

test('DeepSeek 官方 Flash 请求使用图片输入和 JSON Object，不附带严格 JSON Schema',async()=>{
  assert.equal(isDeepSeekFlash(fallback),true);assert.equal(isDeepSeekFlash({...fallback,endpoint:'https://proxy.example/v1'}),false);
  const image='data:image/jpeg;base64,aGVsbG8=';let responseBody;
  const result=await invokeJson(fallback,{instruction:'请返回JSON对象 {"technology":""}',data:{title:'针织衫'},images:[image],jsonSchema:{type:'object',properties:{technology:{type:'string'}}}},{transport:async(url,options)=>{
    assert.equal(url,'https://api.deepseek.com/chat/completions');assert.equal(options.headers.Authorization,'Bearer sk-test-secret');responseBody=JSON.parse(options.body);
    return Response.json({choices:[{finish_reason:'stop',message:{content:'{"technology":""}'}}]});
  }});
  assert.deepEqual(result,{technology:''});assert.equal(responseBody.model,'deepseek-flash');assert.equal(responseBody.reasoning_effort,'none');assert.deepEqual(responseBody.response_format,{type:'json_object'});assert.ok(!JSON.stringify(responseBody).includes('json_schema'));assert.equal(responseBody.messages[1].content[1].type,'image_url');assert.equal(responseBody.messages[1].content[1].image_url.url,image);
});

test('HTTP400 显示脱敏后的 DeepSeek 拒绝原因且不再次自动发送',async()=>{
  let calls=0;const image='data:image/jpeg;base64,aGVsbG8=';
  await assert.rejects(()=>invokeJson(fallback,{instruction:'请返回JSON对象',data:{image},images:[image]},{transport:async()=>{calls++;return Response.json({error:{message:'unknown parameter response_format json_schema, key sk-test-secret data:image/jpeg;base64,aGVsbG8='}},{status:400});}}),error=>{
    assert.match(error.message,/HTTP 400/);assert.match(error.message,/unknown parameter response_format json_schema/);assert.match(error.message,/密钥已隐藏/);assert.doesNotMatch(error.message,/sk-test-secret|aGVsbG8/);assert.equal(retryableModelError(error),false);return true;
  });
  assert.equal(calls,1);
});

test('暂停或退出时不累计GPT失败次数，也不会启动DeepSeek备用调用',async()=>{
  const controller=new AbortController();let fallbackCalls=0,progressCalls=0;
  await assert.rejects(()=>runMappingModel({primary,fallback,previousRetries:5,signal:controller.signal,run:async model=>{if(model===fallback)fallbackCalls++;controller.abort(new Error('用户已暂停'));throw controller.signal.reason;},onPrimaryRetry:async()=>progressCalls++,sleep:async()=>{}}),/用户已暂停/);
  assert.equal(fallbackCalls,0);assert.equal(progressCalls,0);
  await assert.rejects(()=>runMappingModel({primary,fallback,previousRetries:6,signal:controller.signal,run:async()=>fallbackCalls++}),/用户已暂停/);
  assert.equal(fallbackCalls,0);
});
