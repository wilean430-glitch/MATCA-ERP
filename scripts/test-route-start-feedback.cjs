const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const source = fs.readFileSync('src/pages/RouteExecutionPage.tsx', 'utf8');
const ast = ts.createSourceFile('RouteExecutionPage.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const nodes = new Map(); let reset;
function walk(node) {
  if (ts.isFunctionDeclaration(node) && node.name) nodes.set(node.name.text, node);
  if (ts.isCallExpression(node) && node.expression.getText(ast) === 'useEffect' && node.arguments[0]?.getText(ast).includes('routeStartCommand.current = null')) reset = node.arguments[0];
  ts.forEachChild(node, walk);
}
walk(ast);
function load(name, context) {
  const out = { exports: {} };
  const code = ts.transpileModule('export ' + nodes.get(name).getText(ast), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  vm.runInNewContext(code, { exports: out.exports, require, Error, ...context });
  return out.exports[name];
}
function deferred() { let resolve, reject; const promise = new Promise((a,b) => { resolve=a;reject=b; }); return { promise, resolve, reject }; }
function fixture(options = {}) {
  const state = { busy:false,error:'',slow:false }, timers = new Map(), calls = [];
  const context = { user:{id:'test-seller'}, assignment:{id:'test-assignment',route_id:'test-route'}, execution:null,
    progress:{nextStop:{store_id:'test-store'}}, routeStartCommand:{current:null},
    setStartingRoute:v=>{state.busy=v;}, setStartRouteError:v=>{state.error=v;}, setStartRouteSlow:v=>{state.slow=v;},
    setExecution:v=>{state.execution=v;}, setGpsEnabled:v=>{state.gps=v;}, setRouteState:v=>{state.route=v;},
    setTimeout:(fn,ms)=>{assert.equal(ms,12000);const id={};timers.set(id,fn);return id;},clearTimeout:id=>timers.delete(id),
    startRouteExecution:async(...args)=>{calls.push(args);return options.run ? options.run(...args) : {id:'execution',status:'active'};}, ...options.context };
  return {context,state,timers,calls,start:load('startRoute',context),slow(){for(const fn of timers.values())fn();},reset(){assert(reset);return vm.runInNewContext(ts.transpileModule('('+reset.getText(ast)+')',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,context)();}};
}
const Feedback = load('RouteStartFeedback',{panelStyle:{}});
const render = state => renderToStaticMarkup(React.createElement(Feedback,{error:state.error||'',busy:state.busy||false,slow:state.slow||false}));
(async()=>{
  let cases=0;
  for (const assignment of [{id:'normal',route_id:'normal-route'},{id:'combined',route_id:'combined-route',combination_id:'combination'}]) {
    const d=deferred(); const f=fixture({run:()=>d.promise,context:{assignment}});
    const pending=f.start(); assert(f.state.busy);assert.match(render(f.state),/role="status"/);assert.match(render(f.state),/Iniciando/);
    await f.start();assert.equal(f.calls.length,1,'Double click must not issue a second command');
    assert.equal(f.calls[0][0],assignment);assert.equal(f.calls[0][1],'test-seller');assert.equal(f.calls[0][2],'test-store');
    f.slow();assert(f.state.slow);assert.match(render(f.state),/Seguimos esperando/);assert(f.state.busy);
    await f.start();assert.equal(f.calls.length,1,'Slow notice is not a cancellation or retry');
    d.resolve({id:'started',status:'active'});await pending;
    assert.equal(f.state.route,'ROUTE_ACTIVE');assert.equal(f.state.execution.id,'started');assert(f.state.gps);assert(!f.state.busy);assert(!f.state.slow);assert.equal(f.timers.size,0);assert.equal(render(f.state),'');cases+=4;
  }
  for(const error of [new Error('Hay una jornada anterior abierta. Revisa sus visitas.'),{code:'42501',message:'No tienes permiso para iniciar esta ruta.'},{message:''},null]) {
    const f=fixture({run:()=>Promise.reject(error)});await f.start();
    assert(!f.state.busy);assert.equal(f.context.routeStartCommand.current,null);assert.equal(f.timers.size,0);assert.equal(f.state.execution,undefined);
    assert.match(render(f.state),/role="alert"/);assert.match(render(f.state),/No se pudo comenzar/);
    if(error?.message)assert(render(f.state).includes(error.message));else assert.match(f.state.error,/No fue posible/);
    await f.start();assert.equal(f.calls.length,2,'An explicit retry is available after a settled rejection');cases++;
  }
  for(const context of [{user:null},{assignment:null}]) {const f=fixture({context});await f.start();assert.equal(f.calls.length,0);assert.match(f.state.error,/sesión o la ruta/);assert.match(render(f.state),/role="alert"/);cases++;}
  const active=fixture({context:{execution:{id:'existing',status:'active'}}});await active.start();assert.equal(active.calls.length,0);assert.equal(active.state.route,'ROUTE_ACTIVE');cases++;
  for(const reject of [false,true]) {
    const d=deferred(),f=fixture({run:()=>d.promise});const pending=f.start();f.slow();
    const cleanup=f.reset();cleanup();f.slow();
    const before=JSON.stringify(f.state);if(reject)d.reject(new Error('old session'));else d.resolve({id:'old-session-result'});await pending;
    assert.equal(JSON.stringify(f.state),before,'A result after unmount/session/route change must not update the screen');assert.equal(f.timers.size,0);cases++;
  }
  // Verify actual JSX wiring, not just the handler: feedback is a direct child,
  // outside the NO_ROUTE branch that previously hid failures.
  const page=nodes.get('RouteExecutionPage');const finalReturn=page.body.statements.filter(ts.isReturnStatement).at(-1);
  const root=finalReturn.expression.expression;
  assert(ts.isJsxElement(root));assert(root.children.some(n=>ts.isJsxSelfClosingElement(n)&&n.tagName.getText(ast)==='RouteStartFeedback'));
  let buttons=0;
  function check(n){if(ts.isJsxElement(n)&&n.openingElement.tagName.getText(ast)==='button'&&n.openingElement.attributes.getText(ast).includes('startRoute()')){buttons++;const attrs=n.openingElement.attributes.getText(ast);assert(attrs.includes('disabled={startingRoute}'));assert(attrs.includes('aria-busy={startingRoute}'));assert(n.getText(ast).includes('Iniciando'));}ts.forEachChild(n,check);}check(page);assert.equal(buttons,2);cases++;
  assert(reset.parent.arguments[1].getText(ast).includes('user?.id'));assert(reset.parent.arguments[1].getText(ast).includes('operationOperatorId'));assert(reset.parent.arguments[1].getText(ast).includes('assignment?.route_id'));cases++;
  assert.equal(render({error:'<script>bad</script>'}).includes('<script>'),false,'Errors must be escaped as text');cases++;
  assert(!nodes.get('startRoute').getText(ast).includes('setRouteLoadMessage'),'Background route refresh must not erase action feedback');
  assert.equal(JSON.parse(fs.readFileSync('vercel.json')).git.deploymentEnabled['fix/route-start-feedback-20261214'],false);cases++;
  console.log(cases+' route start feedback scenarios passed (normal/combined, concurrency, errors, slow response, lifecycle and rendered feedback).');
})().catch(error=>{console.error(error);process.exitCode=1;});
