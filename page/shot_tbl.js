const {chromium}=require('playwright');(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:1100,height:900}});
await p.goto('file://'+__dirname+'/preview.html');await p.waitForTimeout(500);
console.log('rows',await p.$$eval('tr[data-key]',r=>r.length));
await p.evaluate(()=>{const t=document.querySelectorAll('tr[data-key]')[15];let s=t.parentElement;while(s&&s.scrollHeight<=s.clientHeight)s=s.parentElement;if(s)s.scrollTop=t.offsetTop-60});
const tbl=await p.$('tbody');const box=await tbl.evaluateHandle(e=>{let s=e;while(s&&s.scrollHeight<=s.clientHeight)s=s.parentElement;return s});await box.asElement().screenshot({path:__dirname+'/tbl.png'});await b.close()})();
