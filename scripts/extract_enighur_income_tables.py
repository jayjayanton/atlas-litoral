#!/usr/bin/env python3
"""Read only the two required ENIGHUR CSVs from the official ZIP.

Use HTTP range reads with bounded 4 MiB cache blocks when supported; otherwise
download the survey ZIP once (not the national census). All inputs stay temporary.
"""
import argparse, csv, hashlib, io, os, re, shutil, tempfile, urllib.request, zipfile
from pathlib import Path
from collections import OrderedDict

SOURCE = 'https://www.ecuadorencifras.gob.ec/documentos/web-inec/Estadisticas_Sociales/enighur/2024-2025/DATOS_ABIERTOS_ENIGHUR_v1.zip'
BLOCK = 4 * 1024 * 1024

class HTTPZip(io.RawIOBase):
    def __init__(self, url):
        self.url=url
        self.pos=0
        self.blocks=OrderedDict()
        self.received=0
        with self.request(0,0) as r:
            if r.status!=206 or not r.headers.get('Content-Range'):
                raise RuntimeError('HTTP Range not supported')
            self.size=int(r.headers['Content-Range'].rsplit('/',1)[1])
            if len(r.read())!=1: raise RuntimeError('Invalid HTTP range')
        print('REMOTE_ZIP_SIZE',self.size,flush=True)
    def request(self,a,b):
        req=urllib.request.Request(self.url,headers={'Range':f'bytes={a}-{b}','Accept-Encoding':'identity','User-Agent':'AtlasLitoral/1.0'})
        return urllib.request.urlopen(req,timeout=90)
    def readable(self): return True
    def seekable(self): return True
    def tell(self): return self.pos
    def seek(self,offset,whence=0):
        self.pos=(0 if whence==0 else self.pos if whence==1 else self.size)+offset
        if self.pos<0: raise ValueError('negative seek')
        return self.pos
    def block(self,i):
        if i not in self.blocks:
            a=i*BLOCK;b=min(self.size-1,a+BLOCK-1)
            with self.request(a,b) as r:
                if r.status!=206 or r.headers.get('Content-Range','')!=f'bytes {a}-{b}/{self.size}':
                    raise RuntimeError('Remote ZIP changed or server ignored range')
                chunk=r.read()
            if len(chunk)!=b-a+1: raise RuntimeError('Partial block')
            self.received+=len(chunk)
            self.blocks[i]=chunk
            if len(self.blocks)>8:self.blocks.popitem(last=False)
        self.blocks.move_to_end(i)
        return self.blocks[i]
    def read(self,n=-1):
        n=min(self.size-self.pos,n if n>=0 else self.size-self.pos)
        if n<=0:return b''
        out=[]
        while n:
            i,start=divmod(self.pos,BLOCK)
            block=self.block(i)
            take=min(n,len(block)-start)
            if take<=0:raise RuntimeError('Unexpected EOF')
            out.append(block[start:start+take]);self.pos+=take;n-=take
        return b''.join(out)

def extract(archive, target):
    out=Path(target);out.mkdir(parents=True,exist_ok=True)
    for name in ('ENIGHUR_F1_PERSONAS.csv','ENIGHUR25_HOGARES_AGREGADOS.csv'):
        entries=[m for m in archive.infolist() if Path(m.filename).name.casefold()==name.casefold()]
        if len(entries)!=1: raise ValueError(f'Expected one {name}, found {[m.filename for m in entries]}')
        m=entries[0]
        print('MEMBER',m.filename,'compressed',m.compress_size,'uncompressed',m.file_size,flush=True)
        h=hashlib.sha256()
        with archive.open(m) as src,(out/name).open('wb') as dst:
            for chunk in iter(lambda:src.read(1024*1024),b''):
                h.update(chunk);dst.write(chunk)
        print('EXTRACTED',name,'sha256',h.hexdigest(),flush=True)
        with (out/name).open(encoding='utf-8-sig',newline='') as f:
            line=f.readline()
            sep=';' if line.count(';')>line.count(',') else ','
            fields=next(csv.reader([line],delimiter=sep))
            print('SCHEMA',name,repr(sep),fields,flush=True)
    # Inspect dictionary filenames, but never publish source records.
    print('DOCUMENTATION_MEMBERS',[m.filename for m in archive.infolist() if re.search('diccionario|metadato|sintaxis',m.filename,re.I)][:80],flush=True)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--output-dir',required=True)
    p.add_argument('--archive')
    p.add_argument('--url',default=SOURCE)
    a=p.parse_args()
    if a.archive:
        with zipfile.ZipFile(a.archive) as z:extract(z,a.output_dir)
        return
    try:
        stream=HTTPZip(a.url)
        with zipfile.ZipFile(stream) as z:extract(z,a.output_dir)
        print('REMOTE_BYTES_FETCHED',stream.received,flush=True)
        return
    except Exception as e:
        print('RANGE_FALLBACK',type(e).__name__,str(e),flush=True)
    with tempfile.TemporaryDirectory() as tmp:
        dest=Path(tmp)/'survey.zip'
        req=urllib.request.Request(a.url,headers={'User-Agent':'AtlasLitoral/1.0'})
        with urllib.request.urlopen(req,timeout=90) as src,dest.open('wb') as f:
            shutil.copyfileobj(src,f,1024*1024)
        print('SURVEY_ARCHIVE_BYTES',dest.stat().st_size,flush=True)
        with zipfile.ZipFile(dest) as z:extract(z,a.output_dir)

if __name__=='__main__':main()
