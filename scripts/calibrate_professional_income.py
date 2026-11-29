#!/usr/bin/env python3
"""Validate a survey-weighted, age + professional-household probability model.

Uses observed monetary current household income (ing_mon_cor), one row per
survey household, Fexp survey weights, and at least one currently employed
CIUO-08 major-group-2 member aged 15+. Do not infer occupation from education.
The age model is the existing four age strata. The professional model uses a
binary household flag, then a convex mixture combines the two distributions.
Because zone data contain separate marginal counts rather than their joint
distribution, a convex mixture transfers without inventing an age x occupation
cross-tab. No individual records or household IDs are emitted.
"""
import argparse, bisect, collections, csv, hashlib, json, math, re
from dataclasses import dataclass
from pathlib import Path

AGES=(25,46,60)
THRESHOLDS=tuple(range(500,6001,100))
TUNE=(1000,1500,1900,2000,2500,3000,3600,4000,5000)
ALPHAS=tuple(i/10 for i in range(11))  # weight on occupation model
PROVINCES=('09','24')
SOURCE='https://www.ecuadorencifras.gob.ec/documentos/web-inec/Estadisticas_Sociales/enighur/2024-2025/DATOS_ABIERTOS_ENIGHUR_v1.zip'

@dataclass(frozen=True)
class Home:
    province:str
    age:int
    professional:bool
    income:float
    weight:float
    fold:int

def csv_rows(path,rejected=None):
    with open(path,encoding='utf-8-sig',newline='') as f:
        header=f.readline()
        sep=';' if header.count(';')>header.count(',') else ','
        f.seek(0)
        reader=csv.reader(f,delimiter=sep)
        fields=[x.strip().casefold() for x in next(reader,[])]
        if not fields:raise ValueError('Empty CSV')
        if len(set(fields))!=len(fields):raise ValueError('Duplicate headers')
        for row in reader:
            if len(row)!=len(fields):
                if rejected is None:raise ValueError('Malformed household row')
                # In this release two persons CSV rows have extra delimiters
                # in occupation descriptions, AFTER the leading household keys.
                # Exclude the entire affected household, not just that member.
                # Verify the identifying prefix without logging it.
                pi,hi=fields.index('provincia'),fields.index('identif_hog')
                if len(row)<=max(pi,hi) or not row[hi].strip() or not row[pi].strip().isdigit():
                    raise ValueError('Malformed row with unverified household key')
                province=row[pi].strip().zfill(2)
                if not 1<=int(province)<=24:raise ValueError('Malformed row province invalid')
                rejected.add((province,row[hi].strip()))
                continue
            yield dict(zip(fields,(v.strip() for v in row)))

def number(s):
    n=float(s.replace(',','.'))
    if not math.isfinite(n):raise ValueError('Nonfinite value')
    return n

def major_group(raw, fmt):
    """Explicitly documented CIUO major code, or complete four-digit code."""
    raw=raw.strip()
    if raw in ('','.', 'NA','NaN','99','999','9999','9998'):return None
    if re.fullmatch(r'\d+\.0+',raw):raw=raw.split('.')[0]
    if fmt=='major':
        if not raw.isdigit() or int(raw) not in range(11):
            raise ValueError('Unexpected major occupation code: '+repr(raw))
        return int(raw)
    if not re.fullmatch(r'\d{1,4}',raw):raise ValueError('Unexpected CIUO code: '+repr(raw))
    val=raw.zfill(4)
    # No assignment of an unspecified occupation to a professional group.
    if val=='0000':return None
    return int(val[0])

def fold_for(province,key,k=5):
    return int.from_bytes(hashlib.sha256(('atlas-income-v1:'+province+':'+key).encode()).digest()[:8],'big')%k

def load_homes(persons,households,occupation,fmt,employment=None,employed_values=(),psu=None):
    """Explicit schema: occupation and employment coding must be verified before running."""
    occupation=occupation.casefold()
    employment=employment.casefold() if employment else None
    psu=psu.casefold() if psu else None
    people={}
    malformed=set()
    counters=collections.Counter()
    for r in csv_rows(persons,malformed):
        need={'provincia','identif_hog','p04','p05',occupation}
        if employment:need.add(employment)
        if not need<=r.keys():raise ValueError('Missing person columns: '+str(need-r.keys()))
        p=r['provincia'].zfill(2)
        if p not in PROVINCES:continue
        key=(p,r['identif_hog'])
        if not key[1]:raise ValueError('Empty household ID')
        h=people.setdefault(key,{'age':None,'pro':False,'members':0,'cluster':None})
        h['members']+=1
        if psu and psu in r and r[psu]:
            if h['cluster'] not in (None,r[psu]):raise ValueError('Inconsistent household PSU')
            h['cluster']=r[psu]
        try:age=int(number(r['p04']))
        except (ValueError,TypeError):age=None
        if r['p05'] in ('1','1.0'):
            if h['age'] is not None:raise ValueError('Duplicate head')
            if age is not None and 0<=age<=120:h['age']=age
        if age is None or age<15:continue
        if employment and r[employment] not in employed_values:continue
        group=major_group(r[occupation],fmt)
        if group is not None:counters['valid_occupation_people']+=1
        if group==2:
            h['pro']=True;counters['professional_people']+=1
    counters['malformed_person_households_national']=len(malformed)
    if len(malformed)>10:raise ValueError('Too many malformed person households; source audit required')
    seen=set();out=[]
    for r in csv_rows(households):
        need={'provincia','identif_hog','ing_mon_cor','fexp'}
        if not need<=r.keys():raise ValueError('Missing household columns '+str(need-r.keys()))
        p=r['provincia'].zfill(2)
        if p not in PROVINCES:continue
        key=(p,r['identif_hog'])
        if key in seen:raise ValueError('Duplicate survey household')
        seen.add(key)
        counters['survey_households']+=1
        if key in malformed:
            counters['excluded_malformed_households']+=1;continue
        h=people.get(key)
        if not h or h['age'] is None or not r['ing_mon_cor'] or not r['fexp']:
            counters['excluded_missing']+=1;continue
        y,w=number(r['ing_mon_cor']),number(r['fexp'])
        if y<0 or w<=0:raise ValueError('Unexpected income or survey weight')
        cluster=(r.get(psu) or h['cluster']) if psu else None
        if psu and not cluster:raise ValueError('Missing PSU identifier')
        # Use PSU only if explicitly available and documented; otherwise household
        # holdout (not independent cluster/spatial validation).
        out.append(Home(p,bisect.bisect_right(AGES,h['age']),h['pro'],y,w,fold_for(p,cluster or key[1])))
    if not counters['professional_people'] or not out or not any(x.professional for x in out):
        raise ValueError('No professional households: review occupation schema')
    return out,dict(counters)

def curve(rows,thresholds=THRESHOLDS):
    """Weighted survival function of household monthly monetary income."""
    if not rows:return None
    total=math.fsum(x.weight for x in rows)
    return [math.fsum(x.weight for x in rows if x.income>=t)/total for t in thresholds]

def fit(rows,thresholds=THRESHOLDS):
    base=curve(rows,thresholds)
    if base is None:raise ValueError('No training households')
    ages=[curve([h for h in rows if h.age==a],thresholds) or base for a in range(4)]
    prof=[curve([h for h in rows if h.professional==bool(p)],thresholds) or base for p in range(2)]
    return ages,prof

def prob(h,model,i,alpha):
    age,prof=model
    return (1-alpha)*age[h.age][i]+alpha*prof[int(h.professional)][i]

def brier(rows,preds,t):
    w=math.fsum(h.weight for h in rows)
    return math.fsum(h.weight*(p-float(h.income>=t))**2 for h,p in zip(rows,preds))/w

def average_precision(rows,preds,t):
    positives=math.fsum(h.weight for h in rows if h.income>=t)
    if positives<=0:return None
    groups=collections.defaultdict(lambda:[0.,0.])
    for h,p in zip(rows,preds):
        groups[p][0]+=h.weight
        if h.income>=t:groups[p][1]+=h.weight
    cumulative=positive=ap=0.
    for score in sorted(groups,reverse=True):
        total,yes=groups[score]
        cumulative+=total;positive+=yes
        ap+=(yes/positives)*(positive/cumulative)
    return ap

def tune_alpha(train,val):
    model=fit(train,TUNE)
    use=[i for i,t in enumerate(TUNE) if sum(h.income>=t for h in train)>=15 and sum(h.income<t for h in train)>=15]
    if not use:return 0.
    scores=[]
    for alpha in ALPHAS:
        score=math.fsum(brier(val,[prob(h,model,i,alpha) for h in val],TUNE[i]) for i in use)/len(use)
        scores.append((score,alpha))
    return min(scores)[1]

def metrics(rows,age_predictions,enh_predictions,t):
    n=len(rows);pos=sum(h.income>=t for h in rows);neg=n-pos
    w=math.fsum(h.weight for h in rows)
    actual=math.fsum(h.weight for h in rows if h.income>=t)/w
    base=brier(rows,age_predictions,t);enh=brier(rows,enh_predictions,t)
    ba=math.fsum(h.weight*p for h,p in zip(rows,age_predictions))/w
    ea=math.fsum(h.weight*p for h,p in zip(rows,enh_predictions))/w
    improvement=(base-enh)/base if base else 0.
    eff_pos=(math.fsum(h.weight for h in rows if h.income>=t)**2 /
             math.fsum(h.weight**2 for h in rows if h.income>=t)) if pos else 0.
    # Both adequate observed positives and their weighted effective sample.
    gate=pos>=30 and neg>=30 and eff_pos>=20 and improvement>=.01 and abs(ea-actual)<=abs(ba-actual)+.01
    return dict(n=n,positives=pos,negatives=neg,effectivePositives=eff_pos,
      observedShare=actual,baselineBrier=base,enhancedBrier=enh,brierImprovement=improvement,
      baselineAveragePrecision=average_precision(rows,age_predictions,t),
      enhancedAveragePrecision=average_precision(rows,enh_predictions,t),
      baselineMeanPrediction=ba,enhancedMeanPrediction=ea,passed=gate)

def validate(rows):
    # Nested group/household folds: inner validation selects alpha, untouched
    # outer fold tests the adaptive procedure, never the same training rows.
    folds={i:[h for h in rows if h.fold==i] for i in range(5)}
    if min(map(len,folds.values()))<20:raise ValueError('Not enough households in each fold')
    observed=[];base_by_t=[[] for _ in THRESHOLDS];enh_by_t=[[] for _ in THRESHOLDS]
    selected=[]
    for test in range(5):
        val=(test+1)%5
        train=[h for h in rows if h.fold not in (test,val)]
        alpha=tune_alpha(train,folds[val])
        selected.append(alpha)
        refit=fit([h for h in rows if h.fold!=test])
        for h in folds[test]:
            observed.append(h)
            for i,_ in enumerate(THRESHOLDS):
                base_by_t[i].append(prob(h,refit,i,0.))
                enh_by_t[i].append(prob(h,refit,i,alpha))
    table={str(t):metrics(observed,base_by_t[i],enh_by_t[i],t) for i,t in enumerate(THRESHOLDS)}
    # Select one final convex weight from cross-validation (not from outer-fold
    # performance metrics). Median of the inner chosen weights is robust.
    alpha=sorted(selected)[len(selected)//2]
    chosen=fit(rows)
    tests=[table[str(t)] for t in TUNE if table[str(t)]['positives']>=30 and table[str(t)]['effectivePositives']>=20]
    mean_base=math.fsum(m['baselineBrier'] for m in tests)/len(tests) if tests else None
    mean_enh=math.fsum(m['enhancedBrier'] for m in tests)/len(tests) if tests else None
    gate=bool(alpha>0 and mean_base and mean_enh is not None and (mean_base-mean_enh)/mean_base>=.01)
    return dict(n=len(rows),professionalHouseholds=sum(h.professional for h in rows),
        folds={str(i):len(folds[i]) for i in folds},innerOccupationWeights=selected,
        occupationWeight=alpha,adopt=gate,meanBaselineBrier=mean_base,meanEnhancedBrier=mean_enh,
        thresholdMetrics=table,ageSurvival=chosen[0],professionalSurvival=chosen[1])

def project(zone,age_share,model,threshold):
    """Transfer only on comparable zone-wide household bases and passed thresholds."""
    if not model['adopt'] or threshold not in THRESHOLDS:return None
    if not model['thresholdMetrics'][str(threshold)]['passed']:return None
    count=zone.get('professionalHouseholds');total=zone.get('households')
    if not isinstance(count,int) or not isinstance(total,int) or not 0<=count<=total or total<50:return None
    q=count/total;i=THRESHOLDS.index(threshold)
    occ=(1-q)*model['professionalSurvival'][0][i]+q*model['professionalSurvival'][1][i]
    a=model['occupationWeight']
    return (1-a)*age_share+a*occ

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('households');p.add_argument('persons')
    p.add_argument('--occupation-column',required=True)
    p.add_argument('--occupation-format',choices=['major','ciuo4'],required=True)
    p.add_argument('--employment-column')
    p.add_argument('--employed-value',action='append',default=[])
    p.add_argument('--psu-column')
    p.add_argument('--occupation-documentation',required=True,
      help='Official variable/codebook citation confirming primary current occupation field and format')
    p.add_argument('--output',default='docs/data/professional-income-calibration.json')
    a=p.parse_args()
    if a.employment_column and not a.employed_value:raise ValueError('Supply documented employed values')
    rows,audit=load_homes(a.persons,a.households,a.occupation_column,a.occupation_format,
       a.employment_column,a.employed_value,a.psu_column)
    prov={}
    for key in PROVINCES:
        sample=[h for h in rows if h.province==key]
        if len(sample)>=200:
            try:prov[key]=validate(sample)
            except ValueError as e:print('PROVINCE_NOT_TESTED',key,str(e))
    if '09' not in prov:raise ValueError('Guayas not validated')
    result=dict(metadata=dict(status='survey_validated_experimental',source=SOURCE,
      target='ing_mon_cor',weight='Fexp',occupationColumn=a.occupation_column,
      occupationFormat=a.occupation_format,occupationDocumentation=a.occupation_documentation,
      employmentColumn=a.employment_column,employedValues=a.employed_value,
      split='five nested PSU-grouped folds' if a.psu_column else 'five nested household-level folds; PSU unavailable',
      scope='Guayas and Santa Elena survey households; apply only where local census occupation aggregates exist',
      limitations='Survey validation is not zone-level validation or BIESS qualification. No joint age/occupation counts assumed. No raw IDs or microdata published.',
      audit=audit),thresholds=list(THRESHOLDS),provinces=prov)
    dest=Path(a.output);dest.parent.mkdir(parents=True,exist_ok=True)
    dest.write_text(json.dumps(result,separators=(',',':'),ensure_ascii=False,allow_nan=False))
    for key,m in prov.items():
        print('MODEL',key,'n',m['n'],'professionalHouseholds',m['professionalHouseholds'],
              'weights',m['innerOccupationWeights'],'finalWeight',m['occupationWeight'],'adopt',m['adopt'],
              'meanBrier',m['meanBaselineBrier'],m['meanEnhancedBrier'])
        for t in (1900,2000,3600):print('THRESHOLD',key,t,json.dumps(m['thresholdMetrics'][str(t)]))
    print('OUTPUT',dest,dest.stat().st_size)

if __name__=='__main__':main()
