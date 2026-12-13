# Backtest of the area score's price and rent parts on Orange County ZIPs, Zillow Research data.
import pandas as pd, numpy as np, json, datetime as dt
z=pd.read_csv('data/zhvi_sfr.csv',dtype={'RegionName':str})
z=z[(z.State=='CA')&(z.CountyName=='Orange County')].set_index('RegionName')
city=z['City']; Z=z[[c for c in z.columns if c[:2]=='20']]; Z.columns=pd.to_datetime(Z.columns)
r=pd.read_csv('data/zori.csv',dtype={'RegionName':str})
r=r[(r.State=='CA')&(r.CountyName=='Orange County')].set_index('RegionName')
R=r[[c for c in r.columns if c[:2]=='20']]; R.columns=pd.to_datetime(R.columns)
cols=list(Z.columns); rc=list(R.columns)
pct=lambda s: s.rank(pct=True)*100
def rho(a,b):
    m=a.notna()&b.notna(); return float(np.corrcoef(a[m].rank(),b[m].rank())[0,1])
def parts_at(i):
    t=cols[i]; p=Z[t]
    P={'mom1':pct(p/Z[cols[i-12]]-1),'mom3':pct(p/Z[cols[i-36]]-1),'value':pct(-np.log(p/p.median()))}
    if t in rc and rc.index(t)>=12:
        j=rc.index(t); P['yield']=pct(R[t]*12/p); P['rentg']=pct(R[t]/R[rc[j-12]]-1)
    return P
NAMES={'mom1':'1-year price trend','mom3':'3-year price trend','value':'Cheaper than the county','yield':'Rent yield (rent ÷ price)','rentg':'1-year rent growth'}
VERS={'Score as written':{'mom1':12.5,'mom3':12.5,'value':15,'yield':5,'rentg':5},
      '1-year trend + rent growth':{'mom1':60,'rentg':40},
      '1-year trend only':{'mom1':100}}
def era(y): return 'Bust 2005–11' if y<=2011 else ('Recovery 2012–19' if y<=2019 else 'Boom 2020–25')
def score(P,w):
    # weighted mean of the parts a ZIP has; a missing part's weight goes to the others (spec rule)
    a={k:v for k,v in w.items() if k in P}
    X=pd.DataFrame({k:P[k] for k in a}); W=X.notna()*pd.Series(a)
    return (X.fillna(0)*pd.Series(a)).sum(axis=1)/W.sum(axis=1).replace(0,np.nan)
recs=[]
for H in (12,24,36):
    for i,t in enumerate(cols):
        if t.month not in (1,7) or t.year<2005 or i+H>=len(cols): continue
        P=parts_at(i); fx=Z[cols[i+H]]/Z[t]-1; fx=fx-fx.median()
        S={**{NAMES[k]:v for k,v in P.items()},**{k:score(P,w) for k,w in VERS.items()}}
        for k,s in S.items():
            m=s.notna()&fx.notna(); q=pd.qcut(s[m].rank(method='first'),3,labels=False)
            recs.append(dict(H=H,start=t.strftime('%Y-%m'),era=era(t.year),item=k,kind='version' if k in VERS else 'part',
                             zips=int(m.sum()),rho=rho(s,fx),gap=100*float(fx[m][q==2].median()-fx[m][q==0].median())))
D=pd.DataFrame(recs)
code=open(__file__).read()
meta=lambda inp:[{"label":"gen.py","value":code,"type":"code","lang":"python"},{"label":"Input","value":inp}]
src='Zillow Research: ZHVI single-family homes, middle tier, smoothed, seasonally adjusted, by ZIP (monthly, 2000–Oct 2026); ZORI observed rent index by ZIP (2015–Oct 2026). Orange County ZIPs only.'
def clean(v): return None if isinstance(v,float) and np.isnan(v) else v
def save(name,rows):
    rows=[{k:clean(v) for k,v in r.items()} for r in rows]
    json.dump({"rows":rows,"meta":meta(src)},open('out/'+name,'w'),allow_nan=False)
# 1 summary by item, 24 months
g=D[D.H==24].groupby(['item','kind']).agg(dates=('rho','size'),rho=('rho','mean'),gap=('gap','mean'),beat=('gap',lambda x:float((x>0).mean()))).reset_index()
eras=D[D.H==24].pivot_table(index='item',columns='era',values='rho',observed=True)
rows=[]
for _,x in g.iterrows():
    e=eras.loc[x['item']]
    rows.append(dict(item=x['item'],kind=x['kind'],start_dates=int(x['dates']),rank_corr=round(x['rho'],3),top_minus_bottom_pts=round(x['gap'],2),share_top_won_pct=round(100*x['beat']),
        bust_2005_11=None if pd.isna(e.get('Bust 2005–11')) else round(e['Bust 2005–11'],3),
        recovery_2012_19=round(e['Recovery 2012–19'],3),boom_2020_25=round(e['Boom 2020–25'],3)))
save('summary24.json',rows)
# 2 versions by horizon
v=D[D.kind=='version'].groupby(['item','H']).agg(rho=('rho','mean'),gap=('gap','mean'),beat=('gap',lambda x:float((x>0).mean()))).reset_index()
save('versions.json',[dict(version=a.item,horizon_months=int(a.H),rank_corr=round(a.rho,3),top_minus_bottom_pts=round(a.gap,2),share_top_won_pct=round(100*a.beat)) for a in v.itertuples()])
# 3 timeline, 24 months
tl=D[(D.H==24)&(D.item.isin(['1-year price trend','Score as written']))].pivot_table(index='start',columns='item',values='gap')
save('timeline24.json',[dict(start=s,trend_1y=round(r['1-year price trend'],2),score_as_written=round(r['Score as written'],2)) for s,r in tl.iterrows()])
# 4 ZIPs now
i=len(cols)-1; P=parts_at(i); t=cols[i]
S1=score(P,VERS['Score as written']); S2=score(P,VERS['1-year trend + rent growth'])
zr=[]
for zc in Z.index:
    if pd.isna(Z[t][zc]): continue
    zr.append(dict(zip=zc,city=city[zc],home_value=int(round(Z[t][zc],-3)),growth_1y_pct=round(100*(Z[t][zc]/Z[cols[i-12]][zc]-1),1),
        growth_3y_pct=round(100*(Z[t][zc]/Z[cols[i-36]][zc]-1),1),
        rent_growth_1y_pct=None if pd.isna(P['rentg'].get(zc,np.nan)) else round(100*(R[t][zc]/R[rc[rc.index(t)-12]][zc]-1),1),
        score_as_written=None if pd.isna(S1.get(zc,np.nan)) else int(round(S1[zc])),score_proposed=None if pd.isna(S2.get(zc,np.nan)) else int(round(S2[zc]))))
zr.sort(key=lambda x:-(x['score_proposed'] if x['score_proposed'] is not None else -1))
save('zips_now.json',zr)
print(len(rows),len(v),len(tl),len(zr), t.date(), D[(D.H==24)&(D.item=='Score as written')].zips.sum())
print(pd.DataFrame(rows)[['item','rank_corr','top_minus_bottom_pts','share_top_won_pct','bust_2005_11','recovery_2012_19','boom_2020_25']])
