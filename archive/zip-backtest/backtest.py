import pandas as pd, numpy as np
z=pd.read_csv('data/zhvi_sfr.csv',dtype={'RegionName':str})
z=z[(z.State=='CA')&(z.CountyName=='Orange County')].set_index('RegionName')
city=z['City']; Z=z[[c for c in z.columns if c[:2]=='20']]; Z.columns=pd.to_datetime(Z.columns)
r=pd.read_csv('data/zori.csv',dtype={'RegionName':str})
r=r[(r.State=='CA')&(r.CountyName=='Orange County')].set_index('RegionName')
R=r[[c for c in r.columns if c[:2]=='20']]; R.columns=pd.to_datetime(R.columns)
cols=list(Z.columns)
def at(df,t,k=0):
    i=cols.index(t)+k if df is Z else list(df.columns).index(t)+k
    c=df.columns
    return df[c[i]] if 0<=i<len(c) else None
def pct(s): return s.rank(pct=True)*100
def spearman(a,b):
    m=a.notna()&b.notna(); return np.corrcoef(a[m].rank(),b[m].rank())[0,1]
H=24  # forward months
rows=[]
for t in cols:
    if t.month not in (1,7) or t.year<2005: continue
    i=cols.index(t)
    if i+H>=len(cols): break
    p=Z[t]; p12=Z[cols[i-12]]; p36=Z[cols[i-36]]; p60=Z[cols[i-60]] if i>=60 else None
    g12=p/p12-1; g36=p/p36-1
    fwd=Z[cols[i+H]]/p-1; fx=fwd-fwd.median()
    parts={}
    parts['mom1']=pct(g12); parts['mom3']=pct(g36)
    parts['momentum']=(parts['mom1']+parts['mom3'])/2
    parts['value']=pct(-np.log(p/p.median()))
    if p60 is not None: parts['rev5']=pct(-(p/p60-1))
    if t in R.columns and list(R.columns).index(t)>=12:
        rc=list(R.columns); j=rc.index(t)
        yld=R[t]*12/p; rg=R[t]/R[rc[j-12]]-1
        parts['yield']=pct(yld); parts['rentg']=pct(rg); parts['rental']=(parts['yield']+parts['rentg'])/2
    w={'momentum':25,'value':15,'rental':10}
    avail={k:v for k,v in w.items() if k in parts}
    S=sum(parts[k]*v for k,v in avail.items())/sum(avail.values())
    parts['SCORE']=S
    for k,s in parts.items():
        m=s.notna()&fx.notna()
        q=pd.qcut(s[m],5,labels=False,duplicates='drop')
        spread=fx[m][q==4].mean()-fx[m][q==0].mean()
        rows.append(dict(t=t,part=k,n=int(m.sum()),rho=spearman(s,fx),spread=spread))
D=pd.DataFrame(rows)
D['era']=pd.cut(D.t.dt.year,[2004,2011,2019,2030],labels=['2005-11 bust','2012-19 recovery','2020-24 boom'])
print("dates:",D.t.nunique()," zip-periods (SCORE):",D[D.part=='SCORE'].n.sum())
g=D.groupby('part').agg(dates=('t','count'),avg_rho=('rho','mean'),spread_pts=('spread',lambda x:100*x.mean()),hit=('spread',lambda x:(x>0).mean()))
print(g.round(3).sort_values('avg_rho',ascending=False))
print(D.pivot_table(index='part',columns='era',values='rho',aggfunc='mean',observed=True).round(2))
D.to_csv('results.csv',index=False)
