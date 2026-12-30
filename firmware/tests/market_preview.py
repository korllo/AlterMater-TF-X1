"""Compile the device renderer and its JSON parser on a desktop. No serial I/O."""
from pathlib import Path
import argparse
import copy
import json
import math
import shutil
import subprocess
import sys
import time
from PIL import Image

ROOT=Path(__file__).resolve().parents[1]
STAGE=ROOT/'checks'/'host'
FW=ROOT/'tfx1'
LIB=ROOT.parent/'backend'

def fixtures():
    sys.path.insert(0,str(LIB))
    from core import store
    s=copy.deepcopy(store.DEFAULT_STATE)
    now=int(time.time())
    rows=[]
    for i,(name,price,move) in enumerate(zip(('AAPL','MSFT','NVDA','GOOGL','BTC-USD'),
            (219.83,417.06,140.33,191.05,104022.53),(1.87,-0.87,2.50,0.01,-2.33))):
        series=[price*(1+.08*math.sin(i+t/2.7)+.02*math.cos(t*5)) for t in range(80)]
        candles=[[now-120*(80-t),v,v*1.0123,v*.986,v*(1+.006*math.cos(t*5))] for t,v in enumerate(series)]
        rows.append(dict(id=name,ticker=name,price=price,pct=move,prev=price/(1+move/100),
                         state=('REGULAR','CLOSED','PRE','REGULAR','24H')[i],state_verified=True,
                         quality='delayed' if i==2 else 'realtime',exchange='NASDAQ',
                         stale=i==3,updated=now,quote_ts=now-(900 if i==2 else 7),
                         series=series,candles=candles,source='fixture'))
    s['device']['fw']='tfx1-0.4.18'
    s['market_symbols']=[dict(id=m['id'],name=m['id'],kind='equity') for m in rows]
    s['market']=dict(range='1D',updated=now,symbols=rows)
    with store.temporary_profile(s):
        for i,(layout,chart) in enumerate([('list','line'),('detail','candles'),('list','area')]):
            s['market_settings'].update(layout=layout,chart=chart)
            s['market_rev']=i+3
            frame=store.market_payload(v2=True,five=True)
            assert len(frame['symbols'])==5
            payload=json.dumps(frame,ensure_ascii=False,separators=(',',':')).encode()
            print(layout,chart,len(payload),'bytes',flush=True)
            assert len(payload)<=32768
            (STAGE/(chart+'.json')).write_bytes(payload)
            old=store.market_payload(v2=True)
            assert len(old['symbols'])==(3 if layout=='list' else 1)
            if chart=='candles':
                assert all(len(m['candles'])==30 for m in frame['symbols'])
                (STAGE/'full.json').write_bytes(payload.ljust(32768,b' '))
            if chart=='area':
                (STAGE/'legacy.json').write_bytes(json.dumps(old).encode())

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--preview',type=Path,default=ROOT/'tools'/'screen_preview')
    parser.add_argument('--libraries',type=Path,required=True)
    parser.add_argument('--zig',type=Path,required=True)
    parser.add_argument('--from-backend',action='store_true',
                        help='Generate fresh fixtures from the adjacent backend source.')
    args=parser.parse_args()
    STAGE.mkdir(parents=True,exist_ok=True)
    samples=ROOT/'tests'/'fixtures'
    if args.from_backend:
        fixtures()
    else:
        for src in samples.glob('*.json'):
            shutil.copyfile(src,STAGE/src.name)
        body=(STAGE/'candles.json').read_bytes()
        assert len(body)<=32768
        (STAGE/'full.json').write_bytes(body.ljust(32768,b' '))
    tools=args.preview.resolve()
    args.libraries=args.libraries.resolve()
    sys.path.insert(0,str(tools))
    import export
    export.FW,export.ROOT=FW,ROOT.parent
    if not args.from_backend:
        export.write_locale_header=lambda path: shutil.copyfile(samples/'device_locale.h',path)
    tft=args.libraries/'TFT_eSPI'
    export.prepare(STAGE,tft)
    net=(FW/'net.h').read_text(encoding='utf-8')
    implementation=net[net.index('struct MarketBody'):net.index('inline bool syncMarket()')]
    implementation=implementation.replace('BasicJsonDocument<SyncAllocator>', 'DynamicJsonDocument')
    (STAGE/'device_market.h').write_text(implementation,encoding='utf-8')
    shutil.copyfile(tools/'host_runtime.h',STAGE/'host_runtime.h')
    code=(tools/'preview.cpp').read_text(encoding='utf-8')
    code=code[:code.index('void setupFixtures()')]+(ROOT/'tests'/'market_fixture.cpp').read_text(encoding='utf-8')
    (STAGE/'main.cpp').write_text(code,encoding='utf-8')
    exe=STAGE/'market.exe'
    flags=['-std=c++17','-O1','-Wno-narrowing','-Wno-attributes','-DUSER_SETUP_LOADED',
           '-include',str(tft/'User_Setup.h')]
    for inc in [STAGE,tools/'host',FW,tft,args.libraries/'ArduinoJson'/'src']:
        flags+=['-I',str(inc)]
    subprocess.run([str(args.zig),'c++',*flags,'main.cpp','TFT_eSPI.cpp','-o',exe.name],check=True,cwd=STAGE)
    subprocess.run([str(exe)],check=True,cwd=STAGE)
    for p in STAGE.glob('*.ppm'):
        with Image.open(p) as frame:
            assert frame.size==(240,240)
            frame.save(p.with_suffix('.png'))

if __name__=='__main__':
    main()
