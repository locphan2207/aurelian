import pandas as pd, numpy as np
exec(open('backtest.py').read().split('H=24')[0])
def spearman(a,b):
    m=a.notna()&b.notna(); return np.corrcoef(a[m].rank(),b[m].rank())[0,1]
def parts_at(i):
    t=cols[i]; p=Z[t]
    P={'mom1':pct(p/Z[cols[i-12]]-1),'mom3':pct(p/Z[cols[i-36]]-1),'value':pct(-np.log(p/p.median()))}
    rc=list(R.columns)
    if t in rc and rc.index(t)>=12:
        j=rc.index(t); P['yield']=pct(R[t]*12/p); P['rentg']=pct(R[t]/R[rc[j-12]]-1)
    return P
alts={
 'A spec (mom1+mom3, value, rent)':{'mom1':12.5,'mom3':12.5,'value':15,'yield':5,'rentg':5},
 'B drop value':{'mom1':12.5,'mom3':12.5,'yield':5,'rentg':5},
 'C 1y momentum + rent growth':{'mom1':60,'rentg':40},
 'D 1y momentum only':{'mom1':100},
}
res=[]
for H in (12,24,36):
  for i,t in enumerate(cols):
    if t.month not in (1,7) or t.year<2005 or i+H>=len(cols): continue
    P=parts_at(i); p=Z[t]; fx=Z[cols[i+H]]/p-1; fx=fx-fx.median()
    for name,w in alts.items():
        a={k:v for k,v in w.items() if k in P}
        if not a: continue
        S=sum(P[k]*v for k,v in a.items())/sum(a.values())
        m=S.notna()&fx.notna(); q=pd.qcut(S[m].rank(method='first'),3,labels=False)
        res.append(dict(H=H,t=t,alt=name,rho=spearman(S,fx),top_bot=100*(fx[m][q==2].median()-fx[m][q==0].median()),rent=('yield' in P)))
D=pd.DataFrame(res); D['era']=pd.cut(D.t.dt.year,[2004,2011,2019,2030],labels=['bust 05-11','recovery 12-19','boom 20-25'])
for H in (12,24,36):
    d=D[D.H==H]
    print(f"\n== next {H} months ==")
    print(d.groupby('alt').agg(rho=('rho','mean'),top_minus_bottom_pts=('top_bot','mean'),beat=('top_bot',lambda x:(x>0).mean())).round(2))
    print(d.pivot_table(index='alt',columns='era',values='rho',observed=True).round(2))
# Fountain Valley now
i=len(cols)-1; P=parts_at(i)
w=alts['A spec (mom1+mom3, value, rent)']; S=sum(P[k]*v for k,v in w.items())/sum(w.values())
S2=sum(P[k]*v for k,v in alts['C 1y momentum + rent growth'].items())/100
for zc in ['92708','92683','92840','92704','92647','92626']:
    print(zc, city[zc], {k:round(v[zc]) for k,v in P.items()}, 'spec', round(S[zc]), 'C', round(S2[zc]), '1y', round(100*(Z[cols[i]][zc]/Z[cols[i-12]][zc]-1),1))
print("county median 1y", round(100*((Z[cols[i]]/Z[cols[i-12]]-1).median()),1), "ZIPs:", Z[cols[i]].notna().sum())
