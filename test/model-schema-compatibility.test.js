const test=require('node:test'),assert=require('node:assert/strict');
const {compatibleOutputSchema,invokeJson}=require('../desktop/models');

test('真实ERP品牌选项含换行时保留原始值，GPT严格Schema去掉不支持的枚举约束',()=>{
  const schema={type:'object',properties:{品牌:{type:'array',items:{type:'string',enum:['','真实品牌','历史品牌\n旧名称']}},领型:{type:'string',enum:['','翻领']}},required:['品牌','领型'],additionalProperties:false};
  const original=structuredClone(schema),safe=compatibleOutputSchema(schema);
  assert.deepEqual(schema,original);assert.equal(safe.properties.品牌.items.type,'string');assert.equal(Object.hasOwn(safe.properties.品牌.items,'enum'),false);
  assert.deepEqual(safe.properties.领型.enum,['','翻领']);assert.deepEqual(safe.required,['品牌','领型']);assert.equal(safe.additionalProperties,false);
});

test('实际发出的GPT填表请求过滤Schema控制字符，但原始ERP选项仍在商品资料中供本机校验',async()=>{
  const controls={品牌:{option:['品牌A','品牌B\r\n历史名']}},jsonSchema={type:'object',properties:{brand:{type:'string',enum:controls.品牌.option}},required:['brand'],additionalProperties:false};
  let sent;
  await invokeJson({model:'gpt-6.1-sol',managed:true,endpoint:'https://model.fixture/v1/chat/completions',authToken:'fixture',jsonMode:true},{instruction:'返回JSON对象 {"brand":""}',data:{controls},jsonSchema},{transport:async(_url,options)=>{sent=JSON.parse(options.body);return Response.json({choices:[{finish_reason:'stop',message:{content:'{"brand":"品牌A"}'}}]});}});
  assert.equal(sent.response_format.type,'json_schema');assert.equal(sent.response_format.json_schema.strict,true);
  assert.equal(Object.hasOwn(sent.response_format.json_schema.schema.properties.brand,'enum'),false);
  assert.deepEqual(JSON.parse(sent.messages[1].content[0].text).controls,controls);
});
