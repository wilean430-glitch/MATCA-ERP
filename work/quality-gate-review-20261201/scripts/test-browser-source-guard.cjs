// Reuse the source-copy boundary, allow only loopback fixture traffic in Node,
// and block external URLs in every browser context opened by these tests.
const http=require('node:http'),https=require('node:https');
const original={httpRequest:http.request,httpGet:http.get,httpsRequest:https.request,httpsGet:https.get};
require('./test-source-guard.cjs');
const local=value=>['127.0.0.1','localhost','[::1]','::1'].includes(value);
const host=value=>typeof value==='string'||value instanceof URL?new URL(value).hostname:(value.hostname??value.host??'localhost').split(':')[0];
for(const [module,prefix]of[[http,'http'],[https,'https']])for(const[name,suffix]of[['request','Request'],['get','Get']]){
 module[name]=function(...args){if(!local(host(args[0])))throw Error('External network forbidden in browser fixture');return original[prefix+suffix].apply(this,args);};
}
const {chromium}=require('C:/Users/Leonardo/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const launch=chromium.launch.bind(chromium);
chromium.launch=async(...args)=>{const browser=await launch(...args);
 const guard=route=>local(new URL(route.request().url()).hostname)?route.continue():route.abort();
 const newContext=browser.newContext.bind(browser);browser.newContext=async(...options)=>{const context=await newContext(...options);await context.route('**/*',guard);return context;};
 const newPage=browser.newPage.bind(browser);browser.newPage=async(...options)=>{const page=await newPage(...options);await page.route('**/*',guard);return page;};return browser;
};
