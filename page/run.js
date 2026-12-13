const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch();
for(const w of [1100,400]){const p=await b.newPage({viewport:{width:w,height:900}});const errs=[];p.on('pageerror',e=>errs.push(e.message));p.on('console',m=>{if(m.type()==='error')errs.push(m.text())});
await p.goto('file://'+__dirname+'/preview.html');await p.waitForTimeout(500);
await p.mouse.move(w/2, 0);
await p.screenshot({path:__dirname+`/shot${w}.png`,fullPage:true});
console.log(w,'scrollWidth',await p.evaluate(()=>document.documentElement.scrollWidth),'errors',errs);}
await b.close();})();
