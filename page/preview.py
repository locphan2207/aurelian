"""Build page/preview.html: the dashboard page with out/*.json inlined and a stub of the dashboard runtime,
so it renders in a plain browser. Then `node page/run.js` screenshots it at 1100 and 400 px and lists JS errors."""
import json, os
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE)
D = {k: json.load(open(os.path.join(ROOT, 'out', f)))['rows'] for k, f in
     (('listings', 'listings.json'), ('sold_test', 'test.json'), ('methods', 'methods.json'))}
HEAD = ('<!doctype html><html><head><meta charset=utf-8><style>:root{--color-fg:#111;--color-fg-muted:#666;--color-panel:#fafafa;'
        '--color-border-line:#ddd;--color-ok:#1a7f37;--color-bad:#c62828;--font-anthropic-sans:Inter,sans-serif;--font-anthropic-serif:Georgia,serif;'
        '--cds-font-size-caption:12px;--cds-font-size-body:14px;--cds-font-size-heading:18px;--cds-font-size-title:30px;--cds-font-weight-medium:600;'
        '--cds-gap-xs:4px;--cds-gap-sm:8px;--cds-gap-md:12px;--cds-gap-lg:20px;--cds-gap-xl:32px;--cds-pad-sm:6px;--cds-pad-md:10px;--cds-pad-lg:18px;'
        '--cds-radius:8px;--cds-chart-grid:#eee;--cds-chart-axis:#bbb;--cds-chart-reference:#999;--cds-text-secondary:#666;--cds-surface-popover:#fff;'
        '--cds-border:#ddd;--cds-shadow-popover:0 2px 8px #0002}body{margin:24px}</style>'
        '<script src="node_modules/d3/dist/d3.min.js"></script></head><body><script>const draws={};const calcs={};')
STUB = (';window.dash={colors:["#2c6ee0"],data:n=>{if(DATA[n])return{status:"ok",data:DATA[n]};if(calcs[n]){const c=calcs[n];'
        'return{status:"ok",data:c.fn(...c.inputs.map(i=>DATA[i]))}}return{status:"missing",data:[]}},'
        'calc:(n,o)=>{calcs[n]=o},draw:(n,f)=>{draws[n]=f}};</script>')
TAIL = '<script>for(const [n,f] of Object.entries(draws))document.querySelectorAll(\'[data-draw="\'+n+\'"]\').forEach(el=>f(el));</script></body></html>'
open(os.path.join(HERE, 'preview.html'), 'w').write(HEAD + 'const DATA=' + json.dumps(D) + STUB + open(os.path.join(HERE, 'index.html')).read() + TAIL)
