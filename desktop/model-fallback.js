const {retryModelJson}=require('./model-retry');

const retryLimit=6;
const nextRetryCount=error=>Math.max(0,Number(error?.retryCount)||0);

async function runMappingModel({primary,fallback,previousRetries=0,run,onPrimaryRetry=async()=>{},onFallbackRetry=async()=>{},sleep,signal}){
  if(signal?.aborted)throw signal.reason||new Error('模型请求已停止');
  const used=Math.max(0,Math.min(retryLimit,Number(previousRetries)||0));
  if(!primary)throw new Error('互拓资料填写的 GPT 主模型尚未配置');
  if(used>=retryLimit){
    if(!fallback)throw new Error('GPT 互拓资料模型已重试6次。请先添加并选择 DeepSeek Flash 备用模型，再继续原任务。');
    return runFallback({fallback,run,onFallbackRetry,sleep,signal,primaryError:'GPT 主模型已重试6次仍失败'});
  }
  try{
    const value=await retryModelJson(()=>run(primary),{signal,autoRetries:Math.min(3,retryLimit-used),onRetry:async count=>onPrimaryRetry(used+count),...(sleep?{sleep}:{})});
    await onPrimaryRetry(0,{reset:true});
    return{value,provider:'primary',primaryRetries:used};
  }catch(error){
    if(signal?.aborted)throw error;
    // Count terminal failures once per user-initiated attempt so HTTP 400s can
    // reach the configured failover instead of looping forever at count zero.
    const retries=used+Math.max(nextRetryCount(error),1);
    await onPrimaryRetry(retries,{error:String(error.message||error).slice(0,360)});
    if(retries>=retryLimit&&fallback)return runFallback({fallback,run,onFallbackRetry,sleep,signal,primaryError:String(error.message||error).slice(0,360)});
    if(retries>=retryLimit&&!fallback)throw new Error(`GPT 互拓资料模型已重试6次仍失败：${String(error.message||error).slice(0,320)}；请添加 DeepSeek Flash 备用模型`);
    throw new Error(`GPT 互拓资料模型暂未成功（累计重试 ${retries}/6 次）：${String(error.message||error).slice(0,300)}；继续原任务后先重试 GPT，达到6次后自动切换 DeepSeek Flash`);
  }
}

async function runFallback({fallback,run,onFallbackRetry,sleep,signal,primaryError}){
  if(signal?.aborted)throw signal.reason||new Error('模型请求已停止');
  try{
    const value=await retryModelJson(()=>run(fallback),{signal,autoRetries:3,onRetry:onFallbackRetry,...(sleep?{sleep}:{})});
    return{value,provider:'fallback',primaryRetries:retryLimit};
  }catch(error){
    if(signal?.aborted)throw error;
    throw new Error(`GPT 主模型已重试6次，DeepSeek Flash 备用模型也未成功：${String(error.message||error).slice(0,320)}；GPT末次错误：${String(primaryError||'未返回结果').slice(0,160)}`);
  }
}

module.exports={retryLimit,runMappingModel};
